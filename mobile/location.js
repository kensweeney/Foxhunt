import { Marker } from './vendor/maplibre-gl.mjs';

// The arrow points up at 0 degrees and is rotated to the heading, clockwise from north.
const USER_MARKER_SVG = `
<svg viewBox="0 0 60 60" width="60" height="60">
  <path class="heading-arrow" d="M30 5 L38 20 L30 16 L22 20 Z" fill="#1a73e8" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>
  <circle cx="30" cy="30" r="8" fill="#1a73e8" stroke="#fff" stroke-width="3"/>
</svg>`;

// iOS has its own compass permission. Chrome on Android also exposes requestPermission, so check the platform.
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const needsOrientationPermission = isIOS && typeof DeviceOrientationEvent?.requestPermission === 'function';

let map = null;
let locateButton = null;
let marker = null;
let markerAdded = false;
let arrowEl = null;
let svgEl = null;
let fix = null;
let heading = null;
let arrowAngle = 0;
let compassSeen = false;
let headingEnabled = false;
let following = true;

// Share of the remaining turn applied per compass reading. Lower is steadier but lags more.
const HEADING_SMOOTHING = 0.3;
const COMPASS_CHECK_MS = 3000;
const MOVING_SPEED_MPS = 0.5;

// Latest position and heading, or null until the first fix arrives.
export function currentFix() {
  return fix && { ...fix, heading };
}

export function startLocation(mapInstance, button, showMessage = () => {}) {
  map = mapInstance;
  locateButton = button;

  const markerEl = document.createElement('div');
  markerEl.className = 'user-marker';
  markerEl.innerHTML = USER_MARKER_SVG;
  svgEl = markerEl.querySelector('svg');
  arrowEl = markerEl.querySelector('.heading-arrow');
  arrowEl.style.display = 'none';
  marker = new Marker({ element: markerEl });

  map.on('dragstart', () => (following = false));
  locateButton.addEventListener('click', () => {
    following = true;
    enableHeading();
    if (fix) map.easeTo({ center: [fix.lon, fix.lat], duration: 500 });
  });

  if (!navigator.geolocation) {
    locateButton.disabled = true;
    locateButton.title = 'Location is not available in this browser';
    return;
  }
  if (!needsOrientationPermission) enableHeading();
  navigator.geolocation.watchPosition(onPosition, onLocationError, { enableHighAccuracy: true });
  setTimeout(() => {
    if (compassSeen) return;
    showMessage(
      needsOrientationPermission && !headingEnabled
        ? 'Tap the locate button to turn on the compass.'
        : 'This browser sends no compass readings. The arrow shows the direction of travel while you move.',
    );
  }, COMPASS_CHECK_MS);
}

function onPosition({ coords, timestamp }) {
  fix = { lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy, time: new Date(timestamp).toISOString() };
  // Without a compass, the GPS course is the direction of travel. It goes stale when the phone stops, so hide it then.
  if (!compassSeen) {
    if (Number.isFinite(coords.heading) && coords.speed > MOVING_SPEED_MPS) setHeading(coords.heading);
    else hideArrow();
  }

  if (!markerAdded) {
    marker.setLngLat([fix.lon, fix.lat]).addTo(map);
    markerAdded = true;
  } else {
    marker.setLngLat([fix.lon, fix.lat]);
  }
  if (following) map.easeTo({ center: [fix.lon, fix.lat], duration: 500 });
}

function onLocationError(error) {
  console.warn('Location unavailable', error);
  if (error.code === error.PERMISSION_DENIED) {
    locateButton.disabled = true;
    locateButton.title = 'Location permission was denied';
  } else {
    locateButton.title = 'Location is unavailable right now';
  }
}

// iOS asks for compass access only from a tap, so this runs from the locate button there.
async function enableHeading() {
  if (headingEnabled) return;
  if (needsOrientationPermission) {
    const result = await DeviceOrientationEvent.requestPermission().catch(() => 'denied');
    if (result !== 'granted') return;
    window.addEventListener('deviceorientation', onOrientation);
  } else {
    startAbsoluteSensor();
  }
  headingEnabled = true;
}

// Chrome on Android sends no deviceorientationabsolute events, so read the orientation sensor directly.
function startAbsoluteSensor() {
  if (typeof AbsoluteOrientationSensor !== 'function') {
    window.addEventListener('deviceorientationabsolute', onOrientation);
    return;
  }
  try {
    const sensor = new AbsoluteOrientationSensor({ frequency: 30, referenceFrame: 'device' });
    const matrix = new Float32Array(16);
    sensor.addEventListener('reading', () => {
      sensor.populateMatrix(matrix);
      compassSeen = true;
      setHeading(headingFromMatrix(matrix));
    });
    sensor.addEventListener('error', () => window.addEventListener('deviceorientationabsolute', onOrientation));
    sensor.start();
  } catch {
    window.addEventListener('deviceorientationabsolute', onOrientation);
  }
}

// Same geometry as headingFromOrientation, from the 4x4 rotation matrix the sensor fills in row by row (device to Earth).
function headingFromMatrix(m) {
  const rad = 180 / Math.PI;
  // Flat: the top edge gives the heading. Upright: the back camera does.
  if (Math.abs(m[9]) < Math.SQRT1_2) return (Math.atan2(m[1], m[5]) * rad + 360) % 360;
  return (Math.atan2(-m[2], -m[6]) * rad + 360) % 360;
}

function onOrientation(event) {
  const degrees = headingFromOrientation(event);
  if (degrees === null) return;
  compassSeen = true;
  setHeading(degrees);
}

// Degrees clockwise from north, or null when no compass reading is available.
function headingFromOrientation(event) {
  if (typeof event.webkitCompassHeading === 'number' && event.webkitCompassHeading >= 0) {
    return event.webkitCompassHeading;
  }
  if (!event.absolute || event.alpha == null) return null;

  const beta = event.beta ?? 0;
  // Lying flat, the top edge points where the heading is.
  if (Math.abs(beta) < 45) return (360 - event.alpha) % 360;

  // Upright, the back camera points where the heading is. Alpha alone is wrong here, so use all three angles.
  const rad = Math.PI / 180;
  const a = event.alpha * rad;
  const b = beta * rad;
  const g = (event.gamma ?? 0) * rad;
  const east = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
  const north = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
  return (Math.atan2(east, north) / rad + 360) % 360;
}

function hideArrow() {
  heading = null;
  arrowEl.style.display = 'none';
}

function setHeading(degrees) {
  heading = ((degrees % 360) + 360) % 360;
  if (arrowEl.style.display === 'none') {
    arrowAngle = heading;
    arrowEl.style.display = '';
  } else {
    // Turn by the shortest way round and ease toward the new heading, so the arrow neither jumps nor spins.
    const current = ((arrowAngle % 360) + 360) % 360;
    const delta = ((heading - current + 540) % 360) - 180;
    arrowAngle += delta * HEADING_SMOOTHING;
  }
  svgEl.style.transform = `rotate(${arrowAngle}deg)`;
}
