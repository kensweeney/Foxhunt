import type { FeatureCollection } from 'geojson';
import type { GeoJSONSource, ImageSource, Map as MapLibreMap } from 'maplibre-gl';
import { writeFoxhunt } from './api';
import { FOX_ANTENNAS_URL, FOX_REPORT_URL } from './config';
import { showDetailPopup } from './popup';
import { openReportsList } from './reports-list';
import { foxhuntOverlay, overlayLayerId, syncOverlays } from './overlays';
import type { FoxhuntCommand, StoredReport } from '../shared/foxhunt';
import { renderHeat, type AntennaConfig } from '../../../shared/heatmap/model.js';

const REFRESH_INTERVAL_MS = 30 * 1000;
const HEAT_WINDOW_HOURS = 24;
const HEAT_SIZE = 512;
const HEAT_SOURCE = 'foxhunt-heat';
const HEAT_LAYER = 'foxhunt-heat';
const MOVE_DEBOUNCE_MS = 300;
const BLANK_IMAGE = (() => {
  const blank = document.createElement('canvas');
  blank.width = blank.height = 1;
  return blank.toDataURL();
})();

type Corners = [[number, number], [number, number], [number, number], [number, number]];

let map: MapLibreMap | null = null;
let antennaConfig: AntennaConfig | null = null;
let reports: StoredReport[] = [];
let heatOpacity = 0.6;
let latestRequest = 0;

export function initFoxhunt(instance: MapLibreMap): void {
  map = instance;
  void refreshFoxhunt();
  setInterval(() => void refreshFoxhunt(), REFRESH_INTERVAL_MS);
  instance.on('moveend', debounce(drawHeat, MOVE_DEBOUNCE_MS));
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

// Basemap style changes drop custom sources and layers, so this runs on every style load,
// after syncOverlays so the heat sits underneath the reporter points.
// Creates the heat source and layer when the style is ready. Returns true when they exist.
function ensureHeatLayer(instance: MapLibreMap): boolean {
  if (!instance.isStyleLoaded()) return false;
  if (!instance.getSource(HEAT_SOURCE)) {
    instance.addSource(HEAT_SOURCE, { type: 'image', url: BLANK_IMAGE, coordinates: viewCorners(instance) });
  }
  if (!instance.getLayer(HEAT_LAYER)) {
    const reporterLayer = overlayLayerId(foxhuntOverlay.id);
    instance.addLayer(
      {
        id: HEAT_LAYER,
        type: 'raster',
        source: HEAT_SOURCE,
        paint: { 'raster-opacity': heatOpacity, 'raster-fade-duration': 0 },
      },
      instance.getLayer(reporterLayer) ? reporterLayer : undefined,
    );
  }
  return true;
}

// Runs on every style load, after syncOverlays so the heat sits underneath the reporter points.
export function syncHeatLayer(instance: MapLibreMap): void {
  if (ensureHeatLayer(instance)) drawHeat();
}

export function setHeatOpacity(opacity: number): void {
  heatOpacity = opacity;
  if (map?.getLayer(HEAT_LAYER)) map.setPaintProperty(HEAT_LAYER, 'raster-opacity', opacity);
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

export async function refreshFoxhunt(): Promise<void> {
  if (!map) return;
  const request = ++latestRequest;
  try {
    const collection = await getJson<FeatureCollection>(FOX_REPORT_URL);
    if (request !== latestRequest) return;
    foxhuntOverlay.data = {
      type: 'FeatureCollection',
      features: collection.features.filter((feature) => feature.properties?.kind === 'reporter'),
    };
    syncOverlays(map);
    syncHeatLayer(map);

    // The heat needs the full records: antenna type, signal, and uncertainty.
    if (!antennaConfig) antennaConfig = await getJson<AntennaConfig>(FOX_ANTENNAS_URL);
    const listed = await getJson<{ reports: StoredReport[] }>(`${FOX_REPORT_URL}/list`);
    if (request !== latestRequest) return;
    const since = Date.now() - HEAT_WINDOW_HOURS * 3_600_000;
    reports = listed.reports.filter((report) => Date.parse(report.obs_time) >= since);
    drawHeat();
  } catch (error) {
    console.warn('Foxhunt refresh failed; keeping last data', error);
  }
}

function drawHeat(): void {
  if (!map || !antennaConfig || !ensureHeatLayer(map)) return;
  const bounds = map.getBounds();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = HEAT_SIZE;
  renderHeat(
    canvas,
    { north: bounds.getNorth(), south: bounds.getSouth(), east: bounds.getEast(), west: bounds.getWest() },
    reports,
    antennaConfig,
  );
  map.getSource<ImageSource>(HEAT_SOURCE)?.updateImage({
    url: canvas.toDataURL('image/png'),
    coordinates: viewCorners(map),
  });
}

function viewCorners(instance: MapLibreMap): Corners {
  const bounds = instance.getBounds();
  return [
    [bounds.getWest(), bounds.getNorth()],
    [bounds.getEast(), bounds.getNorth()],
    [bounds.getEast(), bounds.getSouth()],
    [bounds.getWest(), bounds.getSouth()],
  ];
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`server responded ${response.status}`);
  return (await response.json()) as T;
}

function debounce(fn: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };
}

// Only used for types; the reporter source is still GeoJSON.
export type { GeoJSONSource };
