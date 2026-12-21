import { writeFoxhunt } from './api';
import { FOX_REPORT_URL } from './config';
import { el } from './dom';
import { antennaOptions, loadAntennaConfig } from './antennas';
import { SIGNAL_STRENGTHS, type FoxReportBody, type StoredReport } from '../shared/foxhunt';

const CALL_SIGN_PATTERN = /^[A-Z0-9/-]{3,12}$/;

const CONFIDENCE_LEVELS = ['low', 'medium', 'high'] as const;
const GPS_STATUSES = ['captured', 'stale', 'none'] as const;
const LOCATION_SOURCES = ['gps', 'network', 'manual', 'none'] as const;
const BEARING_SOURCES = ['compass', 'manual', 'gps_track', 'gyro'] as const;
const REFERENCES = ['magnetic', 'true'] as const;

const TRASH_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">' +
  '<path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2zM6 9h12l-1 12H7L6 9z"/>' +
  '<path fill="#fff" d="M10 11h2v7h-2zM14 11h2v7h-2z"/>' +
  '</svg>';

const HEADINGS = ['Team', 'Bearing', 'Signal', 'Position', 'Reported', 'Actions'];

export function openReportsList(onChanged: () => void): void {
  const status = el('p', { className: 'status' });
  const tbody = el('tbody');
  const dialog = el('dialog', { className: 'fox-dialog reports-dialog' });

  const loadRows = async (): Promise<void> => {
    status.textContent = 'Loading…';
    tbody.replaceChildren();
    try {
      const response = await fetch(`${FOX_REPORT_URL}/list`);
      if (!response.ok) throw new Error(`server responded ${response.status}`);
      const { reports } = (await response.json()) as { reports: StoredReport[] };
      status.textContent = reports.length === 0 ? 'No reports.' : '';
      tbody.append(...reports.map(reportRow));
    } catch (error) {
      status.textContent = `Could not load reports: ${reason(error)}`;
    }
  };

  const reloadAndNotify = (): void => {
    void loadRows();
    onChanged();
  };

  const reportRow = (report: StoredReport): HTMLTableRowElement => {
    const editButton = el('button', {
      type: 'button',
      textContent: 'Edit',
      onclick: () => openEditor(report, reloadAndNotify),
    });
    const deleteButton = el('button', {
      type: 'button',
      className: 'icon-button',
      title: 'Delete report',
      onclick: () => void deleteReport(report, reloadAndNotify),
    });
    deleteButton.innerHTML = TRASH_ICON;

    return el('tr', {}, [
      cell(teamLabel(report.team)),
      cell(`${report.bearing}°`),
      cell(report.signal.toUpperCase()),
      cell(`${report.lat.toFixed(5)}, ${report.lon.toFixed(5)}`),
      cell(new Date(report.obs_time).toLocaleString()),
      el('td', { className: 'actions' }, [editButton, deleteButton]),
    ]);
  };

  const table = el('table', { className: 'reports-table' }, [
    el('thead', {}, [el('tr', {}, HEADINGS.map((heading) => el('th', { textContent: heading })))]),
    tbody,
  ]);

  dialog.append(
    el('div', { className: 'reports-body' }, [
      el('h2', { textContent: 'Fox Reports' }),
      el('div', { className: 'reports-scroll' }, [table]),
      status,
      el('div', { className: 'dialog-actions' }, [
        el('button', { type: 'button', textContent: 'Close', onclick: () => dialog.close() }),
      ]),
    ]),
  );
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  void loadRows();
}

async function deleteReport(report: StoredReport, onDeleted: () => void): Promise<void> {
  const when = new Date(report.obs_time).toLocaleString();
  const confirmed = window.confirm(
    `Delete the ${report.signal.toUpperCase()} report for ${teamLabel(report.team)} from ${when}? This cannot be undone.`,
  );
  if (!confirmed) return;
  try {
    const response = await writeFoxhunt(reportUrl(report.report_id), { method: 'DELETE' });
    if (!response.ok) throw new Error(`server responded ${response.status}`);
    onDeleted();
  } catch (error) {
    window.alert(`Could not delete report: ${reason(error)}`);
  }
}

function openEditor(report: StoredReport, onSaved: () => void): void {
  const error = el('p', { className: 'error' });

  // Team and observation
  const teamNameInput = el('input', { type: 'text', value: report.team.name, required: true, maxLength: 40 });
  const callsignsInput = el('input', {
    type: 'text',
    value: report.team.callsigns.join(', '),
    required: true,
    title: 'Call signs, separated by commas: 3 to 12 letters, digits, "/" or "-"',
  });
  const reportedInput = el('input', { type: 'datetime-local', value: toLocalInput(report.obs_time), step: '1', required: true });

  // Bearing
  const bearingInput = numberInput(report.bearing, { min: 0, max: 359.9, step: '0.1', required: true });
  const bearingSourceSelect = selectOf(BEARING_SOURCES, report.bearing_source, true);
  const referenceSelect = selectOf(REFERENCES, report.reference, true);
  const uncertaintyInput = numberInput(report.bearing_uncertainty_deg, { min: 0, max: 180 });
  const coverageInput = numberInput(report.bearing_coverage_deg, { min: 0, max: 360 });
  const compassInput = numberInput(report.compass_accuracy_deg, { min: 0, max: 180 });
  const antennaSelect = el('select', {}, [el('option', { value: '', textContent: 'Not set', selected: !report.antenna_type })]);
  void loadAntennaConfig().then((config) => antennaSelect.append(...antennaOptions(config, report.antenna_type)));
  const confidenceSelect = selectOf(CONFIDENCE_LEVELS, report.confidence, false);

  // Signal and location
  const signalSelect = el(
    'select',
    { required: true },
    SIGNAL_STRENGTHS.map((value) =>
      el('option', { value: value.toLowerCase(), textContent: value, selected: value.toLowerCase() === report.signal }),
    ),
  );
  const latInput = numberInput(report.lat, { min: -90, max: 90, step: 'any', required: true });
  const lonInput = numberInput(report.lon, { min: -180, max: 180, step: 'any', required: true });
  const locationSourceSelect = selectOf(LOCATION_SOURCES, report.location_source, true);
  const gpsStatusSelect = selectOf(GPS_STATUSES, report.gps_status, false);
  const gpsAccuracyInput = numberInput(report.gps_accuracy_m, { min: 0 });
  const gpsTimeInput = el('input', { type: 'datetime-local', value: toLocalInput(report.gps_time), step: '1', required: true });

  const saveButton = el('button', { type: 'submit', textContent: 'Save', className: 'primary' });
  const dialog = el('dialog', { className: 'fox-dialog' });

  const form = el('form', { className: 'fox-form' }, [
    el('h2', { textContent: 'Edit Fox Report' }),
    el('div', { className: 'location-row' }, [
      el('label', {}, ['Team name', teamNameInput]),
      el('label', {}, ['Call signs', callsignsInput]),
    ]),
    el('label', {}, ['Reported (local time)', reportedInput]),
    el('label', {}, ['Bearing (degrees)', bearingInput]),
    el('div', { className: 'location-row' }, [
      el('label', {}, ['Bearing source', bearingSourceSelect]),
      el('label', {}, ['Reference', referenceSelect]),
    ]),
    el('div', { className: 'location-row' }, [
      el('label', {}, ['Uncertainty ± (deg)', uncertaintyInput]),
      el('label', {}, ['Coverage (deg)', coverageInput]),
    ]),
    el('div', { className: 'location-row' }, [
      el('label', {}, ['Compass error (deg)', compassInput]),
      el('label', {}, ['Antenna', antennaSelect]),
    ]),
    el('div', { className: 'location-row' }, [
      el('label', {}, ['Confidence', confidenceSelect]),
      el('label', {}, ['Signal strength (S)', signalSelect]),
    ]),
    el('div', { className: 'location-row' }, [
      el('label', {}, ['Latitude', latInput]),
      el('label', {}, ['Longitude', lonInput]),
    ]),
    el('div', { className: 'location-row' }, [
      el('label', {}, ['Location source', locationSourceSelect]),
      el('label', {}, ['GPS status', gpsStatusSelect]),
    ]),
    el('div', { className: 'location-row' }, [
      el('label', {}, ['GPS accuracy (m)', gpsAccuracyInput]),
      el('label', {}, ['GPS time (local)', gpsTimeInput]),
    ]),
    error,
    el('div', { className: 'dialog-actions' }, [
      el('button', { type: 'button', textContent: 'Cancel', onclick: () => dialog.close() }),
      saveButton,
    ]),
  ]);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';

    const callsigns = [...new Set(callsignsInput.value.toUpperCase().split(/[\s,]+/).filter(Boolean))];
    if (callsigns.length === 0 || callsigns.some((callsign) => !CALL_SIGN_PATTERN.test(callsign))) {
      error.textContent = 'Call signs must be 3 to 12 letters, digits, "/" or "-", separated by commas.';
      return;
    }

    // Changing the bearing makes it a manual bearing, as on the phone. Unset optional fields are left out.
    const bearing = Number(bearingInput.value);
    const body: FoxReportBody = {
      protocol: report.protocol,
      team: { name: teamNameInput.value.trim(), callsigns },
      obs_time: new Date(reportedInput.value).toISOString(),
      antenna_type: optionValue(antennaSelect) as FoxReportBody['antenna_type'],
      bearing_valid: report.bearing_valid,
      bearing,
      bearing_uncertainty_deg: optionalNumber(uncertaintyInput),
      bearing_coverage_deg: optionalNumber(coverageInput),
      reference: referenceSelect.value as FoxReportBody['reference'],
      bearing_source: bearing === report.bearing ? (bearingSourceSelect.value as FoxReportBody['bearing_source']) : 'manual',
      compass_accuracy_deg: optionalNumber(compassInput),
      signal: signalSelect.value,
      confidence: optionValue(confidenceSelect) as FoxReportBody['confidence'],
      location_source: locationSourceSelect.value as FoxReportBody['location_source'],
      gps_status: optionValue(gpsStatusSelect) as FoxReportBody['gps_status'],
      lat: Number(latInput.value),
      lon: Number(lonInput.value),
      gps_accuracy_m: optionalNumber(gpsAccuracyInput),
      gps_time: new Date(gpsTimeInput.value).toISOString(),
    };

    saveButton.disabled = true;
    try {
      const response = await writeFoxhunt(reportUrl(report.report_id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(await serverMessage(response));
      dialog.close();
      onSaved();
    } catch (err) {
      error.textContent = `Not saved: ${reason(err)}`;
    } finally {
      saveButton.disabled = false;
    }
  });

  dialog.append(form);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

// A number input. Blank means not set.
function numberInput(
  current: number | undefined,
  options: { min?: number; max?: number; step?: string; required?: boolean },
): HTMLInputElement {
  const input = el('input', {
    type: 'number',
    value: current == null ? '' : String(current),
    step: options.step ?? 'any',
    required: options.required ?? false,
  });
  if (options.min != null) input.min = String(options.min);
  if (options.max != null) input.max = String(options.max);
  return input;
}

// A select over fixed values. Optional selects get a "Not set" choice.
function selectOf<T extends string>(values: readonly T[], current: T | undefined, required: boolean): HTMLSelectElement {
  const options = values.map((value) => el('option', { value, textContent: value, selected: value === current }));
  if (!required) {
    options.unshift(el('option', { value: '', textContent: 'Not set', selected: current == null }));
  }
  return el('select', { required }, options);
}

function optionValue(select: HTMLSelectElement): string | undefined {
  return select.value === '' ? undefined : select.value;
}

function optionalNumber(input: HTMLInputElement): number | undefined {
  return input.value.trim() === '' ? undefined : Number(input.value);
}

function teamLabel(team: { name: string; callsigns: string[] }): string {
  const single = team.callsigns.length === 1 && team.callsigns[0] === team.name;
  return single ? team.name : `${team.name} (${team.callsigns.join(', ')})`;
}

function cell(text: string): HTMLTableCellElement {
  return el('td', { textContent: text });
}

function reportUrl(id: string): string {
  return `${FOX_REPORT_URL}/${encodeURIComponent(id)}`;
}

function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

async function serverMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    if (body.error?.message) return body.error.message;
  } catch {
    // Non-JSON error bodies fall through to the status line below.
  }
  return `server responded ${response.status}`;
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
