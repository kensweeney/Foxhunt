// Admin page for the Foxhunt server. Reads are open. Every change sends the admin key, and only works over HTTPS.

const REPORTS_URL = '/v1/foxhunt/reports/list';
const ANTENNAS_URL = '/v1/foxhunt/antennas';
const ADMIN_REPORTS_URL = '/v1/foxhunt/admin/reports';
const KEY_STORAGE = 'foxhunt.adminKey';
const SIGNAL_STRENGTHS = [
  'S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9',
  'S9+10', 'S9+20', 'S9+30', 'S9+40',
];
const CALL_SIGN_PATTERN = /^[A-Z0-9/-]{3,12}$/;

const $ = (id) => document.getElementById(id);
let reports = [];
let antennaConfig = null;
let editing = null;

function showStatus(text) {
  $('status-text').textContent = text;
  $('status').hidden = !text;
}

$('status-dismiss').addEventListener('click', () => showStatus(''));

// Loads the reports and the antenna list, then draws the table.
async function load() {
  try {
    const [listed, config] = await Promise.all([getJson(REPORTS_URL), getJson(ANTENNAS_URL)]);
    reports = listed.reports;
    antennaConfig = config;
    render();
    showStatus(`${reports.length} report${reports.length === 1 ? '' : 's'}`);
  } catch (error) {
    showStatus(`Could not load: ${error.message}`);
  }
}

function render() {
  const rows = reports.map((report) => {
    const row = document.createElement('tr');
    const actions = document.createElement('td');
    actions.className = 'actions';
    actions.append(button('Edit', () => openEditor(report)), button('Delete', () => deleteReport(report), 'danger'));
    row.append(
      cell(teamLabel(report)),
      cell(`${report.bearing}°`),
      cell(report.signal.toUpperCase()),
      cell(report.antenna_type ?? 'not set'),
      cell(`${report.lat.toFixed(5)}, ${report.lon.toFixed(5)}`),
      cell(new Date(report.obs_time).toLocaleString()),
      actions,
    );
    return row;
  });
  $('rows').replaceChildren(...rows);
  $('empty').hidden = reports.length > 0;
}

function cell(text) {
  const td = document.createElement('td');
  td.textContent = text;
  return td;
}

function button(label, onClick, className = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (className) b.className = className;
  b.addEventListener('click', onClick);
  return b;
}

function teamLabel(report) {
  const single = report.team.callsigns.length === 1 && report.team.callsigns[0] === report.team.name;
  return single ? report.team.name : `${report.team.name} (${report.team.callsigns.join(', ')})`;
}

function fillAntennaOptions(select, current) {
  const none = new Option('Not set', '', false, current == null);
  const options = Object.entries(antennaConfig.antennas).map(([name, model]) => {
    const gain = model.gain_dbi > 0 ? `+${model.gain_dbi}` : `${model.gain_dbi}`;
    return new Option(`${name} (${gain} dBi)`, name, false, name === current);
  });
  select.replaceChildren(none, ...options);
}

function fillSignalOptions(select, current) {
  select.replaceChildren(
    ...SIGNAL_STRENGTHS.map((value) => new Option(value, value.toLowerCase(), false, value.toLowerCase() === current)),
  );
}

function openEditor(report) {
  editing = report;
  $('team-name').value = report.team.name;
  $('team-callsigns').value = report.team.callsigns.join(', ');
  $('obs-time').value = toLocalInput(report.obs_time);
  $('bearing').value = String(report.bearing);
  $('bearing-source').value = report.bearing_source;
  $('reference').value = report.reference;
  $('uncertainty').value = optionalValue(report.bearing_uncertainty_deg);
  $('coverage').value = optionalValue(report.bearing_coverage_deg);
  $('compass').value = optionalValue(report.compass_accuracy_deg);
  fillAntennaOptions($('antenna'), report.antenna_type);
  fillSignalOptions($('signal'), report.signal);
  $('confidence').value = report.confidence ?? '';
  $('lat').value = String(report.lat);
  $('lon').value = String(report.lon);
  $('location-source').value = report.location_source;
  $('gps-status').value = report.gps_status ?? '';
  $('gps-accuracy').value = optionalValue(report.gps_accuracy_m);
  $('gps-time').value = toLocalInput(report.gps_time);
  $('edit-error').textContent = '';
  $('edit-dialog').showModal();
}

// Builds the body from the form. Unset optional fields are left out. Changing the bearing makes it a manual bearing.
function bodyFromForm(report) {
  const callsigns = [...new Set($('team-callsigns').value.toUpperCase().split(/[\s,]+/).filter(Boolean))];
  if (callsigns.length === 0 || callsigns.some((callsign) => !CALL_SIGN_PATTERN.test(callsign))) {
    throw new Error('Call signs must be 3 to 12 letters, digits, "/" or "-", separated by commas.');
  }
  const bearing = Number($('bearing').value);
  return {
    protocol: report.protocol,
    team: { name: $('team-name').value.trim(), callsigns },
    obs_time: new Date($('obs-time').value).toISOString(),
    antenna_type: optionalSelect($('antenna')),
    bearing_valid: report.bearing_valid,
    bearing,
    bearing_uncertainty_deg: optionalNumber($('uncertainty')),
    bearing_coverage_deg: optionalNumber($('coverage')),
    reference: $('reference').value,
    bearing_source: bearing === report.bearing ? $('bearing-source').value : 'manual',
    compass_accuracy_deg: optionalNumber($('compass')),
    signal: $('signal').value,
    confidence: optionalSelect($('confidence')),
    location_source: $('location-source').value,
    gps_status: optionalSelect($('gps-status')),
    lat: Number($('lat').value),
    lon: Number($('lon').value),
    gps_accuracy_m: optionalNumber($('gps-accuracy')),
    gps_time: new Date($('gps-time').value).toISOString(),
  };
}

async function saveEdit(event) {
  event.preventDefault();
  $('edit-error').textContent = '';
  try {
    const body = bodyFromForm(editing);
    const response = await sendAdmin(`${ADMIN_REPORTS_URL}/${encodeURIComponent(editing.report_id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(await serverMessage(response));
    $('edit-dialog').close();
    showStatus('Report saved');
    await load();
  } catch (error) {
    $('edit-error').textContent = `Not saved: ${error.message}`;
  }
}

async function deleteReport(report) {
  if (!window.confirm(`Delete the ${report.signal.toUpperCase()} report for ${teamLabel(report)}? This cannot be undone.`)) return;
  try {
    const response = await sendAdmin(`${ADMIN_REPORTS_URL}/${encodeURIComponent(report.report_id)}`, { method: 'DELETE' });
    if (!response.ok) throw new Error(await serverMessage(response));
    showStatus('Report deleted');
    await load();
  } catch (error) {
    window.alert(`Could not delete report: ${error.message}`);
  }
}

async function resetAll() {
  if (!window.confirm('Delete every report on the server? This cannot be undone.')) return;
  try {
    const response = await sendAdmin(ADMIN_REPORTS_URL, { method: 'DELETE' });
    if (!response.ok) throw new Error(await serverMessage(response));
    const { deleted } = await response.json();
    showStatus(`Deleted ${deleted} report${deleted === 1 ? '' : 's'}`);
    await load();
  } catch (error) {
    window.alert(`Could not reset reports: ${error.message}`);
  }
}

// Sends a change with the admin key. On 401, asks for the key and retries once.
async function sendAdmin(url, init, retried = false) {
  let key = sessionStorage.getItem(KEY_STORAGE);
  if (!key && !retried) {
    key = await promptForKey('Enter the admin key to make changes.');
    if (!key) throw new Error('no admin key entered');
    return sendAdmin(url, init, true);
  }
  const headers = new Headers(init.headers);
  headers.set('X-Admin-Api-Key', key ?? '');
  const response = await fetch(url, { ...init, headers });
  if (response.status === 401 && !retried) {
    const entered = await promptForKey('The admin key was rejected. Enter it again.');
    if (!entered) return response;
    return sendAdmin(url, init, true);
  }
  return response;
}

function promptForKey(message) {
  return new Promise((resolve) => {
    $('key-error').textContent = message;
    $('key-input').value = '';
    const dialog = $('key-dialog');
    dialog.addEventListener(
      'close',
      () => {
        const key = $('key-input').value.trim();
        if (dialog.returnValue !== 'save' || !key) return resolve(null);
        sessionStorage.setItem(KEY_STORAGE, key);
        resolve(key);
      },
      { once: true },
    );
    dialog.showModal();
  });
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`server responded ${response.status}`);
  return response.json();
}

async function serverMessage(response) {
  try {
    const body = await response.json();
    if (body.error?.message) return body.error.message;
  } catch {
    // Fall through to the status code.
  }
  return `server responded ${response.status}`;
}

function optionalValue(value) {
  return value == null ? '' : String(value);
}

function optionalNumber(input) {
  return input.value.trim() === '' ? undefined : Number(input.value);
}

function optionalSelect(select) {
  return select.value === '' ? undefined : select.value;
}

function toLocalInput(iso) {
  const date = new Date(iso);
  const pad = (value) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

$('refresh').addEventListener('click', load);
$('reset-button').addEventListener('click', resetAll);
$('key-button').addEventListener('click', () => promptForKey('Enter the admin key. It is kept for this browser session only.'));
$('edit-form').addEventListener('submit', saveEdit);
$('edit-cancel').addEventListener('click', () => $('edit-dialog').close());

if (location.protocol !== 'https:') $('https-notice').hidden = false;
load();
