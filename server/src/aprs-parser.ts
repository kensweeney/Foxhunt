// Parser for APRS-IS lines in TNC-2 form ("SRC>DEST,PATH:payload"). Ported from desktop/src/main/aprs-parser.ts.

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

const POSITION_LENGTH = 19;
const UNCOMPRESSED_POSITION = /^(\d{2})(\d{2}\.\d{2})([NS])(.)(\d{3})(\d{2}\.\d{2})([EW])(.)$/;
const COURSE_SPEED = /^(\d{3})\/(\d{3})/;
const ALTITUDE = /\/A=(-\d{5}|\d{6})/;

function positionStart(payload: string): number | null {
  switch (payload[0]) {
    case '!':
    case '=':
      return 1;
    case '/':
    case '@':
      return 8;
    default:
      return null;
  }
}

function decodeComment(comment: string): Pick<AprsStation, 'course' | 'speedKnots' | 'altitudeFt'> {
  const courseSpeed = COURSE_SPEED.exec(comment);
  const altitude = ALTITUDE.exec(comment);
  return {
    course: courseSpeed ? Number(courseSpeed[1]) : null,
    speedKnots: courseSpeed ? Number(courseSpeed[2]) : null,
    altitudeFt: altitude ? Number(altitude[1]) : null,
  };
}

// Only uncompressed position reports are decoded. Other lines return null.
export function parseAprsLine(line: string): AprsStation | null {
  const colon = line.indexOf(':');
  const arrow = line.indexOf('>');
  if (colon < 0 || arrow <= 0 || arrow > colon) return null;

  const payload = line.slice(colon + 1);
  const start = positionStart(payload);
  if (start === null) return null;

  const match = UNCOMPRESSED_POSITION.exec(payload.slice(start, start + POSITION_LENGTH));
  if (!match) return null;

  const [, latDeg, latMin, latHemi, symbolTable, lonDeg, lonMin, lonHemi, symbolCode] = match;
  const lat = (Number(latDeg) + Number(latMin) / 60) * (latHemi === 'S' ? -1 : 1);
  const lon = (Number(lonDeg) + Number(lonMin) / 60) * (lonHemi === 'W' ? -1 : 1);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;

  const comment = payload.slice(start + POSITION_LENGTH).trim();
  return {
    call: line.slice(0, arrow),
    path: line.slice(arrow + 1, colon),
    lat,
    lon,
    symbol: `${symbolTable}${symbolCode}`,
    timestamp: start === 8 ? payload.slice(1, 8) : null,
    comment,
    ...decodeComment(comment),
  };
}
