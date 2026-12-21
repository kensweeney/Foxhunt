import type { FeatureCollection, Point, Polygon } from 'geojson';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { writeFoxhunt } from './api';
import { FOX_REPORT_URL, FOX_SETTINGS_URL } from './config';
import { showDetailPopup } from './popup';
import { openReportsList } from './reports-list';
import { foxhuntBearingsOverlay, foxhuntOverlay, overlayLayerId, syncOverlays } from './overlays';
import type { FoxhuntCommand } from '../shared/foxhunt';

const REFRESH_INTERVAL_MS = 30 * 1000;
const WEDGE_SLIDER_DEBOUNCE_MS = 150;

export const WEDGE_LENGTH_SCALE_MIN = 0.1;
export const WEDGE_LENGTH_SCALE_MAX = 8;
export const WEDGE_LENGTH_SCALE_DEFAULT = 0.5;
export const WEDGE_WIDTH_MIN_DEGREES = 2;
export const WEDGE_WIDTH_MAX_DEGREES = 30;
export const WEDGE_WIDTH_DEFAULT_DEGREES = 30;

type FoxFeatures = FeatureCollection<Point | Polygon, { kind: 'reporter' | 'bearing' }>;

export interface FoxhuntSettings {
  mobileWedgeLengthScale: number;
  mobileWedgeWidthDegrees: number;
}

let map: MapLibreMap | null = null;
let wedgeLengthScale = WEDGE_LENGTH_SCALE_DEFAULT;
let wedgeWidthDegrees = WEDGE_WIDTH_DEFAULT_DEGREES;
let wedgeRefreshTimer: ReturnType<typeof setTimeout> | undefined;
let latestRequest = 0;

export function initFoxhunt(instance: MapLibreMap): void {
  map = instance;
  void refreshFoxhunt();
  setInterval(() => void refreshFoxhunt(), REFRESH_INTERVAL_MS);
  window.foxhunt.onCommand((command: FoxhuntCommand) => {
    if (command === 'reset') void resetFoxhunt();
    else if (command === 'list') openReportsList(() => void refreshFoxhunt());
  });

  const layerId = overlayLayerId(foxhuntOverlay.id);
  instance.on('click', layerId, (event) => {
    const feature = event.features?.[0];
    if (!feature || feature.geometry.type !== 'Point') return;
    const [lon, lat] = feature.geometry.coordinates;
    const { team, callsigns, bearing, signal, obs_time } = feature.properties;
    showDetailPopup(instance, [lon, lat], [
      ['Team', String(team)],
      ['Call signs', String(callsigns)],
      ['Position', `${lat.toFixed(5)}, ${lon.toFixed(5)}`],
      ['Bearing', `${bearing}°`],
      ['Signal', String(signal).toUpperCase()],
      ['Reported', new Date(String(obs_time)).toLocaleString()],
    ]);
  });
  instance.on('mouseenter', layerId, () => {
    instance.getCanvas().style.cursor = 'pointer';
  });
  instance.on('mouseleave', layerId, () => {
    instance.getCanvas().style.cursor = '';
  });
}

export async function resetFoxhunt(): Promise<void> {
  if (!window.confirm('Delete all foxhunt reports from the server? This cannot be undone.')) return;
  try {
    const response = await writeFoxhunt(FOX_REPORT_URL, { method: 'DELETE' });
    if (!response.ok) throw new Error(`server responded ${response.status}`);
    await refreshFoxhunt();
  } catch (error) {
    console.warn('Foxhunt reset failed', error);
    window.alert('Could not reset foxhunt data. Is the server running?');
  }
}

export function setWedgeLengthScale(scale: number): void {
  wedgeLengthScale = scale;
  scheduleRefresh();
}

export function setWedgeWidth(degrees: number): void {
  wedgeWidthDegrees = degrees;
  scheduleRefresh();
}

export async function loadWedgeSettings(): Promise<FoxhuntSettings> {
  const response = await fetch(FOX_SETTINGS_URL);
  if (!response.ok) throw new Error(`server responded ${response.status}`);
  const settings = (await response.json()) as FoxhuntSettings;
  wedgeLengthScale = settings.mobileWedgeLengthScale;
  wedgeWidthDegrees = settings.mobileWedgeWidthDegrees;
  scheduleRefresh();
  return settings;
}

export async function saveWedgeSettings(): Promise<void> {
  const settings: FoxhuntSettings = {
    mobileWedgeLengthScale: wedgeLengthScale,
    mobileWedgeWidthDegrees: wedgeWidthDegrees,
  };
  const response = await writeFoxhunt(FOX_SETTINGS_URL, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  if (!response.ok) throw new Error(`server responded ${response.status}`);
}

function scheduleRefresh(): void {
  clearTimeout(wedgeRefreshTimer);
  wedgeRefreshTimer = setTimeout(() => void refreshFoxhunt(), WEDGE_SLIDER_DEBOUNCE_MS);
}

export async function refreshFoxhunt(): Promise<void> {
  if (!map) return;
  const request = ++latestRequest;
  try {
    const query = `lengthScale=${wedgeLengthScale}&wedgeWidth=${wedgeWidthDegrees}`;
    const response = await fetch(`${FOX_REPORT_URL}?${query}`);
    if (!response.ok) throw new Error(`server responded ${response.status}`);
    const collection = (await response.json()) as FoxFeatures;
    if (request !== latestRequest) return;

    const byKind = (kind: 'reporter' | 'bearing'): FeatureCollection => ({
      type: 'FeatureCollection',
      features: collection.features.filter((feature) => feature.properties.kind === kind),
    });
    foxhuntOverlay.data = byKind('reporter');
    foxhuntBearingsOverlay.data = byKind('bearing');
    syncOverlays(map);
  } catch (error) {
    console.warn('Foxhunt refresh failed; keeping last data', error);
  }
}
