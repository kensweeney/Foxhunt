import type { Map as MapLibreMap } from 'maplibre-gl';
import { el } from '../dom';
import { BASEMAPS } from '../map';
import { foxhuntBearingsOverlay, overlays, syncOverlays } from '../overlays';
import { wedgeSettingsRows } from './wedge-settings';

export function mountLayerTree(container: HTMLElement, map: MapLibreMap): void {
  const basemapGroup = el('div', { className: 'group' }, [
    el('div', { className: 'group-title', textContent: 'Basemap' }),
    ...BASEMAPS.map((basemap, index) =>
      el('label', {}, [
        el('input', {
          type: 'radio',
          name: 'basemap',
          value: basemap.id,
          checked: index === 0,
          onchange: () => map.setStyle(basemap.url),
        }),
        basemap.label,
      ]),
    ),
  ]);

  const overlayGroup = el('div', { className: 'group' }, [
    el('div', { className: 'group-title', textContent: 'Overlays' }),
    ...overlays.flatMap((overlay) => {
      const row = el('div', { className: 'layer-row' }, [
        el('label', {}, [
          el('input', {
            type: 'checkbox',
            checked: overlay.visible,
            onchange: (event: Event) => {
              overlay.visible = (event.target as HTMLInputElement).checked;
              syncOverlays(map);
            },
          }),
          overlay.name,
        ]),
        el('input', {
          type: 'range',
          min: '0',
          max: '1',
          step: '0.05',
          value: String(overlay.opacity),
          title: 'Opacity',
          oninput: (event: Event) => {
            overlay.opacity = Number((event.target as HTMLInputElement).value);
            syncOverlays(map);
          },
        }),
      ]);
      return overlay === foxhuntBearingsOverlay ? [row, ...wedgeSettingsRows()] : [row];
    }),
  ]);

  container.append(el('h2', { textContent: 'Layers' }), basemapGroup, overlayGroup);
}
