import type { Map as MapLibreMap } from 'maplibre-gl';
import { el } from '../dom';
import { DEFAULT_VIEW } from '../map';
import { connectAprs } from '../aprs';
import { normalizeCallSign, setCallSign } from '../station';
import { mountFoxReport } from './fox-report';

const COORD_PATTERN = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;

export function mountNavigation(container: HTMLElement, map: MapLibreMap): void {
  const callSignStatus = el('p', { className: 'status' });
  const callSignError = el('p', { className: 'error' });
  const callSignInput = el('input', {
    id: 'callsign',
    type: 'text',
    placeholder: 'e.g. W1AW',
    autocomplete: 'off',
  });

  const callSignForm = el('form', { className: 'callsign' }, [
    callSignInput,
    el('button', { type: 'submit', textContent: 'SET' }),
  ]);

  callSignForm.addEventListener('submit', (event) => {
    event.preventDefault();
    callSignError.textContent = '';

    const value = normalizeCallSign(callSignInput.value);
    if (!value) {
      callSignError.textContent = 'Use 3–12 letters, digits, "/" or "-".';
      return;
    }

    setCallSign(value);
    connectAprs(value);
    callSignInput.value = value;
    callSignStatus.textContent = `Call sign: ${value}`;
  });

  const status = el('p', { className: 'status' });
  const error = el('p', { className: 'error' });
  const input = el('input', {
    type: 'text',
    placeholder: 'lat, lon',
    ariaLabel: 'Coordinates',
  });

  const form = el('form', { className: 'goto' }, [
    input,
    el('button', { type: 'submit', textContent: 'Go' }),
  ]);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    error.textContent = '';

    const match = COORD_PATTERN.exec(input.value);
    if (!match) {
      error.textContent = 'Enter coordinates as "lat, lon".';
      return;
    }

    const lat = Number(match[1]);
    const lon = Number(match[2]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      error.textContent = 'Latitude must be within ±90 and longitude within ±180.';
      return;
    }

    map.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 14) });
  });

  const buttons = el('div', { className: 'buttons' }, [
    el('button', {
      textContent: 'Home',
      onclick: () => map.flyTo({ center: DEFAULT_VIEW.center, zoom: DEFAULT_VIEW.zoom }),
    }),
    el('button', {
      textContent: 'Reset north',
      onclick: () => map.easeTo({ bearing: 0, pitch: 0 }),
    }),
    el('button', { textContent: 'Zoom in', onclick: () => map.zoomIn() }),
    el('button', { textContent: 'Zoom out', onclick: () => map.zoomOut() }),
  ]);

  const updateStatus = (): void => {
    const center = map.getCenter();
    status.textContent =
      `Center ${center.lat.toFixed(5)}, ${center.lng.toFixed(5)} · ` +
      `Zoom ${map.getZoom().toFixed(2)} · Bearing ${map.getBearing().toFixed(0)}°`;
  };
  map.on('moveend', updateStatus);
  updateStatus();

  const callSignGroup = el('div', { className: 'group' }, [
    el('label', { htmlFor: 'callsign', className: 'group-title', textContent: 'Call Sign' }),
    callSignForm,
    callSignError,
    callSignStatus,
  ]);

  const foxGroup = el('div', { className: 'group' });
  mountFoxReport(foxGroup, map);

  container.append(
    el('h2', { textContent: 'Navigation' }),
    callSignGroup,
    foxGroup,
    form,
    error,
    buttons,
    status,
  );
}
