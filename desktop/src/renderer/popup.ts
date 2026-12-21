import { Popup, type Map as MapLibreMap } from 'maplibre-gl';
import { el } from './dom';

export type DetailRow = [label: string, value: string];

export function showDetailPopup(map: MapLibreMap, lngLat: [number, number], rows: DetailRow[]): void {
  const details = el('dl', { className: 'feature-details' }, rows.flatMap(([label, value]) => [
    el('dt', { textContent: label }),
    el('dd', { textContent: value }),
  ]));

  new Popup({ maxWidth: '320px' }).setLngLat(lngLat).setDOMContent(details).addTo(map);
}
