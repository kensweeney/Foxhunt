CREATE TABLE fox_reports (
  id TEXT PRIMARY KEY,
  call_sign TEXT NOT NULL,
  bearing_degrees REAL NOT NULL CHECK (bearing_degrees >= 0 AND bearing_degrees < 360),
  signal_strength TEXT NOT NULL CHECK (signal_strength IN (
    'S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9',
    'S9+10', 'S9+20', 'S9+30', 'S9+40'
  )),
  lat REAL NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lon REAL NOT NULL CHECK (lon >= -180 AND lon <= 180),
  reported_at TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX fox_reports_call_sign_reported_at ON fox_reports (call_sign, reported_at);
CREATE INDEX fox_reports_lat_lon ON fox_reports (lat, lon);
