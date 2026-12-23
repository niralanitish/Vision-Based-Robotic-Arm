import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import create_app


class AutonomousCommandsTests(TestCase):
    def setUp(self):
        folder = Path(self.enterContext(TemporaryDirectory()))
        self.client = self.enterContext(TestClient(create_app(folder / "autonomous.sqlite3")))

    def interpret(self, instruction, actions):
        with patch("app.api.ai.gemini.generate", return_value=json.dumps({"actions": actions})):
            return self.client.post("/api/ai/interpret", json={"provider": "gemini", "instruction": instruction})

    def test_confirmed_bounded_commands_and_read_only_status(self):
        action = {"type": "START_AUTONOMOUS", "parameters": {"mode": "colour", "cycles": 3}}
        proposal = self.interpret("Sort virtual objects by colour. Process three objects.", [action])
        self.assertEqual(proposal.status_code, 200, proposal.text)
        self.assertTrue(proposal.json()["requiresConfirmation"])
        response = self.interpret("Show the current sorting status", [{"type": "GET_AUTONOMOUS_STATUS", "parameters": {}}])
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["requiresConfirmation"])

    def test_rejects_unrestricted_runs_camera_movement_and_invalid_destination(self):
        action = {"type": "START_AUTONOMOUS", "parameters": {"mode": "transfer", "cycles": 1, "destination": "A"}}
        self.assertEqual(self.interpret("Sort virtual objects continuously", [action]).status_code, 422)
        self.assertEqual(self.interpret("Start sorting from webcam images", [action]).status_code, 422)
        action["parameters"]["cycles"] = 21
        self.assertEqual(self.interpret("Start sorting", [action]).status_code, 422)
        action["parameters"].update(cycles=1, destination="storage")
        self.assertEqual(self.interpret("Transfer the next object", [action]).status_code, 422)
        response = self.interpret("Pick a bottle detected by my camera", [action])
        self.assertEqual(response.json()["actions"][0]["type"], "UNSUPPORTED_COMMAND")
