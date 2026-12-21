import { Map as MapLibreMap, ScaleControl } from 'maplibre-gl';

export interface Basemap {
  id: string;
  label: string;
  url: string;
}

export const BASEMAPS: Basemap[] = [
  { id: 'liberty', label: 'Liberty', url: 'https://tiles.openfreemap.org/styles/liberty' },
  { id: 'bright', label: 'Bright', url: 'https://tiles.openfreemap.org/styles/bright' },
  { id: 'positron', label: 'Positron', url: 'https://tiles.openfreemap.org/styles/positron' },
];

export const DEFAULT_VIEW = {
  center: [-75.654003, 39.6785327] as [number, number],
  zoom: 14,
};

export function createMap(container: HTMLElement, basemap: Basemap): MapLibreMap {
  const map = new MapLibreMap({
    container,
    style: basemap.url,
    center: DEFAULT_VIEW.center,
    zoom: DEFAULT_VIEW.zoom,
  });
  map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');
  return map;
}
