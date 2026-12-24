import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import {
  CORS_ORIGINS,
  DEFAULT_WEDGE_WIDTH_DEGREES,
  DEFAULT_WINDOW_HOURS,
  HOST,
  MAX_BBOX_SPAN_DEGREES,
  MAX_WEDGE_LENGTH_SCALE,
  MAX_WEDGE_WIDTH_DEGREES,
  MIN_WEDGE_LENGTH_SCALE,
  MIN_WEDGE_WIDTH_DEGREES,
  PORT,
  SERVER_VERSION,
} from './config.js';
import {
  countReports,
  deleteAllReports,
  deleteReport,
  insertReport,
  listReports,
  queryReportsGeoJson,
  updateReport,
  type Bbox,
  type FoxReportInput,
} from './fox-reports.js';
import { deleteTeam, listTeams, upsertTeam } from './teams.js';
import { getSettings, updateSettings, type FoxhuntSettings } from './settings.js';
import { loadAntennaConfig } from './antennas.js';
import type { AreaOfInterest } from './area.js';
import { listStations } from './aprs-store.js';

const ANTENNA_CONFIG = loadAntennaConfig(new URL('../config/antennas.json', import.meta.url));

class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const TEAM_NAME_MAX_LENGTH = 40;

// The bearing report schema is the contract for the report API. The client sends every field except report_id.
const REPORT_SCHEMA = JSON.parse(
  readFileSync(new URL('../schemas/foxhunt-bearing-report.schema.json', import.meta.url), 'utf8'),
) as { required: string[]; properties: Record<string, object> };

const reportBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: REPORT_SCHEMA.required.filter((field) => field !== 'report_id'),
  properties: Object.fromEntries(Object.entries(REPORT_SCHEMA.properties).filter(([field]) => field !== 'report_id')),
} as const;

const teamCallsignsSchema = (REPORT_SCHEMA.properties.team as { properties: { callsigns: object } }).properties
  .callsigns;

const teamBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['callsigns'],
  properties: { callsigns: teamCallsignsSchema },
} as const;

const settingsBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['mobileWedgeLengthScale', 'mobileWedgeWidthDegrees'],
  properties: {
    mobileWedgeLengthScale: { type: 'number', minimum: MIN_WEDGE_LENGTH_SCALE, maximum: MAX_WEDGE_LENGTH_SCALE },
    mobileWedgeWidthDegrees: { type: 'number', minimum: MIN_WEDGE_WIDTH_DEGREES, maximum: MAX_WEDGE_WIDTH_DEGREES },
  },
} as const;

export interface BuildOptions {
  logger?: boolean;
  apiKey: string;
  adminApiKey: string;
  areaOfInterest?: AreaOfInterest | null;
  // APRS client status for /info, and how long stations are kept for the APRS endpoint.
  aprsStatus?: () => { enabled: boolean; connected: boolean };
  aprsRetentionMs?: number;
  // Admin changes are only accepted over HTTPS, so the admin key is never sent in clear. Tests turn this off.
  requireHttpsForAdmin?: boolean;
  https?: { cert: Buffer; key: Buffer; passphrase?: string } | null;
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'DELETE']);
const MOBILE_DIR = fileURLToPath(new URL('../../mobile', import.meta.url));
const SHARED_DIR = fileURLToPath(new URL('../../shared', import.meta.url));
const ADMIN_DIR = fileURLToPath(new URL('../../admin', import.meta.url));
const ADMIN_PATH_PREFIX = '/v1/foxhunt/admin/';

export function buildApp(db: DatabaseSync, options: BuildOptions): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? false,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
    https: options.https ?? null,
  });

  app.register(cors, { origin: CORS_ORIGINS, methods: ['GET', 'POST', 'PUT', 'DELETE'] });
  app.register(fastifyStatic, { root: MOBILE_DIR, prefix: '/' });
  // The heat map model is shared with the desktop app, so the phone page loads it from here.
  app.register(fastifyStatic, { root: SHARED_DIR, prefix: '/shared/', decorateReply: false });
  // The admin page. Its changes go through the admin routes below.
  app.register(fastifyStatic, { root: ADMIN_DIR, prefix: '/admin/', decorateReply: false });
  app.get('/admin', async (_request, reply) => reply.redirect('/admin/'));

  app.addHook('onRequest', async (request) => {
    if (request.url.startsWith(ADMIN_PATH_PREFIX)) return checkAdmin(request, options);
    if (!WRITE_METHODS.has(request.method)) return;
    if (!keyMatches(request.headers['x-api-key'], options.apiKey)) {
      throw new ApiError(401, 'unauthorized', 'Missing or invalid X-Api-Key header');
    }
  });

  app.setErrorHandler((error: FastifyError, _request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.statusCode).send(errorBody(error.code, error.message));
    }
    if (error.validation) {
      return reply.code(400).send(errorBody('validation_failed', error.message));
    }
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send(errorBody('bad_request', error.message));
    }
    app.log.error(error);
    return reply.code(500).send(errorBody('internal_error', 'Internal server error'));
  });

  app.setNotFoundHandler((_request, reply) => {
    reply.code(404).send(errorBody('not_found', 'Route not found'));
  });

  app.get('/health', async () => ({ status: 'ok' }));

  app.get('/info', async () => ({
    service: 'foxhunt-server',
    version: SERVER_VERSION,
    listen: { host: HOST, port: PORT },
    nodeVersion: process.version,
    uptimeSeconds: Math.round(process.uptime()),
    reportCount: countReports(db),
    areaOfInterest: options.areaOfInterest ?? null,
    aprs: options.aprsStatus ? options.aprsStatus() : { enabled: false, connected: false },
  }));

  // APRS stations heard within the retention period, as GeoJSON points.
  // Without since, every station in the retention period. With since, only those heard after it.
  // as_of is the server time the answer was made, for the client to ask from next time.
  app.get<{ Querystring: { since?: string } }>('/v1/foxhunt/aprs', async (request) => {
    const retentionMs = options.aprsRetentionMs ?? 30 * 60_000;
    const asOf = new Date().toISOString();
    const windowStart = new Date(Date.now() - retentionMs).toISOString();
    const since = request.query.since ? parseSince(request.query.since) : windowStart;
    const stations = listStations(db, since > windowStart ? since : windowStart);
    return {
      as_of: asOf,
      retention_seconds: retentionMs / 1000,
      type: 'FeatureCollection',
      features: stations.map((station) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [station.lon, station.lat] },
        properties: {
          call: station.call,
          path: station.path,
          symbol: station.symbol,
          course: station.course,
          speed_knots: station.speed_knots,
          altitude_ft: station.altitude_ft,
          comment: station.comment,
          timestamp: station.timestamp,
          last_heard: station.last_heard,
        },
      })),
    };
  });

  app.get('/mobile', (_request, reply) => reply.sendFile('index.html'));

  app.post<{ Body: FoxReportInput }>(
    '/v1/foxhunt/reports',
    { schema: { body: reportBodySchema } },
    async (request, reply) => {
      const report = insertReport(db, request.body);
      return reply.code(201).send(report);
    },
  );

  app.get<{ Querystring: { since?: string; bbox?: string; lengthScale?: string; wedgeWidth?: string } }>(
    '/v1/foxhunt/reports',
    async (request) => {
      const since = request.query.since
        ? parseSince(request.query.since)
        : new Date(Date.now() - DEFAULT_WINDOW_HOURS * 3_600_000).toISOString();
      const bbox = request.query.bbox ? parseBbox(request.query.bbox) : null;
      const lengthScale = request.query.lengthScale
        ? parseLengthScale(request.query.lengthScale)
        : 1;
      const wedgeWidthDegrees = request.query.wedgeWidth
        ? parseWedgeWidth(request.query.wedgeWidth)
        : DEFAULT_WEDGE_WIDTH_DEGREES;
      return queryReportsGeoJson(db, { since, bbox, lengthScale, wedgeWidthDegrees });
    },
  );

  app.get('/v1/foxhunt/reports/list', async () => ({ reports: listReports(db) }));

  app.get('/v1/foxhunt/settings', async () => getSettings(db));

  app.put<{ Body: FoxhuntSettings }>(
    '/v1/foxhunt/settings',
    { schema: { body: settingsBodySchema } },
    async (request) => updateSettings(db, request.body),
  );

  app.put<{ Params: { id: string }; Body: FoxReportInput }>(
    '/v1/foxhunt/reports/:id',
    { schema: { body: reportBodySchema } },
    async (request) => {
      const report = updateReport(db, request.params.id, request.body);
      if (!report) throw new ApiError(404, 'report_not_found', 'No report with that id');
      return report;
    },
  );

  app.delete<{ Params: { id: string } }>('/v1/foxhunt/reports/:id', async (request, reply) => {
    if (!deleteReport(db, request.params.id)) {
      throw new ApiError(404, 'report_not_found', 'No report with that id');
    }
    return reply.code(204).send();
  });

  app.delete('/v1/foxhunt/reports', async () => ({ deleted: deleteAllReports(db) }));

  // Admin changes: same operations as the reports above, behind the admin key.
  app.put<{ Params: { id: string }; Body: FoxReportInput }>(
    '/v1/foxhunt/admin/reports/:id',
    { schema: { body: reportBodySchema } },
    async (request) => {
      const report = updateReport(db, request.params.id, request.body);
      if (!report) throw new ApiError(404, 'report_not_found', 'No report with that id');
      return report;
    },
  );

  app.delete<{ Params: { id: string } }>('/v1/foxhunt/admin/reports/:id', async (request, reply) => {
    if (!deleteReport(db, request.params.id)) {
      throw new ApiError(404, 'report_not_found', 'No report with that id');
    }
    return reply.code(204).send();
  });

  app.delete('/v1/foxhunt/admin/reports', async () => ({ deleted: deleteAllReports(db) }));

  app.get('/v1/foxhunt/teams', async () => ({ teams: listTeams(db) }));

  app.get('/v1/foxhunt/antennas', async () => ANTENNA_CONFIG);

  app.put<{ Params: { name: string }; Body: { callsigns: string[] } }>(
    '/v1/foxhunt/teams/:name',
    { schema: { body: teamBodySchema } },
    async (request) => {
      const { name } = request.params;
      if (name.length < 1 || name.length > TEAM_NAME_MAX_LENGTH) {
        throw new ApiError(400, 'invalid_team_name', `Team name must be 1 to ${TEAM_NAME_MAX_LENGTH} characters`);
      }
      return upsertTeam(db, name, request.body.callsigns);
    },
  );

  app.delete<{ Params: { name: string } }>('/v1/foxhunt/teams/:name', async (request, reply) => {
    if (!deleteTeam(db, request.params.name)) throw new ApiError(404, 'team_not_found', 'No team with that name');
    return reply.code(204).send();
  });

  return app;
}

function errorBody(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

// Admin requests must come over HTTPS (unless turned off) and carry the admin key.
function checkAdmin(request: FastifyRequest, options: BuildOptions): void {
  if (options.requireHttpsForAdmin !== false && request.protocol !== 'https') {
    throw new ApiError(403, 'https_required', 'Admin changes are only accepted over HTTPS');
  }
  if (!keyMatches(request.headers['x-admin-api-key'], options.adminApiKey)) {
    throw new ApiError(401, 'unauthorized', 'Missing or invalid X-Admin-Api-Key header');
  }
}

function keyMatches(provided: string | string[] | undefined, expected: string): boolean {
  if (typeof provided !== 'string') return false;
  const given = Buffer.from(provided);
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

function parseSince(raw: string): string {
  const time = Date.parse(raw);
  if (Number.isNaN(time)) throw new ApiError(400, 'invalid_since', '`since` must be an ISO 8601 timestamp');
  return new Date(time).toISOString();
}

function parseLengthScale(raw: string): number {
  const scale = Number(raw);
  if (!Number.isFinite(scale) || scale < MIN_WEDGE_LENGTH_SCALE || scale > MAX_WEDGE_LENGTH_SCALE) {
    throw new ApiError(
      400,
      'invalid_length_scale',
      `\`lengthScale\` must be a number from ${MIN_WEDGE_LENGTH_SCALE} to ${MAX_WEDGE_LENGTH_SCALE}`,
    );
  }
  return scale;
}

function parseWedgeWidth(raw: string): number {
  const width = Number(raw);
  if (!Number.isFinite(width) || width < MIN_WEDGE_WIDTH_DEGREES || width > MAX_WEDGE_WIDTH_DEGREES) {
    throw new ApiError(
      400,
      'invalid_wedge_width',
      `\`wedgeWidth\` must be a number from ${MIN_WEDGE_WIDTH_DEGREES} to ${MAX_WEDGE_WIDTH_DEGREES} degrees`,
    );
  }
  return width;
}

function parseBbox(raw: string): Bbox {
  const parts = raw.split(',').map(Number);
  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) {
    throw new ApiError(400, 'invalid_bbox', '`bbox` must be west,south,east,north in degrees');
  }
  const [west, south, east, north] = parts as [number, number, number, number];
  if (
    west < -180 || west > 180 || east < -180 || east > 180 ||
    south < -90 || south > 90 || north < -90 || north > 90 ||
    south > north
  ) {
    throw new ApiError(400, 'invalid_bbox', '`bbox` is out of range or has south greater than north');
  }

  const lonSpan = west <= east ? east - west : east + 360 - west;
  const latSpan = north - south;
  if (lonSpan > MAX_BBOX_SPAN_DEGREES || latSpan > MAX_BBOX_SPAN_DEGREES) {
    throw new ApiError(400, 'bbox_too_large', `\`bbox\` may span at most ${MAX_BBOX_SPAN_DEGREES} degrees per axis`);
  }
  return { west, south, east, north };
}
