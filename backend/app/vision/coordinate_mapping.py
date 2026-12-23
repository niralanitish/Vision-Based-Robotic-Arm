"""Plane intersection for future verified camera-to-robot calibration.

Phase 10 does not create a robot extrinsics profile or call this utility on YOLO observations.
"""
from math import isfinite
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class CameraIdentity(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    source: Literal["physical-camera"]
    identifier: str = Field(min_length=1, max_length=100)
    mounting_revision: str = Field(min_length=1, max_length=100)
    resolution: tuple[int, int]


class RobotPlaneProfile(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    version: Literal[1] = 1
    source: Literal["physical-camera"]
    calibration_id: str
    camera: CameraIdentity
    reference: Literal["robot-base"]
    verified_extrinsics: bool
    camera_matrix: tuple[tuple[float, float, float], tuple[float, float, float], tuple[float, float, float]]
    distortion: tuple[float, float, float, float, float]
    camera_to_robot_rotation: tuple[tuple[float, float, float], tuple[float, float, float], tuple[float, float, float]]
    camera_origin_mm: tuple[float, float, float]
    plane_height_mm: float
    reprojection_rms_px: float = Field(ge=0, allow_inf_nan=False)


def map_pixel_to_plane(profile: RobotPlaneProfile, camera: CameraIdentity, pixel: tuple[float, float]):
    import cv2
    import numpy as np

    if not profile.verified_extrinsics or profile.camera != camera:
        raise ValueError("Verified extrinsics and a matching camera, mount revision and resolution are required.")
    width, height = camera.resolution
    if width <= 0 or height <= 0 or len(pixel) != 2 or not all(isfinite(value) for value in pixel) or not (
        0 <= pixel[0] < width and 0 <= pixel[1] < height
    ):
        raise ValueError("Pixel is outside the calibrated image.")
    intrinsics = np.asarray(profile.camera_matrix, dtype=float)
    distortion = np.asarray(profile.distortion, dtype=float)
    rotation = np.asarray(profile.camera_to_robot_rotation, dtype=float)
    origin = np.asarray(profile.camera_origin_mm, dtype=float)
    if not all(np.isfinite(values).all() for values in (intrinsics, distortion, rotation, origin)) or not isfinite(profile.plane_height_mm):
        raise ValueError("Non-finite calibration values.")
    if intrinsics[0, 0] <= 0 or intrinsics[1, 1] <= 0 or not np.allclose(intrinsics[2], [0, 0, 1]) or not (
        np.allclose(rotation.T @ rotation, np.eye(3), atol=1e-5) and abs(np.linalg.det(rotation) - 1) < 1e-5
    ):
        raise ValueError("Invalid pinhole parameters or camera rotation.")
    undistorted = cv2.undistortPoints(np.array([[pixel]], dtype=float), intrinsics, distortion)[0, 0]
    ray = rotation @ np.array([*undistorted, 1.0])
    if abs(ray[2]) < 1e-8:
        raise ValueError("Camera ray is parallel to the calibrated plane.")
    distance = (profile.plane_height_mm - origin[2]) / ray[2]
    if not isfinite(distance) or distance <= 0:
        raise ValueError("Calibrated plane is behind the camera.")
    point = origin + distance * ray
    return dict(calibration_id=profile.calibration_id, point_mm=tuple(point.tolist()),
                plane_z_mm=profile.plane_height_mm, object_depth=None,
                reprojection_rms_px=profile.reprojection_rms_px, source="physical-calibrated")
