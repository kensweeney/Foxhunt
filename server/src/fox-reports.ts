import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { Feature, FeatureCollection, Point, Polygon } from 'geojson';
import { BEARING_ARC_STEPS } from './config.js';
import { bearingWedge } from './geo.js';

export const SIGNAL_STRENGTHS = [
  'S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9',
  'S9+10', 'S9+20', 'S9+30', 'S9+40',
] as const;

export type SignalStrength = (typeof SIGNAL_STRENGTHS)[number];

// Strong signal means the fox is close, so the wedge is shorter. S0 is treated like S1.
export const BEARING_LENGTH_KM_BY_SIGNAL: Record<SignalStrength, number> = {
  S0: 10, S1: 10, S2: 9, S3: 8, S4: 7, S5: 6, S6: 5, S7: 4, S8: 3, S9: 2.5,
  'S9+10': 2, 'S9+20': 1.5, 'S9+30': 1, 'S9+40': 0.5,
};

// dBm readings have no S-unit entry, so their wedge uses a mid-range length.
const DBM_WEDGE_LENGTH_KM = 5;

export interface Team {
  name: string;
  callsigns: string[];
}

// The fields a client sends. The server assigns report_id.
export interface FoxReportInput {
  protocol: 'foxhunt,v2';
  team: Team;
  obs_time: string;
  antenna_type?: 'yagi' | 'loop' | 'doppler' | 'omni' | 'log_periodic' | 'other';
  bearing_valid: boolean;
  bearing: number;
  bearing_uncertainty_deg?: number;
  bearing_coverage_deg?: number;
  reference: 'magnetic' | 'true';
  bearing_source: 'compass' | 'manual' | 'gps_track' | 'gyro';
  compass_accuracy_deg?: number;
  signal: string;
  confidence?: 'low' | 'medium' | 'high';
  location_source: 'gps' | 'network' | 'manual' | 'none';
  gps_status?: 'captured' | 'stale' | 'none';
  lat: number;
  lon: number;
  gps_accuracy_m?: number;
  gps_time: string;
}

export interface FoxReport extends FoxReportInput {
  report_id: string;
  received_at: string;
}

export interface Bbox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface ReportQuery {
  since: string;
  bbox: Bbox | null;
  lengthScale: number;
  wedgeWidthDegrees: number;
}

export interface ReportProperties {
  kind: 'reporter' | 'bearing';
  report_id: string;
  team: string;
  callsigns: string;
  bearing: number;
  signal: string;
  obs_time: string;
}

interface ReportRow {
  report_id: string;
  protocol: 'foxhunt,v2';
  team_name: string;
  team_callsigns: string;
  obs_time: string;
  antenna_type: FoxReport['antenna_type'] | null;
  bearing_valid: number;
  bearing: number;
  bearing_uncertainty_deg: number | null;
  bearing_coverage_deg: number | null;
  reference: FoxReport['reference'];
  bearing_source: FoxReport['bearing_source'];
  compass_accuracy_deg: number | null;
  signal: string;
  confidence: FoxReport['confidence'] | null;
  location_source: FoxReport['location_source'];
  gps_status: FoxReport['gps_status'] | null;
  lat: number;
  lon: number;
  gps_accuracy_m: number | null;
  gps_time: string;
  received_at: string;
}

// Column order for writes. report_id is set by the server, so it is handled separately.
const DATA_COLUMNS = [
  'protocol', 'team_name', 'team_callsigns', 'obs_time', 'antenna_type', 'bearing_valid', 'bearing',
  'bearing_uncertainty_deg', 'bearing_coverage_deg', 'reference', 'bearing_source', 'compass_accuracy_deg',
  'signal', 'confidence', 'location_source', 'gps_status', 'lat', 'lon', 'gps_accuracy_m', 'gps_time',
] as const;

const SELECT_COLUMNS = ['report_id', ...DATA_COLUMNS, 'received_at'].join(', ');

export function insertReport(db: DatabaseSync, input: FoxReportInput): FoxReport {
  const reportId = newReportId(input.team.name);
  db.prepare(
    `INSERT INTO fox_reports (report_id, ${DATA_COLUMNS.join(', ')})
     VALUES (${['?', ...DATA_COLUMNS.map(() => '?')].join(', ')})`,
  ).run(reportId, ...dataValues(input));
  return findReport(db, reportId) as FoxReport;
}

export function listReports(db: DatabaseSync): FoxReport[] {
  const rows = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM fox_reports ORDER BY obs_time DESC`)
    .all() as unknown as ReportRow[];
  return rows.map(toReport);
}

export function updateReport(db: DatabaseSync, id: string, input: FoxReportInput): FoxReport | null {
  const result = db
    .prepare(`UPDATE fox_reports SET ${DATA_COLUMNS.map((column) => `${column} = ?`).join(', ')} WHERE report_id = ?`)
    .run(...dataValues(input), id);
  return Number(result.changes) === 0 ? null : findReport(db, id);
}

export function deleteReport(db: DatabaseSync, id: string): boolean {
  return Number(db.prepare('DELETE FROM fox_reports WHERE report_id = ?').run(id).changes) > 0;
}

export function deleteAllReports(db: DatabaseSync): number {
  return Number(db.prepare('DELETE FROM fox_reports').run().changes);
}

export function countReports(db: DatabaseSync): number {
  const row = db.prepare('SELECT COUNT(*) AS count FROM fox_reports').get() as { count: number | bigint };
  return Number(row.count);
}

// Team names become the first part of a report id, so keep them to lower-case letters, digits, "_" and "-".
export function reportIdTeamPart(teamName: string): string {
  const slug = teamName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'team';
}

function newReportId(teamName: string): string {
  const timestamp = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  const hash = randomUUID().replace(/-/g, '').slice(0, 8);
  return `${reportIdTeamPart(teamName)}-${timestamp}-${hash}`;
}

function dataValues(input: FoxReportInput): SQLInputValue[] {
  return [
    input.protocol,
    input.team.name,
    JSON.stringify(input.team.callsigns),
    new Date(input.obs_time).toISOString(),
    input.antenna_type ?? null,
    input.bearing_valid ? 1 : 0,
    input.bearing,
    input.bearing_uncertainty_deg ?? null,
    input.bearing_coverage_deg ?? null,
    input.reference,
    input.bearing_source,
    input.compass_accuracy_deg ?? null,
    input.signal.toLowerCase(),
    input.confidence ?? null,
    input.location_source,
    input.gps_status ?? null,
    input.lat,
    input.lon,
    input.gps_accuracy_m ?? null,
    new Date(input.gps_time).toISOString(),
  ];
}

function findReport(db: DatabaseSync, id: string): FoxReport | null {
  const row = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM fox_reports WHERE report_id = ?`)
    .get(id) as unknown as ReportRow | undefined;
  return row ? toReport(row) : null;
}

export function queryReportsGeoJson(
  db: DatabaseSync,
  query: ReportQuery,
): FeatureCollection<Point | Polygon, ReportProperties> {
  const conditions = ['obs_time >= ?'];
  const params: SQLInputValue[] = [query.since];

  if (query.bbox) {
    const { west, south, east, north } = query.bbox;
    conditions.push('lat BETWEEN ? AND ?');
    params.push(south, north);
    if (west <= east) {
      conditions.push('lon BETWEEN ? AND ?');
      params.push(west, east);
    } else {
      conditions.push('(lon >= ? OR lon <= ?)');
      params.push(west, east);
    }
  }

  const rows = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM fox_reports WHERE ${conditions.join(' AND ')} ORDER BY obs_time`)
    .all(...params) as unknown as ReportRow[];

  const features: Feature<Point | Polygon, ReportProperties>[] = [];
  for (const report of rows.map(toReport)) {
    features.push(reporterFeature(report), bearingFeature(report, query.lengthScale, query.wedgeWidthDegrees));
  }
  return { type: 'FeatureCollection', features };
}

function toReport(row: ReportRow): FoxReport {
  return {
    report_id: row.report_id,
    protocol: row.protocol,
    team: { name: row.team_name, callsigns: JSON.parse(row.team_callsigns) as string[] },
    obs_time: row.obs_time,
    antenna_type: orUndefined(row.antenna_type),
    bearing_valid: row.bearing_valid === 1,
    bearing: row.bearing,
    bearing_uncertainty_deg: orUndefined(row.bearing_uncertainty_deg),
    bearing_coverage_deg: orUndefined(row.bearing_coverage_deg),
    reference: row.reference,
    bearing_source: row.bearing_source,
    compass_accuracy_deg: orUndefined(row.compass_accuracy_deg),
    signal: row.signal,
    confidence: orUndefined(row.confidence),
    location_source: row.location_source,
    gps_status: orUndefined(row.gps_status),
    lat: row.lat,
    lon: row.lon,
    gps_accuracy_m: orUndefined(row.gps_accuracy_m),
    gps_time: row.gps_time,
    received_at: row.received_at,
  };
}

// Optional fields that were not sent are NULL in the database and left out of the response.
function orUndefined<T>(value: T | null): T | undefined {
  return value ?? undefined;
}

function properties(report: FoxReport, kind: ReportProperties['kind']): ReportProperties {
  return {
    kind,
    report_id: report.report_id,
    team: report.team.name,
    callsigns: report.team.callsigns.join(', '),
    bearing: report.bearing,
    signal: report.signal,
    obs_time: report.obs_time,
  };
}

function reporterFeature(report: FoxReport): Feature<Point, ReportProperties> {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [report.lon, report.lat] },
    properties: properties(report, 'reporter'),
  };
}

function wedgeLengthKm(signal: string): number {
  return BEARING_LENGTH_KM_BY_SIGNAL[signal.toUpperCase() as SignalStrength] ?? DBM_WEDGE_LENGTH_KM;
}

function bearingFeature(
  report: FoxReport,
  lengthScale: number,
  wedgeWidthDegrees: number,
): Feature<Polygon, ReportProperties> {
  const ring = bearingWedge(
    { lat: report.lat, lon: report.lon },
    report.bearing,
    wedgeWidthDegrees / 2,
    wedgeLengthKm(report.signal) * lengthScale,
    BEARING_ARC_STEPS,
  );
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ring.map((point) => [point.lon, point.lat])] },
    properties: properties(report, 'bearing'),
  };
}
