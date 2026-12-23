from collections import deque
from threading import Event, Lock, Thread
from time import monotonic
from uuid import uuid4
import sqlite3

from .detector import VisionError
from .observations import now
from .tracker import Tracker


class Camera:
    def __init__(self, service):
        self.service = service
        self.lock = Lock()
        self.stop_event = Event()
        self.worker = None
        self.state = "stopped"
        self.detail = None
        self.frames = deque(maxlen=4)
        self.reads = deque(maxlen=60)
        self.inferences = deque(maxlen=30)
        self.resolution = None
        self.session = None
        self.options = None

    def start(self, options):
        with self.lock:
            if self.worker and self.worker.is_alive():
                raise VisionError("Camera session already active or stopping.")
            self.frames.clear()
            self.reads.clear()
            self.inferences.clear()
            self.resolution = None
            self.detail = None
            self.state = "starting"
            self.session = uuid4().hex
            self.options = options
            self.stop_event.clear()
            self.worker = Thread(target=self.run, args=(options, self.session), daemon=True)
            self.worker.start()

    def stop(self):
        with self.lock:
            self.stop_event.set()
            worker = self.worker
            self.frames.clear()
            if worker and worker.is_alive():
                self.state = "stopping"
            else:
                self.state = "stopped"
                self.detail = None
        if worker:
            worker.join(timeout=1)

    def run(self, options, session):
        capture = None
        reader = None
        history = self.service.history(session, "camera", options)
        tracker = Tracker() if options.tracking else None
        error = None
        try:
            capture = self.open(options.index)
            if not capture.isOpened():
                raise VisionError("Camera unavailable or busy. Check the selected backend camera index and permissions.")
            capture.set(3, self.service.config.width)
            capture.set(4, self.service.config.height)
            latest = deque(maxlen=1)
            read_failure = Event()

            def read():
                try:
                    while not self.stop_event.is_set():
                        ok, image = capture.read()
                        if not ok or image.shape[0] * image.shape[1] > self.service.config.max_pixels:
                            break
                        with self.lock:
                            self.reads.append(monotonic())
                            self.resolution = (image.shape[1], image.shape[0])
                            latest.append((image, now()))
                finally:
                    read_failure.set()
                    capture.release()

            reader = Thread(target=read, daemon=True)
            reader.start()
            last = None
            while not self.stop_event.wait(0.01):
                if read_failure.is_set():
                    raise VisionError("Camera read failed or camera disconnected.")
                sample = latest[-1] if latest else None
                if not sample or sample[1] == last:
                    continue
                image, last = sample
                started = monotonic()
                frame = self.service.detector.predict(image, options, "camera", session, last, tracker)
                jpeg = self.service.detector.jpeg(image)
                if self.stop_event.is_set():
                    break
                history.observe(frame)
                with self.lock:
                    if not self.stop_event.is_set():
                        self.frames.append((frame, jpeg))
                        self.inferences.append((monotonic(), frame.latency_ms))
                        self.state = "running"
                self.stop_event.wait(max(0, 1/self.service.config.fps-(monotonic()-started)))
        except Exception as exc:
            error = str(exc) if isinstance(exc, VisionError) else "Camera processing failed."
        finally:
            self.stop_event.set()
            if reader:
                reader.join()
            elif capture is not None:
                capture.release()
            try:
                history.flush()
            except sqlite3.Error:
                error = error or "Detection history could not be saved."
            with self.lock:
                self.frames.clear()
                self.state = "error" if error else "stopped"
                self.detail = error

    @staticmethod
    def open(index):
        import cv2
        return cv2.VideoCapture(index)

    @staticmethod
    def rate(stamps):
        if len(stamps) < 2 or stamps[-1] <= stamps[0]:
            return None
        return round((len(stamps)-1)/(stamps[-1]-stamps[0]), 2)

    def snapshot(self):
        with self.lock:
            frame = self.frames[-1][0] if self.frames and self.state == "running" else None
            age = (now()-frame.captured_at).total_seconds() if frame else None
            timings = list(self.inferences)
            return dict(state=self.state, detail=self.detail, resolution=self.resolution,
                        index=self.options.index if self.options else None,
                        roi=self.options.roi if self.options else None,
                        frame=frame, age_seconds=age,
                        fresh=frame is not None and age <= self.service.config.stale_seconds,
                        capture_fps=self.rate(self.reads) if frame else None,
                        inference_fps=self.rate([stamp for stamp, _ in timings]) if frame else None,
                        average_latency_ms=round(sum(ms for _, ms in timings)/len(timings), 2) if frame and timings else None)

    def image(self, frame_id):
        with self.lock:
            return next((jpeg for frame, jpeg in self.frames if frame.id == frame_id), None)
