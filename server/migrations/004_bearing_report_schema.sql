CREATE TABLE fox_teams (
  name TEXT PRIMARY KEY CHECK (length(name) BETWEEN 1 AND 40),
  callsigns TEXT NOT NULL
);

CREATE TABLE fox_reports_v2 (
  report_id TEXT PRIMARY KEY,
  protocol TEXT NOT NULL CHECK (protocol = 'foxhunt,v2'),
  team_name TEXT NOT NULL,
  team_callsigns TEXT NOT NULL,
  obs_time TEXT NOT NULL,
  antenna_type TEXT CHECK (antenna_type IN ('yagi', 'loop', 'doppler', 'omni', 'log_periodic', 'other')),
  bearing_valid INTEGER NOT NULL CHECK (bearing_valid IN (0, 1)),
  bearing REAL NOT NULL CHECK (bearing >= 0 AND bearing < 360),
  bearing_uncertainty_deg REAL CHECK (bearing_uncertainty_deg >= 0 AND bearing_uncertainty_deg <= 180),
  bearing_coverage_deg REAL CHECK (bearing_coverage_deg >= 0 AND bearing_coverage_deg <= 360),
  reference TEXT NOT NULL CHECK (reference IN ('magnetic', 'true')),
  bearing_source TEXT NOT NULL CHECK (bearing_source IN ('compass', 'manual', 'gps_track', 'gyro')),
  compass_accuracy_deg REAL CHECK (compass_accuracy_deg >= 0 AND compass_accuracy_deg <= 180),
  signal TEXT NOT NULL,
  confidence TEXT CHECK (confidence IN ('low', 'medium', 'high')),
  location_source TEXT NOT NULL CHECK (location_source IN ('gps', 'network', 'manual', 'none')),
  gps_status TEXT CHECK (gps_status IN ('captured', 'stale', 'none')),
  lat REAL NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lon REAL NOT NULL CHECK (lon >= -180 AND lon <= 180),
  gps_accuracy_m REAL CHECK (gps_accuracy_m >= 0),
  gps_time TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Existing reports are not carried over.
DROP TABLE fox_reports;
ALTER TABLE fox_reports_v2 RENAME TO fox_reports;

CREATE INDEX fox_reports_team_obs_time ON fox_reports (team_name, obs_time);
CREATE INDEX fox_reports_obs_time ON fox_reports (obs_time);
CREATE INDEX fox_reports_lat_lon ON fox_reports (lat, lon);
