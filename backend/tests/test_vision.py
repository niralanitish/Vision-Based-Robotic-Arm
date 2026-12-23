from datetime import timedelta
from contextlib import closing
from io import BytesIO
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from time import monotonic, sleep
import unittest
from unittest.mock import MagicMock, patch

import cv2
import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from app.database import SCHEMA
from app.main import create_app
from app.vision.colour import estimate
from app.vision.config import Config, Options
from app.vision.observations import now, observation
from app.vision.tracker import Tracker


def wait_for(check, seconds=5):
    end = monotonic()+seconds
    while monotonic() < end:
        value = check()
        if value:
            return value
        sleep(.02)
    raise AssertionError("Vision worker did not reach the expected condition")


def fake_model():
    model = MagicMock()
    model.names = {39: "bottle"}
    result = MagicMock()
    result.names = model.names
    result.boxes.data.cpu().tolist.return_value = [[20, 10, 60, 50, .87, 39]]
    model.predict.return_value = [result]
    return model


class SampleCamera:
    def __init__(self, available=True):
        self.available = available
        self.released = False
        self.disconnect = False

    def isOpened(self):
        return self.available

    def read(self):
        sleep(.015)
        return not self.disconnect, np.zeros((80, 100, 3), dtype=np.uint8)

    def set(self, *_args):
        return True

    def release(self):
        self.released = True


class VisionTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(TemporaryDirectory()))
        self.path = self.directory / "arm.sqlite3"
        self.app = create_app(self.path)
        self.vision = self.app.state.vision
        self.vision.config.model = self.directory / "trusted-test.pt"
        self.client = self.enterContext(TestClient(self.app))
        self.headers = {"X-Vision-Action": "console"}

    def weights(self):
        self.vision.config.model.touch()

    def install_model(self):
        self.weights()
        self.vision.detector.model = fake_model()
        self.vision.detector.device = "cpu"

    def snapshot(self):
        return self.client.get("/api/vision/status").json()["camera"]

    @staticmethod
    def png():
        data = BytesIO()
        Image.new("RGB", (100, 80), "red").save(data, format="PNG")
        return data.getvalue()

    def test_configuration_and_missing_weights(self):
        with patch.dict("os.environ", {"VISION_FPS": "2", "VISION_DEFAULTS": '{"index":2}'}):
            config = Config.from_environment()
            self.assertEqual(config.defaults.index, 2)
            self.assertEqual(config.fps, 2)
        self.assertEqual(self.snapshot()["state"], "stopped")
        self.assertEqual(self.client.post("/api/vision/camera/start", json={}, headers=self.headers).status_code, 503)
        result = self.client.post("/api/vision/detect-image", content=self.png(), headers=self.headers)
        self.assertEqual(result.status_code, 503)
        self.assertIn("missing", result.json()["detail"])

    def test_image_coordinates_colour_and_roi(self):
        self.install_model()
        output = self.client.post("/api/vision/detect-image", content=self.png(), headers=self.headers)
        self.assertEqual(output.status_code, 200, output.text)
        frame = output.json()
        item = frame["detections"][0]
        self.assertEqual(item["box"], [20, 10, 60, 50])
        self.assertEqual(item["center"], [40, 30])
        self.assertEqual(item["normalized"], [.4, .375])
        self.assertEqual(item["colour"], "red")
        self.assertTrue(item["id"].startswith(frame["id"]))
        settings = {"roi": {"x": .6, "y": .1, "width": .3, "height": .7}}
        off = self.client.post("/api/vision/detect-image", content=self.png(),
                               headers={**self.headers, "X-Vision-Options": json.dumps(settings)})
        self.assertEqual(off.json()["detections"], [])
        self.assertEqual(self.client.get("/api/vision/detections").json()["frame"], None)

    def test_upload_guards_and_invalid_media(self):
        self.install_model()
        uploader = "/api/vision/detect-image"
        self.assertEqual(self.client.post(uploader, content=b"bad").status_code, 403)
        forbidden = self.client.post(uploader, content=self.png(), headers={**self.headers, "Origin": "https://outside.example"})
        self.assertEqual(forbidden.status_code, 403)
        self.assertEqual(self.client.post(uploader, content=b"bad", headers=self.headers).status_code, 422)
        self.vision.config.image_mb = 1
        big = self.client.post(uploader, content=b"x"*(1024**2+1), headers=self.headers)
        self.assertEqual(big.status_code, 413)
        oversized = BytesIO()
        Image.new("RGB", (6100, 1)).save(oversized, format="PNG")
        self.assertEqual(self.client.post(uploader, content=oversized.getvalue(), headers=self.headers).status_code, 422)
        self.assertEqual(self.client.post("/api/vision/analyze-video", content=b"bad", headers=self.headers).status_code, 422)

    def test_colour_unknown_and_mixed(self):
        sample = np.zeros((100, 100, 3), dtype=np.uint8)
        sample[:, :50] = (0, 0, 255)
        sample[:, 50:] = (255, 0, 0)
        self.assertEqual(estimate(sample, (0, 0, 100, 100), self.vision.config), "mixed")
        self.assertEqual(estimate(sample, (0, 0, 3, 3), self.vision.config), "unknown")

    def test_tracking_stability_and_expiration(self):
        tracker = Tracker(expiry=2)
        def box(x):
            return observation("test", 0, 39, "bottle", .8, [x, 0, x+20, 20], 100, 80)
        first, second = box(10), box(13)
        tracker.update([first])
        tracker.update([second])
        self.assertEqual(first.track_id, second.track_id)
        self.assertEqual(tracker.total, 1)
        for _ in range(3):
            tracker.update([])
        third = box(13)
        tracker.update([third])
        self.assertNotEqual(first.track_id, third.track_id)
        self.assertEqual(Tracker().total, 0)

    def test_camera_worker_frames_stop_and_history(self):
        self.install_model()
        camera = SampleCamera()
        with patch.object(self.vision.camera, "open", return_value=camera) as open_camera:
            start = self.client.post("/api/vision/camera/start", json={"history": True}, headers=self.headers)
            self.assertEqual(start.status_code, 202)
            self.assertEqual(self.client.post("/api/vision/camera/start", json={}, headers=self.headers).status_code, 409)
            state = wait_for(lambda: (state if (state := self.snapshot())["inference_fps"] else None))
            self.assertEqual(state["resolution"], [100, 80])
            self.assertEqual(state["frame"]["unique_tracks"], 1)
            current = self.client.get("/api/vision/detections").json()
            self.assertTrue(current["fresh"])
            preview = self.client.get("/api/vision/camera/frames/"+current["frame"]["id"])
            self.assertEqual(preview.headers["content-type"], "image/jpeg")
            self.assertTrue(preview.content.startswith(b"\xff\xd8"))
            stopped = self.client.post("/api/vision/camera/stop", headers=self.headers)
            self.assertEqual(stopped.json()["state"], "stopped")
            open_camera.assert_called_once()
        self.assertTrue(camera.released)
        self.assertIsNone(self.client.get("/api/vision/detections").json()["frame"])
        with TestClient(create_app(self.path)) as restarted:
            events = restarted.get("/api/vision/history").json()
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["track_id"], 1)
        self.assertEqual(events[0]["source"], "camera")
        self.assertGreater(events[0]["last_seen"], events[0]["first_seen"])

    def test_camera_releases_failed_or_disconnected_device(self):
        self.install_model()
        unavailable = SampleCamera(available=False)
        disconnected = SampleCamera()
        with patch.object(self.vision.camera, "open", side_effect=[unavailable, disconnected]):
            self.client.post("/api/vision/camera/start", json={}, headers=self.headers)
            wait_for(lambda: self.snapshot()["state"] == "error")
            self.assertTrue(unavailable.released)
            self.client.post("/api/vision/camera/start", json={}, headers=self.headers)
            wait_for(lambda: self.snapshot()["state"] == "running")
            disconnected.disconnect = True
            wait_for(lambda: self.snapshot()["state"] == "error")
            self.assertTrue(disconnected.released)

    def test_video_cancellation_and_cleanup(self):
        self.install_model()
        source = self.directory / "sample.avi"
        writer = cv2.VideoWriter(str(source), cv2.VideoWriter_fourcc(*"MJPG"), 10, (100, 80))
        self.assertTrue(writer.isOpened())
        for _ in range(75):
            writer.write(np.zeros((80, 100, 3), dtype=np.uint8))
        writer.release()
        original = self.vision.detector.model.predict.return_value

        def delayed(*args, **kwargs):
            sleep(.08)
            return original

        self.vision.detector.model.predict.side_effect = delayed
        from tempfile import NamedTemporaryFile
        with patch("app.api.vision.NamedTemporaryFile", side_effect=lambda **kwargs: NamedTemporaryFile(dir=self.directory, **kwargs)):
            result = self.client.post("/api/vision/analyze-video", content=source.read_bytes(), headers=self.headers)
            self.assertEqual(result.status_code, 202, result.text)
            job = result.json()["id"]
            wait_for(lambda: self.client.get("/api/vision/video").json()["frames"])
            cancel = self.client.post(f"/api/vision/video/{job}/cancel", headers=self.headers)
            self.assertEqual(cancel.status_code, 200)
            wait_for(lambda: self.client.get("/api/vision/video").json()["state"] == "cancelled")
            self.assertEqual(list(self.directory.glob("robot-vision-*")), [])
        self.assertEqual(self.snapshot()["state"], "stopped")

    def test_additive_migration_preserves_v1_rows(self):
        old = self.directory / "old.sqlite3"
        with closing(sqlite3.connect(old)) as connection, connection:
            connection.executescript(SCHEMA)
            connection.execute("PRAGMA user_version=1")
            connection.execute("INSERT INTO tasks VALUES ('original','Original','',1,50,'single',NULL,'a','a','demo',1)")
            connection.execute("""INSERT INTO executions VALUES
                ('run','original','Original','{}','simulation','test','a','b',1,1,1,1,'completed',NULL,NULL)""")
        app = create_app(old)
        with TestClient(app) as migrated:
            self.assertEqual(migrated.get("/api/vision/history").json(), [])
            with app.state.database.connect() as connection:
                self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 2)
                self.assertEqual(connection.execute("SELECT name FROM tasks").fetchone()[0], "Original")
                self.assertEqual(connection.execute("SELECT id FROM executions").fetchone()[0], "run")

    def test_gemini_receives_fresh_physical_metadata_and_cannot_move_from_vision(self):
        self.install_model()
        frame = self.vision.detector.predict(np.zeros((80, 100, 3), dtype=np.uint8), Options(), "camera", "test", now())
        camera = self.vision.camera
        camera.state = "running"
        camera.frames.append((frame, b"fixture"))
        with patch("app.api.ai.gemini.generate", return_value='{"actions":[{"type":"GET_VISION_OBSERVATIONS","parameters":{"query":"bottle"}}]}') as generate:
            body = {"provider": "gemini", "instruction": "How many bottles are visible?",
                    "context": {"conveyor": {"mode": "Stopped"}}}
            result = self.client.post("/api/ai/interpret", json=body)
            self.assertEqual(result.status_code, 200, result.text)
            self.assertFalse(result.json()["requiresConfirmation"])
            sent = json.loads(generate.call_args.args[1])
            self.assertEqual(sent["context"]["physicalCamera"], dict(state="running", fresh=True, labels=["bottle"]))
            frame.captured_at -= timedelta(seconds=60)
            self.assertIsNone(self.client.get("/api/vision/detections").json()["frame"])
            self.client.post("/api/ai/interpret", json=body)
            sent = json.loads(generate.call_args.args[1])
            self.assertFalse(sent["context"]["physicalCamera"]["fresh"])
            generate.return_value = '{"actions":[{"type":"HOME","parameters":{}}]}'
            self.assertEqual(self.client.post("/api/ai/interpret", json=body).status_code, 422)
            denied = self.client.post("/api/ai/interpret", json={**body, "instruction": "Pick the bottle"})
            self.assertEqual(denied.json()["actions"][0]["type"], "UNSUPPORTED_COMMAND")
