-- Antenna types now come from server/config/antennas.json. Rebuild the table with the new allowed values,
-- mapping the old values to their closest new type.
CREATE TABLE fox_reports_v7 (
  report_id TEXT PRIMARY KEY,
  protocol TEXT NOT NULL CHECK (protocol = 'foxhunt,v2'),
  team_name TEXT NOT NULL,
  team_callsigns TEXT NOT NULL,
  obs_time TEXT NOT NULL,
  antenna_type TEXT CHECK (antenna_type IN (
    'omni_short_rubber_duck', 'omni_long_rubber_duck', 'omni_high_quality', 'omni_mobile', 'omni_base_station',
    'yagi_2_elmt', 'yagi_3_elmt', 'yagi_4_elmt', 'yagi_5_elmt',
    'log_periodic', 'loop', 'doppler', 'other'
  )),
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

INSERT INTO fox_reports_v7 (
  report_id, protocol, team_name, team_callsigns, obs_time, antenna_type, bearing_valid, bearing,
  bearing_uncertainty_deg, bearing_coverage_deg, reference, bearing_source, compass_accuracy_deg, signal,
  confidence, location_source, gps_status, lat, lon, gps_accuracy_m, gps_time, received_at
)
SELECT
  report_id, protocol, team_name, team_callsigns, obs_time,
  CASE antenna_type WHEN 'yagi' THEN 'yagi_3_elmt' WHEN 'omni' THEN 'omni_high_quality' ELSE antenna_type END,
  bearing_valid, bearing, bearing_uncertainty_deg, bearing_coverage_deg, reference, bearing_source,
  compass_accuracy_deg, signal, confidence, location_source, gps_status, lat, lon, gps_accuracy_m, gps_time, received_at
FROM fox_reports;

DROP TABLE fox_reports;
ALTER TABLE fox_reports_v7 RENAME TO fox_reports;

CREATE INDEX fox_reports_team_obs_time ON fox_reports (team_name, obs_time);
CREATE INDEX fox_reports_obs_time ON fox_reports (obs_time);
CREATE INDEX fox_reports_lat_lon ON fox_reports (lat, lon);
