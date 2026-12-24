import { createServer, type Server } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { buildApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import { AprsClient, rangeFilter } from '../src/aprs.js';
import { parseAprsLine, type AprsStation } from '../src/aprs-parser.js';
import { listStations, pruneReports, pruneStations, upsertStations } from '../src/aprs-store.js';
import { parseRetention } from '../src/retention.js';
import { areaFromEnv } from '../src/area.js';

const POSITION = 'W1AW-9>APRS,TCPIP*:!3949.00N/07539.00W-PHG2360 Testing 1,2,3';
const AREA = areaFromEnv('FM29eq', '100')!;

describe('APRS line parser', () => {
  it('reads an uncompressed position with course, speed, and altitude', () => {
    const station = parseAprsLine('K3ABC>APRS,TCPIP*:!3940.00N/07540.00W>090/030/A=000123 mobile');
    expect(station).toMatchObject({
      call: 'K3ABC',
      path: 'APRS,TCPIP*',
      symbol: '/>',
      course: 90,
      speedKnots: 30,
      altitudeFt: 123,
    });
    expect(station!.lat).toBeCloseTo(39.6667, 3);
    expect(station!.lon).toBeCloseTo(-75.6667, 3);
  });

  it('reads a timestamped position', () => {
    const station = parseAprsLine('N2XYZ>APRS:/092345z3949.00N/07539.00W-');
    expect(station?.timestamp).toBe('092345z');
  });

  it('ignores lines that are not uncompressed positions', () => {
    expect(parseAprsLine('# server comment')).toBeNull();
    expect(parseAprsLine('K3ABC>APRS:>status text')).toBeNull();
    expect(parseAprsLine('K3ABC>APRS:=/5L!!<*e7>7P[')).toBeNull();
  });
});

describe('retention periods', () => {
  it('reads seconds, minutes, hours, and days', () => {
    expect(parseRetention('30s', 'X', null)).toBe(30_000);
    expect(parseRetention('30m', 'X', null)).toBe(1_800_000);
    expect(parseRetention('6h', 'X', null)).toBe(21_600_000);
    expect(parseRetention('2d', 'X', null)).toBe(172_800_000);
  });

  it('uses the fallback when unset, and null for keep forever', () => {
    expect(parseRetention(undefined, 'X', 1000)).toBe(1000);
    expect(parseRetention(undefined, 'X', null)).toBeNull();
  });

  it.each(['6', '6w', '0h', 'six hours', '-1h'])('rejects %s', (value) => {
    expect(() => parseRetention(value, 'FOXHUNT_DATA_RETENTION', null)).toThrow(/FOXHUNT_DATA_RETENTION/);
  });
});

describe('station store', () => {
  let db: DatabaseSync;
  const station = (call: string, lat = 39.6, lon = -75.6): AprsStation => ({
    call,
    path: 'APRS',
    lat,
    lon,
    symbol: '/>',
    timestamp: null,
    course: null,
    speedKnots: null,
    altitudeFt: null,
    comment: '',
  });

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  afterEach(() => db.close());

  it('keeps the newest position for each call sign', () => {
    upsertStations(db, [station('K3ABC', 39.6, -75.6)], '2026-12-23T10:00:00.000Z');
    upsertStations(db, [station('K3ABC', 39.7, -75.5)], '2026-12-23T10:05:00.000Z');
    const stored = listStations(db, '2026-12-23T00:00:00.000Z');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ lat: 39.7, lon: -75.5, last_heard: '2026-12-23T10:05:00.000Z' });
  });

  it('lists only stations heard since the cutoff', () => {
    upsertStations(db, [station('OLD1')], '2026-12-23T08:00:00.000Z');
    upsertStations(db, [station('NEW1')], '2026-12-23T11:00:00.000Z');
    expect(listStations(db, '2026-12-23T10:00:00.000Z').map((s) => s.call)).toEqual(['NEW1']);
  });

  it('prunes stations and reports older than the cutoff', () => {
    upsertStations(db, [station('OLD1')], '2026-12-23T08:00:00.000Z');
    upsertStations(db, [station('NEW1')], '2026-12-23T10:00:00.000Z');
    db.prepare(
      `INSERT INTO fox_reports (report_id, protocol, team_name, team_callsigns, obs_time, bearing_valid, bearing, reference, bearing_source, signal, location_source, lat, lon, gps_time)
       VALUES ('old-1-00000000', 'foxhunt,v2', 'OLD', '["OLD"]', '2026-12-20T00:00:00.000Z', 1, 10, 'magnetic', 'manual', 's5', 'manual', 1, 1, '2026-12-20T00:00:00.000Z')`,
    ).run();

    expect(pruneStations(db, '2026-12-23T07:00:00.000Z')).toBe(0);
    expect(pruneStations(db, '2026-12-23T09:00:00.000Z')).toBe(1);
    expect(pruneReports(db, '2026-12-21T00:00:00.000Z')).toBe(1);
  });
});

describe('APRS client', () => {
  let fake: Server;
  let port: number;
  let client: AprsClient;

  beforeEach(async () => {
    fake = createServer();
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', () => resolve()));
    port = (fake.address() as { port: number }).port;
  });

  afterEach(async () => {
    client?.stop();
    await new Promise<void>((resolve) => fake.close(() => resolve()));
  });

  it('logs in receive-only with a range filter, and reports the stations it hears', async () => {
    const heard: AprsStation[][] = [];
    client = new AprsClient((stations) => heard.push(stations), { host: '127.0.0.1', port, callSign: 'N0CALL' });

    const login = new Promise<string>((resolve) => {
      fake.once('connection', (socket) => {
        socket.once('data', (data) => {
          resolve(String(data));
          socket.write(`${POSITION}\r\n# keepalive comment\r\n`);
        });
      });
    });
    client.start(AREA);

    const sent = await login;
    expect(sent).toContain('user N0CALL pass -1');
    expect(sent).toContain(`filter ${rangeFilter(AREA)}`);
    expect(rangeFilter(AREA)).toBe('r/39.6875/-75.6250/100');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(heard.flat().map((s) => s.call)).toEqual(['W1AW-9']);
    expect(client.isConnected).toBe(true);
  });
});

describe('GET /v1/foxhunt/aprs', () => {
  let db: DatabaseSync;
  let app: FastifyInstance;

  beforeEach(async () => {
    db = openDatabase(':memory:');
    app = buildApp(db, {
      apiKey: 'test-key-0123456789',
      adminApiKey: 'test-admin-key-0123456789',
      areaOfInterest: AREA,
      aprsRetentionMs: 30 * 60_000,
      aprsStatus: () => ({ enabled: true, connected: false }),
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  it('serves stations heard within the APRS retention period as GeoJSON', async () => {
    const recent = new Date(Date.now() - 5 * 60_000).toISOString();
    const old = new Date(Date.now() - 2 * 3_600_000).toISOString();
    upsertStations(db, [parseAprsLine('W1AW-9>APRS:!3949.00N/07539.00W-')!], recent);
    upsertStations(db, [parseAprsLine('K3ABC>APRS:!3940.00N/07540.00W-')!], old);

    const response = await app.inject({ method: 'GET', url: '/v1/foxhunt/aprs' });
    expect(response.statusCode).toBe(200);
    const collection = response.json();
    expect(collection.features.map((f: { properties: { call: string } }) => f.properties.call)).toEqual(['W1AW-9']);
    expect(collection.features[0].geometry.type).toBe('Point');
  });

  it('sends only stations heard since the given time, and the time of the answer', async () => {
    const earlier = new Date(Date.now() - 10 * 60_000).toISOString();
    const later = new Date(Date.now() - 2 * 60_000).toISOString();
    upsertStations(db, [parseAprsLine('K3ABC>APRS:!3940.00N/07540.00W-')!], earlier);
    upsertStations(db, [parseAprsLine('W1AW-9>APRS:!3949.00N/07539.00W-')!], later);

    const full = (await app.inject({ method: 'GET', url: '/v1/foxhunt/aprs' })).json();
    expect(full.features).toHaveLength(2);
    expect(full.retention_seconds).toBe(30 * 60);
    expect(Date.parse(full.as_of)).toBeGreaterThan(Date.parse(later));

    const since = new Date(Date.now() - 5 * 60_000).toISOString();
    const update = (await app.inject({ method: 'GET', url: `/v1/foxhunt/aprs?since=${encodeURIComponent(since)}` })).json();
    expect(update.features.map((f: { properties: { call: string } }) => f.properties.call)).toEqual(['W1AW-9']);
  });

  it('reports the APRS status and area in /info', async () => {
    const info = (await app.inject({ method: 'GET', url: '/info' })).json();
    expect(info.aprs).toEqual({ enabled: true, connected: false });
    expect(info.areaOfInterest).toMatchObject({ locator: 'FM29EQ', radiusKm: 100 });
  });
});
