ALTER TABLE fox_hunt_settings ADD COLUMN mobile_wedge_width_degrees REAL NOT NULL DEFAULT 30 CHECK (mobile_wedge_width_degrees >= 2 AND mobile_wedge_width_degrees <= 30);
