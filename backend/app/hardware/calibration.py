from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, model_validator

from .protocol import JOINTS


class ActuatorCalibration(BaseModel):
    model_config = ConfigDict(extra="forbid")
    physical_min: FiniteFloat | None = Field(None, ge=0, le=360)
    physical_max: FiniteFloat | None = Field(None, ge=0, le=360)
    direction: Literal[-1, 1] | None = None
    zero_offset: FiniteFloat | None = Field(None, ge=-360, le=360)
    pulse_min_us: int | None = Field(None, gt=0, lt=20000, strict=True)
    pulse_max_us: int | None = Field(None, gt=0, lt=20000, strict=True)
    verified_at: datetime | None = None

    @model_validator(mode="after")
    def ordered_ranges(self):
        for low, high in ((self.physical_min, self.physical_max), (self.pulse_min_us, self.pulse_max_us)):
            if low is not None and high is not None and low >= high:
                raise ValueError("Calibration minimum must be less than maximum.")
        return self


class DraftCalibration(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Literal[1] = 1
    actuators: dict[str, ActuatorCalibration]

    @model_validator(mode="after")
    def verify_draft(self):
        if self.actuators.keys() != JOINTS.keys():
            raise ValueError("Draft must include exactly the five configured actuators.")
        for key, actuator in self.actuators.items():
            if actuator.verified_at is not None:
                raise ValueError("Physical verification cannot be set during Phase 12.1.")
            mapping = (actuator.physical_min, actuator.physical_max, actuator.direction, actuator.zero_offset)
            if all(value is not None for value in mapping):
                low, high, direction, zero = mapping
                if not all(low <= zero + direction * angle <= high for angle in JOINTS[key]):
                    raise ValueError(f"{key} maps outside its draft physical limits.")
        return self

    @classmethod
    def empty(cls):
        return cls(actuators={joint: ActuatorCalibration() for joint in JOINTS})
