export const CALL_SIGN_PATTERN = /^[A-Z0-9/-]{3,12}$/;

export interface AprsArea {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface AprsStation {
  call: string;
  path: string;
  lat: number;
  lon: number;
  symbol: string;
  timestamp: string | null;
  course: number | null;
  speedKnots: number | null;
  altitudeFt: number | null;
  comment: string;
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max;
}

export function isAprsArea(value: unknown): value is AprsArea {
  if (typeof value !== 'object' || value === null) return false;
  const { north, south, east, west } = value as Record<string, unknown>;
  return (
    inRange(north, -90, 90) &&
    inRange(south, -90, 90) &&
    inRange(east, -180, 180) &&
    inRange(west, -180, 180)
  );
}
