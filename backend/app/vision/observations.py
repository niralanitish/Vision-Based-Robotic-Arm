from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel


def now():
    return datetime.now(timezone.utc)


class WorkspaceMapping(BaseModel):
    calibration_id: str
    point_mm: tuple[float, float, float]
    plane_z_mm: float
    rms_mm: float
    source: Literal["synthetic", "physical-calibrated"]


class Detection(BaseModel):
    id: str
    class_id: int
    label: str
    confidence: float
    box: tuple[float, float, float, float]
    width: float
    height: float
    center: tuple[float, float]
    normalized: tuple[float, float]
    colour: str | None = None
    track_id: int | None = None
    workspace_mapping: WorkspaceMapping | None = None


class Frame(BaseModel):
    id: str
    session_id: str
    source: Literal["camera", "image", "video"]
    width: int
    height: int
    captured_at: datetime
    inferred_at: datetime
    latency_ms: float
    media_time_seconds: float | None = None
    detections: list[Detection]
    unique_tracks: int = 0


def observation(frame_id, index, class_id, label, confidence, xyxy, width, height):
    x1, y1, x2, y2 = (max(0.0, min(float(axis), float(bound)))
                      for axis, bound in zip(xyxy, (width, height, width, height)))
    if x2 <= x1 or y2 <= y1:
        return None
    x, y = (x1 + x2) / 2, (y1 + y2) / 2
    return Detection(id=f"{frame_id}:{index}", class_id=class_id, label=label, confidence=confidence,
                     box=(x1, y1, x2, y2), width=x2-x1, height=y2-y1, center=(x, y),
                     normalized=(x/width, y/height))
