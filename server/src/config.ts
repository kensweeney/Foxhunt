export const PORT = Number(process.env.PORT ?? 8080);
export const HTTPS_PORT = Number(process.env.HTTPS_PORT ?? 443);
export const HOST = '0.0.0.0';
export const SERVER_VERSION = '0.1.0';
export const DATABASE_PATH = 'data/foxhunt.sqlite';
export const CORS_ORIGINS = ['null', 'http://localhost:5173'];

// Full opening angle of the bearing wedge, in degrees. Covers antenna beamwidth and multipath error.
export const MIN_WEDGE_WIDTH_DEGREES = 2;
export const MAX_WEDGE_WIDTH_DEGREES = 30;
export const DEFAULT_WEDGE_WIDTH_DEGREES = 30;

// Vertices along the wedge's outer arc.
export const BEARING_ARC_STEPS = 8;

// Bounds for the `lengthScale` query parameter. 1 is the signal-based length.
export const MIN_WEDGE_LENGTH_SCALE = 0.1;
export const MAX_WEDGE_LENGTH_SCALE = 8;

// Largest bbox span allowed per axis, in degrees.
export const MAX_BBOX_SPAN_DEGREES = 10;

// Default time window for GET when no `since` is given.
export const DEFAULT_WINDOW_HOURS = 24;
