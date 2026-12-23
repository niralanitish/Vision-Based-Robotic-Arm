import json

from .observations import now

SCHEMA = """
CREATE TABLE vision_sessions (
    id TEXT PRIMARY KEY, source TEXT NOT NULL, model TEXT NOT NULL, started_at TEXT NOT NULL
);
CREATE TABLE vision_events (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES vision_sessions(id),
    track_id INTEGER, label TEXT NOT NULL, confidence REAL NOT NULL, colour TEXT,
    box TEXT NOT NULL, center TEXT NOT NULL, normalized TEXT NOT NULL,
    frame_width INTEGER NOT NULL, frame_height INTEGER NOT NULL,
    first_seen TEXT NOT NULL, last_seen TEXT NOT NULL
);
CREATE INDEX vision_events_recent ON vision_events(last_seen DESC);
"""


class History:
    def __init__(self, database, session, source, model, enabled, limit):
        self.database = database
        self.session = session
        self.source = source
        self.model = model
        self.enabled = enabled
        self.limit = limit
        self.started = now().isoformat()
        self.events = {}
        self.saved = set()

    def observe(self, frame):
        if not self.enabled:
            return
        for detection in frame.detections:
            if self.source != "image" and detection.track_id is None:
                continue
            key = f"{self.session}:{detection.track_id}" if detection.track_id else detection.id
            if key not in self.events and len(self.events) >= self.limit:
                continue
            stamp = frame.captured_at.isoformat()
            first = self.events[key][-2] if key in self.events else stamp
            self.events[key] = (key, self.session, detection.track_id, detection.label, detection.confidence,
                                detection.colour, json.dumps(detection.box), json.dumps(detection.center),
                                json.dumps(detection.normalized), frame.width, frame.height, first, stamp)
        self.flush(new_only=True)

    def flush(self, new_only=False):
        updates = {key: value for key, value in self.events.items() if not new_only or key not in self.saved}
        if not updates:
            return
        with self.database.connect(write=True) as conn:
            conn.execute("INSERT OR IGNORE INTO vision_sessions VALUES (?,?,?,?)",
                         (self.session, self.source, self.model, self.started))
            conn.executemany("""INSERT INTO vision_events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET confidence=excluded.confidence,colour=excluded.colour,
                box=excluded.box,center=excluded.center,normalized=excluded.normalized,
                frame_width=excluded.frame_width,frame_height=excluded.frame_height,last_seen=excluded.last_seen""",
                             updates.values())
        self.saved.update(updates)


def recent(database):
    with database.connect() as conn:
        rows = conn.execute("""SELECT e.*,s.source,s.model FROM vision_events e JOIN vision_sessions s
            ON s.id=e.session_id ORDER BY e.last_seen DESC LIMIT 100""").fetchall()
    return [{**dict(row), **{key: json.loads(row[key]) for key in ("box", "center", "normalized")}} for row in rows]
