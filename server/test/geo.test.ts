import { describe, expect, it } from 'vitest';
import { destinationPoint, bearingWedge } from '../src/geo.js';
import { BEARING_LENGTH_KM_BY_SIGNAL, SIGNAL_STRENGTHS } from '../src/fox-reports.js';

const HOME = { lat: 39.6785327, lon: -75.654003 };

describe('destinationPoint', () => {
  it('moves north by the expected angle for bearing 0', () => {
    const end = destinationPoint(HOME, 0, 5);
    expect(end.lat).toBeCloseTo(39.7235, 3);
    expect(end.lon).toBeCloseTo(HOME.lon, 6);
  });

  it('moves east at home latitude for bearing 90', () => {
    const end = destinationPoint(HOME, 90, 5);
    expect(end.lat).toBeCloseTo(HOME.lat, 3);
    expect(end.lon).toBeCloseTo(-75.5956, 3);
  });

  it('keeps longitude in [-180, 180) across the antimeridian', () => {
    const end = destinationPoint({ lat: 0, lon: 179.99 }, 90, 5);
    expect(end.lon).toBeGreaterThan(-180);
    expect(end.lon).toBeLessThan(-179.9);
  });
});

describe('bearingWedge', () => {
  it('builds a closed ring starting and ending at the origin', () => {
    const ring = bearingWedge(HOME, 45, 15, 4, 8);
    expect(ring).toHaveLength(8 + 3);
    expect(ring[0]).toEqual(HOME);
    expect(ring.at(-1)).toEqual(HOME);
  });

  it('spans bearing minus and plus the half angle at the given length', () => {
    const ring = bearingWedge(HOME, 90, 15, 4, 8);
    const first = ring[1];
    const last = ring[ring.length - 2];
    const expectedFirst = destinationPoint(HOME, 75, 4);
    const expectedLast = destinationPoint(HOME, 105, 4);
    expect(first.lat).toBeCloseTo(expectedFirst.lat, 6);
    expect(first.lon).toBeCloseTo(expectedFirst.lon, 6);
    expect(last.lat).toBeCloseTo(expectedLast.lat, 6);
    expect(last.lon).toBeCloseTo(expectedLast.lon, 6);

    const middle = ring[5];
    const expectedMiddle = destinationPoint(HOME, 90, 4);
    expect(middle.lat).toBeCloseTo(expectedMiddle.lat, 6);
    expect(middle.lon).toBeCloseTo(expectedMiddle.lon, 6);
  });
});

describe('bearing length by signal strength', () => {
  it('gives S1 and S2 the longest wedges and S9+40 the shortest', () => {
    const lengths = BEARING_LENGTH_KM_BY_SIGNAL;
    const longest = Math.max(...Object.values(lengths));
    expect(lengths.S1).toBe(longest);
    expect(lengths.S2).toBe(longest - 1);
    expect(lengths['S9+40']).toBe(Math.min(...Object.values(lengths)));
  });

  it('shortens monotonically from S1 to S9+40', () => {
    const scale = SIGNAL_STRENGTHS.slice(SIGNAL_STRENGTHS.indexOf('S1'));
    for (let i = 1; i < scale.length; i++) {
      expect(BEARING_LENGTH_KM_BY_SIGNAL[scale[i]]).toBeLessThan(BEARING_LENGTH_KM_BY_SIGNAL[scale[i - 1]]);
    }
  });
});
