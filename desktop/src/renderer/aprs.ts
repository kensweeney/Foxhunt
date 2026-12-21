import type { Feature, FeatureCollection, Point } from 'geojson';
import type { LngLatBounds, Map as MapLibreMap } from 'maplibre-gl';
import type { AprsArea, AprsStation } from '../shared/aprs';
import { aprsOverlay, overlayLayerId, syncOverlays } from './overlays';
import { showStationPopup } from './aprs-popup';

const STATION_TTL_MS = 30 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 1000;
const AREA_SCALE = Math.SQRT2;

interface Heard {
  station: AprsStation;
  seenAt: number;
}

const heard = new Map<string, Heard>();
let map: MapLibreMap | null = null;
let sentArea: AprsArea | null = null;

export function initAprs(instance: MapLibreMap): void {
  map = instance;
  window.aprs.onStations(onStations);
  instance.on('moveend', onMoveEnd);

  const layerId = overlayLayerId(aprsOverlay.id);
  instance.on('click', layerId, (event) => {
    const call = event.features?.[0]?.properties.call;
    const entry = typeof call === 'string' ? heard.get(call) : undefined;
    if (entry) showStationPopup(instance, entry.station, entry.seenAt);
  });
  instance.on('mouseenter', layerId, () => {
    instance.getCanvas().style.cursor = 'pointer';
  });
  instance.on('mouseleave', layerId, () => {
    instance.getCanvas().style.cursor = '';
  });

  setInterval(() => {
    prune(Date.now());
    render();
  }, PRUNE_INTERVAL_MS);
}

export function connectAprs(callSign: string): void {
  if (!map) return;
  sentArea = areaAround(map);
  window.aprs.connect(callSign, sentArea);
}

function onStations(batch: AprsStation[]): void {
  const now = Date.now();
  for (const station of batch) heard.set(station.call, { station, seenAt: now });
  prune(now);
  render();
}

function onMoveEnd(): void {
  if (!map || !sentArea || covers(sentArea, map.getBounds())) return;
  sentArea = areaAround(map);
  window.aprs.setArea(sentArea);
  prune(Date.now());
  render();
}

function prune(now: number): void {
  for (const [call, entry] of heard) {
    const expired = now - entry.seenAt > STATION_TTL_MS;
    const outside = sentArea !== null && !inArea(sentArea, entry.station.lat, entry.station.lon);
    if (expired || outside) heard.delete(call);
  }
}

function render(): void {
  if (!map) return;
  const features: Feature<Point>[] = [...heard.values()].map(({ station }) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [station.lon, station.lat] },
    properties: { call: station.call },
  }));
  aprsOverlay.data = { type: 'FeatureCollection', features } satisfies FeatureCollection<Point>;
  syncOverlays(map);
}

function areaAround(instance: MapLibreMap): AprsArea {
  const bounds = instance.getBounds();
  const center = instance.getCenter();
  const halfLat = ((bounds.getNorth() - bounds.getSouth()) / 2) * AREA_SCALE;
  const halfLon = ((bounds.getEast() - bounds.getWest()) / 2) * AREA_SCALE;
  return {
    north: clamp(center.lat + halfLat, -90, 90),
    south: clamp(center.lat - halfLat, -90, 90),
    east: clamp(center.lng + halfLon, -180, 180),
    west: clamp(center.lng - halfLon, -180, 180),
  };
}

function covers(area: AprsArea, bounds: LngLatBounds): boolean {
  return (
    bounds.getNorth() <= area.north &&
    bounds.getSouth() >= area.south &&
    bounds.getEast() <= area.east &&
    bounds.getWest() >= area.west
  );
}

function inArea(area: AprsArea, lat: number, lon: number): boolean {
  return lat <= area.north && lat >= area.south && lon <= area.east && lon >= area.west;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
