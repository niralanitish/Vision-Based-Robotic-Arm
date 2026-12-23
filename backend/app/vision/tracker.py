from dataclasses import dataclass

from .observations import Detection


def overlap(a, b):
    width = max(0, min(a[2], b[2])-max(a[0], b[0]))
    height = max(0, min(a[3], b[3])-max(a[1], b[1]))
    intersection = width * height
    union = (a[2]-a[0])*(a[3]-a[1]) + (b[2]-b[0])*(b[3]-b[1]) - intersection
    return intersection / union if union else 0


@dataclass
class Track:
    detection: Detection
    last: int


class Tracker:
    """Greedy, class-aware IoU association with an expiry window in sampled frames."""

    def __init__(self, expiry=8):
        self.expiry = expiry
        self.frame = 0
        self.total = 0
        self.active = {}

    def update(self, detections):
        self.frame += 1
        self.active = {key: track for key, track in self.active.items() if self.frame-track.last <= self.expiry}
        candidates = []
        for index, detection in enumerate(detections):
            for key, track in self.active.items():
                if detection.class_id == track.detection.class_id:
                    score = overlap(detection.box, track.detection.box)
                    if score >= 0.25:
                        candidates.append((score, index, key))
        used = set()
        for _, index, key in sorted(candidates, reverse=True):
            if detections[index].track_id is None and key not in used:
                detections[index].track_id = key
                used.add(key)
        for detection in detections:
            if detection.track_id is None:
                self.total += 1
                detection.track_id = self.total
            self.active[detection.track_id] = Track(detection, self.frame)
