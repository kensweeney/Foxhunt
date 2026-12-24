# Fox Hunt

A monorepo with three parts:

| Folder | What it is | Status |
|--------|-----------|--------|
| `desktop/` | Electron map client using MapLibre GL JS and OpenFreeMap, with APRS-IS and foxhunt tools | Working |
| `server/` | Fastify + SQLite backend that stores foxhunt reports and APRS stations, serves them as GeoJSON, and serves the phone and admin pages | Working (API keys on writes, HTTPS for phones and admin) |
| `mobile/` | Phone web page (HTML and JavaScript) for the foxhunt map, reports, and APRS, served by `server/` | Working |
| `admin/` | Admin web page at `/admin/` for listing, editing, and deleting reports | Working |
| `docker/` | Docker image for the server, with release and HTTPS instructions | Working |
| `shared/` | Heat map model used by the phone page and the desktop app | Working |

Design documents live in `docs/`:
- `docs/geo-data-server-plan.md`: the server plan, API design, foxhunt API, and the open decisions.

## Requirements

- Node.js 24 or newer (the server uses the built-in `node:sqlite` module and requires `>=24`).
- npm.
- Docker, for running the server in a container (optional). See [Docker](#docker).
- Windows 11 is the platform used so far. The desktop app is Electron, so macOS and Linux should also work, but this has not been tested.
- Network access to `tiles.openfreemap.org` (map tiles) and `rotate.aprs2.net:14580` (APRS-IS).

## Quick start

Run the server and the desktop app in two terminals. The server needs two keys before it starts: `FOXHUNT_API_KEY` for the apps and `FOXHUNT_ADMIN_API_KEY` for the admin page. They must differ.

```bash
# Terminal 1: foxhunt server on http://localhost:8080 (all interfaces)
cd server
npm install
export FOXHUNT_API_KEY=choose-a-long-random-value   # PowerShell: $env:FOXHUNT_API_KEY = "..."
export FOXHUNT_ADMIN_API_KEY=a-different-long-random-value
npm run dev

# Terminal 2: desktop map client
cd desktop
npm install
npm run dev
```

Electron fails to start with `Cannot read properties of undefined (reading 'whenReady')` if `ELECTRON_RUN_AS_NODE` is set in your shell. Clear it before running `npm run dev`:

- PowerShell: `$env:ELECTRON_RUN_AS_NODE = $null`
- bash: `unset ELECTRON_RUN_AS_NODE`

The phone page is served by the same server, but phones need HTTPS for location and the compass, and the admin page only accepts changes over HTTPS. For that, see [Public HTTPS setup](#public-https-setup) or [Docker](#docker).

## Desktop app (`desktop/`)

An Electron app with the map in the center and a navigation and layer tree sidebar on the west.

### Map

- MapLibre GL JS with OpenFreeMap styles: Liberty (default), Bright, and Positron. Pick them in the sidebar under **Basemap**.
- Home is 39.6785327, -75.654003 at zoom 14. The **Home** button returns there.
- Navigation buttons: **Reset north**, **Zoom in**, **Zoom out**, and a **lat, lon** field with **Go**.
- The status line shows the center, zoom, and bearing. A metric scale bar sits bottom-left.

### Call sign

Enter your call sign under **Call Sign** and press **SET**. The call sign is 3 to 12 characters from `A–Z`, `0–9`, `/`, and `-`, and it is uppercased. Setting it also starts the APRS-IS feed. Fox reports require a call sign.

### Fox Report

The **Fox Report** button opens a dialog with:

- **Bearing** in degrees (`0 <= value < 360`, one decimal place).
- **Signal strength** in S units: `S0` to `S9`, then `S9+10`, `S9+20`, `S9+30`, `S9+40`.
- **Location** as latitude and longitude. Type them, or press **Pick on map**. The dialog hides, the next map click sets the location, and the dialog returns. Press Esc to cancel the pick.

On submit, the report is POSTed as JSON to the server with the call sign as the team name, a UTC timestamp, and the form's bearing and signal. The form has no team, antenna, uncertainty, or confidence fields yet, so those are sent as `other`, 15°, and `medium`. The overlays refresh right away.

### Foxhunt overlays

Layers are listed under **Overlays** in the sidebar. Each has a visibility checkbox and an opacity slider.

- **Foxhunt**: reporter points, drawn as purple circles labeled with the team name. Click a point for its team, call signs, position, bearing, signal strength, and report time.
- **Heat map**: the bearing heat map, drawn under the reporter points. Each report adds heat along its bearing, shaped by its antenna type (`server/config/antennas.json`). Its reach follows the signal bands in `HUNTER.md`, scaled by the antenna gain against a +3 dBi reference (`omni_mobile`) and by each antenna's range multiplier. A base station antenna reaches twice as far. Overlapping reports add up, so where bearings cross the heat is brightest. The **Heat opacity** slider under Foxhunt sets how strong it looks.
  - The wedge length and width sliders were replaced by the heat map. The server still stores those settings, but neither app uses them now.

The overlays refresh every 30 seconds, after each report, and after a slider change. If the server is down, the last data stays on the map.

### Menu

- **Foxhunt > List Reports…** opens a table of every stored report, newest first, with team, bearing, signal, position, reported time, and actions. **Edit** opens an editor for every field in the report schema: team name and call signs, reported time, bearing and its source, reference, uncertainty, coverage, compass error, antenna, signal, confidence, latitude and longitude, location source, GPS status, GPS accuracy, and GPS time. Optional fields can be set to **Not set**, which leaves them out of the saved report. Changing the bearing marks it as a manual bearing unless you choose a source. The trash-icon **Delete** button asks for confirmation before it removes that one report. The table and overlays refresh after each change.
- **Foxhunt > Reset Foxhunt Data…** asks for confirmation, then deletes every stored report on the server and refreshes the overlays.

The menu also has the standard Edit and View menus. This custom menu replaces Electron's default menu, so the default Window and Help menus are not shown.

### API key

Every save, delete, and reset sends the server's API key in the `X-Api-Key` header. The first time one is needed, the app asks for the key in a dialog and stores it in the app's local storage. If the server rejects the key with `401`, the dialog opens again and the request is retried once. Reads need no key.

### APRS layer

The **APRS** layer shows live stations from APRS-IS.

- The main process holds one receive-only connection to `rotate.aprs2.net:14580` with passcode `-1`. The connection starts when you press **SET** on a call sign.
- The filter is the visible map area scaled to twice its size. The filter is re-sent when the view moves outside the last filter area.
- Each station is a teal circle labeled with its call sign. Click it for details: call sign, position, symbol, course, speed, altitude, report time, path, comment, and when it was last heard.
- Stations expire after 30 minutes without a new packet.
- APRS is live only. If no station transmits in the area during the session, the layer stays empty. Nothing is stored between sessions.

### Desktop scripts

```bash
npm run dev         # Electron with hot reload
npm run build       # production build into out/
npm run typecheck   # tsc --noEmit
```

### Desktop structure

```
desktop/
  electron.vite.config.ts     main, preload, and renderer build settings
  index.html                  renderer HTML with the Content-Security-Policy
  src/
    main/                     Electron main process
      index.ts                window, IPC handlers, shutdown
      menu.ts                 application menu
      aprs.ts                 APRS-IS client (socket, keepalive, filter, retry)
      aprs-parser.ts          TNC-2 position packet parser
    preload/index.ts          contextBridge APIs: aprs, foxhunt
    shared/aprs.ts            call sign pattern, area type, station type
    shared/foxhunt.ts        menu command type, S-unit list, report types
    renderer/
      main.ts                 entry point
      map.ts                  basemaps, home view, map factory
      overlays.ts             overlay definitions, sources, and layers
      api.ts                  writes with X-Api-Key, key prompt, retry on 401
      foxhunt.ts             fetch, heat map, refresh timer, reset, menu commands
      antennas.ts            antenna list from the server, shared by the forms
      reports-list.ts         List Reports table, editor, and delete
      aprs.ts                 APRS overlay state, area tracking, pruning
      aprs-popup.ts           station details popup
      station.ts              call sign state
      config.ts               server URL
      sidebar/
        navigation.ts         call sign, coordinates, view buttons
        fox-report.ts         report dialog and POST
        layer-tree.ts         basemap and overlay controls
        heat-settings.ts      heat map opacity slider
      styles.css
```

### Security

- The renderer's Content-Security-Policy allows `connect-src` to `tiles.openfreemap.org`, `localhost:8080`, and WebSockets. `worker-src` allows `self` and `blob:` for MapLibre.
- Context isolation, the sandbox, and no Node integration are enabled. The renderer reaches the main process only through the preload APIs.
- APRS input from the renderer is validated in the main process before use.
- The API key is kept in the renderer's local storage, not in the source tree.

## Server (`server/`)

A Fastify 5 server on Node 24. It stores foxhunt reports in SQLite, serves them as GeoJSON, and serves the mobile page from `mobile/`.

### Configuration

Values are in `server/src/config.ts` unless noted as an environment variable.

| Setting | Value |
|---------|-------|
| `FOXHUNT_API_KEY` (env, required) | Key that writes must send in `X-Api-Key`. The server does not start without it. |
| `FOXHUNT_CENTRE` and `FOXHUNT_RADIUS_KM` (env, optional) | Area of interest for APRS: a Maidenhead locator for the centre (2, 4, 6, or 8 characters, such as `FM29` or `FM29kv`) and a radius in km (above 0, at most 2000). Set both or neither. The current value shows in `GET /info`. |
| `APRS_DATA_RETENTION` (env, optional) | How long APRS stations are kept, such as `30m`, `6h`, or `2d`. Default `30m`. |
| `FOXHUNT_DATA_RETENTION` (env, optional) | How long bearing reports are kept, in the same format. Unset keeps them until deleted. Old reports are deleted at startup and every five minutes. |
| `FOXHUNT_ADMIN_API_KEY` (env, required) | Key that admin changes must send in `X-Admin-Api-Key`. Must differ from `FOXHUNT_API_KEY`. The server does not start without it. |
| `PORT` (env) | HTTP listen port, for the desktop app and local use. Default `8080`. |
| `HTTPS_PORT` (env) | HTTPS listen port, used only when TLS is set. Default `443`. |
| `TLS_CERT_PATH`, `TLS_KEY_PATH` (env, optional) | PEM certificate chain and key files. Set both or neither. When set, the server also listens on HTTPS. |
| Host | `0.0.0.0` (all network interfaces) |
| Database | `server/data/foxhunt.sqlite` (created on first start) |
| CORS origins | `null` (`file://` pages) and `http://localhost:5173` (dev server) |
| Antenna models | `server/config/antennas.json`, checked at startup |
| Heat map model | `shared/heatmap/model.js`, used by the phone and desktop |
| Max bbox span | 10° per axis |
| Default time window | 24 hours |

### Admin page

The admin page lists every report, with **Edit**, **Delete**, and **Reset all**. It has the same editing fields as the desktop editor. It is served at `/admin/` on the server, for example `https://ac3dh.ampr.org/admin/`.

- Changes need the admin key, which is separate from the key the phone and desktop apps use. The page asks for it once per browser session, and keeps it in session storage.
- Changes are only accepted over HTTPS. Over plain HTTP the server returns `403 https_required`, even with the right key.
- Reading the list needs no key, so the page can show reports without one.
- The server refuses to start without `FOXHUNT_ADMIN_API_KEY`.

### Scripts

```bash
npm run dev         # watch mode with tsx
npm start           # run once
npm run build       # compile to dist/ (used by the Docker image)
npm test            # vitest
npm run typecheck   # tsc --noEmit
```

### API

All bodies are JSON. Errors use one shape: `{ "error": { "code": "...", "message": "..." } }`.

Writes need the API key: `POST`, `PUT`, and `DELETE` require an `X-Api-Key` header that matches `FOXHUNT_API_KEY`. The comparison is constant time. A missing or wrong key returns `401` with code `unauthorized`, and nothing changes. Reads are open. The key is only checked for writes, so the mobile page and desktop maps can read without it.

#### `GET /health`

Returns `200` with `{ "status": "ok" }`.

#### `GET /info`

Returns service details as JSON: `service`, `version`, `listen` (`host` and `port`), `nodeVersion`, `uptimeSeconds`, and `reportCount`.

#### `POST /v1/foxhunt/reports`

Submits one bearing report. Requires `X-Api-Key`. Returns `201` with the stored record, including the server-assigned `report_id`. The body follows the schema in `server/schemas/foxhunt-bearing-report.schema.json` (the FSARC Foxhunt Bearing Report), without `report_id`.

```json
{
  "protocol": "foxhunt,v2",
  "team": { "name": "W1AW", "callsigns": ["W1AW"] },
  "obs_time": "2026-11-27T19:45:00.000Z",
  "antenna_type": "other",
  "bearing_valid": true,
  "bearing": 123.4,
  "bearing_uncertainty_deg": 15,
  "bearing_coverage_deg": 30,
  "reference": "magnetic",
  "bearing_source": "compass",
  "compass_accuracy_deg": 15,
  "signal": "s9+20",
  "confidence": "medium",
  "location_source": "gps",
  "gps_status": "captured",
  "lat": 39.678533,
  "lon": -75.654003,
  "gps_accuracy_m": 10,
  "gps_time": "2026-11-27T19:44:59.000Z"
}
```

- `team`: `name` (1 to 40 characters) and `callsigns` (1 to 20 upper-case call signs, each 3 to 12 characters from `A–Z`, `0–9`, `/`, `-`). The `report_id` team part is the team name in lower case, with other characters replaced by `-`.
- `signal`: lower-case S-unit such as `s7` or `s9+20`, or a dBm reading such as `-85dbm`.
- `bearing`: number, `0 <= value < 360`. `bearing_coverage_deg` is typically twice `bearing_uncertainty_deg`.
- Required: `protocol`, `team`, `obs_time`, `bearing_valid`, `bearing`, `reference`, `bearing_source`, `signal`, `location_source`, `lat`, `lon`, `gps_time`. Optional: `antenna_type`, `bearing_uncertainty_deg`, `bearing_coverage_deg`, `compass_accuracy_deg`, `confidence`, `gps_status`, `gps_accuracy_m`. Optional fields that are not sent are left out of the stored record and the response.
- `reference`, `bearing_source`, `location_source`, and the other enum values: as listed in the schema.
- Unknown fields, client-supplied `report_id`, string-typed numbers, and out-of-range values return `400 validation_failed`.

#### `GET /v1/foxhunt/antennas`

Returns the antenna models from `server/config/antennas.json`: each antenna type's `pattern`, `gain_dbi`, and `beamwidth_deg`, plus `reference_gain_dbi` and `measured_bearing_sigma_deg`. No key needed. The server checks the file when it starts, so an invalid value stops it with a message that names the field. Change the values in the file and restart the server to apply them.

#### Admin routes

These are for the admin page. Each one needs `X-Admin-Api-Key`, and is refused over plain HTTP with `403 https_required`.

- `PUT /v1/foxhunt/admin/reports/{id}`: replaces a report. The body follows the `POST` schema. Returns `200` with the record, or `404`.
- `DELETE /v1/foxhunt/admin/reports/{id}`: deletes one report. Returns `204`, or `404`.
- `DELETE /v1/foxhunt/admin/reports`: deletes every report. Returns `200` with `{ "deleted": <count> }`.
- `GET /admin/`: the admin page. `GET /admin` redirects to it.

#### `GET /v1/foxhunt/aprs`

Returns the APRS stations heard within `APRS_DATA_RETENTION`, as a GeoJSON `FeatureCollection` of points. Each has `call`, `path`, `symbol`, `course`, `speed_knots`, `altitude_ft`, `comment`, `timestamp`, and `last_heard`. With `?since=<time>`, only stations heard after that time are returned. Each response includes `as_of`, the server time to send as `since` next time, and `retention_seconds`. No key needed. The stations come from the server's own APRS-IS connection, which runs only when `FOXHUNT_CENTRE` and `FOXHUNT_RADIUS_KM` are set. It asks APRS-IS for stations within the radius of that centre, and logs in receive-only.

#### `GET /v1/foxhunt/teams`

Returns the registered team names as `{ "teams": [ { "name": "...", "callsigns": [...] } ] }`. No key needed. The phone uses this list to suggest team names.

#### `PUT /v1/foxhunt/teams/{name}`

Requires `X-Api-Key`. Body: `{ "callsigns": ["W1AW", "K3ABC"] }`. Creates the team or replaces its call signs. Returns `200` with the team. The name must be 1 to 40 characters, or the response is `400 invalid_team_name`.

#### `DELETE /v1/foxhunt/teams/{name}`

Requires `X-Api-Key`. Returns `204`, or `404` with `team_not_found`.

#### `GET /v1/foxhunt/reports`

The phone and desktop no longer use the wedge features or the settings endpoint. They draw the heat map from `GET /v1/foxhunt/reports/list` and `GET /v1/foxhunt/antennas`. The wedge features and the `lengthScale` and `wedgeWidth` parameters remain for compatibility.

Returns a GeoJSON `FeatureCollection` (RFC 7946). Query parameters:

| Parameter | Meaning | Default |
|-----------|---------|---------|
| `since` | ISO 8601 timestamp; reports before it are excluded | 24 hours ago |
| `bbox` | `west,south,east,north` in degrees; each axis spans at most 10° | none |
| `lengthScale` | number from 0.1 to 8; multiplies the wedge length | `1` |
| `wedgeWidth` | full opening angle of each wedge, in degrees, from 2 to 30 | `30` |

Each report yields two features:

- A `Point` at the reporter's location, with `kind: "reporter"`.
- A closed `Polygon` for the bearing wedge, with `kind: "bearing"`.

Both carry `report_id`, `team` (the team name), `callsigns` (comma-separated), `bearing`, `signal`, and `obs_time`. A `bbox` with west greater than east crosses the antimeridian.

Errors (`400`): `invalid_since`, `invalid_bbox`, `bbox_too_large`, `invalid_length_scale`, `invalid_wedge_width`.

#### `DELETE /v1/foxhunt/reports`

Requires `X-Api-Key`. Deletes every stored report. Returns `200` with `{ "deleted": <count> }`.

#### `GET /v1/foxhunt/reports/list`

Returns every stored report, newest `obs_time` first, as `{ "reports": [ ... ] }`. Each entry is the full report record, including `report_id` and `received_at`. Used by the List Reports table.

#### `PUT /v1/foxhunt/reports/{id}`

Requires `X-Api-Key`. Replaces the report's fields. The body follows the `POST` schema and gets the same `400` checks. Returns `200` with the updated record, or `404` with `report_not_found`.

#### `GET /v1/foxhunt/settings`

Returns the shared settings as `{ "mobileWedgeLengthScale": 0.5, "mobileWedgeWidthDegrees": 30 }`. The phone page reads this on every refresh and passes them as `lengthScale` and `wedgeWidth`. No key needed.

#### `PUT /v1/foxhunt/settings`

Requires `X-Api-Key`. Body: `{ "mobileWedgeLengthScale": <number from 0.1 to 8>, "mobileWedgeWidthDegrees": <number from 2 to 30> }`, both required. Any other field, a missing field, or a value outside the range returns `400`. Returns `200` with the stored settings.

#### `DELETE /v1/foxhunt/reports/{id}`

Requires `X-Api-Key`. Deletes one report. Returns `204` with no body, or `404` with `report_not_found`.

#### Static files

Any other `GET` path is served from `mobile/`. `GET /` returns `mobile/index.html`, and the phone page's `app.js`, `style.css`, and `vendor/` files are served from the same origin. `GET /shared/...` serves the shared heat map model from `shared/`.

### Mobile page (`mobile/`)

A phone page with a full-screen MapLibre map, the foxhunt reporters and bearing heat map, and a **Fox Report** button. It is served by the foxhunt server, so the page and the API share one origin.

- Map: OpenFreeMap Liberty style, home view at 39.6785327, -75.654003, zoom 14. Reports refresh every 30 seconds and after each submit.
- On load the page asks for the phone's location, shows it as a dot with a heading arrow, and centers the map on it. The map keeps following as the phone moves. Panning stops the following. The locate button in the top right turns it back on and, on iPhone, asks for compass access, which needs that tap. Location needs a secure page (HTTPS or `localhost`).

- **Fox Report** fills latitude, longitude, and bearing from the current location and heading when those fields are empty. The heading is the compass direction the phone points: lie the phone flat and aim its top edge, or hold it upright and aim its back camera. The arrow on the location dot shows the same direction. Edit or pick a location on the map to override.
- The heat map uses the reports from the last 24 hours and redraws when you pan or the data refreshes. The antenna list in **Fox Report** comes from `GET /v1/foxhunt/antennas`.
- The **Density** slider in the top bar sets how strong the heat map looks (0.05 to 1, default 0.35). It is local to this phone and resets on reload.
- The **APRS** button shows the stations the server hears in the area of interest. It is off by default. When turned on it loads every station, then asks only for changes every minute. Tap a station for its call sign, course, speed, altitude, and comment.
- Tap a reporter point for its team, call signs, position, bearing, signal, and time.
- **Fox Report** opens a form for team name, call signs, bearing, uncertainty, compass error, antenna, confidence, signal strength, and latitude and longitude. **Pick on map** hides the form, the next tap on the map sets the location, and the form returns. The team name defaults to the call sign when there is one call sign. A group needs a team name. Team names from the server appear as suggestions.
- The team and call signs are remembered on the phone. The bearing source is `compass` when the bearing came from the phone's heading, and `manual` when it was typed or edited. The location source is `gps` when it came from the phone's location, and `manual` when typed or picked on the map.
- The API key is entered once through the **Key** button or the prompt on first send, and is stored in the phone's local storage. The page never contains the key.
- If the server rejects the key with `401`, the key prompt opens and the send is retried once.
- The MapLibre files are not loaded from a CDN. `mobile/vendor/` is generated from `mobile/node_modules/maplibre-gl` by `npm run vendor` inside `mobile/`. Run it after `npm install` in `mobile/`.
- Content-Security-Policy in `index.html` allows only `self`, the OpenFreeMap tile host, and blob workers.

### Docker

The `docker/` folder builds the server into an image. It runs the server on port 8080 (HTTP) and port 443 (HTTPS). HTTPS needs a certificate, which is set up in [`docker/README.md`](docker/README.md).

Build from the repository root, so the image can reach `server/`, `admin/`, `mobile/`, and `shared/`:

```powershell
docker build -f docker/Dockerfile -t foxhunt-server .
```

Then follow [`docker/README.md`](docker/README.md) to set up HTTPS, write `docker/foxhunt.env`, and run the container. Release steps are in [`docker/RELEASE.md`](docker/RELEASE.md).

`.dockerignore` at the repository root keeps secrets, local data, and the desktop app out of the image.

### Public HTTPS setup

The server runs two listeners from one process, sharing one database:

- HTTP on `PORT` (default 8080) for the desktop app and local use.
- HTTPS on `HTTPS_PORT` (default 443) for phones and the public. It starts only when `TLS_CERT_PATH` and `TLS_KEY_PATH` are set.

These steps are for the operator's network; nothing here is automated except the start script.

1. The name `ac3dh.ampr.org` resolves to `44.27.143.231`, which is this machine's tunnel address. No router forward is needed.
2. The certificate came from win-acme (Let's Encrypt for Windows) using HTTP-01 with self-hosted validation, exported as PEM files to `C:\Users\kensw\certs\ac3dh`. The server uses `ac3dh.ampr.org-chain.pem` and `ac3dh.ampr.org-key.pem`. Renewal runs daily as a scheduled task. The server reads the certificate only at startup, so restart it after a renewal.
3. Allow inbound TCP 80 (for certificate validation) and 443 (for phones) in Windows Firewall. From an elevated PowerShell:

   ```powershell
   New-NetFirewallRule -DisplayName "Let's Encrypt HTTP-01 (TCP 80)" -Direction Inbound -Protocol TCP -LocalPort 80 -Action Allow -Profile Any
   New-NetFirewallRule -DisplayName "Foxhunt HTTPS (TCP 443)" -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow -Profile Any
   ```

4. Start the server from an elevated PowerShell with `server/scripts/start-foxhunt.ps1`. Port 443 needs elevation. The script stops any earlier server, reads `FOXHUNT_API_KEY` and `FOXHUNT_ADMIN_API_KEY` from the User or Machine environment, sets `PORT`, `HTTPS_PORT`, and the TLS paths, and starts the server detached with logs in `%TEMP%`. Run it without elevation and it will fail on port 443.
5. Open `https://ac3dh.ampr.org/` on a phone off the home network. Reads should work without a key. Sending a report prompts for the key.

Keep the API key out of the repository and out of chat logs. If it has been shared, rotate it and restart the server with the new value.

### Storage

Migrations in `server/migrations/` run in filename order at startup:

- `001_init.sql` creates the first report table, and `004_bearing_report_schema.sql` replaces it with the bearing report format.
- `002_settings.sql` and `003_wedge_width_setting.sql` create the settings row, which `006_rename_foxhunt_settings.sql` renames to `foxhunt_settings`.
- `004` also creates `fox_teams` for the team registry.
- `005_optional_report_fields.sql` and `007_antenna_types.sql` rebuild `fox_reports` to make some fields optional and to change the antenna types.
- `008_aprs_stations.sql` creates the `aprs_stations` table for the server's APRS collector.

The `fox_reports` table holds one row per bearing report, in the format of the schema in `server/schemas/foxhunt-bearing-report.schema.json`. Team names and call signs are stored as text, with the call signs as a JSON array. Indexes cover team and time, time alone, and position.

The schema version is tracked with `PRAGMA user_version`. WAL mode and foreign keys are enabled.

### Server structure

```
docker/
  Dockerfile               server image, built from the repository root
  Dockerfile.dockerignore  keeps secrets, data, and the desktop app out of the build
  docker-compose.yml       runs the server with a named data volume
  foxhunt.env.example      the API key setting, copied to foxhunt.env

server/
  src/
    index.ts        reads env (API key, TLS, port), starts the server, handles SIGINT and SIGTERM
    app.ts          Fastify routes, API key check on writes, static pages, validation, errors, CORS
    antennas.ts     loads and checks server/config/antennas.json
    config.ts       constants
    db.ts           opens SQLite and runs migrations
    fox-reports.ts  insert, update, delete, list, and GeoJSON query for bearing reports
    teams.ts        team registry: list, create or update, delete
    aprs.ts         receive-only APRS-IS client: range filter, reconnect with backoff
    aprs-parser.ts  TNC-2 position parser (ported from the desktop app)
    aprs-store.ts   APRS station table: upsert, list, and retention pruning
    retention.ts    retention periods such as 6h
    area.ts         Maidenhead centre and radius for the area of interest
    settings.ts     read and update the shared settings row
    geo.ts          destination point and bearing wedge geometry (used by the GeoJSON wedges)
  config/
    antennas.json   antenna gains, beam widths, range multipliers, reference gain
  schemas/
    foxhunt-bearing-report.schema.json   the report format the API accepts
  migrations/
    001_init.sql through 008_aprs_stations.sql
  test/
    app.test.ts         HTTP tests against an in-memory database
    antennas.test.ts    antenna config checks and the endpoint
    heatmap.test.ts    heat map model: bands, gains, patterns
    geo.test.ts         geometry tests

admin/
  index.html       admin page markup and Content-Security-Policy
  admin.js         report list, editor, delete, reset, admin key prompt
  admin.css        layout

shared/
  heatmap/
    model.js        heat map model, used by the phone page and the desktop app
    model.d.ts      types for the desktop app

mobile/
  index.html        phone page markup and Content-Security-Policy
  app.js            map, heat map, reports, Fox Report form, API key prompt
  location.js       location dot, heading arrow, and compass
  style.css         layout for phones
  package.json      maplibre-gl version and the vendor script
  scripts/copy-vendor.mjs   copies MapLibre dist files into vendor/
  vendor/           generated MapLibre files (not hand-edited)
```

## Data format

All data the project stores or exchanges is JSON or plain UTF-8 text. Binary payloads and proprietary formats need a decision recorded in `docs/geo-data-server-plan.md`. 

## Known limits

- The server keeps APRS stations for `APRS_DATA_RETENTION` only. The desktop app still runs its own live APRS connection and keeps stations for 30 minutes, so the two can differ.
- The API key is a single shared secret. Anyone with it can write to the server, and there are no per-user keys or rate limits.
- Reads are not authenticated. Anyone who can reach the server can read the reports.
- The heat map is a visual estimate, not a measured position. The fox can be anywhere in the heat, and bearings that cross on the wrong side of a loop or a reflection can point the wrong way.
- Electron's default menu is replaced by the app's own menu.

## Further reading

- `docs/geo-data-server-plan.md`: the full server plan, the foxhunt API, the client integration plan, and the open decisions.
- `AGENTS.md`

## License

Copyright (C) 2026 Ken Sweeney (AC3DH)

Foxhunt is licensed under the GNU General Public License v3.0. See [LICENSE](LICENSE).
