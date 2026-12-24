import type { DatabaseSync } from 'node:sqlite';
import type { AprsStation } from './aprs-parser.js';

export interface StoredStation {
  call: string;
  path: string;
  lat: number;
  lon: number;
  symbol: string;
  timestamp: string | null;
  course: number | null;
  speed_knots: number | null;
  altitude_ft: number | null;
  comment: string;
  last_heard: string;
}

// Keeps the newest report for each call sign.
export function upsertStations(db: DatabaseSync, stations: AprsStation[], heard: string): void {
  const statement = db.prepare(
    `INSERT INTO aprs_stations (call, path, lat, lon, symbol, timestamp, course, speed_knots, altitude_ft, comment, last_heard)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (call) DO UPDATE SET
       path = excluded.path, lat = excluded.lat, lon = excluded.lon, symbol = excluded.symbol,
       timestamp = excluded.timestamp, course = excluded.course, speed_knots = excluded.speed_knots,
       altitude_ft = excluded.altitude_ft, comment = excluded.comment, last_heard = excluded.last_heard`,
  );
  db.exec('BEGIN');
  try {
    for (const s of stations) {
      statement.run(s.call, s.path, s.lat, s.lon, s.symbol, s.timestamp, s.course, s.speedKnots, s.altitudeFt, s.comment, heard);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function listStations(db: DatabaseSync, since: string): StoredStation[] {
  return db
    .prepare(
      `SELECT call, path, lat, lon, symbol, timestamp, course, speed_knots, altitude_ft, comment, last_heard
       FROM aprs_stations WHERE last_heard >= ? ORDER BY last_heard`,
    )
    .all(since) as unknown as StoredStation[];
}

export function pruneStations(db: DatabaseSync, cutoff: string): number {
  return Number(db.prepare('DELETE FROM aprs_stations WHERE last_heard < ?').run(cutoff).changes);
}

export function pruneReports(db: DatabaseSync, cutoff: string): number {
  return Number(db.prepare('DELETE FROM fox_reports WHERE obs_time < ?').run(cutoff).changes);
}
