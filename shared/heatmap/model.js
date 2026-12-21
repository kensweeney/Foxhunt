// Heat map model for bearing reports. Shared by the phone page and the desktop app.
// Pure functions, no DOM. Antenna settings come from GET /v1/foxhunt/antennas.

const MILES_PER_DEG_LAT = 69.0;
const RAD = Math.PI / 180;

// Range in miles for each reported S-unit: the mobile hunter column of HUNTER.md.
// S-units use the same upper-case keys as the report's signal, lower-cased on the wire.
const S_UNIT_BANDS = {
  S0: [15, 25], S1: [15, 25], S2: [15, 25], S3: [15, 25], S4: [15, 25], S5: [15, 25],
  S6: [8, 15], S7: [8, 15], S8: [8, 15], S9: [8, 15],
  'S9+10': [3, 8],
  'S9+20': [0.5, 3],
  'S9+30': [0.5, 3],
  'S9+40': [0.1, 0.5],
};

// dBm readings have no S-unit entry, so they get a mid-range band.
const DBM_BAND = [3, 8];

// Range in miles for a report's signal, before the antenna gain is applied.
export function bandForSignal(signal) {
  const key = String(signal).toUpperCase();
  return S_UNIT_BANDS[key] ?? DBM_BAND;
}

// Multiplier on the band for an antenna's gain. A receiver with more gain hears the same signal from farther away.
export function distanceFactor(gainDbi, referenceGainDbi) {
  return 10 ** ((gainDbi - referenceGainDbi) / 20);
}

function gaussian(d, sigma) {
  return Math.exp(-0.5 * (d / sigma) ** 2);
}

function angleDiff(a, b) {
  return ((a - b) % 360 + 540) % 360 - 180;
}

// Gain at cellBearing for a report at bearing, with spread sigma (degrees). Result is 0 to 1.
export function patternGain(pattern, cellBearing, bearing, sigma) {
  if (pattern === 'omni') return 1;
  if (pattern === 'loop' || pattern === 'doppler') {
    return Math.max(gaussian(angleDiff(cellBearing, bearing), sigma), gaussian(angleDiff(cellBearing, bearing + 180), sigma));
  }
  return gaussian(angleDiff(cellBearing, bearing), sigma);
}

// Spread for an antenna: its beam width combined with the reported bearing uncertainty.
export function bearingSpread(model, report, config) {
  if (model.beamwidth_deg == null) return 0;
  const antenna = model.beamwidth_deg / 2.355;
  const measured = report.bearing_uncertainty_deg ?? config.measured_bearing_sigma_deg;
  return Math.sqrt(antenna ** 2 + measured ** 2);
}

// Soft-edged band weight: 1 inside [dmin, dmax], falling off smoothly outside.
function bandWeight(d, dmin, dmax) {
  const soft = Math.max(0.05, 0.08 * dmax);
  return (1 / (1 + Math.exp(-(d - dmin) / soft))) * (1 / (1 + Math.exp((d - dmax) / soft)));
}

// Heat contributed by one report at a point. point and report both have lat and lon in degrees.
// Reports with no antenna_type, or one not in the config, use the "other" model.
export function reportWeight(point, report, config) {
  const model = config.antennas[report.antenna_type] ?? config.antennas.other;
  const north = (point.lat - report.lat) * MILES_PER_DEG_LAT;
  const east = (point.lon - report.lon) * MILES_PER_DEG_LAT * Math.cos(report.lat * RAD);
  const d = Math.hypot(east, north);
  if (d < 0.02) return 0;

  const cellBearing = (Math.atan2(east, north) / RAD + 360) % 360;
  // Gain sets the range against the reference antenna. Range multiplier covers other effects, such as antenna height.
  const factor = distanceFactor(model.gain_dbi, config.reference_gain_dbi) * model.range_multiplier;
  const [dmin, dmax] = bandForSignal(report.signal);
  const gain = patternGain(model.pattern, cellBearing, report.bearing, bearingSpread(model, report, config));
  return gain * bandWeight(d, dmin * factor, dmax * factor);
}

// Colour ramp for heat values from 0 to 1: transparent, then yellow, orange, and red.
const RAMP_STOPS = [
  [0, [255, 255, 178]],
  [0.35, [254, 204, 92]],
  [0.65, [253, 141, 60]],
  [1, [227, 26, 28]],
];

export function heatColour(t) {
  if (t < 0.02) return [0, 0, 0, 0];
  for (let i = 1; i < RAMP_STOPS.length; i++) {
    if (t <= RAMP_STOPS[i][0]) {
      const [t0, c0] = RAMP_STOPS[i - 1];
      const [t1, c1] = RAMP_STOPS[i];
      const f = (t - t0) / (t1 - t0);
      const c = c0.map((v, k) => v + (c1[k] - v) * f);
      return [c[0], c[1], c[2], Math.round(255 * Math.min(1, t * 1.6))];
    }
  }
  return [...RAMP_STOPS[RAMP_STOPS.length - 1][1], 255];
}

// Draws the heat for the geographic bounds into a canvas. bounds is { north, south, east, west } in degrees.
// Returns the peak value, so callers can see whether anything was drawn.
export function renderHeat(canvas, bounds, reports, config) {
  const width = canvas.width;
  const height = canvas.height;
  const context = canvas.getContext('2d');
  const values = new Float32Array(width * height);
  let peak = 0;

  for (let py = 0; py < height; py++) {
    const lat = bounds.north - ((py + 0.5) / height) * (bounds.north - bounds.south);
    for (let px = 0; px < width; px++) {
      const lon = bounds.west + ((px + 0.5) / width) * (bounds.east - bounds.west);
      let value = 0;
      for (const report of reports) value += reportWeight({ lat, lon }, report, config);
      values[py * width + px] = value;
      if (value > peak) peak = value;
    }
  }

  const image = context.createImageData(width, height);
  for (let i = 0; i < values.length; i++) {
    image.data.set(heatColour(peak ? values[i] / peak : 0), i * 4);
  }
  context.putImageData(image, 0, 0);
  return peak;
}
