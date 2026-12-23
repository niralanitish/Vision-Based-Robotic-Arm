from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from uuid import uuid4

from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.hardware.calibration import DraftCalibration
from app.hardware.controller import HardwareController, HardwareError
from app.hardware.emulator import Emulator
from app.hardware.protocol import HOME, JOINTS, MAX_FRAME, Command, ProtocolError, Request, Response, decode, encode
from app.main import create_app


class Clock:
    now = 0.0

    def __call__(self):
        return self.now


class WireTests(TestCase):
    def setUp(self):
        self.clock = Clock()
        self.device = Emulator(self.clock)
        self.session = uuid4().hex
        self.sequence = 0

    def frame(self, cmd, **params):
        self.sequence += 1
        return Request(v=1, id=uuid4().hex, session=self.session, seq=self.sequence, cmd=cmd, params=params)

    def issue(self, cmd, **params):
        return decode(self.device.exchange(encode(self.frame(cmd, **params))), Response)

    def test_roundtrip_and_bounded_invalid_frames(self):
        message = self.frame(Command.GET_STATUS)
        raw = encode(message)
        self.assertEqual(decode(raw, Request), message)
        self.assertEqual(self.issue(Command.GET_STATUS).status, "rejected")
        for invalid in (raw[:-1], b"{broken}\n", b"{}\n{}\n", raw.replace(b'"v":1', b'"v":2'),
                        raw.replace(b'"v":1', b'"v":true'), raw.replace(b'"v":1', b'"v":1,"v":1'),
                        b"a" * MAX_FRAME + b"\n"):
            with self.assertRaises(ProtocolError):
                decode(invalid, Request)

    def test_handshake_requires_explicit_arming_and_bounds_targets(self):
        hello = self.issue(Command.HELLO)
        self.assertEqual(hello.status, "acknowledged")
        self.assertEqual(hello.data["device"], "virtual_esp32")
        self.assertEqual(hello.data["estimated"], HOME)
        self.assertFalse(hello.data["armed"])
        self.assertIsNone(hello.data["feedback"])
        self.assertEqual(self.issue(Command.MOVE_JOINT, joint="base", angle=20).status, "rejected")
        self.assertEqual(self.issue(Command.ARM_OUTPUTS, confirm=False).status, "rejected")
        self.assertEqual(self.issue(Command.ARM_OUTPUTS, confirm=True).status, "acknowledged")
        self.assertEqual(self.issue(Command.MOVE_JOINT, joint="base", angle=1000).status, "rejected")
        self.assertEqual(self.issue(Command.MOVE_JOINT, joint="base", angle=True).status, "rejected")
        self.assertEqual(self.issue(Command.MOVE_POSE, base=1).status, "rejected")
        move = self.issue(Command.MOVE_POSE, **{**HOME, "base": 20})
        self.assertEqual(move.status, "accepted")
        self.clock.now = 1
        state = self.issue(Command.GET_STATUS).data
        self.assertEqual(state["estimated"]["base"], 20)
        self.assertEqual(state["motion"]["status"], "estimated_complete")

    def test_duplicate_frames_have_no_side_effect_and_old_sequences_are_rejected(self):
        self.issue(Command.HELLO)
        self.issue(Command.ARM_OUTPUTS, confirm=True)
        sent = encode(self.frame(Command.MOVE_JOINT, joint="base", angle=30))
        reply = self.device.exchange(sent)
        self.assertEqual(self.device.exchange(sent), reply)
        self.clock.now = 1
        self.issue(Command.HEARTBEAT)
        self.assertEqual(decode(self.device.exchange(sent), Response).status, "rejected")
        self.assertEqual(self.issue(Command.GET_STATUS).data["estimated"]["base"], 30)

    def test_heartbeat_timeout_cancels_motion_and_stops_conveyor(self):
        self.issue(Command.HELLO)
        self.issue(Command.ARM_OUTPUTS, confirm=True)
        self.issue(Command.SET_SPEED, speed=10)
        self.issue(Command.CONVEYOR_SET_SPEED, duty=40)
        self.issue(Command.CONVEYOR_START)
        self.issue(Command.MOVE_JOINT, joint="base", angle=80)
        self.clock.now = 2
        self.assertEqual(self.issue(Command.HEARTBEAT).status, "acknowledged")
        self.clock.now = 5
        fault = self.issue(Command.GET_STATUS)
        self.assertEqual(fault.status, "fault")
        self.assertEqual(fault.data["motion"]["status"], "cancelled")
        self.assertFalse(fault.data["conveyor"]["enabled"])
        self.assertFalse(fault.data["armed"])
        self.assertEqual(self.issue(Command.ARM_OUTPUTS, confirm=True).status, "rejected")

    def test_sensor_and_conveyor_fixtures_have_no_physical_measurements(self):
        self.issue(Command.HELLO)
        self.issue(Command.ARM_OUTPUTS, confirm=True)
        self.assertEqual(self.issue(Command.CONVEYOR_START).status, "rejected")
        self.assertEqual(self.issue(Command.CONVEYOR_SET_SPEED, duty=30).status, "acknowledged")
        self.assertTrue(self.issue(Command.CONVEYOR_START).data["conveyor"]["enabled"])
        self.device.set_fixture("metal")
        sensors = self.issue(Command.GET_SENSOR_STATUS).data["sensors"]
        self.assertTrue(sensors["inductive"])
        self.assertTrue(sensors["present"])
        self.assertEqual(sensors["source"], "emulator")
        self.device.set_fixture("timeout")
        self.assertIsNone(self.issue(Command.GET_SENSOR_STATUS).data["sensors"]["distance_mm"])
        stopped = self.issue(Command.STOP_ALL)
        self.assertEqual(stopped.status, "cancelled")
        self.assertFalse(stopped.data["conveyor"]["enabled"])
        self.assertIsNone(stopped.data["conveyor"]["measured_mm_s"])


class ControllerTests(TestCase):
    def test_disconnect_reconnect_and_owner_lease(self):
        clock = Clock()
        controller = HardwareController(clock)
        original = controller.connect("emulator", 0)
        owner = original["owner"]
        self.assertEqual(original["hardware"]["simulation"], "independent")
        with self.assertRaises(HardwareError):
            controller.connect("emulator", 0)
        with self.assertRaises(HardwareError):
            controller.command("foreign", Command.ARM_OUTPUTS, {"confirm": True})
        self.assertEqual(controller.command(owner, Command.ARM_OUTPUTS, {"confirm": True})["status"], "acknowledged")
        clock.now = 21
        controller.supervision_tick()
        self.assertEqual(controller.snapshot()["connection"], "disconnected")
        self.assertIsNone(controller.snapshot()["telemetry"])
        reconnect = controller.connect("emulator", 0)
        self.assertNotEqual(reconnect["owner"], owner)
        self.assertFalse(reconnect["hardware"]["telemetry"]["armed"])
        self.assertIsNone(reconnect["hardware"]["telemetry"]["motion"])
        controller.disconnect(reconnect["owner"])

    def test_transport_failures_never_leave_a_connected_session(self):
        for kind, expected in (("malformed", "Invalid protocol response."), ("disconnect", "Transport disconnected."),
                               ("timeout", "Command timeout.")):
            with self.subTest(kind=kind):
                controller = HardwareController()
                owner = controller.connect("emulator", 0)["owner"]
                controller.inject(owner, kind)
                controller.supervision_tick()
                status = controller.snapshot()
                self.assertEqual(status["connection"], "fault")
                self.assertEqual(status["fault"], expected)
                self.assertIsNone(status["telemetry"])

    def test_physical_path_locked_and_unverified_calibration_validation(self):
        with self.assertRaises(HardwareError) as reason:
            HardwareController().connect("physical", 0)
        self.assertEqual(reason.exception.status, 403)
        initial = DraftCalibration.empty()
        self.assertTrue(all(p.pulse_min_us is None for p in initial.actuators.values()))
        self.assertEqual(initial.actuators.keys(), JOINTS.keys())
        for changes in ({"pulse_min_us": 2000, "pulse_max_us": 1000}, {"verified_at": "2026-01-01T00:00:00Z"},
                        {"physical_min": 0, "physical_max": 10, "direction": 1, "zero_offset": 0}):
            payload = deepcopy(initial.model_dump())
            payload["actuators"]["base"].update(changes)
            with self.assertRaises(ValidationError):
                DraftCalibration.model_validate(payload)

    def test_stop_available_in_other_console_and_cancels_motion(self):
        controller = HardwareController(Clock())
        owner = controller.connect("emulator", 0)["owner"]
        controller.command(owner, Command.ARM_OUTPUTS, {"confirm": True})
        controller.command(owner, Command.MOVE_JOINT, {"joint": "base", "angle": 80})
        stopped = controller.stop()
        self.assertEqual(stopped["telemetry"]["motion"]["status"], "cancelled")
        self.assertFalse(stopped["telemetry"]["armed"])
        self.assertEqual(controller.command(owner, Command.MOVE_JOINT, {"joint": "base", "angle": 10})["status"], "rejected")


class HardwareApiTests(TestCase):
    def test_api_requires_operator_origin_and_exposes_emulator_only(self):
        headers = {"X-Hardware-Action": "console"}
        with TemporaryDirectory() as tmp, TestClient(create_app(Path(tmp) / "isolated.sqlite3")) as client:
            path = "/api/hardware"
            self.assertEqual(client.get(path + "/status").json()["physical"], "disabled")
            self.assertEqual(client.post(path + "/connect", headers=headers, json={"mode": "physical"}).status_code, 403)
            evil = {**headers, "Origin": "https://outside.example"}
            self.assertEqual(client.post(path + "/connect", headers=evil, json={"mode": "emulator"}).status_code, 403)
            response = client.post(path + "/connect", headers=headers, json={"mode": "emulator", "delay_ms": 10})
            self.assertEqual(response.status_code, 200, response.text)
            owner = {**headers, "X-Hardware-Owner": response.json()["owner"]}
            arm = {"cmd": "ARM_OUTPUTS", "params": {"confirm": True}}
            self.assertEqual(client.post(path + "/commands", headers=headers, json=arm).status_code, 403)
            self.assertEqual(client.post(path + "/commands", headers=owner, json=arm).json()["status"], "acknowledged")
            self.assertEqual(client.post(path + "/renew", headers=owner).status_code, 204)
            self.assertEqual(client.post(path + "/stop", headers=headers).json()["telemetry"]["armed"], False)
            self.assertEqual(client.post(path + "/disconnect", headers=owner).json()["connection"], "disconnected")
            self.assertEqual(client.get("/api/health").status_code, 200)
