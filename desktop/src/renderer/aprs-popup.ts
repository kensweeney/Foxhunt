import type { Map as MapLibreMap } from 'maplibre-gl';
import type { AprsStation } from '../shared/aprs';
import { showDetailPopup, type DetailRow } from './popup';

function valueOrDash(value: string | number | null, suffix = ''): string {
  return value === null ? '—' : `${value}${suffix}`;
}

export function showStationPopup(map: MapLibreMap, station: AprsStation, seenAt: number): void {
  const rows: DetailRow[] = [
    ['Call sign', station.call],
    ['Position', `${station.lat.toFixed(5)}, ${station.lon.toFixed(5)}`],
    ['Symbol', station.symbol],
    ['Course', valueOrDash(station.course, '°')],
    ['Speed', valueOrDash(station.speedKnots, ' kn')],
    ['Altitude', valueOrDash(station.altitudeFt, ' ft')],
    ['Report time', valueOrDash(station.timestamp)],
    ['Path', station.path],
    ['Comment', station.comment || '—'],
    ['Last heard', new Date(seenAt).toLocaleTimeString()],
  ];
  showDetailPopup(map, [station.lon, station.lat], rows);
}
