export interface AntennaModel {
  pattern: 'omni' | 'yagi' | 'log_periodic' | 'loop' | 'doppler' | 'other';
  gain_dbi: number;
  beamwidth_deg: number | null;
  range_multiplier: number;
}

export interface AntennaConfig {
  reference_gain_dbi: number;
  measured_bearing_sigma_deg: number;
  antennas: Record<string, AntennaModel>;
}

export interface HeatReport {
  lat: number;
  lon: number;
  bearing: number;
  signal: string;
  antenna_type?: string;
  bearing_uncertainty_deg?: number;
}

export interface Bounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export function bandForSignal(signal: string): [number, number];
export function distanceFactor(gainDbi: number, referenceGainDbi: number): number;
export function patternGain(pattern: string, cellBearing: number, bearing: number, sigma: number): number;
export function bearingSpread(model: AntennaModel, report: HeatReport, config: AntennaConfig): number;
export function reportWeight(point: { lat: number; lon: number }, report: HeatReport, config: AntennaConfig): number;
export function heatColour(t: number): [number, number, number, number];
export function renderHeat(canvas: HTMLCanvasElement, bounds: Bounds, reports: HeatReport[], config: AntennaConfig): number;
