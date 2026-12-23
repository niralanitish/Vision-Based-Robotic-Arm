from contextlib import contextmanager
from pathlib import Path
import sqlite3

from .vision.history import SCHEMA as VISION_SCHEMA


SCHEMA = """
CREATE TABLE tasks (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
    schema_version INTEGER NOT NULL, default_speed REAL NOT NULL,
    repeat_mode TEXT NOT NULL, repeat_count INTEGER,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, category TEXT NOT NULL,
    revision INTEGER NOT NULL
);
CREATE TABLE task_steps (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    id TEXT NOT NULL, position INTEGER NOT NULL CHECK(position >= 0),
    name TEXT NOT NULL, type TEXT NOT NULL, pose_json TEXT NOT NULL,
    speed REAL NOT NULL, delay_ms INTEGER NOT NULL, description TEXT,
    PRIMARY KEY(task_id, id), UNIQUE(task_id, position)
);
CREATE TABLE executions (
    id TEXT PRIMARY KEY, task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    task_name TEXT NOT NULL, snapshot_json TEXT NOT NULL,
    mode TEXT NOT NULL CHECK(mode = 'simulation'), source TEXT NOT NULL,
    started_at TEXT NOT NULL, ended_at TEXT, requested_cycles INTEGER,
    completed_cycles INTEGER NOT NULL, completed_steps INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL, status TEXT NOT NULL,
    cancellation_reason TEXT, error TEXT
);
CREATE INDEX tasks_updated ON tasks(updated_at DESC, id);
CREATE INDEX tasks_name ON tasks(name COLLATE NOCASE, id);
CREATE INDEX executions_started ON executions(started_at DESC, id);
CREATE INDEX executions_task ON executions(task_id, started_at DESC);
CREATE INDEX executions_status ON executions(status, started_at DESC);
"""


class Database:
    def __init__(self, path: Path):
        self.path = path

    @contextmanager
    def connect(self, *, write: bool = False):
        connection = sqlite3.connect(self.path, timeout=5)
        try:
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA foreign_keys = ON")
            connection.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            with connection:
                yield connection
        finally:
            connection.close()

    def initialize(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect(write=True) as connection:
            version = connection.execute("PRAGMA user_version").fetchone()[0]
            if version == 0:
                for statement in SCHEMA.split(";"):
                    if statement.strip():
                        connection.execute(statement)
                connection.execute("PRAGMA user_version = 1")
            if version < 2:
                for statement in VISION_SCHEMA.split(";"):
                    if statement.strip():
                        connection.execute(statement)
                connection.execute("PRAGMA user_version = 2")
            elif version != 2:
                raise RuntimeError(f"Unsupported SQLite schema version {version}.")
