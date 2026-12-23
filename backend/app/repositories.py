from datetime import datetime, timezone
import json
import sqlite3
from uuid import uuid4

from fastapi import HTTPException

from .schemas import Execution, Step, Task, TaskRecord


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def task_row(connection, task_id):
    row = connection.execute(
        """SELECT t.*, (SELECT e.status FROM executions e WHERE e.task_id=t.id
           ORDER BY e.started_at DESC, e.id DESC LIMIT 1) AS last_status
           FROM tasks t WHERE t.id=?""",
        (task_id,),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "Task not found.")
    return row


def task_record(connection, row):
    steps = connection.execute(
        "SELECT * FROM task_steps WHERE task_id=? ORDER BY position", (row["id"],)
    ).fetchall()
    return TaskRecord(
        task=Task.model_validate(dict(
            schemaVersion=row["schema_version"], id=row["id"], name=row["name"],
            description=row["description"], category=row["category"],
            createdAt=row["created_at"], updatedAt=row["updated_at"],
            defaultSpeed=row["default_speed"],
            repeat={"mode": row["repeat_mode"], "count": row["repeat_count"]},
            steps=[Step(id=s["id"], name=s["name"], type=s["type"], pose=json.loads(s["pose_json"]),
                        speed=s["speed"], delayMs=s["delay_ms"], description=s["description"]) for s in steps],
        )),
        revision=row["revision"], lastExecutionStatus=row["last_status"],
    )


def task_list(connection, search, sort, limit, offset):
    condition = """WHERE instr(lower(t.name || ' ' || t.description || ' ' || t.category), lower(?)) > 0"""
    order = {"name": "t.name COLLATE NOCASE ASC", "oldest": "t.created_at ASC", "recent": "t.updated_at DESC"}[sort]
    total = connection.execute("SELECT count(*) FROM tasks t " + condition, (search,)).fetchone()[0]
    rows = connection.execute(
        f"""SELECT t.*, (SELECT e.status FROM executions e WHERE e.task_id=t.id
        ORDER BY e.started_at DESC, e.id DESC LIMIT 1) AS last_status
        FROM tasks t {condition} ORDER BY {order}, t.id LIMIT ? OFFSET ?""",
        (search, limit, offset),
    )
    return {"items": [task_record(connection, row) for row in rows], "total": total}


def write_steps(connection, task):
    connection.executemany(
        """INSERT INTO task_steps (task_id,id,position,name,type,pose_json,speed,delay_ms,description)
        VALUES (?,?,?,?,?,?,?,?,?)""",
        [(task.id, step.id, index, step.name, step.type, json.dumps(step.pose), step.speed, step.delayMs,
          step.description) for index, step in enumerate(task.steps)],
    )


def create_task(connection, task, *, importing=False):
    exists = connection.execute("SELECT 1 FROM tasks WHERE id=?", (task.id,)).fetchone()
    if exists:
        existing = task_record(connection, task_row(connection, task.id))
        if importing and existing.task.model_dump(exclude={"updatedAt"}) == task.model_dump(exclude={"updatedAt"}):
            return existing, False
        raise HTTPException(409, "A task with this ID already exists and was left intact.")
    connection.execute(
        """INSERT INTO tasks(id,name,description,schema_version,default_speed,repeat_mode,repeat_count,
        created_at,updated_at,category,revision) VALUES(?,?,?,?,?,?,?,?,?,?,1)""",
        (task.id, task.name, task.description, task.schemaVersion, task.defaultSpeed, task.repeat.mode,
         task.repeat.count, task.createdAt, task.updatedAt, task.category),
    )
    write_steps(connection, task)
    return task_record(connection, task_row(connection, task.id)), True


def verify_revision(row, revision):
    if row["revision"] != revision:
        raise HTTPException(412, "Task changed since it was loaded. Reload the latest revision before editing.")


def update_task(connection, task_id, task, revision):
    if task_id != task.id:
        raise HTTPException(422, "Task ID in the request does not match the URL.")
    verify_revision(task_row(connection, task_id), revision)
    connection.execute(
        """UPDATE tasks SET name=?,description=?,schema_version=?,default_speed=?,repeat_mode=?,
        repeat_count=?,updated_at=?,category=?,revision=revision+1 WHERE id=?""",
        (task.name, task.description, task.schemaVersion, task.defaultSpeed, task.repeat.mode,
         task.repeat.count, utc_now(), task.category, task_id),
    )
    connection.execute("DELETE FROM task_steps WHERE task_id=?", (task_id,))
    write_steps(connection, task)
    return task_record(connection, task_row(connection, task_id))


def delete_task(connection, task_id, revision):
    verify_revision(task_row(connection, task_id), revision)
    connection.execute("DELETE FROM tasks WHERE id=?", (task_id,))


def duplicate_task(connection, task_id):
    original = task_record(connection, task_row(connection, task_id)).task
    now = utc_now()
    duplicate = original.model_copy(update={
        "id": str(uuid4()), "name": original.name[:73] + " (copy)", "createdAt": now, "updatedAt": now,
        "steps": [step.model_copy(update={"id": str(uuid4())}) for step in original.steps],
    })
    return create_task(connection, Task.model_validate(duplicate.model_dump()))[0]


def execution_record(row):
    return Execution(
        id=row["id"], taskId=row["task_id"], taskName=row["task_name"], snapshot=Task.model_validate_json(row["snapshot_json"], strict=True),
        mode=row["mode"], source=row["source"], startedAt=row["started_at"], endedAt=row["ended_at"],
        requestedCycles=row["requested_cycles"], completedCycles=row["completed_cycles"],
        completedSteps=row["completed_steps"], durationMs=row["duration_ms"], status=row["status"],
        cancellationReason=row["cancellation_reason"], error=row["error"],
    )


def get_execution(connection, execution_id):
    row = connection.execute("SELECT * FROM executions WHERE id=?", (execution_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Execution not found.")
    return execution_record(row)


def write_execution(connection, entry):
    existing = connection.execute("SELECT * FROM executions WHERE id=?", (entry.id,)).fetchone()
    if existing:
        previous = execution_record(existing)
        immutable = ("taskName", "snapshot", "mode", "source", "startedAt", "requestedCycles")
        if any(getattr(previous, key) != getattr(entry, key) for key in immutable):
            raise HTTPException(409, "The execution ID already belongs to another snapshot.")
        if previous.status != "running":
            if entry.status == "running" or previous.model_dump(exclude={"taskId"}) == entry.model_dump(exclude={"taskId"}):
                return previous, False
            raise HTTPException(409, "A terminal execution result cannot be replaced.")
        if entry.status != "running":
            connection.execute(
                """UPDATE executions SET ended_at=?,completed_cycles=?,completed_steps=?,duration_ms=?,
                status=?,cancellation_reason=?,error=? WHERE id=?""",
                (entry.endedAt, entry.completedCycles, entry.completedSteps, entry.durationMs,
                 entry.status, entry.cancellationReason, entry.error, entry.id),
            )
        return get_execution(connection, entry.id), False

    task_id = entry.taskId
    if task_id is not None and not connection.execute("SELECT 1 FROM tasks WHERE id=?", (task_id,)).fetchone():
        task_id = None
    connection.execute(
        """INSERT INTO executions (id,task_id,task_name,snapshot_json,mode,source,started_at,ended_at,
        requested_cycles,completed_cycles,completed_steps,duration_ms,status,cancellation_reason,error)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (entry.id, task_id, entry.taskName, entry.snapshot.model_dump_json(exclude_none=True), entry.mode,
         entry.source, entry.startedAt, entry.endedAt, entry.requestedCycles, entry.completedCycles,
         entry.completedSteps, entry.durationMs, entry.status, entry.cancellationReason, entry.error),
    )
    return get_execution(connection, entry.id), True


def execution_list(connection, search, status, sort, limit, offset):
    condition = "WHERE instr(lower(task_name), lower(?)) > 0"
    parameters = [search]
    if status:
        condition += " AND status=?"
        parameters.append(status)
    total = connection.execute("SELECT count(*) FROM executions " + condition, parameters).fetchone()[0]
    order = "ASC" if sort == "oldest" else "DESC"
    rows = connection.execute(
        f"SELECT * FROM executions {condition} ORDER BY started_at {order}, id LIMIT ? OFFSET ?",
        (*parameters, limit, offset),
    )
    return {"items": [execution_record(row) for row in rows], "total": total}


def summary(connection):
    tasks = connection.execute("SELECT count(*) FROM tasks").fetchone()[0]
    completed = connection.execute("SELECT count(*) FROM executions WHERE status='completed'").fetchone()[0]
    cycles = connection.execute("SELECT coalesce(sum(completed_cycles),0) FROM executions").fetchone()[0]
    latest = connection.execute("SELECT status FROM executions ORDER BY started_at DESC,id DESC LIMIT 1").fetchone()
    return dict(savedTasks=tasks, completedExecutions=completed, completedCycles=cycles, latestStatus=latest[0] if latest else None)
