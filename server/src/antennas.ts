import { readFileSync } from 'node:fs';

export const ANTENNA_PATTERNS = ['omni', 'yagi', 'log_periodic', 'loop', 'doppler', 'other'] as const;
export type AntennaPattern = (typeof ANTENNA_PATTERNS)[number];

export interface AntennaModel {
  pattern: AntennaPattern;
  gain_dbi: number;
  beamwidth_deg: number | null;
  range_multiplier: number;
}

export interface AntennaConfig {
  reference_gain_dbi: number;
  measured_bearing_sigma_deg: number;
  antennas: Record<string, AntennaModel>;
}

export function loadAntennaConfig(path: URL): AntennaConfig {
  return parseAntennaConfig(JSON.parse(readFileSync(path, 'utf8')));
}

// Checks the shape of the antenna config, so a typo fails at startup rather than in a map.
export function parseAntennaConfig(value: unknown): AntennaConfig {
  const config = asRecord(value, 'config');
  const reference = finiteNumber(config.reference_gain_dbi, 'reference_gain_dbi');
  const measured = finiteNumber(config.measured_bearing_sigma_deg, 'measured_bearing_sigma_deg');
  if (measured < 0) throw new Error('measured_bearing_sigma_deg must be 0 or more');

  const antennas = asRecord(config.antennas, 'antennas');
  const names = Object.keys(antennas);
  if (names.length === 0) throw new Error('antennas must list at least one antenna type');

  const parsed: Record<string, AntennaModel> = {};
  for (const name of names) {
    parsed[name] = parseModel(name, antennas[name]);
  }
  return { reference_gain_dbi: reference, measured_bearing_sigma_deg: measured, antennas: parsed };
}

function parseModel(name: string, value: unknown): AntennaModel {
  const model = asRecord(value, `antennas.${name}`);
  const pattern = model.pattern;
  if (typeof pattern !== 'string' || !(ANTENNA_PATTERNS as readonly string[]).includes(pattern)) {
    throw new Error(`antennas.${name}.pattern must be one of ${ANTENNA_PATTERNS.join(', ')}`);
  }
  const gain = finiteNumber(model.gain_dbi, `antennas.${name}.gain_dbi`);
  const beamwidth = model.beamwidth_deg;

  const range = finiteNumber(model.range_multiplier, `antennas.${name}.range_multiplier`);
  if (range <= 0) throw new Error(`antennas.${name}.range_multiplier must be above 0`);

  if (pattern === 'omni') {
    if (beamwidth !== null) throw new Error(`antennas.${name}.beamwidth_deg must be null for an omni antenna`);
    return { pattern, gain_dbi: gain, beamwidth_deg: null, range_multiplier: range };
  }
  const width = finiteNumber(beamwidth, `antennas.${name}.beamwidth_deg`);
  if (width <= 0 || width > 360) throw new Error(`antennas.${name}.beamwidth_deg must be above 0 and at most 360`);
  return { pattern: pattern as AntennaPattern, gain_dbi: gain, beamwidth_deg: width, range_multiplier: range };
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} must be a number`);
  return value;
}
