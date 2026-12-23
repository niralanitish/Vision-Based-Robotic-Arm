import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import create_app


class HealthTests(unittest.TestCase):
    def setUp(self) -> None:
        with patch.dict(os.environ):
            os.environ.pop("FRONTEND_ORIGINS", None)
            self.client = TestClient(create_app())
        self.addCleanup(self.client.close)

    def test_health_returns_expected_json(self) -> None:
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})

    def test_local_frontend_can_read_health(self) -> None:
        for port in (5173, 4173):
            for host in ("localhost", "127.0.0.1"):
                with self.subTest(host=host, port=port):
                    origin = f"http://{host}:{port}"
                    response = self.client.get("/api/health", headers={"Origin": origin})
                    self.assertEqual(response.headers["access-control-allow-origin"], origin)

    def test_other_origins_are_excluded(self) -> None:
        response = self.client.get("/api/health", headers={"Origin": "http://example.test"})
        self.assertNotIn("access-control-allow-origin", response.headers)

    def test_frontend_origins_can_be_configured(self) -> None:
        origin = "http://127.0.0.1:5273"
        with patch.dict(os.environ, {"FRONTEND_ORIGINS": f" {origin} , "}):
            with TestClient(create_app()) as client:
                response = client.get("/api/health", headers={"Origin": origin})
        self.assertEqual(response.headers["access-control-allow-origin"], origin)
