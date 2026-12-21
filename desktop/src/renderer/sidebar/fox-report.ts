import type { Map as MapLibreMap, MapMouseEvent } from 'maplibre-gl';
import { writeFoxhunt } from '../api';
import { FOX_REPORT_URL } from '../config';
import { antennaOptions, loadAntennaConfig } from '../antennas';
import { el } from '../dom';
import { refreshFoxhunt } from '../foxhunt';
import { getCallSign } from '../station';
import { SIGNAL_STRENGTHS, type FoxReportBody } from '../../shared/foxhunt';

function parseNumber(raw: string): number | null {
  if (raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function mountFoxReport(container: HTMLElement, map: MapLibreMap): void {
  const status = el('p', { className: 'status' });
  const error = el('p', { className: 'error' });

  const dialog = el('dialog', { className: 'fox-dialog' });
  const dialogError = el('p', { className: 'error' });

  const bearingInput = el('input', {
    type: 'number',
    min: '0',
    max: '359.9',
    step: '0.1',
    required: true,
    placeholder: '0 – 359.9',
  });

  const signalSelect = el('select', { required: true }, [
    el('option', { value: '', textContent: 'Select…' }),
    ...SIGNAL_STRENGTHS.map((value) => el('option', { value, textContent: value })),
  ]);

  const antennaSelect = el('select', { required: true }, [el('option', { value: 'other', textContent: 'other' })]);
  void loadAntennaConfig().then((config) => antennaSelect.replaceChildren(...antennaOptions(config, 'other')));

  const latInput = el('input', {
    type: 'number',
    min: '-90',
    max: '90',
    step: 'any',
    required: true,
    placeholder: '-90 to 90',
  });

  const lonInput = el('input', {
    type: 'number',
    min: '-180',
    max: '180',
    step: 'any',
    required: true,
    placeholder: '-180 to 180',
  });

  const startPickingLocation = (): void => {
    dialog.close();
    status.textContent = 'Click the map to set the location. Press Esc to cancel.';
    map.getCanvas().style.cursor = 'crosshair';

    const finish = (): void => {
      map.off('click', onMapClick);
      document.removeEventListener('keydown', onKeydown);
      map.getCanvas().style.cursor = '';
      status.textContent = '';
      dialog.showModal();
    };

    const onMapClick = (event: MapMouseEvent): void => {
      latInput.value = event.lngLat.lat.toFixed(6);
      lonInput.value = event.lngLat.lng.toFixed(6);
      finish();
    };

    const onKeydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') finish();
    };

    map.on('click', onMapClick);
    document.addEventListener('keydown', onKeydown);
  };

  const pickOnMapButton = el('button', {
    type: 'button',
    textContent: 'Pick on map',
    onclick: startPickingLocation,
  });

  const submitButton = el('button', { type: 'submit', textContent: 'Send report', className: 'primary' });

  const form = el('form', { className: 'fox-form' }, [
    el('h2', { textContent: 'Fox Report' }),
    el('label', {}, ['Antenna', antennaSelect]),
    el('label', {}, ['Bearing (degrees)', bearingInput]),
    el('label', {}, ['Signal strength (S)', signalSelect]),
    el('div', { className: 'location-row' }, [
      el('label', {}, ['Latitude', latInput]),
      el('label', {}, ['Longitude', lonInput]),
    ]),
    pickOnMapButton,
    dialogError,
    el('div', { className: 'dialog-actions' }, [
      el('button', { type: 'button', textContent: 'Cancel', onclick: () => dialog.close() }),
      submitButton,
    ]),
  ]);

  dialog.append(form);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    dialogError.textContent = '';

    const callSign = getCallSign();
    if (!callSign) {
      dialogError.textContent = 'Set your call sign before filing a report.';
      return;
    }

    const bearingDegrees = parseNumber(bearingInput.value);
    if (bearingDegrees === null || bearingDegrees < 0 || bearingDegrees >= 360) {
      dialogError.textContent = 'Bearing must be a number from 0 to 359.9 degrees.';
      return;
    }

    if (!signalSelect.value) {
      dialogError.textContent = 'Select a signal strength.';
      return;
    }

    const lat = parseNumber(latInput.value);
    const lon = parseNumber(lonInput.value);
    if (lat === null || lat < -90 || lat > 90 || lon === null || lon < -180 || lon > 180) {
      dialogError.textContent = 'Latitude must be -90 to 90 and longitude -180 to 180.';
      return;
    }

    // The desktop form has no team, antenna, uncertainty, or confidence fields yet, so those are left out.
    const now = new Date().toISOString();
    const report: FoxReportBody = {
      protocol: 'foxhunt,v2',
      team: { name: callSign, callsigns: [callSign] },
      obs_time: now,
      antenna_type: antennaSelect.value,
      bearing_valid: true,
      bearing: bearingDegrees,
      reference: 'magnetic',
      bearing_source: 'manual',
      signal: signalSelect.value.toLowerCase(),
      location_source: 'manual',
      gps_status: 'none',
      lat,
      lon,
      gps_time: now,
    };

    submitButton.disabled = true;
    try {
      const response = await writeFoxhunt(FOX_REPORT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
      });
      if (!response.ok) throw new Error(`server responded ${response.status}`);

      form.reset();
      antennaSelect.value = 'other';
      dialog.close();
      error.textContent = '';
      status.textContent = `Fox report sent for ${callSign}`;
      void refreshFoxhunt();
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      dialogError.textContent = `Report not sent: ${reason}`;
    } finally {
      submitButton.disabled = false;
    }
  });

  const openButton = el('button', {
    type: 'button',
    textContent: 'Fox Report',
    className: 'primary',
    onclick: () => {
      status.textContent = '';
      if (!getCallSign()) {
        error.textContent = 'Set your call sign before filing a report.';
        return;
      }
      error.textContent = '';
      dialog.showModal();
    },
  });

  container.append(openButton, error, status, dialog);
}
