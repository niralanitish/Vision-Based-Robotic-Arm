from collections import Counter
from io import BytesIO
import sqlite3
from threading import Event, Lock, Thread
from uuid import uuid4

from .camera import Camera
from .config import Config
from .detector import Detector, VisionError
from .history import History
from .observations import now
from .tracker import Tracker


def decode_image(raw, max_pixels):
    from PIL import Image, ImageOps, UnidentifiedImageError
    import cv2
    import numpy as np

    try:
        with Image.open(BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as file:
            if file.width * file.height > max_pixels or max(file.size) > 6000:
                raise VisionError("Decoded image dimensions exceed the limit.")
            if getattr(file, "n_frames", 1) != 1:
                raise VisionError("Upload a single JPEG, PNG or WebP image.")
            return cv2.cvtColor(np.asarray(ImageOps.exif_transpose(file).convert("RGB")), cv2.COLOR_RGB2BGR)
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise VisionError("Unsupported or corrupted image. Use JPEG, PNG or WebP.") from None


class Vision:
    def __init__(self, database, config=None):
        self.database = database
        self.config = config or Config.from_environment()
        self.detector = Detector(self.config)
        self.camera = Camera(self)
        self.lock = Lock()
        self.upload_slot = Lock()
        self.video = None
        self.video_preview = None
        self.video_thread = None
        self.cancel_video = Event()

    def history(self, session, source, options):
        return History(self.database, session, source, self.detector.path.name, options.history,
                       self.config.history_events)

    def detect_image(self, raw, options):
        image = decode_image(raw, self.config.max_pixels)
        session = uuid4().hex
        frame = self.detector.predict(image, options, "image", session, now())
        self.history(session, "image", options).observe(frame)
        return frame

    def start_video(self, path, options):
        with self.lock:
            if self.video_thread and self.video_thread.is_alive():
                raise VisionError("A video job is already active.")
            session = uuid4().hex
            self.video = dict(id=session, state="queued", progress=0, frames=0, counts={}, detail=None,
                              frame=None, roi=options.roi, tracking=options.tracking)
            self.video_preview = None
            self.cancel_video.clear()
            self.video_thread = Thread(target=self.process_video, args=(path, options, session), daemon=True)
            self.video_thread.start()
            return session

    def process_video(self, path, options, session):
        from math import isfinite

        capture = None
        history = self.history(session, "video", options)
        tracker = Tracker() if options.tracking else None
        counts = Counter()
        error = None
        try:
            import cv2

            capture = cv2.VideoCapture(str(path))
            fps, total = capture.get(cv2.CAP_PROP_FPS), capture.get(cv2.CAP_PROP_FRAME_COUNT)
            width, height = capture.get(cv2.CAP_PROP_FRAME_WIDTH), capture.get(cv2.CAP_PROP_FRAME_HEIGHT)
            if not capture.isOpened() or not all(isfinite(v) and v > 0 for v in (fps, total, width, height)):
                raise VisionError("Unsupported video or missing duration information.")
            if total/fps > self.config.video_seconds or width*height > min(2200000, self.config.max_pixels) or fps > 120:
                raise VisionError("Video duration, frame size or frame rate exceeds the processing limit.")
            stride = max(1, round(fps/self.config.video_fps))
            with self.lock:
                self.video["state"] = "processing"
            for index in range(int(total)):
                if self.cancel_video.is_set():
                    break
                if not capture.grab():
                    if index < int(total)-1:
                        raise VisionError("Video ended before its advertised duration.")
                    break
                if index % stride:
                    continue
                ok, image = capture.retrieve()
                if not ok or image.shape[0]*image.shape[1] > min(2200000, self.config.max_pixels):
                    raise VisionError("Invalid or oversized decoded video frame.")
                previous = tracker.total if tracker else 0
                frame = self.detector.predict(image, options, "video", session, now(), tracker)
                frame.media_time_seconds = index / fps
                history.observe(frame)
                for item in frame.detections:
                    if not tracker or item.track_id > previous:
                        counts[item.label] += 1
                jpeg = self.detector.jpeg(image)
                with self.lock:
                    self.video.update(frame=frame, progress=(index+1)/total, counts=dict(counts),
                                      frames=self.video["frames"]+1)
                    self.video_preview = (frame.id, jpeg)
                if self.camera.snapshot()["state"] in {"starting", "running"}:
                    self.cancel_video.wait(0.06)
        except Exception as exc:
            error = str(exc) if isinstance(exc, VisionError) else "Video processing failed."
        finally:
            if capture is not None:
                capture.release()
            try:
                path.unlink(missing_ok=True)
                history.flush()
            except (OSError, sqlite3.Error):
                error = error or "Video cleanup or history persistence failed."
            with self.lock:
                cancelled = self.cancel_video.is_set()
                self.video.update(state="failed" if error else "cancelled" if cancelled else "completed", detail=error)
                if not error and not cancelled:
                    self.video["progress"] = 1

    def stop(self):
        self.camera.stop()
        self.cancel_video.set()
        if self.video_thread:
            self.video_thread.join(timeout=5)

    def observations(self):
        state = self.camera.snapshot()
        frame = state["frame"] if state["fresh"] else None
        reason = {"running": "Latest camera observations are stale.", "starting": "Camera is starting.",
                  "stopped": "Camera is stopped.", "stopping": "Camera is stopping.",
                  "error": "Camera is unavailable."}[state["state"]]
        return dict(state=state["state"], fresh=state["fresh"], reason=None if frame else reason,
                    frame=frame)
