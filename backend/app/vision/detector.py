from threading import Lock
from time import perf_counter
from uuid import uuid4
import os

from .colour import estimate
from .observations import Frame, now, observation


class VisionError(RuntimeError):
    pass


class Detector:
    def __init__(self, config):
        self.config = config
        self.lock = Lock()
        self.model = None
        self.device = None
        self.error = None

    @property
    def path(self):
        return self.config.model.expanduser().resolve()

    def status(self):
        return dict(model=self.path.name, ready=self.model is not None and self.error is None, weights_present=self.path.is_file(),
                    device=self.device, detail=self.error,
                    classes=list(self.model.names.values()) if self.model is not None else [])

    def predict(self, image, options, source, session_id, captured, tracker=None):
        with self.lock:
            try:
                if self.model is None:
                    self.load()
                started = perf_counter()
                result = self.model.predict(image, conf=options.confidence, iou=options.iou, imgsz=options.size,
                                            device=self.device, max_det=60, verbose=False, save=False)[0]
                raw_boxes = result.boxes.data.cpu().tolist()
                latency = (perf_counter()-started)*1000
            except VisionError as exc:
                self.error = str(exc)
                raise
            except Exception:
                self.error = "YOLO inference failed. Check the installed vision dependencies and trusted weights."
                raise VisionError(self.error) from None
            self.error = None
        height, width = image.shape[:2]
        frame_id = uuid4().hex
        detections = []
        for index, (*box, confidence, class_id) in enumerate(raw_boxes):
            class_id = int(class_id)
            item = observation(frame_id, index, class_id, result.names[class_id], confidence, box, width, height)
            if item and (not options.roi or options.roi.contains(*item.normalized)):
                if options.colour:
                    item.colour = estimate(image, item.box, self.config)
                detections.append(item)
        if tracker is not None:
            tracker.update(detections)
        return Frame(id=frame_id, session_id=session_id, source=source, width=width, height=height,
                     captured_at=captured, inferred_at=now(), latency_ms=latency,
                     detections=detections, unique_tracks=tracker.total if tracker else 0)

    def load(self):
        if self.path.suffix != ".pt" or not self.path.is_file():
            raise VisionError("YOLO weights are missing. Install trusted local .pt weights and restart the backend.")
        os.environ["YOLO_AUTOINSTALL"] = "false"
        os.environ["YOLO_OFFLINE"] = "true"
        import torch
        from ultralytics import YOLO

        requested = self.config.device
        gpu = int(requested.split(":")[-1]) if ":" in requested else 0
        if requested != "cpu" and torch.cuda.is_available() and gpu < torch.cuda.device_count():
            self.device = f"cuda:{gpu}"
        else:
            self.device = "cpu"
            torch.set_num_threads(min(torch.get_num_threads(), 4))
        loaded = YOLO(str(self.path), task="detect")
        self.model = loaded

    @staticmethod
    def jpeg(image):
        import cv2

        ok, encoded = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 83])
        if not ok:
            raise VisionError("Frame could not be encoded.")
        return encoded.tobytes()
