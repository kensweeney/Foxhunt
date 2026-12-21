# Geo-Data Server Plan

A backend service that stores geo-tagged data (points, lines, polygons with arbitrary properties) and serves it to a map web app built on MapLibre. The existing `map_app` Expo project is the first client.

## 1. Goals and scope

**In scope**
- Create, read, update, delete (CRUD) of geo-tagged features grouped into named collections.
- Query features by bounding box, by property filters, and by pagination.
- Serve features as GeoJSON (for small/simple use) and as Mapbox Vector Tiles (MVT) (for map rendering at scale).
- Simple authentication so the data is not publicly writable.

**Out of scope (for v1)**
- User accounts and sign-up flows (API keys only).
- Routing, geocoding, or basemap hosting. Basemap tiles come from an external provider.
- Real-time sync or websockets.
- Offline-first mobile sync.

**Data format requirement**
- All data the project stores or exchanges is JSON or plaintext (UTF-8). No binary payloads, no proprietary formats.
- Known exception under review: the MVT tile endpoint returns binary Protocol Buffers. See open question 7.

## 2. Assumptions and open questions

| # | Question | Working assumption |
|---|----------|--------------------|
| 1 | "Web app using MapLibre Native." MapLibre Native is the mobile SDK (iOS/Android). A browser app uses **MapLibre GL JS**. | Both clients are supported by the same API. The Expo app uses MapLibre Native; a browser client uses MapLibre GL JS. |
| 2 | Expected data volume? | Up to ~10 million features across all collections; design for that, do not optimize further yet. |
| 3 | Who writes data? | Authenticated writers (API key per client). Reads may be public or key-protected per collection. **Decided for v1 (foxhunt): a single shared API key (`FOXHUNT_API_KEY`, sent as `X-Api-Key`) is required on writes (POST, PUT, DELETE). Reads are open. The server binds to 0.0.0.0 and can serve HTTPS when TLS paths are set.** |
| 4 | Hosting? | Single container host (e.g. Fly.io, Render, or a VPS) with managed Postgres. |
| 5 | Are geometries ever edited by end users, or only ingested? | Both; the API supports full CRUD. |
| 6 | Where does a foxhunt report's location come from? A bearing alone does not place a fox on the map. | v1: the operator enters latitude and longitude, or fills them from the map center. Device GPS is a later step. |
| 7 | The data format requirement says JSON and plaintext only, but MVT tiles are binary. | Keep MVT as a documented exception for now. Decide between keeping it and switching tiles to GeoJSON or another text format. |

Decisions needed before implementation starts: items 1, 3, and 7 above.

## 3. Architecture

```
 Expo app (MapLibre Native)        Browser app (MapLibre GL JS)
            \                          /
             \  HTTPS (GeoJSON / MVT) /
              v                      v
          +------------------------------+
          |  geo-server (Node + TS)      |
          |  - REST API                  |
          |  - Auth (API keys)           |
          |  - Tile endpoint (ST_AsMVT)  |
          +--------------+---------------+
                         |
                         v
          +------------------------------+
          |  PostgreSQL + PostGIS        |
          +------------------------------+
```

The server is stateless, so it can run as several replicas behind a load balancer later. All state lives in Postgres.

## 4. Technology choices

| Concern | Choice | Reason |
|---------|--------|--------|
| Language | TypeScript, `strict: true` (matches the project's `tsconfig.json`) | Shares types and tooling with the existing app. |
| Runtime | Node.js LTS | Mature, well supported in Docker. |
| HTTP framework | Fastify | Fast, schema-based validation, good TypeScript support. |
| Validation | Zod (or Fastify JSON Schema) | Single source for request types and runtime checks. |
| Database | PostgreSQL 16 + PostGIS | Geometry types, GiST spatial indexes, `ST_AsMVT` for vector tiles, `ST_Intersects` for bbox queries. |
| Database (foxhunt v1) | SQLite via Node's built-in `node:sqlite`, one file at `server/data/foxhunt.sqlite` | Decided for v1: no Docker and no native build. Schema is plain SQL in `server/migrations/`. Move the foxhunt tables to PostGIS when the feature endpoints land. |
| DB access | `pg` with a thin query layer (or Kysely) | Keeps raw PostGIS SQL readable. Avoid heavy ORMs for spatial queries. |
| Tests | Vitest + Testcontainers (real PostGIS) | Spatial behaviour must be tested against real PostGIS, not mocks. |
| Packaging | Docker + Docker Compose for local dev | Reproducible Postgres/PostGIS setup. |
| Lint/format | ESLint + Prettier, `tsc --noEmit` in CI | Matches the typecheck step in `AGENTS.md`. |

## 5. Data model

Table `collections`

| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `name` | `text` unique | Slug-style, e.g. `golden-gate-park-trails`. |
| `geometry_type` | `text` | `Point`, `LineString`, `Polygon`, or `Mixed`. |
| `visibility` | `text` | `public` or `private`. |
| `created_at`, `updated_at` | `timestamptz` | |

Table `features`

| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `collection_id` | `uuid` FK → `collections.id` | `ON DELETE CASCADE`. |
| `geom` | `geometry(Geometry, 4326)` | SRID 4326 (WGS 84), the lon/lat system used by MapLibre and GeoJSON. |
| `properties` | `jsonb` | Arbitrary tags, e.g. `{ "name": "...", "category": "..." }`. |
| `created_at`, `updated_at` | `timestamptz` | |

Indexes
- `GIST (geom)` for spatial queries and tile generation.
- `GIN (properties jsonb_path_ops)` for property filters.
- `btree (collection_id, id)` for pagination.

## 6. API

Base path: `/v1`. All request and response bodies are JSON. Geometries use GeoJSON (RFC 7946).

Authentication: `Authorization: Bearer <api-key>`. Read endpoints on `public` collections need no key.

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/collections` | Create a collection. |
| `GET` | `/collections` | List collections. |
| `GET` | `/collections/{id}` | Collection metadata. |
| `DELETE` | `/collections/{id}` | Delete a collection and its features. |
| `POST` | `/collections/{id}/features` | Create one feature (GeoJSON `Feature`) or a batch (`FeatureCollection`, max 1000). |
| `GET` | `/collections/{id}/features?bbox=minLon,minLat,maxLon,maxLat&limit=&cursor=&filter=` | Query features as a GeoJSON `FeatureCollection`. |
| `GET` | `/collections/{id}/features/{featureId}` | Read one feature. |
| `PATCH` | `/collections/{id}/features/{featureId}` | Update geometry and/or properties. |
| `DELETE` | `/collections/{id}/features/{featureId}` | Delete one feature. |
| `GET` | `/collections/{id}/tiles/{z}/{x}/{y}.mvt` | Vector tile for MapLibre. Used for rendering. |

Rules
- `bbox` queries must be limited to a maximum area or result count; reject requests that exceed the limit with `400`.
- Pagination uses opaque cursors, not offsets.
- `limit` defaults to 100 and is capped at 1000.
- Errors use one shape: `{ "error": { "code": "...", "message": "..." } }`.

### 6.1 Foxhunt reports

A foxhunt report is one direction-finding reading taken by a station: the bearing to the fox in degrees and the received signal strength in S units. The desktop client submits each report with the operator's call sign.

`POST /v1/foxhunt/reports` submits one report. Requires `X-Api-Key` (see section 8). The server listens on 0.0.0.0 (all interfaces).

Request body:

```json
{
  "callSign": "W1AW",
  "bearingDegrees": 123.4,
  "signalStrength": "S9+20",
  "location": { "lat": 39.678533, "lon": -75.654003 },
  "reportedAt": "2026-11-27T19:45:00.000Z"
}
```

Field rules
- `callSign`: string. The server uppercases it. 3–12 characters from `A–Z`, `0–9`, `/`, and `-`.
- `bearingDegrees`: number, `0 <= value < 360`. The client captures one decimal place.
- `signalStrength`: one of `S0` … `S9`, `S9+10`, `S9+20`, `S9+30`, `S9+40`.
- `location`: object with `lat` (number, -90 to 90) and `lon` (number, -180 to 180), in WGS 84 decimal degrees. Required.
- `reportedAt`: ISO 8601 UTC timestamp set by the client.
- Unknown fields are rejected with `400`.

Responses
- `201 Created`: `{ "id": "<uuid>", "callSign": "...", "bearingDegrees": 123.4, "signalStrength": "S9+20", "location": { "lat": 39.678533, "lon": -75.654003 }, "reportedAt": "...", "receivedAt": "..." }`
- `400 Bad Request`: validation failure, in the standard error shape. Unknown fields and string-typed numbers are rejected.
- `401 Unauthorized` (code `unauthorized`): a write without a matching `X-Api-Key`. Implemented.
- `429 Too Many Requests`: not implemented in v1.

`DELETE /v1/foxhunt/reports` removes every stored report, for example to reset test data. Response: `200 OK` with `{ "deleted": <count> }`. Requires `X-Api-Key`. The desktop app calls it from the "Foxhunt > Reset Foxhunt Data…" menu item after the user confirms.

`GET /v1/foxhunt/reports/list` returns every stored report, newest `reportedAt` first, with no filters. Response: `200 OK` with `{ "reports": [ ... ] }`. Each entry has the `POST` response shape, including `id`.

`PUT /v1/foxhunt/reports/{id}` replaces all editable fields of one report (`callSign`, `bearingDegrees`, `signalStrength`, `location`, `reportedAt`). The body follows the `POST` schema, and the same `400` rules apply. Response: `200 OK` with the updated record, or `404 report_not_found`. `receivedAt` is not changed.

`DELETE /v1/foxhunt/reports/{id}` deletes one report. Response: `204 No Content`, or `404 report_not_found`.

`GET /v1/foxhunt/settings` returns the shared settings, `{ "mobileWedgeLengthScale": <number>, "mobileWedgeWidthDegrees": <number> }`. Reads are open. The phone page sends these values as `lengthScale` and `wedgeWidth`. Defaults 0.5 and 30.

`PUT /v1/foxhunt/settings` replaces the settings. Requires `X-Api-Key`. The body takes `mobileWedgeLengthScale`, a number from 0.1 to 8, and `mobileWedgeWidthDegrees`, a number from 2 to 30. Both are required. Response: `200 OK` with the stored settings, or `400` for an invalid body. The desktop app sets these values from its "Wedge length" and "Wedge width" sliders. The values live in the `foxhunt_settings` table (`server/migrations/002_settings.sql`, `003_wedge_width_setting.sql`).

`GET /v1/foxhunt/reports?since=&bbox=&lengthScale=&wedgeWidth=` returns a GeoJSON `FeatureCollection` (RFC 7946) of recent reports. Reads are open, no key needed.
- `since`: ISO 8601 timestamp. Default: 24 hours ago.
- `bbox`: `west,south,east,north` in degrees. Optional. Each axis may span at most 10 degrees. West greater than east means the box crosses the antimeridian.
- `lengthScale`: number from 0.1 to 8. Optional, default 1. Multiplies the signal-based wedge length, so 1 is the desktop default and 8 is eight times longer. Values outside the range are rejected.
- `wedgeWidth`: full opening angle of each wedge in degrees, from 2 to 30. Optional, default 30 (the wedge spans ±15°). Values outside the range are rejected.
- Each report yields two features: a `Point` at the reporter's location (`kind: "reporter"`) and a closed `Polygon` (`kind: "bearing"`) for the bearing wedge. The wedge apex is the reporter, and it spans the bearing ±15°. Its length depends on signal strength: S1 and S2 are longest (10 km and 9 km), and S9+40 is shortest (0.5 km). Strong signal means the fox is close. Overlapping wedges stack in the client because they are semi-transparent. Both features carry `callSign`, `bearingDegrees`, `signalStrength`, and `reportedAt`.
- `400` errors use the codes `invalid_since`, `invalid_bbox`, `bbox_too_large`, `invalid_length_scale`, and `invalid_wedge_width`.

Storage: table `fox_reports`

| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | |
| `call_sign` | `text` not null | Stored uppercased. |
| `bearing_degrees` | `numeric(5,2)` | Check `>= 0 and < 360`. |
| `signal_strength` | `text` | Check against the allowed S-unit list. |
| `location` | `geometry(Point, 4326)` not null | Built from `location.lon` and `location.lat`. |
| `reported_at` | `timestamptz` | From the client. |
| `received_at` | `timestamptz` | Server time, `default now()`. |
| `api_key_id` | `uuid` FK | Which key submitted the report. |

SQLite (v1) differences: `location` is stored as `lat` and `lon` REAL columns, `id` is TEXT, timestamps are UTC ISO 8601 text, and `api_key_id` is omitted until auth lands. The schema is in `server/migrations/001_init.sql`.

Index: `btree (call_sign, reported_at)`, `GIST (location)`.

Out of scope for v1: reading, editing, or deleting reports, and drawing bearings on the map.

## 7. Client integration

**Expo app (MapLibre Native)**
- Use the MapLibre React Native package. Confirm the package name and Expo SDK compatibility on the current Expo docs before installing. Per `AGENTS.md`, install with `npx expo install`.
- MapLibre Native contains native code, so Expo Go will not run it. A development build is required (`npx expo run:ios|android` or `eas build --profile development`).
- Render features from the MVT endpoint as a vector source. Use GeoJSON source only for small, filtered views.
- Keep the existing `react-native-maps` screen until the MapLibre screen is working, then remove the old dependency.

**Browser web app (MapLibre GL JS)**
- Same MVT endpoint and same bbox/GeoJSON endpoints.
- Use `map.addSource` with `type: 'vector'` pointing at the tile URL template.

**Electron desktop app (MapLibre GL JS)**
- Lives in `desktop/`. Uses OpenFreeMap style URLs as the basemap.
- The navigation pane has a call sign field. Fox reports are blocked until a call sign is set.
- The Fox Report dialog takes latitude and longitude. A "Pick on map" button hides the dialog and sets the location from the next map click. Esc cancels the pick and reopens the dialog.
- Fox reports are POSTed as JSON to `/v1/foxhunt/reports`. The URL is set in `desktop/src/renderer/config.ts`. The renderer CSP must allow that origin.
- Foxhunt overlays: the renderer fetches `GET /v1/foxhunt/reports` at startup, every 30 seconds, and after each successful POST. Reporter points go to the "Foxhunt" layer and bearing wedges to "Fox bearings", a semi-transparent fill. If the server is down, the last data stays on the map. A "Wedge length" slider under "Fox bearings" (1x to 8x, default 1x) sets `lengthScale`, and a "Wedge width" slider (2° to 30°, default 30°) sets `wedgeWidth`. Slider changes are debounced by 150 ms before the refetch, and stale responses are discarded.
- Foxhunt menu: "Foxhunt > Reset Foxhunt Data…" asks for confirmation, sends `DELETE` to the server, then refreshes the overlays. "Foxhunt > List Reports…" opens a table of all reports from `GET /v1/foxhunt/reports/list`. Each row has an Edit button, which opens an editor that covers every field and saves with `PUT`, and a trash-icon Delete button, which asks for confirmation and sends `DELETE /{id}`. After an edit or delete, the table reloads and the overlays refresh. The main process sends `foxhunt:command` over IPC with `reset` or `list`, and the renderer receives it through the `foxhunt` preload bridge.
- APRS layer: the main process keeps a receive-only APRS-IS connection (`rotate.aprs2.net:14580`, passcode `-1`), started by a successful call sign SET. The filter is the visible map area scaled to twice its size, re-sent when the view leaves that area. Stations expire after 30 minutes. APRS data does not pass through this server.

**Shared**
- Generate TypeScript types for the API from the server's Zod schemas, and publish them as a small shared package in the monorepo (or copy them manually for v1).

## 8. Security

- v1 (implemented): one shared key from the `FOXHUNT_API_KEY` environment variable, checked with a constant-time comparison on POST, PUT, and DELETE. The server refuses to start without it. Missing or wrong keys return `401 unauthorized` and change nothing. The key is never written to the repository.
- v1 transport: HTTPS when `TLS_CERT_PATH` and `TLS_KEY_PATH` are set (PEM files, for example from win-acme with Let's Encrypt). Otherwise plain HTTP for local use. The phone page at `mobile/` is served from the same origin as the API.
- Later (not implemented): random per-client keys stored as SHA-256 hashes, shown once at creation.
- API keys are random 32-byte values. Store only a SHA-256 hash in the database. Show the key once at creation.
- Enforce HTTPS in production. Set CORS to an explicit allow-list of origins.
- Validate every geometry: correct GeoJSON shape, longitude in [-180, 180], latitude in [-90, 90], rings closed for polygons, and a maximum vertex count per feature.
- Limit request body size (e.g. 1 MB) and batch size (1000 features).
- Rate-limit writes and bbox/tile reads per API key and per IP.
- Parameterize every SQL query. Never interpolate user input into SQL, including `filter` values.
- Log requests without request bodies that may contain private data.

## 9. Performance

- GiST index on `geom` is mandatory; verify with `EXPLAIN ANALYZE` on bbox queries during testing.
- Tile responses: set `Cache-Control` with a short max-age for public collections, and use `ETag`s.
- Simplify geometries for low zoom levels inside the tile query (`ST_SimplifyPreserveTopology` based on zoom).
- Use connection pooling (`pg.Pool`) with a bounded pool size.
- Benchmark with a seeded dataset of 1M features before the first release. Record p95 latency for bbox and tile requests.

## 10. Testing

- **Unit:** validation logic, cursor encoding, API key hashing, bbox parsing.
- **Integration (real PostGIS):** CRUD round trips, bbox queries against known fixtures, tile output decodes to the expected feature count, cascade delete, auth rules.
- **v1 (SQLite, implemented):** `server/test/app.test.ts` covers CRUD, validation, bbox and wedge queries, the 401 cases for each write route, and the static mobile page.
- **Contract:** the OpenAPI document matches the route handlers (generated from schemas).
- **Client smoke test:** the Expo app loads a collection and shows the expected number of features on a development build.

## 11. Repository layout (proposed)

```
map_app/
  app.json, App.tsx, ...          (existing Expo app)
  server/
    src/
      routes/                     HTTP route handlers
      db/                         pool, migrations, queries
      geo/                        geometry validation, tile SQL
      auth/                       API key checks
      config.ts
      index.ts
    migrations/                   SQL migrations (001_init.sql, ...)
    test/
    Dockerfile
    docker-compose.yml            Postgres + PostGIS for local dev
    package.json
    tsconfig.json                 extends the root strict config
  docs/
    geo-data-server-plan.md       this document
```

The foxhunt v1 server uses a flat layout instead: `server/src/` holds `app.ts`, `config.ts`, `db.ts`, `fox-reports.ts`, `geo.ts`, and `index.ts`, with tests in `server/test/`. There is no Dockerfile or compose file yet.

## 12. Milestones

1. **Foundation.** Server skeleton, Docker Compose with PostGIS, migrations for `collections` and `features`, health check. Done when `docker compose up` starts both services and `GET /health` returns 200.
2. **Write path.** Collections CRUD, feature create/update/delete, API key auth, geometry validation. Done when integration tests pass against real PostGIS.
3. **Read path.** Bbox queries with cursor pagination, single-feature read. Done when bbox queries over a 100k-feature fixture return within the agreed latency target.
4. **Tiles.** MVT endpoint with zoom-based simplification and caching headers. Done when MapLibre (native or GL JS) renders a tile source from the endpoint.
5. **Expo client.** Add MapLibre Native in a development build, render the collection, keep the existing screen as a fallback. Done when the app shows features from the server on a device or simulator.
6. **Hardening.** Rate limits, CORS allow-list, request size limits, logging, deployment config, benchmark results recorded. Done when the deployment passes the smoke test.

## 13. Risks

| Risk | Mitigation |
|------|------------|
| MapLibre Native is mobile-only, which may not match the "web app" goal. | Resolve open question 1 before milestone 5. The server work in milestones 1–4 is needed either way. |
| Large bbox queries are slow or expensive. | Enforce bbox area and result limits; rely on tiles for map rendering. |
| Invalid or hostile geometries break queries or tiles. | Validate on write; reject with clear errors. |
| Expo SDK changes break the MapLibre package. | Check the versioned Expo docs and `npx expo-doctor` before installing. |
| Private data leaks through public tile URLs. | Tile endpoint enforces the same visibility rules as the feature endpoints. |

## 14. Next steps

1. Answer open questions 1, 3, and 7 in section 2.
2. Confirm the proposed repository layout (`server/` inside this repo vs. a separate repo).
3. Start milestone 1.
