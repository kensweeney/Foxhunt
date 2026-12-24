import { describe, expect, it } from 'vitest';
import { areaFromEnv, maidenheadCentre } from '../src/area.js';

function near(actual: { lat: number; lon: number }, lat: number, lon: number) {
  expect(actual.lat).toBeCloseTo(lat, 3);
  expect(actual.lon).toBeCloseTo(lon, 3);
}

describe('Maidenhead centre', () => {
  it('finds the centre of a 2-character field', () => {
    near(maidenheadCentre('FN'), 45, -70);
  });

  it('finds the centre of a 4-character square', () => {
    near(maidenheadCentre('FN31'), 41.5, -73);
  });

  it('finds the centre of a 6-character subsquare', () => {
    near(maidenheadCentre('FN31pr'), 41.7292, -72.7083);
  });

  it('accepts lower-case letters', () => {
    near(maidenheadCentre('fn31PR'), 41.7292, -72.7083);
  });

  it('finds the centre of an 8-character extended square', () => {
    // The extended square is a tenth of the subsquare, in its lower-left corner.
    near(maidenheadCentre('FN31pr00'), 41.7104, -72.7458);
  });

  it.each(['F', 'FN3', 'FNN1', 'ZZ31', 'FN3X', 'FN31p', 'FN31pr0'])('rejects %s', (locator) => {
    expect(() => maidenheadCentre(locator)).toThrow(/Maidenhead/);
  });
});

describe('area of interest from the environment', () => {
  it('is off when neither value is set', () => {
    expect(areaFromEnv(undefined, undefined)).toBeNull();
  });

  it('needs both values together', () => {
    expect(() => areaFromEnv('FN31pr', undefined)).toThrow(/together/);
    expect(() => areaFromEnv(undefined, '100')).toThrow(/together/);
  });

  it('reads the locator and radius', () => {
    expect(areaFromEnv('fn31pr', '150')).toEqual({
      centre: expect.any(Object),
      locator: 'FN31PR',
      radiusKm: 150,
    });
  });

  it.each(['0', '-5', 'far', '2001'])('rejects radius %s', (radius) => {
    expect(() => areaFromEnv('FN31pr', radius)).toThrow(/FOXHUNT_RADIUS_KM/);
  });
});
