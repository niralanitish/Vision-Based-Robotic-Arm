from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, model_validator
import os


class ROI(BaseModel):
    x: float = Field(ge=0, lt=1)
    y: float = Field(ge=0, lt=1)
    width: float = Field(gt=0, le=1)
    height: float = Field(gt=0, le=1)

    @model_validator(mode="after")
    def within_frame(self):
        if self.x + self.width > 1.000001 or self.y + self.height > 1.000001:
            raise ValueError("ROI must fit within the image")
        return self

    def contains(self, x, y):
        return self.x <= x <= self.x + self.width and self.y <= y <= self.y + self.height


class Options(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confidence: float = Field(0.35, ge=0.05, le=0.95)
    iou: float = Field(0.45, ge=0.05, le=0.95)
    size: int = Field(416, ge=256, le=960, multiple_of=32)
    tracking: bool = True
    colour: bool = True
    history: bool = False
    roi: ROI | None = None


class CameraOptions(Options):
    index: int = Field(0, ge=0, le=15)


class Config(BaseModel):
    model: Path = Path(__file__).resolve().parents[2] / "models" / "yolo11n.pt"
    device: str = Field("cpu", pattern=r"^(cpu|auto|cuda(:[0-9]{1,2})?)$")
    width: int = Field(640, ge=160, le=1920)
    height: int = Field(480, ge=120, le=1080)
    fps: float = Field(4, ge=0.5, le=15)
    video_fps: float = Field(2, ge=0.5, le=10)
    image_mb: int = Field(8, ge=1, le=32)
    video_mb: int = Field(60, ge=1, le=200)
    video_seconds: int = Field(60, ge=1, le=120)
    max_pixels: int = Field(12000000, ge=1000000, le=16000000)
    history_events: int = Field(300, ge=10, le=1000)
    stale_seconds: float = Field(5, ge=1, le=30)
    min_colour_pixels: int = Field(35, ge=10, le=1000)
    colour_share: float = Field(0.55, ge=0.4, le=0.95)
    saturation_min: int = Field(65, ge=0, le=255)
    dark_max: int = Field(45, ge=0, le=255)
    light_min: int = Field(175, ge=0, le=255)
    defaults: CameraOptions = Field(default_factory=CameraOptions)

    @classmethod
    def from_environment(cls):
        import json
        settings = {name: os.environ[f"VISION_{name.upper()}"] for name in cls.model_fields
                    if name != "defaults" and f"VISION_{name.upper()}" in os.environ}
        if "VISION_DEFAULTS" in os.environ:
            settings["defaults"] = json.loads(os.environ["VISION_DEFAULTS"])
        return cls.model_validate(settings)
