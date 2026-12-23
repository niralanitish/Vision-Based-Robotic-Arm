from dataclasses import dataclass
from time import monotonic
import sys

from .protocol import (Command, HOME, JOINTS, MAX_FRAME, SPEED, VERSION, WATCHDOG_SECONDS,
                       ProtocolError, Request, Response, decode, encode, validate_params)

FIRMWARE = "12.1.0"
READS = {Command.HELLO, Command.GET_STATUS, Command.HEARTBEAT, Command.GET_SENSOR_STATUS}
MOTIONS = {Command.MOVE_JOINT, Command.MOVE_POSE, Command.HOME, Command.OPEN_GRIPPER, Command.CLOSE_GRIPPER}


@dataclass
class Motion:
    id: str
    status: str


class Emulator:
    def __init__(self, clock=monotonic):
        self.clock = clock
        self.session = None
        self.last_seq = 0
        self.cached = None
        self.updated = self.last_heartbeat = clock()
        self.armed = False
        self.position = dict(HOME)
        self.target = dict(HOME)
        self.speed = SPEED["default"]
        self.conveyor = False
        self.duty = 0
        self.motion = None
        self.fault = None
        self.fixture = "empty"
        self.sensor_at = 0

    def stop(self, fault=None):
        self.armed = False
        self.conveyor = False
        self.target = self.position.copy()
        if self.motion and self.motion.status == "accepted":
            self.motion.status = "cancelled"
        self.fault = fault

    def tick(self):
        now = self.clock()
        interval = max(0, min(now, self.last_heartbeat + WATCHDOG_SECONDS) - self.updated)
        self.updated = now
        if self.armed and self.motion and self.motion.status == "accepted":
            budget = interval * self.speed
            for joint, goal in self.target.items():
                current = self.position[joint]
                self.position[joint] = max(current-budget, min(current+budget, goal))
            if self.position == self.target:
                self.motion.status = "estimated_complete"
        if self.session and now - self.last_heartbeat > WATCHDOG_SECONDS and self.fault is None:
            self.stop("heartbeat_timeout")

    def snapshot(self):
        return dict(device="virtual_esp32", firmware=FIRMWARE, armed=self.armed, physical_outputs=False,
                    calibration="virtual fixture", commanded=self.target.copy(), estimated=self.position.copy(),
                    feedback=None, speed=self.speed, conveyor=dict(enabled=self.conveyor, duty_pct=self.duty, measured_mm_s=None),
                    sensors=dict(source="emulator", valid=self.fixture != "timeout",
                                 distance_mm={"empty": 300, "object": 90, "metal": 90}.get(self.fixture),
                                 present=None if self.fixture == "timeout" else self.fixture in {"object", "metal"},
                                 inductive=None if self.fixture == "timeout" else self.fixture == "metal",
                                 observed_ms=self.sensor_at),
                    motion=vars(self.motion).copy() if self.motion else None, fault=self.fault)

    def response(self, request, status, detail=""):
        return Response(v=VERSION, id=request.id, session=request.session, seq=request.seq, status=status,
                        detail=detail, data=self.snapshot())

    def exchange(self, frame):
        request = decode(frame, Request)
        # A retry gets its original reply; the clock and watchdog still advance.
        self.tick()
        if self.session is not None and request.session != self.session:
            return encode(self.response(request, "rejected", "Session mismatch; reconnect explicitly."))
        if self.cached and request == self.cached[0]:
            return self.cached[1]
        if request.seq <= self.last_seq:
            return encode(self.response(request, "rejected", "Sequence already used."))
        try:
            validate_params(request.cmd, request.params)
            reply = self.dispatch(request)
        except ProtocolError as exc:
            reply = self.response(request, "rejected", str(exc))
        if self.session:
            self.last_seq = request.seq
            self.cached = (request, encode(reply))
        return encode(reply)

    def dispatch(self, request):
        cmd, p = request.cmd, request.params
        if cmd == Command.HELLO:
            if self.session is not None:
                raise ProtocolError("Session has already completed the handshake.")
            self.session = request.session
            self.last_heartbeat = self.clock()
        elif self.session is None:
            raise ProtocolError("HELLO is required.")
        elif cmd == Command.HEARTBEAT:
            self.last_heartbeat = self.clock()
        elif cmd in {Command.STOP_ALL, Command.DISARM_OUTPUTS}:
            self.stop(self.fault)
            return self.response(request, "cancelled", "Motion and conveyor stopped; explicit re-arming required.")
        elif cmd == Command.CONVEYOR_STOP:
            self.conveyor = False
        elif cmd == Command.ARM_OUTPUTS:
            if self.fault or self.clock()-self.last_heartbeat > WATCHDOG_SECONDS:
                raise ProtocolError("Reconnect after the reported fault.")
            self.armed = True
        elif cmd not in READS:
            if not self.armed or self.fault:
                raise ProtocolError("Device is unarmed or faulted.")
            if cmd == Command.SET_SPEED:
                self.speed = p["speed"]
            elif cmd == Command.CONVEYOR_SET_SPEED:
                self.duty = p["duty"]
                if self.duty == 0:
                    self.conveyor = False
            elif cmd == Command.CONVEYOR_START:
                if self.duty == 0:
                    raise ProtocolError("Set a nonzero virtual conveyor duty first.")
                self.conveyor = True
            elif cmd in MOTIONS:
                if self.motion and self.motion.status == "accepted":
                    raise ProtocolError("Wait for the current motion or stop it.")
                self.target = dict(self.position)
                if cmd == Command.MOVE_JOINT:
                    self.target[p["joint"]] = p["angle"]
                elif cmd == Command.MOVE_POSE:
                    self.target = dict(p)
                elif cmd == Command.HOME:
                    self.target = dict(HOME)
                else:
                    self.target["gripper"] = JOINTS["gripper"][cmd == Command.OPEN_GRIPPER]
                self.motion = Motion(request.id, "estimated_complete" if self.position == self.target else "accepted")
                return self.response(request, self.motion.status)
        status = "fault" if self.fault else "acknowledged"
        return self.response(request, status)

    def set_fixture(self, fixture):
        self.fixture = fixture
        self.sensor_at = round(self.clock()*1000)


def main():
    """Optional standalone NDJSON emulator on standard input/output."""
    emulator = Emulator()
    while line := sys.stdin.buffer.readline(MAX_FRAME + 1):
        if not line.endswith(b"\n"):
            while line and not line.endswith(b"\n"):
                line = sys.stdin.buffer.readline(MAX_FRAME + 1)
            continue
        try:
            sys.stdout.buffer.write(emulator.exchange(line))
            sys.stdout.buffer.flush()
        except ProtocolError:
            sys.stderr.write("Rejected invalid frame.\n")


if __name__ == "__main__":
    main()
