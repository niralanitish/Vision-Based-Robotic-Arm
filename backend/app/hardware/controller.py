from collections import deque
from threading import Event, RLock, Thread
from time import monotonic
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, ValidationError, model_validator

from .calibration import DraftCalibration
from .emulator import Emulator
from .protocol import JOINTS, VERSION, Command, Identifier, ProtocolError, Request, Response, decode, encode, validate_params
from .transport import Transport, VirtualTransport

OWNER_LEASE_SECONDS = 20
HEARTBEAT_INTERVAL = .65
COMMAND_TIMEOUT = .45


class HardwareError(RuntimeError):
    def __init__(self, detail, status=409):
        super().__init__(detail)
        self.status = status


class TelemetryModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ConveyorTelemetry(TelemetryModel):
    enabled: bool
    duty_pct: FiniteFloat = Field(ge=0, le=100)
    measured_mm_s: None


class SensorTelemetry(TelemetryModel):
    source: Literal["emulator"]
    valid: bool
    distance_mm: FiniteFloat | None
    present: bool | None
    inductive: bool | None
    observed_ms: int


class MotionTelemetry(TelemetryModel):
    id: Identifier
    status: Literal["accepted", "estimated_complete", "cancelled"]


class EmulatorStatus(TelemetryModel):
    device: Literal["virtual_esp32"]
    firmware: str = Field(max_length=40)
    armed: bool
    physical_outputs: Literal[False]
    calibration: str
    commanded: dict[str, FiniteFloat]
    estimated: dict[str, FiniteFloat]
    feedback: None
    speed: FiniteFloat
    conveyor: ConveyorTelemetry
    sensors: SensorTelemetry
    motion: MotionTelemetry | None
    fault: str | None

    @model_validator(mode="after")
    def complete_axes(self):
        for positions in (self.commanded, self.estimated):
            if positions.keys() != JOINTS.keys() or any(
                not low <= positions[joint] <= high for joint, (low, high) in JOINTS.items()
            ):
                raise ValueError("Invalid emulator actuator telemetry.")
        return self


class HardwareController:
    """Single backend authority. Physical execution remains deliberately disabled."""

    def __init__(self, clock=monotonic):
        self.clock = clock
        self.lock = RLock()
        self.transport: Transport | None = None
        self.session = None
        self.owner = None
        self.owner_at = 0
        self.seq = 0
        self.telemetry = None
        self.state = "disconnected"
        self.fault = None
        self.logs = deque(maxlen=40)
        self.draft = DraftCalibration.empty()
        self.closed = Event()
        self.worker = None

    def _log(self, command, state, detail=""):
        self.logs.appendleft(dict(at_ms=round(self.clock()*1000), cmd=command, state=state, detail=detail))

    def snapshot(self):
        with self.lock:
            return dict(simulation="independent", connection=self.state, physical="disabled", calibration="unverified",
                        protocol=VERSION, mode="emulator" if self.transport else None, fault=self.fault,
                        telemetry=self.telemetry, logs=list(self.logs))

    def _exchange(self, command, params=None):
        if not self.transport or not self.session:
            raise HardwareError("Connect the emulator first.")
        self.seq += 1
        request = Request(v=VERSION, id=uuid4().hex, session=self.session, seq=self.seq,
                          cmd=command, params=params or {})
        transport = self.transport
        try:
            reply = decode(transport.exchange(encode(request), COMMAND_TIMEOUT), Response)
            if (reply.session, reply.id, reply.seq) != (request.session, request.id, request.seq):
                raise ProtocolError("Response correlation failed.")
            telemetry = EmulatorStatus.model_validate(reply.data)
        except (OSError, TimeoutError, ProtocolError, ValidationError) as exc:
            reason = ("Command timeout." if isinstance(exc, TimeoutError) else
                      "Transport disconnected." if isinstance(exc, OSError) else "Invalid protocol response.")
            self._drop("fault", reason)
            self._log(command.value, "fault", reason)
            raise HardwareError(reason, 503) from None
        self.telemetry = telemetry.model_dump()
        if telemetry.fault:
            self.state = "fault"
            self.fault = telemetry.fault
        if command != Command.HEARTBEAT or reply.status != "acknowledged":
            self._log(command.value, reply.status, reply.detail)
        return reply

    def connect(self, mode, delay_ms):
        if mode != "emulator":
            raise HardwareError("Physical device connection is disabled for Phase 12.1.", 403)
        with self.lock:
            if self.transport:
                raise HardwareError("Disconnect the current emulator first.")
            self.transport = VirtualTransport(delay_ms, Emulator(self.clock))
            self.session, self.owner = uuid4().hex, uuid4().hex
            self.owner_at = self.clock()
            self.seq = 0
            self.fault = None
            self.state = "connecting"
            answer = self._exchange(Command.HELLO)
            if answer.status != "acknowledged" or answer.data["armed"]:
                self._drop("fault", "Emulator handshake failed.")
                raise HardwareError("Invalid emulator handshake.", 503)
            self.state = "connected"
            return {"owner": self.owner, "hardware": self.snapshot()}

    def _verify_owner(self, token):
        if not self.owner or not token or self.owner != token:
            raise HardwareError("This client does not own the emulator session.", 403)
        if self.clock() - self.owner_at > OWNER_LEASE_SECONDS:
            self._stop_and_drop("Operator lease expired.")
            raise HardwareError("Operator lease expired. Reconnect explicitly.", 409)
        self.owner_at = self.clock()

    def renew(self, token):
        with self.lock:
            self._verify_owner(token)

    def command(self, token, command, params):
        if command in {Command.HELLO, Command.HEARTBEAT}:
            raise HardwareError("The backend owns the session lifecycle.", 422)
        try:
            validate_params(command, params)
        except ProtocolError as exc:
            raise HardwareError(str(exc), 422) from None
        with self.lock:
            self._verify_owner(token)
            reply = self._exchange(command, params)
            return {"id": reply.id, "status": reply.status, "detail": reply.detail, "hardware": self.snapshot()}

    def stop(self):
        # Software stop is available to any permitted console origin, regardless of ownership.
        with self.lock:
            if self.transport:
                self._exchange(Command.STOP_ALL)
            return self.snapshot()

    def _drop(self, state, reason=None):
        if self.transport:
            self.transport.close()
        self.transport = self.session = self.owner = self.telemetry = None
        self.state, self.fault = state, reason

    def _stop_and_drop(self, reason=None):
        try:
            if self.transport:
                self._exchange(Command.STOP_ALL)
        except HardwareError:
            return
        self._drop("disconnected", reason)
        self._log("DISCONNECT", "disconnected", reason or "")

    def disconnect(self, token):
        with self.lock:
            self._verify_owner(token)
            self._stop_and_drop()
            return self.snapshot()

    def inject(self, token, fault):
        with self.lock:
            self._verify_owner(token)
            if not isinstance(self.transport, VirtualTransport):
                raise HardwareError("An emulator session is required.")
            self.transport.inject = fault

    def set_fixture(self, token, fixture):
        with self.lock:
            self._verify_owner(token)
            if not isinstance(self.transport, VirtualTransport):
                raise HardwareError("An emulator session is required.")
            self.transport.emulator.set_fixture(fixture)
            self._exchange(Command.GET_SENSOR_STATUS)
            return self.snapshot()

    def supervision_tick(self):
        with self.lock:
            if not self.transport:
                return
            if self.clock() - self.owner_at > OWNER_LEASE_SECONDS:
                self._stop_and_drop("Operator lease expired.")
            else:
                try:
                    self._exchange(Command.HEARTBEAT)
                except HardwareError:
                    pass

    def start(self):
        if self.worker:
            return
        self.closed.clear()

        def loop():
            while not self.closed.wait(HEARTBEAT_INTERVAL):
                self.supervision_tick()

        self.worker = Thread(target=loop, name="hardware-heartbeat", daemon=True)
        self.worker.start()

    def close(self):
        self.closed.set()
        if self.worker:
            self.worker.join()
            self.worker = None
        with self.lock:
            self._stop_and_drop()
