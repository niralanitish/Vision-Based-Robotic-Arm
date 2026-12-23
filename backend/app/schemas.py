from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_serializer, field_validator, model_validator

CONSTRAINTS = json.loads((Path(__file__).resolve().parents[2] / "robot_arm_reference" / "controller_constraints.json").read_text(encoding="utf-8"))
LIMITS = CONSTRAINTS["taskLimits"]
STEP_TYPES = CONSTRAINTS["stepTypes"]
Identifier = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100, pattern=r"^[^/\\?#]+$")]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=LIMITS["name"])]
Description = Annotated[str, StringConstraints(strip_whitespace=True, max_length=LIMITS["description"])]
Speed = Annotated[float, Field(ge=CONSTRAINTS["speed"]["min"], le=CONSTRAINTS["speed"]["max"], allow_inf_nan=False)]
StepType = Literal[*STEP_TYPES]
ExecutionStatus = Literal["running", "completed", "stopped", "cancelled", "failed"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Repeat(StrictModel):
    mode: Literal["single", "fixed", "continuous"]
    count: Annotated[int, Field(ge=1, le=LIMITS["repeat"])] | None = None

    @model_validator(mode="after")
    def count_matches_mode(self):
        if (self.mode == "fixed") != (self.count is not None):
            raise ValueError("A repeat count is required only for fixed mode.")
        return self


class Step(StrictModel):
    id: Identifier
    name: Name
    type: StepType
    pose: dict[str, Annotated[float, Field(allow_inf_nan=False)]]
    speed: Speed
    delayMs: Annotated[int, Field(ge=0, le=LIMITS["delayMs"])]
    description: Description | None = None

    @field_validator("pose")
    @classmethod
    def within_limits(cls, pose):
        joints = CONSTRAINTS["joints"]
        if pose.keys() != joints.keys():
            raise ValueError("A step must include all five configured joint positions.")
        for joint, value in pose.items():
            low, high = joints[joint]["limits"]
            if not low <= value <= high:
                raise ValueError(f"{joints[joint]['label']} must be between {low} and {high} degrees.")
        return pose


def timestamp(value):
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            raise ValueError()
        return parsed.astimezone(timezone.utc)
    except (ValueError, OverflowError) as error:
        raise ValueError("Use an ISO timestamp with a time zone.") from error


class Task(StrictModel):
    schemaVersion: Literal[1]
    id: Identifier
    name: Name
    description: Description
    category: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ""
    createdAt: Annotated[str, Field(max_length=40)]
    updatedAt: Annotated[str, Field(max_length=40)]
    steps: Annotated[list[Step], Field(min_length=1, max_length=LIMITS["steps"])]
    defaultSpeed: Speed
    repeat: Repeat

    @field_validator("createdAt", "updatedAt")
    @classmethod
    def normalize_time(cls, value):
        return timestamp(value).isoformat(timespec="milliseconds").replace("+00:00", "Z")

    @model_validator(mode="after")
    def unique_steps(self):
        if len({step.id for step in self.steps}) != len(self.steps):
            raise ValueError("Step IDs must be unique within a task.")
        if len(self.model_dump_json(exclude_none=True).encode("utf-8")) > LIMITS["fileBytes"]:
            raise ValueError("Task exceeds the 256 KB size limit.")
        return self


class TaskRecord(StrictModel):
    task: Task
    revision: int
    lastExecutionStatus: ExecutionStatus | None = None


class ImportResult(StrictModel):
    status: Literal["created", "skipped"]
    record: TaskRecord


class TaskPage(StrictModel):
    items: list[TaskRecord]
    total: int


class Execution(StrictModel):
    id: Identifier
    taskId: Identifier | None = None
    taskName: Name
    snapshot: Task
    mode: Literal["simulation"]
    source: Literal["Task Library", "Teach & Repeat", "AI Control"]
    startedAt: Annotated[str, Field(max_length=40)]
    endedAt: Annotated[str, Field(max_length=40)] | None = None
    requestedCycles: Annotated[int, Field(ge=1, le=LIMITS["repeat"])] | None = None
    completedCycles: Annotated[int, Field(ge=0, le=2_147_483_647)]
    completedSteps: Annotated[int, Field(ge=0, le=2_147_483_647)]
    durationMs: Annotated[int, Field(ge=0, le=9_007_199_254_740_991)]
    status: ExecutionStatus
    cancellationReason: Description | None = None
    error: Description | None = None

    @field_validator("startedAt", "endedAt")
    @classmethod
    def normalize_time(cls, value):
        return Task.normalize_time(value) if value is not None else None

    @model_validator(mode="after")
    def consistent(self):
        repeat = self.snapshot.repeat
        expected = 1 if repeat.mode == "single" else repeat.count
        if self.taskName != self.snapshot.name or self.requestedCycles != expected:
            raise ValueError("Execution metadata must match the task snapshot.")
        if self.taskId is not None and self.taskId != self.snapshot.id:
            raise ValueError("Execution task ID must match the snapshot ID.")
        if self.completedCycles != self.completedSteps // len(self.snapshot.steps):
            raise ValueError("Completed cycle count must agree with completed steps.")
        if expected is not None and self.completedSteps > expected * len(self.snapshot.steps):
            raise ValueError("Completed steps exceed the requested task.")
        if self.status == "completed" and (expected is None or self.completedCycles != expected):
            raise ValueError("Completed execution must finish every requested cycle.")
        if (self.status == "running") != (self.endedAt is None) or self.endedAt is not None and self.endedAt < self.startedAt:
            raise ValueError("Execution end time does not match its lifecycle.")
        if self.status == "running" and (self.completedSteps or self.completedCycles or self.durationMs):
            raise ValueError("A start record must have zero counts and duration.")
        return self


class ExecutionPage(StrictModel):
    items: list[Execution]
    total: int


class SimulationSummary(StrictModel):
    savedTasks: int
    completedExecutions: int
    completedCycles: int
    latestStatus: ExecutionStatus | None
