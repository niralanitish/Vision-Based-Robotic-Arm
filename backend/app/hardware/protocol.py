from enum import StrEnum
import json
from math import isfinite
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

VERSION = 1
MAX_FRAME = 1536
WATCHDOG_SECONDS = 2.5
BAUD = 115200
ROOT = Path(__file__).resolve().parents[3] / "robot_arm_reference"
CONSTRAINTS = json.loads((ROOT / "controller_constraints.json").read_text(encoding="utf-8"))
MODEL = json.loads((ROOT / "robot_model.json").read_text(encoding="utf-8"))
JOINTS = {name: tuple(spec["limits"]) for name, spec in CONSTRAINTS["joints"].items()}
SPEED = CONSTRAINTS["speed"]
HOME = {item["name"]: item["exported_angles_deg"][0] if item["name"] == "gripper" else item["exported_angle_deg"]
        for item in MODEL["actuators"]}
Identifier = Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]


class ProtocolError(ValueError):
    pass


class Command(StrEnum):
    HELLO = "HELLO"
    GET_STATUS = "GET_STATUS"
    ARM_OUTPUTS = "ARM_OUTPUTS"
    DISARM_OUTPUTS = "DISARM_OUTPUTS"
    MOVE_JOINT = "MOVE_JOINT"
    MOVE_POSE = "MOVE_POSE"
    SET_SPEED = "SET_SPEED"
    HOME = "HOME"
    OPEN_GRIPPER = "OPEN_GRIPPER"
    CLOSE_GRIPPER = "CLOSE_GRIPPER"
    CONVEYOR_START = "CONVEYOR_START"
    CONVEYOR_STOP = "CONVEYOR_STOP"
    CONVEYOR_SET_SPEED = "CONVEYOR_SET_SPEED"
    GET_SENSOR_STATUS = "GET_SENSOR_STATUS"
    HEARTBEAT = "HEARTBEAT"
    STOP_ALL = "STOP_ALL"


Status = Literal["acknowledged", "rejected", "accepted", "estimated_complete", "cancelled", "fault"]


class Message(BaseModel):
    model_config = ConfigDict(extra="forbid")
    v: Literal[1]
    id: Identifier
    session: Identifier
    seq: Annotated[int, Field(strict=True, ge=1, le=2**31-1)]


class Request(Message):
    cmd: Command
    params: dict


class Response(Message):
    status: Status
    detail: Annotated[str, Field(max_length=180)] = ""
    data: dict = Field(default_factory=dict)


def _reject_constant(_value):
    raise ProtocolError("Non-finite JSON value.")


def _strict_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ProtocolError("Duplicate JSON field.")
    return result


def decode(raw, schema):
    if not 2 <= len(raw) <= MAX_FRAME or not raw.endswith(b"\n") or b"\n" in raw[:-1]:
        raise ProtocolError("Invalid, oversized or unterminated frame.")
    try:
        body = json.loads(raw.decode("utf-8"), parse_constant=_reject_constant, object_pairs_hook=_strict_object)
        if not isinstance(body, dict) or type(body.get("v")) is not int or body["v"] != VERSION:
            raise ProtocolError("Unsupported protocol version.")
        return schema.model_validate(body)
    except (UnicodeError, json.JSONDecodeError, ValidationError, RecursionError) as exc:
        raise ProtocolError("Invalid protocol frame.") from exc


def encode(message):
    try:
        raw = (json.dumps(message.model_dump(mode="json"), allow_nan=False, separators=(",", ":")) + "\n").encode("utf-8")
    except (TypeError, ValueError) as exc:
        raise ProtocolError("Frame cannot be encoded.") from exc
    if len(raw) > MAX_FRAME:
        raise ProtocolError("Frame exceeds protocol limit.")
    return raw


def bounded(value, limits):
    return type(value) in (int, float) and limits[0] <= value <= limits[1] and isfinite(value)


def validate_params(command, params):
    fields = {
        Command.ARM_OUTPUTS: {"confirm"},
        Command.MOVE_JOINT: {"joint", "angle"},
        Command.MOVE_POSE: set(JOINTS),
        Command.SET_SPEED: {"speed"},
        Command.CONVEYOR_SET_SPEED: {"duty"},
    }.get(command, set())
    if set(params) != fields:
        raise ProtocolError("Invalid command parameter fields.")
    if command == Command.ARM_OUTPUTS and params["confirm"] is not True:
        raise ProtocolError("Explicit arming confirmation is required.")
    if command == Command.MOVE_JOINT:
        joint = params["joint"]
        if not isinstance(joint, str) or joint not in JOINTS or not bounded(params["angle"], JOINTS[joint]):
            raise ProtocolError("Joint target outside logical limits.")
    if command == Command.MOVE_POSE and any(not bounded(params[joint], limits) for joint, limits in JOINTS.items()):
        raise ProtocolError("Pose outside logical limits.")
    if command == Command.SET_SPEED and not bounded(params["speed"], (SPEED["min"], SPEED["max"])):
        raise ProtocolError("Movement speed outside logical limits.")
    if command == Command.CONVEYOR_SET_SPEED and not bounded(params["duty"], (0, 100)):
        raise ProtocolError("Conveyor duty must be in 0–100 percent.")
