from collections import OrderedDict
from dataclasses import dataclass
from hashlib import sha256
from threading import Lock
from time import monotonic
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field

from .detector import VisionError
from .observations import now
from .service import decode_image


class Pattern(BaseModel):
    model_config = ConfigDict(extra="forbid")
    columns: int = Field(9, ge=3, le=15)
    rows: int = Field(6, ge=3, le=15)
    square_mm: float = Field(25, ge=1, le=100)


class Session(Pattern):
    camera: str = Field(min_length=1, max_length=100)
    samples: list[str] = Field(min_length=6, max_length=16)


@dataclass
class Corners:
    stamp: float
    resolution: tuple[int, int]
    pattern: tuple[int, int]
    digest: str
    points: object


class IntrinsicsCalibration:
    def __init__(self):
        self.jobs = Lock()
        self.samples: OrderedDict[str, Corners] = OrderedDict()

    def accept(self, contents: bytes, pattern: Pattern):
        import cv2

        frame = decode_image(contents, 8000000)
        height, width = frame.shape[:2]
        if min(width, height) < 160:
            raise VisionError("Calibration image resolution is too low.")
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        shape = (pattern.columns, pattern.rows)
        scale = min(1, 1600 / max(width, height))
        small = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else gray
        found, corners = cv2.findChessboardCornersSB(small, shape, cv2.CALIB_CB_NORMALIZE_IMAGE)
        if not found:
            raise VisionError("Checkerboard not found. Check the inner corner counts, lighting, and focus.")
        if scale < 1:
            corners *= [width / small.shape[1], height / small.shape[0]]
            cv2.cornerSubPix(gray, corners, (7, 7), (-1, -1),
                             (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_MAX_ITER, 30, .01))
        points = corners.reshape(-1, 2)
        coverage = float(cv2.contourArea(cv2.convexHull(points))) / (width * height)
        if coverage < .025:
            raise VisionError("The checkerboard covers too little of the frame.")
        key = uuid4().hex
        self.samples[key] = Corners(monotonic(), (width, height), shape, sha256(contents).hexdigest(), corners)
        while len(self.samples) > 24:
            self.samples.popitem(last=False)
        return dict(id=key, resolution=(width, height), corners=len(points), coverage=coverage)

    def solve(self, request: Session):
        import cv2
        import numpy as np

        samples = [self.samples.get(key) for key in request.samples]
        if any(sample is None or monotonic()-sample.stamp > 1800 for sample in samples):
            raise VisionError("A checkerboard sample is missing or expired. Upload the affected images again.")
        if len({sample.digest for sample in samples}) != len(samples):
            raise VisionError("Use distinct views of the checkerboard.")
        first = samples[0]
        shape = (request.columns, request.rows)
        if any(sample.pattern != shape or sample.resolution != first.resolution for sample in samples):
            raise VisionError("All images must use the same resolution and checkerboard pattern.")
        size = np.asarray(first.resolution)
        points = [sample.points for sample in samples]
        centers = np.array([corners.reshape(-1, 2).mean(axis=0) / size for corners in points])
        if float(np.max(np.ptp(centers, axis=0))) < .12:
            raise VisionError("Vary checkerboard position, tilt, and distance across the selected images.")
        world = np.zeros((shape[0]*shape[1], 3), np.float32)
        world[:, :2] = np.mgrid[0:shape[0], 0:shape[1]].T.reshape(-1, 2) * request.square_mm
        worlds = [world] * len(points)
        try:
            rms, matrix, distortion, rotations, translations = cv2.calibrateCamera(worlds, points, first.resolution, None, None)
            errors = []
            for measured, rotation, translation in zip(points, rotations, translations):
                projected, _ = cv2.projectPoints(world, rotation, translation, matrix, distortion)
                errors.append(float(np.sqrt(np.mean(np.sum((measured-projected)**2, axis=-1)))))
        except cv2.error:
            raise VisionError("OpenCV could not estimate stable intrinsics from the supplied views.") from None
        focal = np.diag(matrix)[:2]
        finite = np.isfinite(matrix).all() and np.isfinite(distortion).all() and np.isfinite([rms, *errors]).all()
        if not finite:
            raise VisionError("OpenCV produced non-finite calibration values.")
        normals = [cv2.Rodrigues(rotation)[0][:, 2] for rotation in rotations]
        tilt_span = max(np.linalg.norm(np.cross(a, b)) for a in normals for b in normals)
        valid = bool(rms <= 1.2 and max(errors) <= 2.5 and tilt_span >= .15 and
                     min(focal) >= .2*min(size) and max(focal) <= 5*max(size) and
                     0 <= matrix[0, 2] < size[0] and 0 <= matrix[1, 2] < size[1])
        return dict(version=1, id=uuid4().hex, kind="physical-intrinsics", source="uploaded-checkerboard",
                    reference="checkerboard", method="opencv-pinhole", createdAt=now(), valid=valid, extrinsics=None,
                    camera=request.camera.strip(), resolution=first.resolution, columns=request.columns, rows=request.rows,
                    squareMm=request.square_mm, matrix=matrix.tolist(), distortion=distortion.ravel().tolist(),
                    rmsPx=float(rms), viewErrorsPx=errors)
