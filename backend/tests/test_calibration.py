from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from unittest import TestCase
from unittest.mock import patch

import cv2
import numpy as np
from fastapi.testclient import TestClient

from app.main import create_app
from app.vision.calibration import Corners, IntrinsicsCalibration, Session
from app.vision.coordinate_mapping import CameraIdentity, RobotPlaneProfile, map_pixel_to_plane
from app.vision.detector import VisionError


class CalibrationTests(TestCase):
    def setUp(self):
        folder = Path(self.enterContext(TemporaryDirectory()))
        self.client = self.enterContext(TestClient(create_app(folder / "arm.sqlite3")))
        self.headers = {"X-Vision-Action": "console"}

    def test_calibration_does_not_open_camera_and_rejects_invalid_or_missing_uploads(self):
        path = "/api/calibration/checkerboard"
        with patch("app.vision.camera.Camera.open") as open_camera:
            self.assertEqual(self.client.post(path, content=b"bad").status_code, 403)
            self.assertEqual(self.client.post(path, content=b"bad", headers=self.headers).status_code, 422)
            result = self.client.post("/api/calibration/intrinsics", headers=self.headers,
                                      json={"camera": "Bench camera", "samples": ["missing"]*6})
            self.assertEqual(result.status_code, 422)
            self.assertIn("missing or expired", result.json()["detail"])
            board = (np.indices((7, 10)).sum(axis=0) % 2).astype(np.uint8) * 255
            canvas = np.full((540, 720), 230, dtype=np.uint8)
            canvas[60:480, 60:660] = np.repeat(np.repeat(board, 60, axis=0), 60, axis=1)
            encoded = cv2.imencode(".png", canvas)[1].tobytes()
            recognized = self.client.post(path, content=encoded, headers=self.headers)
            self.assertEqual(recognized.status_code, 200, recognized.text)
            self.assertEqual(recognized.json()["corners"], 54)
            open_camera.assert_not_called()

    def test_checkerboard_intrinsics_from_independent_projected_fixture(self):
        core = IntrinsicsCalibration()
        matrix = np.array([[720., 0, 399.], [0, 735., 299.], [0, 0, 1.]])
        distortion = np.array([.05, -.03, .0005, -.0003, .01])
        shape = (9, 6)
        world = np.zeros((54, 3), np.float32)
        world[:, :2] = np.mgrid[0:9, 0:6].T.reshape(-1, 2) * 25
        for i, (rotation, translation) in enumerate((
            ((.35, .14, -.2), (-135., -90., 610.)), ((-.28, .27, .28), (20., -95., 680.)),
            ((.12, -.33, -.1), (-165., 0., 590.)), ((-.37, -.09, .1), (-80., -15., 585.)),
            ((.22, .36, .22), (-18., -112., 600.)), ((-.37, .18, -.20), (-105., 30., 710.)),
            ((.19, -.37, .23), (-140., -40., 690.)), ((-.35, -.33, .13), (-160., -120., 605.)),
        )):
            points, _ = cv2.projectPoints(world, np.array(rotation), np.array(translation), matrix, distortion)
            core.samples[str(i)] = Corners(monotonic(), (800, 600), shape, str(i), points)
        profile = core.solve(Session(camera="Synthetic unit test only", samples=list(core.samples)))
        self.assertTrue(profile["valid"])
        self.assertIsNone(profile["extrinsics"])
        np.testing.assert_allclose(profile["matrix"], matrix, atol=.2)
        self.assertLess(profile["rmsPx"], .001)
        with self.assertRaisesRegex(VisionError, "distinct"):
            core.solve(Session(camera="Test", samples=["0"]*6))

    def test_future_physical_ray_projection_corrects_distortion_and_requires_verified_identity(self):
        camera = CameraIdentity(source="physical-camera", identifier="fixture", mounting_revision="fixture",
                                resolution=(800, 600))
        intrinsics = np.array([[720., 0, 399.], [0, 735., 299.], [0, 0, 1.]])
        distortion = np.array([.1, -.03, 0., 0., .01])
        # Camera looks downward. A point 50 mm right and 20 mm ahead has camera coordinates (50, -20, 170).
        pixel, _ = cv2.projectPoints(np.array([[50., -20., 170.]]), np.zeros(3), np.zeros(3), intrinsics, distortion)
        profile = RobotPlaneProfile(source="physical-camera", calibration_id="test only", camera=camera,
                                    reference="robot-base", verified_extrinsics=True, camera_matrix=intrinsics.tolist(),
                                    distortion=distortion.tolist(), camera_to_robot_rotation=((1, 0, 0), (0, -1, 0), (0, 0, -1)),
                                    camera_origin_mm=(0, 0, 200), plane_height_mm=30, reprojection_rms_px=.2)
        at = tuple(pixel[0, 0])
        result = map_pixel_to_plane(profile, camera, at)
        np.testing.assert_allclose(result["point_mm"], [50, 20, 30], atol=1e-4)
        self.assertIsNone(result["object_depth"])
        with self.assertRaisesRegex(ValueError, "matching"):
            map_pixel_to_plane(profile, camera.model_copy(update={"resolution": (640, 480)}), at)
        with self.assertRaisesRegex(ValueError, "Verified"):
            map_pixel_to_plane(profile.model_copy(update={"verified_extrinsics": False}), camera, at)

    def test_mock_gemini_can_propose_explicit_coordinates_but_not_camera_motion_or_invented_values(self):
        url = "/api/ai/interpret"
        action = '{"actions":[{"type":"MOVE_CARTESIAN","parameters":{"x":0,"y":-141,"z":41}}]}'
        with patch("app.api.ai.gemini.generate", return_value=action):
            body = dict(provider="gemini", instruction="Move the simulated TCP to X 0, Y −141, Z 41.")
            result = self.client.post(url, json=body)
            self.assertEqual(result.status_code, 200, result.text)
            self.assertTrue(result.json()["requiresConfirmation"])
            self.assertEqual(result.json()["actions"][0]["parameters"]["y"], -141)
            for instruction in ("Move towards the bottle.", "Move to X 20, Y -141, Z 41.",
                                "Move to camera detection at X 0, Y -141, Z 41."):
                with self.subTest(instruction=instruction):
                    self.assertEqual(self.client.post(url, json={**body, "instruction": instruction}).status_code, 422)
            refused = self.client.post(url, json={**body, "instruction": "Pick the bottle detected by my webcam."})
            self.assertEqual(refused.json()["actions"][0]["type"], "UNSUPPORTED_COMMAND")
        with patch("app.api.ai.gemini.generate", return_value=action.replace('"z":41', '"z":100000')):
            self.assertEqual(self.client.post(url, json=body).status_code, 422)
