import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { buildApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';

const API_KEY = 'test-key-0123456789';
const ADMIN_KEY = 'test-admin-key-0123456789';
const ADMIN = { 'x-admin-api-key': ADMIN_KEY };
const DELAWARE = { lat: 39.6785327, lon: -75.654003 };

function reportBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocol: 'foxhunt,v2',
    team: { name: 'W1AW', callsigns: ['W1AW'] },
    obs_time: new Date().toISOString(),
    bearing_valid: true,
    bearing: 123.4,
    reference: 'magnetic',
    bearing_source: 'manual',
    signal: 's9+20',
    location_source: 'manual',
    lat: DELAWARE.lat,
    lon: DELAWARE.lon,
    gps_time: new Date().toISOString(),
    ...overrides,
  };
}

let db: DatabaseSync;
let app: FastifyInstance;

// Admin changes are tested over HTTP here, so the HTTPS rule is switched off. The HTTPS rule has its own test below.
beforeEach(async () => {
  db = openDatabase(':memory:');
  app = buildApp(db, { apiKey: API_KEY, adminApiKey: ADMIN_KEY, requireHttpsForAdmin: false });
  await app.ready();
});

afterEach(async () => {
  await app.close();
  db.close();
});

async function createReport(): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/foxhunt/reports',
    headers: { 'x-api-key': API_KEY },
    payload: reportBody(),
  });
  return response.json().report_id;
}

describe('admin changes', () => {
  it('updates a report with the admin key', async () => {
    const id = await createReport();
    const response = await app.inject({
      method: 'PUT',
      url: `/v1/foxhunt/admin/reports/${id}`,
      headers: ADMIN,
      payload: reportBody({ bearing: 271.5, signal: 's5' }),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ report_id: id, bearing: 271.5, signal: 's5' });
  });

  it('deletes one report and all reports with the admin key', async () => {
    const first = await createReport();
    await createReport();
    const one = await app.inject({ method: 'DELETE', url: `/v1/foxhunt/admin/reports/${first}`, headers: ADMIN });
    expect(one.statusCode).toBe(204);

    const all = await app.inject({ method: 'DELETE', url: '/v1/foxhunt/admin/reports', headers: ADMIN });
    expect(all.json()).toEqual({ deleted: 1 });
  });

  it('returns 404 for an unknown report', async () => {
    const response = await app.inject({
      method: 'DELETE',
      url: '/v1/foxhunt/admin/reports/w1aw-1-00000000',
      headers: ADMIN,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe('report_not_found');
  });

  it('rejects admin changes without the admin key', async () => {
    const id = await createReport();
    const response = await app.inject({
      method: 'DELETE',
      url: `/v1/foxhunt/admin/reports/${id}`,
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('unauthorized');
  });

  it('does not accept the field API key for admin changes', async () => {
    const id = await createReport();
    const response = await app.inject({
      method: 'DELETE',
      url: `/v1/foxhunt/admin/reports/${id}`,
      headers: { 'x-api-key': API_KEY },
    });
    expect(response.statusCode).toBe(401);
  });

  it('rejects a wrong admin key and leaves the report in place', async () => {
    const id = await createReport();
    const response = await app.inject({
      method: 'DELETE',
      url: `/v1/foxhunt/admin/reports/${id}`,
      headers: { 'x-admin-api-key': 'wrong-key' },
    });
    expect(response.statusCode).toBe(401);
    const { reports } = (await app.inject({ method: 'GET', url: '/v1/foxhunt/reports/list' })).json();
    expect(reports).toHaveLength(1);
  });
});

describe('admin changes over HTTP', () => {
  it('refuses admin changes that are not over HTTPS, even with the admin key', async () => {
    const secure = buildApp(db, { apiKey: API_KEY, adminApiKey: ADMIN_KEY });
    await secure.ready();
    try {
      const response = await secure.inject({ method: 'DELETE', url: '/v1/foxhunt/admin/reports', headers: ADMIN });
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('https_required');
    } finally {
      await secure.close();
    }
  });
});

describe('admin page', () => {
  it('serves the admin page under /admin', async () => {
    const response = await app.inject({ method: 'GET', url: '/admin/' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
  });

  it('redirects /admin to /admin/', async () => {
    const response = await app.inject({ method: 'GET', url: '/admin' });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe('/admin/');
  });
});
