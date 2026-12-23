import os
import re
from dataclasses import dataclass, field

import httpx
from fastapi import HTTPException
from google import genai
from google.genai import errors, types

DEFAULT_MODEL = "gemini-3.5-flash-lite"
MAX_RESPONSE_BYTES = 16384


@dataclass(frozen=True)
class GeminiSettings:
    key: str = field(repr=False)
    model: str
    timeout: float


def settings():
    key = os.getenv("GEMINI_API_KEY", "").strip()
    if key in {"", "your-gemini-api-key"}:
        key = ""
    model = os.getenv("GEMINI_MODEL", DEFAULT_MODEL).strip()
    try:
        timeout = float(os.getenv("GEMINI_TIMEOUT_SECONDS", "25"))
        if not 1 <= timeout <= 90 or not re.fullmatch(r"gemini-[a-z0-9.-]+", model):
            raise ValueError()
    except ValueError:
        raise HTTPException(503, "Gemini model or timeout configuration is invalid.") from None
    return GeminiSettings(key, model, timeout)


def status():
    try:
        config = settings()
    except HTTPException as exc:
        return dict(configured=False, available=False, connected=None, model=None, detail=exc.detail)
    ready = bool(config.key)
    return dict(configured=ready, available=ready, connected=None, model=config.model,
                detail="Configured. Connectivity is checked on interpretation." if ready else "Set GEMINI_API_KEY in the backend environment.")


def generate(system, content, schema):
    config = settings()
    if not config.key:
        raise HTTPException(503, "Gemini is unconfigured. Set GEMINI_API_KEY or select another provider.")
    try:
        with genai.Client(api_key=config.key, vertexai=False, http_options=types.HttpOptions(
            timeout=int(config.timeout * 1000), retry_options=types.HttpRetryOptions(attempts=1),
        )) as client:
            reply = client.models.generate_content(
                model=config.model, contents=content,
                config=types.GenerateContentConfig(
                    system_instruction=system, response_mime_type="application/json",
                    response_json_schema=schema, max_output_tokens=1200, temperature=0,
                ),
            )
            raw = reply.text
    except (TimeoutError, httpx.TimeoutException):
        raise HTTPException(504, "Gemini interpretation timed out.") from None
    except errors.APIError as exc:
        code = exc.code
        diagnostic = str(exc.message).lower()
        if code in (401, 403) or "api_key_invalid" in diagnostic or "api key not valid" in diagnostic:
            raise HTTPException(502, "Gemini rejected the backend credentials or model access.") from None
        if code == 429:
            message = "Gemini quota exceeded." if "quota" in diagnostic else "Gemini rate limit reached."
            raise HTTPException(429, message + " Wait before retrying or select Deterministic mode.") from None
        if code in (408, 504):
            raise HTTPException(504, "Gemini interpretation timed out.") from None
        if code == 404:
            raise HTTPException(503, "The selected Gemini model is unavailable to this project.") from None
        raise HTTPException(502, "Gemini rejected the interpretation request.") from None
    except (httpx.RequestError, OSError):
        raise HTTPException(503, "Gemini could not be reached. Check the backend's internet connection.") from None
    except (TypeError, ValueError, AttributeError):
        raise HTTPException(502, "Gemini returned an unreadable response.") from None
    if not isinstance(raw, str) or not raw.strip() or len(raw.encode("utf-8")) > MAX_RESPONSE_BYTES:
        raise HTTPException(502, "Gemini returned empty or oversized structured output.")
    return raw
