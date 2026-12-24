import { Map as MapLibreMap, Popup } from './vendor/maplibre-gl.mjs';
import { currentFix, startLocation } from './location.js';
import { renderHeat } from '/shared/heatmap/model.js';

const REPORTS_URL = '/v1/foxhunt/reports';
const ANTENNAS_URL = '/v1/foxhunt/antennas';
const TEAMS_URL = '/v1/foxhunt/teams';
const APRS_URL = '/v1/foxhunt/aprs';
const APRS_REFRESH_MS = 60 * 1000;
const REFRESH_INTERVAL_MS = 30 * 1000;
const HEAT_WINDOW_HOURS = 24;
const HEAT_SIZE = 512;
const BLANK_IMAGE = (() => {
  const blank = document.createElement('canvas');
  blank.width = blank.height = 1;
  return blank.toDataURL();
})();
const HOME = { center: [-75.654003, 39.6785327], zoom: 14 };
const SIGNAL_STRENGTHS = [
  'S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9',
  'S9+10', 'S9+20', 'S9+30', 'S9+40',
];
const CALL_SIGN_PATTERN = /^[A-Z0-9/-]{3,12}$/;
const TEAM_NAME_MAX_LENGTH = 40;
const KEY_STORAGE = 'foxHunt.apiKey';
const TEAM_STORAGE = 'foxHunt.team';
const OLD_CALL_SIGN_STORAGE = 'foxHunt.callSign';

const $ = (id) => document.getElementById(id);
// Shows a message at the bottom of the screen. An empty message hides it.
function setStatus(text) {
  $('status-text').textContent = text;
  $('status').hidden = !text;
}
$('status-dismiss').addEventListener('click', () => setStatus(''));
const reportDialog = $('report-dialog');
const reportForm = $('report-form');
const reportError = $('report-error');
const keyDialog = $('key-dialog');
const keyError = $('key-error');
const pickBanner = $('pick-banner');
const densityInput = $('wedge-density');

const map = new MapLibreMap({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  center: HOME.center,
  zoom: HOME.zoom,
  attributionControl: { compact: true },
});

const emptyCollection = { type: 'FeatureCollection', features: [] };

map.on('load', () => {
  map.addSource('reports', { type: 'geojson', data: emptyCollection });
  map.addSource('heat', { type: 'image', url: BLANK_IMAGE, coordinates: viewCoordinates() });
  map.addLayer({
    id: 'heat',
    type: 'raster',
    source: 'heat',
    paint: { 'raster-opacity': Number(densityInput.value), 'raster-fade-duration': 0 },
  });
  map.addLayer({
    id: 'reporters',
    type: 'circle',
    source: 'reports',
    filter: ['==', ['get', 'kind'], 'reporter'],
    paint: {
      'circle-radius': 7,
      'circle-color': '#7b2cbf',
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
    },
  });
  map.on('click', 'reporters', showReporterPopup);
  map.on('mouseenter', 'reporters', () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', 'reporters', () => (map.getCanvas().style.cursor = ''));
  // APRS stations: hidden until the APRS button is turned on.
  map.addSource('aprs', { type: 'geojson', data: emptyCollection });
  map.addLayer({
    id: 'aprs-stations',
    type: 'circle',
    source: 'aprs',
    layout: { visibility: 'none' },
    paint: { 'circle-radius': 5, 'circle-color': '#16a085', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 },
  });
  map.addLayer({
    id: 'aprs-labels',
    type: 'symbol',
    source: 'aprs',
    layout: {
      visibility: 'none',
      'text-field': ['get', 'call'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 11,
      'text-anchor': 'top',
      'text-offset': [0, 0.9],
    },
    paint: { 'text-color': '#222', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
  });
  map.on('click', 'aprs-stations', showAprsPopup);
  map.on('mouseenter', 'aprs-stations', () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', 'aprs-stations', () => (map.getCanvas().style.cursor = ''));
  $('aprs-button').addEventListener('click', toggleAprs);
  densityInput.addEventListener('input', () => {
    map.setPaintProperty('heat', 'raster-opacity', Number(densityInput.value));
  });
  map.on('moveend', debounce(refreshHeat, 300));
  refreshReports();
  setInterval(refreshReports, REFRESH_INTERVAL_MS);
  loadAntennaOptions();
  startLocation(map, $('locate-button'), (text) => setStatus(text));
});

let aprsTimer = null;
let aprsStations = new Map(); // call sign -> feature
let aprsSince = null; // server time of the last answer; null means the next request is a full one

// Turns the APRS layer on or off. It starts off. When turned on it loads everything, then only changes every minute.
function toggleAprs() {
  const button = $('aprs-button');
  const on = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed', String(on));
  const visibility = on ? 'visible' : 'none';
  map.setLayoutProperty('aprs-stations', 'visibility', visibility);
  map.setLayoutProperty('aprs-labels', 'visibility', visibility);
  clearInterval(aprsTimer);
  aprsTimer = null;
  aprsStations = new Map();
  aprsSince = null;
  if (on) {
    refreshAprs();
    aprsTimer = setInterval(refreshAprs, APRS_REFRESH_MS);
  }
}

// The first request has no since, so it returns every station. Later ones return only what changed.
async function refreshAprs() {
  try {
    const query = aprsSince ? `?since=${encodeURIComponent(aprsSince)}` : '';
    const response = await fetch(`${APRS_URL}${query}`);
    if (!response.ok) throw new Error(`server responded ${response.status}`);
    const data = await response.json();
    for (const feature of data.features) aprsStations.set(feature.properties.call, feature);

    // Updates don't say which stations the server dropped, so drop those past the retention period here.
    const cutoff = Date.now() - data.retention_seconds * 1000;
    for (const [call, feature] of aprsStations) {
      if (Date.parse(feature.properties.last_heard) < cutoff) aprsStations.delete(call);
    }

    aprsSince = data.as_of;
    map.getSource('aprs')?.setData({ type: 'FeatureCollection', features: [...aprsStations.values()] });
  } catch (error) {
    console.warn('APRS refresh failed; keeping the last stations', error);
  }
}

function showAprsPopup(event) {
  const feature = event.features?.[0];
  if (!feature || feature.geometry.type !== 'Point') return;
  const [lon, lat] = feature.geometry.coordinates;
  const { call, comment, course, speed_knots, altitude_ft, last_heard } = feature.properties;
  const motion = course == null ? 'not moving' : `${course}° at ${speed_knots} kn`;
  const rows = [
    ['Station', String(call)],
    ['Position', `${lat.toFixed(5)}, ${lon.toFixed(5)}`],
    ['Course and speed', motion],
    ['Altitude', altitude_ft == null ? 'not reported' : `${altitude_ft} ft`],
    ['Comment', comment || '(none)'],
    ['Heard', new Date(String(last_heard)).toLocaleString()],
  ];
  const list = document.createElement('dl');
  list.className = 'details';
  for (const [label, value] of rows) {
    const term = document.createElement('dt');
    term.textContent = label;
    const detail = document.createElement('dd');
    detail.textContent = value;
    list.append(term, detail);
  }
  new Popup({ maxWidth: '280px' }).setLngLat([lon, lat]).setDOMContent(list).addTo(map);
}

let antennaConfig = null;
let reports = [];

function debounce(fn, ms) {
  let timer;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };
}

async function refreshReports() {
  try {
    const response = await fetch(REPORTS_URL);
    if (!response.ok) throw new Error(`server responded ${response.status}`);
    map.getSource('reports')?.setData(await response.json());
  } catch (error) {
    console.warn('Foxhunt refresh failed; keeping last data', error);
  }
  await refreshHeat();
}

// The heat map needs the full records: antenna type, signal, and uncertainty.
async function refreshHeat() {
  try {
    if (!antennaConfig) antennaConfig = await (await fetch(ANTENNAS_URL)).json();
    const response = await fetch('/v1/foxhunt/reports/list');
    if (!response.ok) throw new Error(`server responded ${response.status}`);
    const since = Date.now() - HEAT_WINDOW_HOURS * 3_600_000;
    reports = (await response.json()).reports.filter((report) => Date.parse(report.obs_time) >= since);
    drawHeat();
  } catch (error) {
    console.warn('Heat map refresh failed; keeping the last heat', error);
  }
}

function drawHeat() {
  if (!antennaConfig || !map.getSource('heat')) return;
  const bounds = map.getBounds();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = HEAT_SIZE;
  renderHeat(
    canvas,
    { north: bounds.getNorth(), south: bounds.getSouth(), east: bounds.getEast(), west: bounds.getWest() },
    reports,
    antennaConfig,
  );
  map.getSource('heat').updateImage({ url: canvas.toDataURL('image/png'), coordinates: viewCoordinates() });
}

function viewCoordinates() {
  const bounds = map.getBounds();
  return [
    [bounds.getWest(), bounds.getNorth()],
    [bounds.getEast(), bounds.getNorth()],
    [bounds.getEast(), bounds.getSouth()],
    [bounds.getWest(), bounds.getSouth()],
  ];
}

// Fills the antenna list from the server, so the types match the config.
async function loadAntennaOptions() {
  try {
    if (!antennaConfig) antennaConfig = await (await fetch(ANTENNAS_URL)).json();
  } catch (error) {
    console.warn('Could not load antenna types', error);
    return;
  }
  const options = Object.entries(antennaConfig.antennas).map(([name, model]) => {
    const gain = model.gain_dbi > 0 ? `+${model.gain_dbi}` : `${model.gain_dbi}`;
    return new Option(`${name} (${gain} dBi)`, name);
  });
  $('antenna').replaceChildren(...options);
  $('antenna').value = 'other';
  drawHeat();
}

function showReporterPopup(event) {
  const feature = event.features?.[0];
  if (!feature || feature.geometry.type !== 'Point') return;
  const [lon, lat] = feature.geometry.coordinates;
  const { team, callsigns, bearing, signal, obs_time } = feature.properties;
  const rows = [
    ['Team', String(team)],
    ['Call signs', String(callsigns)],
    ['Position', `${lat.toFixed(5)}, ${lon.toFixed(5)}`],
    ['Bearing', `${bearing}°`],
    ['Signal', String(signal).toUpperCase()],
    ['Reported', new Date(String(obs_time)).toLocaleString()],
  ];
  const list = document.createElement('dl');
  list.className = 'details';
  for (const [label, value] of rows) {
    const term = document.createElement('dt');
    term.textContent = label;
    const detail = document.createElement('dd');
    detail.textContent = value;
    list.append(term, detail);
  }
  new Popup({ maxWidth: '280px' }).setLngLat([lon, lat]).setDOMContent(list).addTo(map);
}

const signalSelect = $('signal');
for (const value of SIGNAL_STRENGTHS) {
  signalSelect.append(new Option(value, value.toLowerCase()));
}

// The bearing and location fields remember where their value came from, so the report can say so.
$('bearing').addEventListener('input', () => ($('bearing').dataset.source = 'manual'));
for (const field of ['lat', 'lon']) {
  $(field).addEventListener('input', () => ($(field).dataset.source = 'manual'));
}

$('report-button').addEventListener('click', () => {
  setStatus('');
  reportError.textContent = '';
  fillTeamFields();
  fillFromCurrentFix();
  loadTeamSuggestions();
  reportDialog.showModal();
});

function loadTeam() {
  const stored = localStorage.getItem(TEAM_STORAGE);
  if (stored) return JSON.parse(stored);
  const callSign = localStorage.getItem(OLD_CALL_SIGN_STORAGE);
  return { name: '', callsigns: callSign ? [callSign] : [] };
}

// Fills only empty fields, so anything already typed is kept.
function fillTeamFields() {
  const team = loadTeam();
  if (!$('team-name').value) $('team-name').value = team.name;
  if (!$('team-callsigns').value) $('team-callsigns').value = team.callsigns.join(', ');
}

async function loadTeamSuggestions() {
  try {
    const response = await fetch(TEAMS_URL);
    if (!response.ok) return;
    const { teams } = await response.json();
    $('team-list').replaceChildren(...teams.map((team) => new Option(team.name, team.name)));
  } catch (error) {
    console.warn('Could not load team names', error);
  }
}

// Fills only empty fields, so a location picked on the map is kept.
function fillFromCurrentFix() {
  const fix = currentFix();
  if (!fix) return;
  if (!$('lat').value && !$('lon').value) {
    $('lat').value = fix.lat.toFixed(6);
    $('lon').value = fix.lon.toFixed(6);
    $('lat').dataset.source = 'gps';
    $('lon').dataset.source = 'gps';
  }
  if (!$('bearing').value && fix.heading != null) {
    $('bearing').value = Math.round(fix.heading) % 360;
    $('bearing').dataset.source = 'compass';
  }
}

function clearSources() {
  for (const field of ['bearing', 'lat', 'lon']) delete $(field).dataset.source;
}

function parseCallSigns(text) {
  return [...new Set(text.toUpperCase().split(/[\s,]+/).filter(Boolean))];
}

$('report-cancel').addEventListener('click', () => reportDialog.close());

$('pick-button').addEventListener('click', () => {
  reportDialog.close();
  pickBanner.hidden = false;
  map.getCanvas().style.cursor = 'crosshair';
  map.once('click', onPickLocation);
});

$('pick-cancel').addEventListener('click', () => {
  map.off('click', onPickLocation);
  finishPick();
});

function onPickLocation(event) {
  $('lat').value = event.lngLat.lat.toFixed(6);
  $('lon').value = event.lngLat.lng.toFixed(6);
  $('lat').dataset.source = 'manual';
  $('lon').dataset.source = 'manual';
  finishPick();
}

function finishPick() {
  pickBanner.hidden = true;
  map.getCanvas().style.cursor = '';
  reportDialog.showModal();
}

reportForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  reportError.textContent = '';

  const callsigns = parseCallSigns($('team-callsigns').value);
  if (callsigns.length === 0 || callsigns.some((callsign) => !CALL_SIGN_PATTERN.test(callsign))) {
    reportError.textContent = 'Call signs must be 3 to 12 letters, digits, "/" or "-", separated by commas.';
    return;
  }
  let teamName = $('team-name').value.trim();
  if (!teamName && callsigns.length === 1) teamName = callsigns[0];
  if (!teamName) {
    reportError.textContent = 'Enter a team name for a group of call signs.';
    return;
  }
  if (teamName.length > TEAM_NAME_MAX_LENGTH) {
    reportError.textContent = `Team name must be ${TEAM_NAME_MAX_LENGTH} characters or fewer.`;
    return;
  }

  const bearing = Number($('bearing').value);
  if (!($('bearing').value !== '' && bearing >= 0 && bearing < 360)) {
    reportError.textContent = 'Bearing must be from 0 to 359.9 degrees.';
    return;
  }
  const uncertainty = Number($('uncertainty').value);
  const compassAccuracy = Number($('compass-accuracy').value);
  if (!($('uncertainty').value !== '' && uncertainty >= 0 && uncertainty <= 180)) {
    reportError.textContent = 'Uncertainty must be from 0 to 180 degrees.';
    return;
  }
  if (!($('compass-accuracy').value !== '' && compassAccuracy >= 0 && compassAccuracy <= 180)) {
    reportError.textContent = 'Compass error must be from 0 to 180 degrees.';
    return;
  }
  if (!signalSelect.value) {
    reportError.textContent = 'Select a signal strength.';
    return;
  }
  const lat = Number($('lat').value);
  const lon = Number($('lon').value);
  if (!($('lat').value !== '' && lat >= -90 && lat <= 90) || !($('lon').value !== '' && lon >= -180 && lon <= 180)) {
    reportError.textContent = 'Latitude must be -90 to 90 and longitude -180 to 180.';
    return;
  }

  const obsTime = new Date().toISOString();
  const fromGps = $('lat').dataset.source === 'gps' && currentFix();
  const report = {
    protocol: 'foxhunt,v2',
    team: { name: teamName, callsigns },
    obs_time: obsTime,
    antenna_type: $('antenna').value,
    bearing_valid: true,
    bearing,
    bearing_uncertainty_deg: uncertainty,
    bearing_coverage_deg: 2 * uncertainty,
    reference: 'magnetic',
    bearing_source: $('bearing').dataset.source === 'compass' ? 'compass' : 'manual',
    compass_accuracy_deg: compassAccuracy,
    signal: signalSelect.value,
    confidence: $('confidence').value,
    location_source: fromGps ? 'gps' : 'manual',
    gps_status: fromGps ? 'captured' : 'none',
    lat,
    lon,
    gps_accuracy_m: fromGps ? fromGps.accuracy : undefined,
    gps_time: fromGps ? fromGps.time : obsTime,
  };

  $('report-send').disabled = true;
  try {
    const response = await sendWithKey(REPORTS_URL, { method: 'POST', body: JSON.stringify(report) });
    if (!response.ok) throw new Error(await errorMessage(response));
    localStorage.setItem(TEAM_STORAGE, JSON.stringify({ name: $('team-name').value.trim(), callsigns }));
    localStorage.removeItem(OLD_CALL_SIGN_STORAGE);
    reportForm.reset();
    clearSources();
    $('antenna').value = 'other';
    reportDialog.close();
    setStatus(`Fox report sent for ${teamName}`);
    refreshReports();
  } catch (error) {
    reportError.textContent = `Report not sent: ${error.message}`;
  } finally {
    $('report-send').disabled = false;
  }
});

$('key-button').addEventListener('click', () => promptForKey(''));

// Sends a write with the stored key. On 401, asks for a key and retries once.
async function sendWithKey(url, init, retried = false) {
  const key = localStorage.getItem(KEY_STORAGE);
  if (!key && !retried) {
    const entered = await promptForKey('Enter the API key to send reports.');
    if (!entered) throw new Error('no API key');
    return sendWithKey(url, init, true);
  }
  const response = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': key ?? '' },
  });
  if (response.status === 401 && !retried) {
    const entered = await promptForKey('The API key was rejected. Enter it again.');
    if (!entered) return response;
    return sendWithKey(url, init, true);
  }
  return response;
}

function promptForKey(message) {
  return new Promise((resolve) => {
    keyError.textContent = message;
    $('key-input').value = '';
    keyDialog.addEventListener(
      'close',
      () => {
        if (keyDialog.returnValue !== 'save') return resolve(null);
        const key = $('key-input').value.trim();
        if (!key) return resolve(null);
        localStorage.setItem(KEY_STORAGE, key);
        resolve(key);
      },
      { once: true },
    );
    keyDialog.showModal();
  });
}

async function errorMessage(response) {
  try {
    const body = await response.json();
    if (body.error?.message) return body.error.message;
  } catch {
    // Fall through to the status code.
  }
  return `server responded ${response.status}`;
}
