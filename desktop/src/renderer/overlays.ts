import type { FeatureCollection } from 'geojson';
import type { GeoJSONSource, LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';

export interface Overlay {
  id: string;
  name: string;
  kind: 'fill' | 'circle';
  color: string;
  data: FeatureCollection;
  visible: boolean;
  opacity: number;
  labelProperty?: string;
}

export const foxhuntOverlay: Overlay = {
  id: 'foxhunt',
  name: 'Foxhunt',
  kind: 'circle',
  color: '#8e44ad',
  labelProperty: 'team',
  data: { type: 'FeatureCollection', features: [] },
  visible: true,
  opacity: 0.9,
};

export const foxhuntBearingsOverlay: Overlay = {
  id: 'foxhunt-bearings',
  name: 'Fox bearings',
  kind: 'fill',
  color: '#8e44ad',
  data: { type: 'FeatureCollection', features: [] },
  visible: true,
  opacity: 0.2,
};

export const aprsOverlay: Overlay = {
  id: 'aprs',
  name: 'APRS',
  kind: 'circle',
  color: '#16a085',
  labelProperty: 'call',
  data: { type: 'FeatureCollection', features: [] },
  visible: true,
  opacity: 0.9,
};

export const overlays: Overlay[] = [foxhuntBearingsOverlay, foxhuntOverlay, aprsOverlay];

function layerSpec(overlay: Overlay): LayerSpecification {
  const id = `overlay-${overlay.id}`;
  if (overlay.kind === 'fill') {
    return {
      id,
      type: 'fill',
      source: id,
      paint: { 'fill-color': overlay.color, 'fill-opacity': overlay.opacity },
    };
  }

  return {
    id,
    type: 'circle',
    source: id,
    paint: {
      'circle-color': overlay.color,
      'circle-radius': 6,
      'circle-stroke-width': 2,
      'circle-stroke-color': '#ffffff',
      'circle-opacity': overlay.opacity,
    },
  };
}

export function overlayLayerId(id: string): string {
  return `overlay-${id}`;
}

function labelLayerSpec(
  id: string,
  source: string,
  labelProperty: string,
  opacity: number,
): LayerSpecification {
  return {
    id,
    type: 'symbol',
    source,
    layout: {
      'text-field': ['get', labelProperty],
      'text-font': ['Noto Sans Regular'],
      'text-size': 11,
      'text-anchor': 'top',
      'text-offset': [0, 1.1],
    },
    paint: {
      'text-color': '#222',
      'text-halo-color': '#fff',
      'text-halo-width': 1.5,
      'text-opacity': opacity,
    },
  };
}

const OPACITY_PROPERTY = {
  fill: 'fill-opacity',
  circle: 'circle-opacity',
} as const;

// Basemap style changes drop custom sources and layers, so this runs again on every style load.
export function syncOverlays(map: MapLibreMap): void {
  if (!map.isStyleLoaded()) return;

  for (const overlay of overlays) {
    const id = overlayLayerId(overlay.id);
    const source = map.getSource<GeoJSONSource>(id);
    if (source) {
      source.setData(overlay.data);
    } else {
      map.addSource(id, { type: 'geojson', data: overlay.data });
    }

    const visibility = overlay.visible ? 'visible' : 'none';
    if (!map.getLayer(id)) map.addLayer(layerSpec(overlay));
    map.setLayoutProperty(id, 'visibility', visibility);
    const opacityProp = OPACITY_PROPERTY[overlay.kind];
    map.setPaintProperty(id, opacityProp, overlay.opacity);

    if (overlay.labelProperty) {
      const labelId = `${id}-labels`;
      if (!map.getLayer(labelId)) {
        map.addLayer(labelLayerSpec(labelId, id, overlay.labelProperty, overlay.opacity));
      }
      map.setLayoutProperty(labelId, 'visibility', visibility);
      map.setPaintProperty(labelId, 'text-opacity', overlay.opacity);
    }
  }
}
