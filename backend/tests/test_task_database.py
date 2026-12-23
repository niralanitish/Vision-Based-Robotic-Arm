import copy
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import create_app
from app.schemas import CONSTRAINTS


def task(task_id="task-a", name="Transfer"):
    pose = {"base": 0, "shoulder": 22, "elbow": -32, "wrist": 0, "gripper": 12}
    steps = [
        dict(id="step-home", name="Home", type="Home", pose=pose, speed=65, delayMs=0),
        dict(id="step-wait", name="Wait", type="Wait", pose=pose, speed=65, delayMs=100),
    ]
    return dict(schemaVersion=1, id=task_id, name=name, description="Example", category="Sorting",
                createdAt="2026-01-01T08:00:00.000Z", updatedAt="2026-01-01T08:00:00.000Z",
                steps=steps, defaultSpeed=65, repeat={"mode": "single"})


def execution(snapshot, status="running", *, execution_id="run-a"):
    return dict(id=execution_id, taskId=snapshot["id"], taskName=snapshot["name"], snapshot=snapshot,
                mode="simulation", source="Task Library", startedAt="2026-01-01T09:00:00.000Z",
                endedAt=None if status == "running" else "2026-01-01T09:00:01.000Z",
                requestedCycles=1, completedCycles=int(status == "completed"),
                completedSteps=len(snapshot["steps"]) if status == "completed" else 0,
                durationMs=0 if status == "running" else 1000, status=status)


class TaskDatabaseTests(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(TemporaryDirectory())
        self.path = Path(folder) / "data" / "isolated.sqlite3"
        self.app = create_app(self.path)
        self.client = self.enterContext(TestClient(self.app))

    def create(self, value=None):
        result = self.client.post("/api/tasks", json=value or task())
        self.assertEqual(result.status_code, 201, result.text)
        return result.json()

    def test_restart_preserves_tasks_steps_and_schema(self):
        record = self.create()
        with TestClient(create_app(self.path)) as restarted:
            self.assertEqual(restarted.get("/api/tasks/task-a").json(), record)
            self.assertEqual(restarted.get("/api/tasks/task-a/export").json(), record["task"])
        with self.app.state.database.connect() as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 2)
            self.assertEqual(connection.execute("PRAGMA foreign_keys").fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT count(*) FROM task_steps").fetchone()[0], 2)

    def test_validation_and_conflict_detection(self):
        self.create()
        self.assertEqual(self.client.post("/api/tasks", json=task()).status_code, 409)
        updated = task(name="Updated")
        updated["steps"].reverse()
        self.assertEqual(self.client.put("/api/tasks/task-a", json=updated).status_code, 428)
        success = self.client.put("/api/tasks/task-a", json=updated, headers={"If-Match": "1"})
        self.assertEqual(success.status_code, 200, success.text)
        self.assertEqual(success.json()["revision"], 2)
        self.assertEqual(success.json()["task"]["steps"][0]["id"], "step-wait")
        self.assertEqual(self.client.put("/api/tasks/task-a", json=task(), headers={"If-Match": "1"}).status_code, 412)
        for change in ("joint", "duplicate", "step", "speed", "repeat", "schema", "date"):
            invalid = task(name="Invalid")
            if change == "joint":
                invalid["steps"][0]["pose"]["elbow"] = CONSTRAINTS["joints"]["elbow"]["limits"][1] + 1
            elif change == "duplicate":
                invalid["steps"][1]["id"] = invalid["steps"][0]["id"]
            elif change == "step":
                invalid["steps"][0]["type"] = "Sort"
            elif change == "speed":
                invalid["defaultSpeed"] = 999
            elif change == "repeat":
                invalid["repeat"] = {"mode": "fixed", "count": 101}
            elif change == "schema":
                invalid["schemaVersion"] = 7
            else:
                invalid["createdAt"] = "invalid"
            result = self.client.put("/api/tasks/task-a", json=invalid, headers={"If-Match": "2"})
            self.assertEqual(result.status_code, 422, result.text)
        self.assertEqual(self.client.get("/api/tasks/task-a").json(), success.json())

    def test_failed_step_write_rolls_back_entire_change(self):
        before = self.create()
        with patch("app.repositories.write_steps", side_effect=sqlite3.OperationalError("test fault")):
            result = self.client.put("/api/tasks/task-a", json=task(name="New"), headers={"If-Match": "1"})
        self.assertEqual(result.status_code, 503, result.text)
        self.assertEqual(self.client.get("/api/tasks/task-a").json(), before)

    def test_import_duplicate_and_search(self):
        raw = task(name="Zebra")
        first = self.client.post("/api/tasks/import", json=raw)
        self.assertEqual(first.status_code, 201, first.text)
        self.assertEqual(self.client.post("/api/tasks/import", json=raw).json()["status"], "skipped")
        conflict = self.client.post("/api/tasks/import", json=task(name="Different"))
        self.assertEqual(conflict.status_code, 409, conflict.text)
        duplicate = self.client.post("/api/tasks/task-a/duplicate")
        self.assertEqual(duplicate.status_code, 201, duplicate.text)
        dup = duplicate.json()["task"]
        self.assertNotEqual(dup["id"], raw["id"])
        self.assertTrue({step["id"] for step in dup["steps"]}.isdisjoint(step["id"] for step in raw["steps"]))
        self.create(task("task-b", "Alpha"))
        result = self.client.get("/api/tasks", params={"search": "Sorting", "sort": "name", "limit": 1}).json()
        self.assertEqual(result["total"], 3)
        self.assertEqual(result["items"][0]["task"]["name"], "Alpha")
        self.assertEqual(self.client.get("/api/tasks", params={"search": "' OR 1=1 --"}).json()["total"], 0)

    def test_execution_retry_and_deletion_preserve_snapshot(self):
        snapshot = self.create()["task"]
        start = execution(snapshot)
        self.assertEqual(self.client.post("/api/executions", json=start).status_code, 201)
        done = execution(snapshot, "completed")
        result = self.client.patch("/api/executions/run-a", json=done)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(self.client.put("/api/executions/run-a", json=done).json(), result.json())
        self.assertEqual(self.client.post("/api/executions", json=start).json()["status"], "completed")
        changed = copy.deepcopy(done)
        changed["durationMs"] = 500
        self.assertEqual(self.client.put("/api/executions/run-a", json=changed).status_code, 409)
        self.assertEqual(self.client.delete("/api/tasks/task-a", headers={"If-Match": "7"}).status_code, 412)
        self.assertEqual(self.client.delete("/api/tasks/task-a", headers={"If-Match": "1"}).status_code, 204)
        saved = self.client.get("/api/executions/run-a").json()
        self.assertIsNone(saved["taskId"])
        self.assertEqual(saved["snapshot"], result.json()["snapshot"])
        self.assertEqual(self.client.get("/api/executions", params={"search": "Transfer", "status": "completed"}).json()["total"], 1)
        self.assertEqual(self.client.get("/api/simulation-summary").json(),
                         dict(savedTasks=0, completedExecutions=1, completedCycles=1, latestStatus="completed"))

    def test_offline_terminal_insert_and_cancelled_execution(self):
        value = execution(task(), "cancelled")
        value["cancellationReason"] = "Manual command took ownership"
        response = self.client.put("/api/executions/run-a", json=value)
        self.assertEqual(response.status_code, 201, response.text)
        self.assertIsNone(response.json()["taskId"])
        self.assertEqual(self.client.get("/api/simulation-summary").json()["completedExecutions"], 0)
        invalid = execution(task(), "completed", execution_id="bad-count")
        invalid["completedSteps"] = 0
        self.assertEqual(self.client.post("/api/executions", json=invalid).status_code, 422)

    def test_cors_allows_database_updates(self):
        response = self.client.options("/api/tasks/task-a", headers={
            "Origin": "http://127.0.0.1:5173", "Access-Control-Request-Method": "PUT",
            "Access-Control-Request-Headers": "If-Match, Content-Type",
        })
        self.assertEqual(response.status_code, 200)
