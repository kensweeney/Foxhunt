import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { Feature, FeatureCollection, Point, Polygon } from 'geojson';
import { buildApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';

const DELAWARE = { lat: 39.6785327, lon: -75.654003 };
const TEST_API_KEY = 'test-key-0123456789';
const TEST_ADMIN_API_KEY = 'test-admin-key-0123456789';
const AUTH = { 'x-api-key': TEST_API_KEY };
const REPORT_ID_PATTERN = /^[a-z0-9_-]+-[0-9]+-[a-f0-9]{8}$/;

function reportBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocol: 'foxhunt,v2',
    team: { name: 'W1AW', callsigns: ['W1AW'] },
    obs_time: new Date().toISOString(),
    antenna_type: 'yagi_3_elmt',
    bearing_valid: true,
    bearing: 123.4,
    bearing_uncertainty_deg: 15,
    bearing_coverage_deg: 30,
    reference: 'magnetic',
    bearing_source: 'compass',
    compass_accuracy_deg: 15,
    signal: 's9+20',
    confidence: 'medium',
    location_source: 'gps',
    gps_status: 'captured',
    lat: DELAWARE.lat,
    lon: DELAWARE.lon,
    gps_accuracy_m: 10,
    gps_time: new Date().toISOString(),
    ...overrides,
  };
}

let db: DatabaseSync;
let app: FastifyInstance;

beforeEach(async () => {
  db = openDatabase(':memory:');
  app = buildApp(db, { apiKey: TEST_API_KEY, adminApiKey: TEST_ADMIN_API_KEY, requireHttpsForAdmin: false });
  await app.ready();
});

afterEach(async () => {
  await app.close();
  db.close();
});

async function post(body: unknown) {
  return app.inject({ method: 'POST', url: '/v1/foxhunt/reports', headers: AUTH, payload: body as object });
}

async function getFeatures(query = ''): Promise<FeatureCollection<Point | Polygon>> {
  const response = await app.inject({ method: 'GET', url: `/v1/foxhunt/reports${query}` });
  expect(response.statusCode).toBe(200);
  return response.json();
}

describe('GET /info', () => {
  it('reports service details and the stored report count', async () => {
    const empty = await app.inject({ method: 'GET', url: '/info' });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toMatchObject({
      service: 'foxhunt-server',
      version: '0.1.0',
      listen: { host: '0.0.0.0', port: 8080 },
      reportCount: 0,
    });

    await post(reportBody());
    const after = await app.inject({ method: 'GET', url: '/info' });
    expect(after.json().reportCount).toBe(1);
  });
});

describe('POST /v1/foxhunt/reports', () => {
  it('stores a valid report and returns 201 with the server-assigned report_id', async () => {
    const response = await post(reportBody());
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.report_id).toMatch(REPORT_ID_PATTERN);
    expect(body.report_id.startsWith('w1aw-')).toBe(true);
    expect(body.team).toEqual({ name: 'W1AW', callsigns: ['W1AW'] });
    expect(body.bearing).toBe(123.4);
    expect(body.signal).toBe('s9+20');
    expect(body.lat).toBe(DELAWARE.lat);
    expect(body.lon).toBe(DELAWARE.lon);
    expect(body.received_at).toBeTypeOf('string');
  });

  it('builds the report_id team part from the team name', async () => {
    const response = await post(reportBody({ team: { name: 'Charlie Team!', callsigns: ['K3ABC', 'W1AW'] } }));
    expect(response.json().report_id.startsWith('charlie-team-')).toBe(true);
    expect(response.json().team.callsigns).toEqual(['K3ABC', 'W1AW']);
  });

  it('normalizes obs_time and gps_time to UTC', async () => {
    await post(reportBody({ obs_time: '2026-11-27T15:45:00-04:00', gps_time: '2026-11-27T15:44:30-04:00' }));
    const { reports } = (await app.inject({ method: 'GET', url: '/v1/foxhunt/reports/list' })).json();
    expect(reports[0]).toMatchObject({
      obs_time: '2026-11-27T19:45:00.000Z',
      gps_time: '2026-11-27T19:44:30.000Z',
    });
  });

  it('stores reference, bearing_source, and the other fields as sent', async () => {
    const response = await post(reportBody({ bearing_source: 'manual', reference: 'true', confidence: 'high' }));
    expect(response.json()).toMatchObject({ bearing_source: 'manual', reference: 'true', confidence: 'high' });
  });

  it('accepts a report without the optional fields and leaves them out of the response', async () => {
    const body = reportBody();
    for (const field of [
      'antenna_type',
      'bearing_uncertainty_deg',
      'bearing_coverage_deg',
      'compass_accuracy_deg',
      'confidence',
      'gps_status',
      'gps_accuracy_m',
    ]) {
      delete body[field];
    }
    const response = await post(body);
    expect(response.statusCode).toBe(201);
    const stored = response.json();
    for (const field of ['antenna_type', 'confidence', 'gps_status', 'gps_accuracy_m', 'compass_accuracy_deg']) {
      expect(stored).not.toHaveProperty(field);
    }
    expect(stored.bearing).toBe(123.4);
  });

  it('rejects a report missing a required field', async () => {
    const body = reportBody();
    delete body.signal;
    expect((await post(body)).statusCode).toBe(400);
  });

  it.each([
    ['bearing 360', { bearing: 360 }],
    ['negative bearing', { bearing: -1 }],
    ['bearing sent as a string', { bearing: '123' }],
    ['unknown field', { extra: true }],
    ['client-supplied report_id', { report_id: 'w1aw-1-00000000' }],
    ['S-unit in upper case', { signal: 'S9+20' }],
    ['S-unit outside the list', { signal: 'x9' }],
    ['lower-case call sign in team', { team: { name: 'W1AW', callsigns: ['w1aw'] } }],
    ['call sign too short', { team: { name: 'AB', callsigns: ['AB'] } }],
    ['call sign with a space', { team: { name: 'W1AW', callsigns: ['W1 AW'] } }],
    ['empty call sign list', { team: { name: 'W1AW', callsigns: [] } }],
    ['duplicate call signs', { team: { name: 'W1AW', callsigns: ['W1AW', 'W1AW'] } }],
    ['team name empty', { team: { name: '', callsigns: ['W1AW'] } }],
    ['team name too long', { team: { name: 'x'.repeat(41), callsigns: ['W1AW'] } }],
    ['team missing', { team: undefined }],
    ['latitude 91', { lat: 91 }],
    ['longitude 181', { lon: 181 }],
    ['obs_time not a timestamp', { obs_time: 'yesterday' }],
    ['unknown antenna type', { antenna_type: 'dish' }],
    ['compass accuracy above 180', { compass_accuracy_deg: 181 }],
    ['protocol other than foxhunt,v2', { protocol: 'foxhunt,v1' }],
  ])('rejects %s with 400 and the standard error shape', async (_label, overrides) => {
    const response = await post(reportBody(overrides));
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toMatchObject({ code: 'validation_failed', message: expect.any(String) });
  });
});

describe('GET /v1/foxhunt/reports', () => {
  it('returns a reporter point and a closed bearing wedge for each report', async () => {
    await post(reportBody({ bearing: 90 }));
    const collection = await getFeatures();
    expect(collection.type).toBe('FeatureCollection');
    expect(collection.features).toHaveLength(2);

    const point = collection.features.find((f) => f.geometry.type === 'Point') as Feature<Point>;
    const wedge = collection.features.find((f) => f.geometry.type === 'Polygon') as Feature<Polygon>;
    expect(point.geometry.coordinates).toEqual([DELAWARE.lon, DELAWARE.lat]);
    expect(point.properties).toMatchObject({ kind: 'reporter', team: 'W1AW', callsigns: 'W1AW', bearing: 90, signal: 's9+20' });
    expect(wedge.properties).toMatchObject({ kind: 'bearing', team: 'W1AW', bearing: 90 });

    const ring = wedge.geometry.coordinates[0];
    expect(ring[0]).toEqual([DELAWARE.lon, DELAWARE.lat]);
    expect(ring.at(-1)).toEqual(ring[0]);
    expect(ring[1][0]).toBeGreaterThan(DELAWARE.lon);
  });

  it('excludes reports older than since', async () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000).toISOString();
    await post(reportBody({ obs_time: threeDaysAgo }));
    expect((await getFeatures()).features).toHaveLength(0);

    const fourDaysAgo = new Date(Date.now() - 4 * 86_400_000).toISOString();
    expect((await getFeatures(`?since=${encodeURIComponent(fourDaysAgo)}`)).features).toHaveLength(2);
  });

  it('filters by bbox', async () => {
    await post(reportBody());
    expect((await getFeatures('?bbox=-76,39,-75,40')).features).toHaveLength(2);
    expect((await getFeatures('?bbox=-10,40,-9,41')).features).toHaveLength(0);
  });

  it('handles a bbox that crosses the antimeridian', async () => {
    await post(reportBody({ lat: 0, lon: 179.5, bearing: 0 }));
    expect((await getFeatures('?bbox=175,-5,-175,5')).features).toHaveLength(2);
    expect((await getFeatures('?bbox=-172,-5,-165,5')).features).toHaveLength(0);
  });

  it('scales wedge length with lengthScale and defaults to 1', async () => {
    await post(reportBody({ bearing: 0, signal: 's1' }));
    const wedgeAt = async (query: string) => {
      const collection = await getFeatures(query);
      const wedge = collection.features.find((f) => f.geometry.type === 'Polygon') as Feature<Polygon>;
      return wedge.geometry.coordinates[0][1];
    };

    const base = await wedgeAt('');
    expect(await wedgeAt('?lengthScale=1')).toEqual(base);

    const scaled = await wedgeAt('?lengthScale=8');
    const baseOffset = base[1] - DELAWARE.lat;
    const scaledOffset = scaled[1] - DELAWARE.lat;
    expect(scaledOffset / baseOffset).toBeCloseTo(8, 2);
  });

  it('draws a wedge for a dBm signal reading', async () => {
    await post(reportBody({ signal: '-85dbm' }));
    const collection = await getFeatures();
    expect(collection.features.some((f) => f.geometry.type === 'Polygon')).toBe(true);
  });

  it.each([
    ['below 0.1', '?lengthScale=0.05'],
    ['above 8', '?lengthScale=9'],
    ['not a number', '?lengthScale=abc'],
    ['infinite', '?lengthScale=Infinity'],
  ])('rejects lengthScale %s with 400', async (_label, query) => {
    const response = await app.inject({ method: 'GET', url: `/v1/foxhunt/reports${query}` });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('invalid_length_scale');
  });

  it('narrows the wedge with wedgeWidth and defaults to 30 degrees', async () => {
    await post(reportBody({ bearing: 0, signal: 's1' }));
    const leftEdgeOffset = async (query: string) => {
      const collection = await getFeatures(query);
      const wedge = collection.features.find((f) => f.geometry.type === 'Polygon') as Feature<Polygon>;
      return wedge.geometry.coordinates[0][1][0] - DELAWARE.lon;
    };

    const defaultOffset = await leftEdgeOffset('');
    expect(await leftEdgeOffset('?wedgeWidth=30')).toEqual(defaultOffset);

    const narrowOffset = await leftEdgeOffset('?wedgeWidth=2');
    expect(narrowOffset / defaultOffset).toBeCloseTo(Math.sin(Math.PI / 180) / Math.sin(Math.PI / 12), 2);
  });

  it.each([
    ['below 2', '?wedgeWidth=1.5'],
    ['above 30', '?wedgeWidth=31'],
    ['not a number', '?wedgeWidth=wide'],
  ])('rejects wedgeWidth %s with 400', async (_label, query) => {
    const response = await app.inject({ method: 'GET', url: `/v1/foxhunt/reports${query}` });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('invalid_wedge_width');
  });

  it.each([
    ['too wide', '?bbox=-80,30,-60,50', 'bbox_too_large'],
    ['not four numbers', '?bbox=1,2,3', 'invalid_bbox'],
    ['south above north', '?bbox=-76,40,-75,39', 'invalid_bbox'],
    ['latitude out of range', '?bbox=-76,39,-75,91', 'invalid_bbox'],
    ['bad since', '?since=not-a-date', 'invalid_since'],
  ])('rejects %s with 400', async (_label, query, code) => {
    const response = await app.inject({ method: 'GET', url: `/v1/foxhunt/reports${query}` });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe(code);
  });
});

describe('DELETE /v1/foxhunt/reports', () => {
  it('removes every stored report and reports how many were deleted', async () => {
    await post(reportBody());
    await post(reportBody({ team: { name: 'K3ABC', callsigns: ['K3ABC'] } }));

    const response = await app.inject({ method: 'DELETE', url: '/v1/foxhunt/reports', headers: AUTH });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ deleted: 2 });
    expect((await getFeatures()).features).toHaveLength(0);
  });

  it('succeeds with zero deleted when there is nothing to remove', async () => {
    const response = await app.inject({ method: 'DELETE', url: '/v1/foxhunt/reports', headers: AUTH });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ deleted: 0 });
  });

  it('allows DELETE in CORS preflight from the desktop origins', async () => {
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/v1/foxhunt/reports',
      headers: {
        origin: 'null',
        'access-control-request-method': 'DELETE',
      },
    });
    expect(response.headers['access-control-allow-methods']).toContain('DELETE');
  });
});

describe('report list, edit, and delete by id', () => {
  it('lists reports newest first by obs_time with their report_ids', async () => {
    await post(reportBody({ obs_time: '2026-11-27T10:00:00Z', team: { name: 'AAA111', callsigns: ['AAA111'] } }));
    await post(reportBody({ obs_time: '2026-11-27T12:00:00Z', team: { name: 'BBB222', callsigns: ['BBB222'] } }));

    const response = await app.inject({ method: 'GET', url: '/v1/foxhunt/reports/list' });
    expect(response.statusCode).toBe(200);
    const { reports } = response.json();
    expect(reports.map((r: { team: { name: string } }) => r.team.name)).toEqual(['BBB222', 'AAA111']);
    expect(reports[0].report_id).toMatch(REPORT_ID_PATTERN);
  });

  it('updates the editable fields with PUT and keeps the report_id', async () => {
    const created = (await post(reportBody())).json();
    const response = await app.inject({
      method: 'PUT',
      url: `/v1/foxhunt/reports/${created.report_id}`,
      headers: AUTH,
      payload: reportBody({
        team: { name: 'K3XYZ', callsigns: ['K3XYZ', 'W1AW'] },
        bearing: 271.5,
        bearing_source: 'manual',
        signal: 's5',
        lat: 40.1,
        lon: -75.2,
        obs_time: '2026-11-27T15:45:00-04:00',
      }),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      report_id: created.report_id,
      team: { name: 'K3XYZ', callsigns: ['K3XYZ', 'W1AW'] },
      bearing: 271.5,
      bearing_source: 'manual',
      signal: 's5',
      lat: 40.1,
      lon: -75.2,
      obs_time: '2026-11-27T19:45:00.000Z',
    });
  });

  it('returns 404 when editing or deleting an unknown id', async () => {
    const id = 'w1aw-1794080954800595-00000000';
    const put = await app.inject({
      method: 'PUT',
      url: `/v1/foxhunt/reports/${id}`,
      headers: AUTH,
      payload: reportBody(),
    });
    expect(put.statusCode).toBe(404);
    expect(put.json().error.code).toBe('report_not_found');

    const del = await app.inject({ method: 'DELETE', url: `/v1/foxhunt/reports/${id}`, headers: AUTH });
    expect(del.statusCode).toBe(404);
    expect(del.json().error.code).toBe('report_not_found');
  });

  it('rejects an invalid PUT body with 400', async () => {
    const created = (await post(reportBody())).json();
    const response = await app.inject({
      method: 'PUT',
      url: `/v1/foxhunt/reports/${created.report_id}`,
      headers: AUTH,
      payload: reportBody({ bearing: 360 }),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('validation_failed');
  });

  it('deletes one report by id with 204 and leaves the others', async () => {
    const keep = (await post(reportBody({ team: { name: 'KEEP1', callsigns: ['KEEP1'] } }))).json();
    const drop = (await post(reportBody({ team: { name: 'DROP1', callsigns: ['DROP1'] } }))).json();

    const response = await app.inject({ method: 'DELETE', url: `/v1/foxhunt/reports/${drop.report_id}`, headers: AUTH });
    expect(response.statusCode).toBe(204);

    const { reports } = (await app.inject({ method: 'GET', url: '/v1/foxhunt/reports/list' })).json();
    expect(reports.map((r: { report_id: string }) => r.report_id)).toEqual([keep.report_id]);
  });

  it('allows PUT and DELETE in CORS preflight', async () => {
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/v1/foxhunt/reports/abc',
      headers: { origin: 'null', 'access-control-request-method': 'PUT' },
    });
    expect(response.headers['access-control-allow-methods']).toContain('PUT');
    expect(response.headers['access-control-allow-methods']).toContain('DELETE');
  });
});

describe('team names', () => {
  it('starts with no teams and lists them by name', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/foxhunt/teams' })).json()).toEqual({ teams: [] });

    await app.inject({
      method: 'PUT',
      url: '/v1/foxhunt/teams/charlie',
      headers: AUTH,
      payload: { callsigns: ['W1AW', 'K3ABC'] },
    });
    await app.inject({ method: 'PUT', url: '/v1/foxhunt/teams/alpha', headers: AUTH, payload: { callsigns: ['N2XYZ'] } });

    const { teams } = (await app.inject({ method: 'GET', url: '/v1/foxhunt/teams' })).json();
    expect(teams).toEqual([
      { name: 'alpha', callsigns: ['N2XYZ'] },
      { name: 'charlie', callsigns: ['W1AW', 'K3ABC'] },
    ]);
  });

  it('updates a team with PUT and removes it with DELETE', async () => {
    await app.inject({ method: 'PUT', url: '/v1/foxhunt/teams/charlie', headers: AUTH, payload: { callsigns: ['W1AW'] } });
    const put = await app.inject({
      method: 'PUT',
      url: '/v1/foxhunt/teams/charlie',
      headers: AUTH,
      payload: { callsigns: ['W1AW', 'K3ABC'] },
    });
    expect(put.json()).toEqual({ name: 'charlie', callsigns: ['W1AW', 'K3ABC'] });

    const del = await app.inject({ method: 'DELETE', url: '/v1/foxhunt/teams/charlie', headers: AUTH });
    expect(del.statusCode).toBe(204);
    const again = await app.inject({ method: 'DELETE', url: '/v1/foxhunt/teams/charlie', headers: AUTH });
    expect(again.statusCode).toBe(404);
    expect(again.json().error.code).toBe('team_not_found');
  });

  it('rejects an empty or too-long team name', async () => {
    const long = 'x'.repeat(41);
    const response = await app.inject({
      method: 'PUT',
      url: `/v1/foxhunt/teams/${long}`,
      headers: AUTH,
      payload: { callsigns: ['W1AW'] },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('invalid_team_name');
  });

  it('rejects lower-case or empty call sign lists', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/v1/foxhunt/teams/charlie',
      headers: AUTH,
      payload: { callsigns: ['w1aw'] },
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('API key on writes', () => {
  it.each([
    ['POST', '/v1/foxhunt/reports', reportBody()],
    ['PUT', '/v1/foxhunt/reports/w1aw-1794080954800595-00000000', reportBody()],
    ['DELETE', '/v1/foxhunt/reports/w1aw-1794080954800595-00000000', undefined],
    ['DELETE', '/v1/foxhunt/reports', undefined],
    ['PUT', '/v1/foxhunt/teams/charlie', { callsigns: ['W1AW'] }],
    ['DELETE', '/v1/foxhunt/teams/charlie', undefined],
  ])('rejects %s %s without a key with 401', async (method, url, payload) => {
    const response = await app.inject({ method: method as 'POST', url, payload: payload as object });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('unauthorized');
  });

  it('rejects a wrong key with 401 and leaves the data unchanged', async () => {
    await post(reportBody());
    const response = await app.inject({
      method: 'DELETE',
      url: '/v1/foxhunt/reports',
      headers: { 'x-api-key': 'wrong-key' },
    });
    expect(response.statusCode).toBe(401);
    expect((await getFeatures()).features).toHaveLength(2);
  });

  it('keeps reads open without a key', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/foxhunt/reports/list' });
    expect(response.statusCode).toBe(200);
  });

  it('serves the mobile page at the root without a key', async () => {
    const response = await app.inject({ method: 'GET', url: '/' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
  });

  it('serves the mobile page at /mobile without a key', async () => {
    const response = await app.inject({ method: 'GET', url: '/mobile' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toBe((await app.inject({ method: 'GET', url: '/' })).body);
  });
});

describe('shared wedge settings', () => {
  it('defaults to length 0.5 and width 30 and reads without a key', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/foxhunt/settings' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ mobileWedgeLengthScale: 0.5, mobileWedgeWidthDegrees: 30 });
  });

  it('stores new values with PUT and returns them', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/v1/foxhunt/settings',
      headers: AUTH,
      payload: { mobileWedgeLengthScale: 2.5, mobileWedgeWidthDegrees: 12 },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ mobileWedgeLengthScale: 2.5, mobileWedgeWidthDegrees: 12 });

    const get = await app.inject({ method: 'GET', url: '/v1/foxhunt/settings' });
    expect(get.json()).toEqual({ mobileWedgeLengthScale: 2.5, mobileWedgeWidthDegrees: 12 });
  });

  it('requires the API key to change them', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/v1/foxhunt/settings',
      payload: { mobileWedgeLengthScale: 2, mobileWedgeWidthDegrees: 12 },
    });
    expect(response.statusCode).toBe(401);
    const get = await app.inject({ method: 'GET', url: '/v1/foxhunt/settings' });
    expect(get.json()).toEqual({ mobileWedgeLengthScale: 0.5, mobileWedgeWidthDegrees: 30 });
  });

  it.each([
    ['length below 0.1', { mobileWedgeLengthScale: 0.05, mobileWedgeWidthDegrees: 30 }],
    ['length above 8', { mobileWedgeLengthScale: 9, mobileWedgeWidthDegrees: 30 }],
    ['length as a string', { mobileWedgeLengthScale: '0.5', mobileWedgeWidthDegrees: 30 }],
    ['width below 2', { mobileWedgeLengthScale: 1, mobileWedgeWidthDegrees: 1.5 }],
    ['width above 30', { mobileWedgeLengthScale: 1, mobileWedgeWidthDegrees: 31 }],
    ['width missing', { mobileWedgeLengthScale: 1 }],
    ['unknown field', { mobileWedgeLengthScale: 1, mobileWedgeWidthDegrees: 30, extra: true }],
  ])('rejects %s with 400', async (_label, payload) => {
    const response = await app.inject({
      method: 'PUT',
      url: '/v1/foxhunt/settings',
      headers: AUTH,
      payload,
    });
    expect(response.statusCode).toBe(400);
  });

  it('applies a 0.5 length scale to the bearing wedge', async () => {
    await post(reportBody({ bearing: 0, signal: 's1' }));
    const wedgeAt = async (query: string) => {
      const collection = await getFeatures(query);
      const wedge = collection.features.find((f) => f.geometry.type === 'Polygon') as Feature<Polygon>;
      return wedge.geometry.coordinates[0][1][1] - DELAWARE.lat;
    };
    expect((await wedgeAt('?lengthScale=0.5')) / (await wedgeAt(''))).toBeCloseTo(0.5, 2);
  });
});

describe('server', () => {
  it('answers health checks', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('returns the error shape for unknown routes', async () => {
    const response = await app.inject({ method: 'GET', url: '/nope' });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: { code: 'not_found', message: 'Route not found' } });
  });

  it('allows the null origin used by file:// pages and blocks other origins', async () => {
    const allowed = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'null' },
    });
    expect(allowed.headers['access-control-allow-origin']).toBe('null');

    const blocked = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'https://example.com' },
    });
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });
});
