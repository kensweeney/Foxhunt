import { describe, expect, it } from 'vitest';
import { loadAntennaConfig } from '../src/antennas.js';
import { bandForSignal, distanceFactor, heatColour, reportWeight } from '../../shared/heatmap/model.js';

const config = loadAntennaConfig(new URL('../config/antennas.json', import.meta.url));
const REPORT_LAT = 40;
const REPORT_LON = -75;
const MILES_PER_DEG_LAT = 69;

// A point the given number of miles from the report, on a compass bearing.
function pointAt(miles: number, bearingDeg: number) {
  const north = miles * Math.cos((bearingDeg * Math.PI) / 180);
  const east = miles * Math.sin((bearingDeg * Math.PI) / 180);
  return {
    lat: REPORT_LAT + north / MILES_PER_DEG_LAT,
    lon: REPORT_LON + east / (MILES_PER_DEG_LAT * Math.cos((REPORT_LAT * Math.PI) / 180)),
  };
}

function report(overrides: Record<string, unknown>) {
  return { lat: REPORT_LAT, lon: REPORT_LON, bearing: 0, signal: 's9+10', antenna_type: 'yagi_3_elmt', ...overrides };
}

describe('heat map bands', () => {
  it('uses the mobile column of HUNTER.md for S-units', () => {
    expect(bandForSignal('s6')).toEqual([8, 15]);
    expect(bandForSignal('s9+20')).toEqual([0.5, 3]);
    expect(bandForSignal('s1')).toEqual([15, 25]);
  });

  it('falls back to a mid-range band for dBm readings', () => {
    expect(bandForSignal('-85dbm')).toEqual([3, 8]);
  });

  it('scales distance with the antenna gain', () => {
    expect(distanceFactor(2.5, 2.5)).toBeCloseTo(1, 6);
    expect(distanceFactor(8, 2.5)).toBeCloseTo(1.88, 2);
    expect(distanceFactor(-6, 2.5)).toBeCloseTo(0.38, 2);
  });
});

describe('antenna shapes', () => {
  it('gives a Yagi heat in its beam direction and none behind it', () => {
    const r = report({ bearing: 0, antenna_type: 'yagi_3_elmt' });
    expect(reportWeight(pointAt(7.5, 0), r, config)).toBeGreaterThan(0.9);
    expect(reportWeight(pointAt(7.5, 180), r, config)).toBeLessThan(0.05);
  });

  it('gives a loop heat in both directions along its axis, and none at the sides', () => {
    const r = report({ bearing: 0, antenna_type: 'loop', signal: 's9+10' });
    expect(reportWeight(pointAt(5, 0), r, config)).toBeGreaterThan(0.8);
    expect(reportWeight(pointAt(5, 180), r, config)).toBeGreaterThan(0.8);
    expect(reportWeight(pointAt(5, 90), r, config)).toBeLessThan(0.1);
  });

  it('gives an omni a ring: the same heat in every direction at one distance', () => {
    const r = report({ bearing: 0, antenna_type: 'omni_mobile', signal: 's6' });
    const north = reportWeight(pointAt(12, 0), r, config);
    expect(north).toBeGreaterThan(0.8);
    expect(reportWeight(pointAt(12, 90), r, config)).toBeCloseTo(north, 9);
    expect(reportWeight(pointAt(12, 225), r, config)).toBeCloseTo(north, 9);
  });

  it('uses the other model for reports without an antenna type', () => {
    const r = report({ bearing: 0, antenna_type: undefined, signal: 's6' });
    expect(reportWeight(pointAt(10, 0), r, config)).toBeGreaterThan(0.5);
  });
});

describe('heat map range', () => {
  it('is zero far beyond the band', () => {
    expect(reportWeight(pointAt(40, 0), report({ bearing: 0, signal: 's6' }), config)).toBeLessThan(1e-3);
  });

  it('is zero at the reporter', () => {
    expect(reportWeight({ lat: REPORT_LAT, lon: REPORT_LON }, report({}), config)).toBe(0);
  });

  it('doubles the range of a base station antenna', () => {
    const mobile = report({ bearing: 0, antenna_type: 'omni_mobile', signal: 's6' });
    const base = report({ bearing: 0, antenna_type: 'omni_base_station', signal: 's6' });
    expect(reportWeight(pointAt(30, 0), mobile, config)).toBeLessThan(1e-3);
    expect(reportWeight(pointAt(30, 0), base, config)).toBeGreaterThan(0.8);
  });

  it('reaches farther for a higher-gain antenna at the same S-unit', () => {
    const low = report({ bearing: 0, antenna_type: 'omni_short_rubber_duck', signal: 's6' });
    const high = report({ bearing: 0, antenna_type: 'omni_base_station', signal: 's6' });
    expect(reportWeight(pointAt(14, 0), high, config)).toBeGreaterThan(reportWeight(pointAt(14, 0), low, config));
  });
});

describe('heat colour', () => {
  it('is transparent at zero and red at the peak', () => {
    expect(heatColour(0)[3]).toBe(0);
    expect(heatColour(1)).toEqual([227, 26, 28, 255]);
  });
});
