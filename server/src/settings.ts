import type { DatabaseSync } from 'node:sqlite';

export interface FoxhuntSettings {
  mobileWedgeLengthScale: number;
  mobileWedgeWidthDegrees: number;
}

export function getSettings(db: DatabaseSync): FoxhuntSettings {
  const row = db
    .prepare('SELECT mobile_wedge_length_scale, mobile_wedge_width_degrees FROM foxhunt_settings WHERE id = 1')
    .get() as {
    mobile_wedge_length_scale: number;
    mobile_wedge_width_degrees: number;
  };
  return {
    mobileWedgeLengthScale: row.mobile_wedge_length_scale,
    mobileWedgeWidthDegrees: row.mobile_wedge_width_degrees,
  };
}

export function updateSettings(db: DatabaseSync, input: FoxhuntSettings): FoxhuntSettings {
  db.prepare(
    'UPDATE foxhunt_settings SET mobile_wedge_length_scale = ?, mobile_wedge_width_degrees = ? WHERE id = 1',
  ).run(input.mobileWedgeLengthScale, input.mobileWedgeWidthDegrees);
  return getSettings(db);
}
