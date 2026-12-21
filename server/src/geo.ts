const EARTH_RADIUS_KM = 6371;

export interface LatLon {
  lat: number;
  lon: number;
}

export function destinationPoint(origin: LatLon, bearingDegrees: number, distanceKm: number): LatLon {
  const angular = distanceKm / EARTH_RADIUS_KM;
  const theta = toRadians(bearingDegrees);
  const phi1 = toRadians(origin.lat);
  const lambda1 = toRadians(origin.lon);

  const sinPhi2 =
    Math.sin(phi1) * Math.cos(angular) + Math.cos(phi1) * Math.sin(angular) * Math.cos(theta);
  const phi2 = Math.asin(sinPhi2);
  const lambda2 =
    lambda1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(angular) * Math.cos(phi1),
      Math.cos(angular) - Math.sin(phi1) * sinPhi2,
    );

  return { lat: toDegrees(phi2), lon: normalizeLongitude(toDegrees(lambda2)) };
}

// Closed ring: the origin, the outer arc from bearing-halfAngle to bearing+halfAngle, back to the origin.
export function bearingWedge(
  origin: LatLon,
  bearingDegrees: number,
  halfAngleDegrees: number,
  lengthKm: number,
  arcSteps: number,
): LatLon[] {
  const start = bearingDegrees - halfAngleDegrees;
  const span = 2 * halfAngleDegrees;
  const ring: LatLon[] = [origin];
  for (let step = 0; step <= arcSteps; step++) {
    ring.push(destinationPoint(origin, start + (span * step) / arcSteps, lengthKm));
  }
  ring.push(origin);
  return ring;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function toDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}

function normalizeLongitude(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}
