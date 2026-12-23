from typing import Annotated, Literal

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from ..hardware.calibration import DraftCalibration
from ..hardware.controller import HardwareError
from ..hardware.protocol import JOINTS, Command
from ..hardware.transport import serial_ports

router = APIRouter(prefix="/api/hardware", tags=["hardware preparation"])
Operator = Annotated[str, Header(alias="X-Hardware-Action")]
Owner = Annotated[str | None, Header(alias="X-Hardware-Owner")]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Connect(Input):
    mode: Literal["emulator", "physical"]
    delay_ms: int = Field(0, ge=0, le=1000, strict=True)


class Issue(Input):
    cmd: Command
    params: dict = Field(default_factory=dict)


class Fixture(Input):
    scenario: Literal["empty", "object", "metal", "timeout"]


class Fault(Input):
    kind: Literal["disconnect", "timeout", "malformed", "fault"]


def permitted(request, action):
    origin = request.headers.get("origin")
    if action != "console" or (origin and origin not in request.app.state.frontend_origins):
        raise HTTPException(403, "Use the configured hardware console origin.")
    return request.app.state.hardware


def invoke(operation, *args):
    try:
        return operation(*args)
    except HardwareError as exc:
        raise HTTPException(exc.status, str(exc)) from None


@router.get("/status")
def status(request: Request):
    return request.app.state.hardware.snapshot()


@router.get("/ports")
def ports():
    try:
        return {"ports": serial_ports(), "connection_enabled": False}
    except (ImportError, OSError):
        raise HTTPException(503, "Serial port discovery is unavailable on this host.") from None


@router.get("/calibration")
def calibration(request: Request):
    return {"logical_limits": JOINTS, "draft": request.app.state.hardware.draft, "verification": "unverified"}


@router.put("/calibration")
def save_calibration(request: Request, draft: DraftCalibration, action: Operator = ""):
    controller = permitted(request, action)
    with controller.lock:
        controller.draft = draft
    return calibration(request)


@router.post("/connect")
def connect(request: Request, body: Connect, action: Operator = ""):
    return invoke(permitted(request, action).connect, body.mode, body.delay_ms)


@router.post("/renew", status_code=204)
def renew(request: Request, action: Operator = "", owner: Owner = None):
    invoke(permitted(request, action).renew, owner)


@router.post("/disconnect")
def disconnect(request: Request, action: Operator = "", owner: Owner = None):
    return invoke(permitted(request, action).disconnect, owner)


@router.post("/stop")
def stop(request: Request, action: Operator = ""):
    return invoke(permitted(request, action).stop)


@router.post("/commands")
def command(request: Request, body: Issue, action: Operator = "", owner: Owner = None):
    return invoke(permitted(request, action).command, owner, body.cmd, body.params)


@router.post("/emulator/fixture")
def fixture(request: Request, body: Fixture, action: Operator = "", owner: Owner = None):
    return invoke(permitted(request, action).set_fixture, owner, body.scenario)


@router.post("/emulator/fault", status_code=204)
def fault(request: Request, body: Fault, action: Operator = "", owner: Owner = None):
    invoke(permitted(request, action).inject, owner, body.kind)
