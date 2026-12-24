import { readFileSync } from 'node:fs';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { buildApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import { loadAntennaConfig, parseAntennaConfig } from '../src/antennas.js';

const CONFIG_PATH = new URL('../config/antennas.json', import.meta.url);

const VALID = {
  reference_gain_dbi: 2.5,
  measured_bearing_sigma_deg: 5,
  antennas: {
    omni_mobile: { pattern: 'omni', gain_dbi: 3, beamwidth_deg: null, range_multiplier: 1 },
    yagi_3_elmt: { pattern: 'yagi', gain_dbi: 5.5, beamwidth_deg: 60, range_multiplier: 1 },
  },
};

describe('shipped antenna config', () => {
  const config = loadAntennaConfig(CONFIG_PATH);

  it('lists every antenna type from the plan', () => {
    expect(Object.keys(config.antennas).sort()).toEqual(
      [
        'doppler',
        'log_periodic',
        'loop',
        'omni_base_station',
        'omni_high_quality',
        'omni_long_rubber_duck',
        'omni_mobile',
        'omni_short_rubber_duck',
        'other',
        'yagi_2_elmt',
        'yagi_3_elmt',
        'yagi_4_elmt',
        'yagi_5_elmt',
      ].sort(),
    );
  });

  it('has the gains and beam widths from the plan', () => {
    expect(config.antennas.omni_short_rubber_duck.gain_dbi).toBe(-6);
    expect(config.antennas.omni_base_station.gain_dbi).toBe(6);
    expect(config.antennas.yagi_2_elmt).toMatchObject({ gain_dbi: 4, beamwidth_deg: 70, range_multiplier: 1 });
    expect(config.antennas.yagi_5_elmt).toMatchObject({ gain_dbi: 8, beamwidth_deg: 40, range_multiplier: 1 });
    expect(config.antennas.log_periodic).toMatchObject({ gain_dbi: 3.5, beamwidth_deg: 60, range_multiplier: 1 });
    expect(config.antennas.loop).toMatchObject({ gain_dbi: 0, beamwidth_deg: 90, range_multiplier: 1 });
    expect(config.antennas.doppler).toMatchObject({ gain_dbi: 0, beamwidth_deg: 90, range_multiplier: 1 });
  });

  it('gives omni antennas no beam width', () => {
    for (const [name, model] of Object.entries(config.antennas)) {
      if (model.pattern === 'omni') expect(model.beamwidth_deg, name).toBeNull();
    }
  });

  it('sets the reference gain and default bearing spread', () => {
    expect(config.reference_gain_dbi).toBe(3);
    expect(config.measured_bearing_sigma_deg).toBe(5);
  });
});

describe('antenna types in the report schema', () => {
  it('accepts exactly the antenna types in the config', () => {
    const schema = JSON.parse(readFileSync(new URL('../schemas/foxhunt-bearing-report.schema.json', import.meta.url), 'utf8'));
    const allowed = schema.properties.antenna_type.enum as string[];
    expect([...allowed].sort()).toEqual(Object.keys(loadAntennaConfig(CONFIG_PATH).antennas).sort());
  });
});

describe('antenna config validation', () => {
  it('accepts a valid config', () => {
    expect(parseAntennaConfig(VALID)).toEqual(VALID);
  });

  it.each([
    ['unknown pattern', { antennas: { x: { pattern: 'dish', gain_dbi: 3, beamwidth_deg: 20, range_multiplier: 1 } } }],
    ['omni with a beam width', { antennas: { x: { pattern: 'omni', gain_dbi: 3, beamwidth_deg: 20, range_multiplier: 1 } } }],
    ['yagi without a beam width', { antennas: { x: { pattern: 'yagi', gain_dbi: 3, beamwidth_deg: null, range_multiplier: 1 } } }],
    ['gain as a string', { antennas: { x: { pattern: 'yagi', gain_dbi: '3', beamwidth_deg: 20, range_multiplier: 1 } } }],
    ['beam width of zero', { antennas: { x: { pattern: 'yagi', gain_dbi: 3, beamwidth_deg: 0, range_multiplier: 1 } } }],
    ['beam width above 360', { antennas: { x: { pattern: 'loop', gain_dbi: 0, beamwidth_deg: 400, range_multiplier: 1 } } }],
    ['no antennas', { antennas: {} }],
    ['negative measured spread', { measured_bearing_sigma_deg: -1 }],
  ])('rejects %s', (_label, changes) => {
    expect(() => parseAntennaConfig({ ...VALID, ...changes })).toThrow();
  });

  it('names the antenna in the error message', () => {
    expect(() =>
      parseAntennaConfig({ ...VALID, antennas: { bad_one: { pattern: 'yagi', gain_dbi: 3, beamwidth_deg: null, range_multiplier: 1 } } }),
    ).toThrow(/antennas\.bad_one\.beamwidth_deg/);
  });
});

describe('GET /v1/foxhunt/antennas', () => {
  let db: DatabaseSync;
  let app: FastifyInstance;

  beforeEach(async () => {
    db = openDatabase(':memory:');
    app = buildApp(db, { apiKey: 'test-key-0123456789', adminApiKey: 'test-admin-key-0123456789' });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  it('returns the antenna config without a key', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/foxhunt/antennas' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(loadAntennaConfig(CONFIG_PATH));
  });
});
