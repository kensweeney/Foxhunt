CREATE TABLE fox_hunt_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  mobile_wedge_length_scale REAL NOT NULL CHECK (mobile_wedge_length_scale >= 0.1 AND mobile_wedge_length_scale <= 8)
);

INSERT INTO fox_hunt_settings (id, mobile_wedge_length_scale) VALUES (1, 0.5);
