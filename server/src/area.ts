// Area of interest: a centre given as a Maidenhead locator, and a radius in kilometres.

export interface AreaOfInterest {
  centre: { lat: number; lon: number };
  locator: string;
  radiusKm: number;
}

const MAX_RADIUS_KM = 2000;
const LOCATOR_PATTERN = /^[A-R]{2}([0-9]{2}([A-X]{2}([0-9]{2})?)?)?$/i;

// Centre of a Maidenhead locator (2, 4, 6, or 8 characters). Letters are case-insensitive.
export function maidenheadCentre(locator: string): { lat: number; lon: number } {
  if (!LOCATOR_PATTERN.test(locator) || locator.length % 2 !== 0) {
    throw new Error(`"${locator}" is not a Maidenhead locator (2, 4, 6, or 8 characters, such as FM29 or FM29ab)`);
  }
  const s = locator.toUpperCase();
  const letter = (i: number) => s.charCodeAt(i) - 65;
  const digit = (i: number) => s.charCodeAt(i) - 48;

  // Field: 20 degrees of longitude, 10 of latitude.
  let lon = -180 + letter(0) * 20;
  let lat = -90 + letter(1) * 10;
  let lonStep = 20;
  let latStep = 10;

  if (s.length >= 4) {
    lon += digit(2) * 2;
    lat += digit(3) * 1;
    lonStep = 2;
    latStep = 1;
  }
  if (s.length >= 6) {
    lon += letter(4) * (2 / 24);
    lat += letter(5) * (1 / 24);
    lonStep = 2 / 24;
    latStep = 1 / 24;
  }
  if (s.length >= 8) {
    lon += digit(6) * (2 / 240);
    lat += digit(7) * (1 / 240);
    lonStep = 2 / 240;
    latStep = 1 / 240;
  }

  // The centre of the smallest square given.
  return { lat: lat + latStep / 2, lon: lon + lonStep / 2 };
}

// Reads the area of interest from the environment. Both values are optional; both must be set together.
export function areaFromEnv(locator: string | undefined, radius: string | undefined): AreaOfInterest | null {
  if (!locator && !radius) return null;
  if (!locator || !radius) throw new Error('FOXHUNT_CENTRE and FOXHUNT_RADIUS_KM must be set together');

  const radiusKm = Number(radius);
  if (!Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > MAX_RADIUS_KM) {
    throw new Error(`FOXHUNT_RADIUS_KM must be above 0 and at most ${MAX_RADIUS_KM}`);
  }
  return { centre: maidenheadCentre(locator.trim()), locator: locator.trim().toUpperCase(), radiusKm };
}
