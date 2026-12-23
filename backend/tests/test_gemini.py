import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient
from google.genai import errors

from app.api import ai
from app.main import create_app


class GeminiTests(unittest.TestCase):
    def setUp(self):
        self.addCleanup(patch.stopall)
        patch.dict(os.environ, {"GEMINI_API_KEY": "fake-test-key", "GEMINI_MODEL": "gemini-3.5-flash-lite",
                                "GEMINI_TIMEOUT_SECONDS": "7", "AI_DEFAULT_PROVIDER": "gemini"}).start()
        self.sdk = patch("app.gemini.genai.Client").start()
        self.generate = self.sdk.return_value.__enter__.return_value.models.generate_content
        self.client = TestClient(create_app())
        self.addCleanup(self.client.close)

    def send(self, action="HOME", parameters=None):
        self.generate.return_value = SimpleNamespace(text=json.dumps({
            "actions": [{"type": action, "parameters": parameters or {}}]
        }))
        return self.client.post("/api/ai/interpret", json={
            "provider": "gemini", "instruction": "Return home",
            "context": {"private": "never-forward", "conveyor": {"mode": "Stopped", "private": "never-forward"}},
        })

    def test_configured_status_does_not_make_provider_requests(self):
        with patch("app.api.ai.ollama_status", return_value={"available": False}):
            response = self.client.get("/api/ai/providers")
        self.assertEqual(response.json()["preferred"], "gemini")
        self.assertTrue(response.json()["gemini"]["configured"])
        self.assertIsNone(response.json()["gemini"]["connected"])
        self.assertNotIn("fake-test-key", response.text)
        self.sdk.assert_not_called()

    def test_missing_key(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "your-gemini-api-key"}):
            response = self.send()
        self.assertEqual(response.status_code, 503)
        self.sdk.assert_not_called()

    def test_success_uses_schema_and_minimal_context(self):
        response = self.send()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["actions"][0]["source"], "gemini")
        self.assertTrue(response.json()["requiresConfirmation"])
        self.assertNotIn("fake-test-key", response.text)
        config = self.sdk.call_args.kwargs["http_options"]
        self.assertEqual(config.timeout, 7000)
        self.assertEqual(config.retry_options.attempts, 1)
        args = self.generate.call_args.kwargs
        self.assertIn("actions", args["config"].response_json_schema["properties"])
        self.assertNotIn("never-forward", args["contents"])
        self.assertNotIn("fake-test-key", args["contents"])

    def test_malformed_and_unsafe_outputs(self):
        self.generate.return_value = SimpleNamespace(text="not json")
        self.assertEqual(self.client.post("/api/ai/interpret", json={"provider": "gemini", "instruction": "Home"}).status_code, 422)
        self.assertEqual(self.send("RUN_CODE").status_code, 422)
        self.assertEqual(self.send("MOVE_JOINT", {"joint": "base", "angle": 999}).status_code, 422)

    def test_provider_failures_are_sanitized(self):
        for error, status, message in (
            (TimeoutError(), 504, "timed out"),
            (errors.ClientError(403, {"error": {"message": "fake-test-key"}}), 502, "credentials"),
            (errors.ClientError(429, {"error": {"message": "fake-test-key quota"}}), 429, "quota"),
            (errors.ClientError(429, {"error": {"message": "fake-test-key rate limit"}}), 429, "rate limit"),
        ):
            with self.subTest(status=status, message=message):
                self.generate.side_effect = error
                result = self.send()
                self.assertEqual(result.status_code, status, result.text)
                self.assertIn(message, result.text)
                self.assertNotIn("fake-test-key", result.text)

    def test_concurrent_gemini_request_is_rejected_without_a_second_call(self):
        with ai.gemini_request:
            self.assertEqual(self.send().status_code, 429)
        self.sdk.assert_not_called()
