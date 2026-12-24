CREATE TABLE aprs_stations (
  call TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  lat REAL NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lon REAL NOT NULL CHECK (lon >= -180 AND lon <= 180),
  symbol TEXT NOT NULL,
  timestamp TEXT,
  course REAL,
  speed_knots REAL,
  altitude_ft REAL,
  comment TEXT NOT NULL,
  last_heard TEXT NOT NULL
);

CREATE INDEX aprs_stations_last_heard ON aprs_stations (last_heard);
