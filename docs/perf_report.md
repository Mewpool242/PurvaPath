# PurvaPath Performance & Startup Diagnostic Report

**Target**: `http://127.0.0.1:8010`  
**Date**: 2026-12-07

---

## Step 1: Diagnosis (Before Fixes)

### 1. Startup Hang (`32%` / "Corridor Risk Engine" & "Routing & Bypass Graph" stuck on "Verifying")
- **Browser Observation**:
  - Opening `http://127.0.0.1:8010/` and clicking **Open Operations Grid** opens the **System Readiness Check** (`StartupScreen`).
  - Progress bar remained stuck at **`32%`** through **`5623 ms`**.
  - **Corridor Risk Engine** (`"59 segments scored (Simulated weather)"`) and **Routing & Bypass Graph** (`"59 corridor geometries & 8 depots ready"`) remained stuck on **`Verifying`**.
  - Meanwhile, the browser network log recorded a tight polling loop: `GET /api/health` (`200 OK`, `361 B`), `GET /api/network` (`200 OK`, `124,024 B`), and `GET /api/state` (`200 OK`, `161,187 B`) executed **16 full cycles in ~6–7 s** (~2.3–2.5 cycles/s, >4.5 MB transferred), with in-flight fetches aborted (`status: 0`) when restarted.
  - All `GET /api/health` responses already reported all 5 backend checks as `true`.
  - Clicking **Skip** immediately transitioned to the main Command Centre app and stopped the loop.
- **Root Cause (File & Line Evidence)**:
  - `frontend/src/App.jsx:397-405` passes an inline arrow function for `onDataReady` to `<StartupScreen>`.
  - `frontend/src/App.jsx:156-163` receives SSE messages from `/api/stream` every `1.0 s` (`backend/simulator.py:913`, `time.sleep(1.0)`) and calls `setSnapshot(snap)`, re-rendering `App` and creating a new `onDataReady` function identity.
  - `frontend/src/components/StartupScreen.jsx:106` lists `[onComplete, onDataReady]` in `useEffect` dependencies. Every `App` re-render triggers cleanup (`cancelled = true`, `StartupScreen.jsx:103-105`) and restarts `runRealStartupChecks()` from the beginning: setting `progress` back to `32%` (`StartupScreen.jsx:51`) and `risk` / `graph` back to `'checking'` (`Verifying`, `StartupScreen.jsx:53-54`) before `Promise.all([apiFetch('/api/network'), apiFetch('/api/state')])` (`StartupScreen.jsx:55`) can finish.
  - `frontend/src/utils/api.js:10` (`fetch`) has no `AbortController` timeout, and `StartupScreen.jsx` has no per-check timeout or fallback state.

### 2. Zoom Reset / Snap-Back
- **Root Cause 1 — Map re-creation on every SSE tick**:
  - `frontend/src/components/NerMap.jsx:145-313` initializes the Leaflet map (`setView([25.82, 92.15], 7)` at line `150`) inside `useEffect(..., [onPickLocation])`.
  - Three screens pass inline arrow functions for `onPickLocation`:
    - `frontend/src/screens/MissionPlannerScreen.jsx:151`
    - `frontend/src/screens/WhatIfSimulatorScreen.jsx:170`
    - `frontend/src/screens/OperationsScreens.jsx:495`
  - Every `1.0 s` SSE tick re-renders the active screen, creating a new `onPickLocation` reference, which runs the `useEffect` cleanup (`map.remove(); mapRef.current = null;`, `NerMap.jsx:308-312`) and re-creates the map at `[25.82, 92.15], zoom 7`.
- **Root Cause 2 — Automatic `flyToBounds` on reroute events**:
  - `frontend/src/components/NerMap.jsx:675-734` (line `701`) calls `map.flyToBounds(boundsPts, { padding: [55, 55], maxZoom: 9, ... })` whenever `snapshot?.last_reroute_event` updates, snapping user zoom/pan back to `maxZoom: 9`.
- **Browser Observation**:
  - On Command Centre (where `onPickLocation` is `undefined` and no reroute event fired during the test window), zoom held at `z=9`, `z=10`, and `z=12` for 3.8–20 s.

### 3. Map Update Tick Rate & Layer Re-Creation
- **Tick Rate**: `backend/simulator.py:910-913` runs `self.step_tick()` + `time.sleep(1.0)` (~`1.0 Hz`), broadcasting full snapshots via `/api/stream` (`app.py:309-332`), which triggers `setSnapshot(snap)` (`App.jsx:162`) and runs the map update `useEffect` (`NerMap.jsx:341-672`) every `1.0 s`.
- **Layers Removed and Re-Added Per Tick (`NerMap.jsx:362-657`)**:
  - `layers.districts.clearLayers()` (`line 362`) — re-adds all district `L.circle`s
  - `layers.segments.clearLayers()` (`line 377`) — re-adds 59 road corridors × 2–3 `L.polyline`s (casing + optional halo + main line) with click/tooltip handlers
  - `layers.multimodal.clearLayers()` (`line 378`) — re-adds rail/waterway polylines
  - `layers.bridges.clearLayers()` (`line 379`) — re-adds 9 bridge `L.divIcon` markers
  - `layers.emergency.clearLayers()` (`line 462`) — re-adds emergency route polylines
  - `layers.plannedRoutes.clearLayers()` (`line 480`) — re-adds active/planned route polylines
  - `layers.settlements.clearLayers()` (`line 542`) — re-adds 38 settlement `L.circleMarker`s
  - `layers.warehouses.clearLayers()` (`line 567`) — re-adds 8 static warehouse `L.divIcon` markers
  - `layers.hospitals.clearLayers()` (`line 585`) — re-adds static hospital `L.divIcon` markers
  - `layers.events.clearLayers()` (`line 601`) — re-adds active event `L.divIcon` markers
  - Vehicles (`lines 619-658`): calls `marker.setIcon(icon)`, `marker.off('click')`, `marker.on('click')`, and `marker.bindTooltip(...)` on every tick for all 4 vehicles.
- **DOM Footprint**: `36 <svg>` elements (`216 <path>` elements total: `191` in overlay SVG + `25` in marker SVGs) and `35` markers in `.leaflet-marker-pane`.

### 4. Performance Profile While Zooming
- **Renderer Bottleneck**: `NerMap.jsx:149` sets `preferCanvas: false`, forcing SVG DOM rendering for all ~191+ road/district/route `<path>` elements, which Leaflet must re-project on every zoom/pan while React/Leaflet tears down and rebuilds all layers every `1.0 s`.
- **rAF Loop Overhead**: `NerMap.jsx:209-305` runs a 60fps `requestAnimationFrame` loop calling `syncCanvasSize()` (reading `el.clientWidth`/`el.clientHeight` at `line 239`) on every frame even when no hazard events are active.
- **Measured Browser Latencies**:
  - `Zoom in` click actions took **508–769 ms** (`594 ms`, `757 ms`, `532 ms`, `508 ms`, `769 ms`).
  - DOM attribute reads spiked from **24–33 ms** (idle) to **88–118 ms** (> 50 ms) during zoom transitions.
  - Target-zoom tiles took **1.1–2.7 s** to settle.
  - *(Note: `page.evaluate` is disabled in the browser tool sandbox, so in-page `PerformanceObserver` `longtask` and `rAF` FPS callbacks could not be directly injected; action/DOM-read latencies > 50 ms and SVG/DOM churn were recorded directly.)*

### 5. Failing Tile Requests & Retry Loops
- **Tile URL**: `NerMap.jsx:153-157` requests `/tiles/light/{z}/{x}/{y}.png` with CARTO attribution.
- **Backend Proxy Bug**: `app.py:212-231` proxies `/tiles/light/{z}/{x}/{y}.png` to `https://{sub}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png` (`line 219`). CARTO returns **HTTP `200 OK`** with a **`2049 B`** PNG watermark (`"API KEY REQUIRED carto.com/basemaps/apikey"`). Because `app.py:226` only checks `if r.status_code == 200:`, it caches the error PNG in `LIGHT_TILE_CACHE` and never falls back to OpenStreetMap.
- **Browser Observation**: All **41** completed tile requests (`z = 7, 8, 9, 10, 12`) returned `200 OK` with `content-length: 2049` (CARTO API-key error watermark). **9** intermediate-zoom tile requests were aborted (`net::ERR_ABORTED`) on fast zoom. **0** retry loops were observed.

---

## Step 2: Fixes Implemented

1. **Startup Hang & Timeouts** (`frontend/src/utils/api.js`, `frontend/src/App.jsx`, `frontend/src/components/StartupScreen.jsx`):
   - Added `timeoutMs` (`AbortController`) support to `apiFetch` in `frontend/src/utils/api.js`.
   - Memoized `handleStartupDataReady` with `useCallback` in `frontend/src/App.jsx` so SSE `snapshot` updates do not change `onDataReady` identity.
   - Stored `onComplete` and `onDataReady` in refs inside `frontend/src/components/StartupScreen.jsx` and changed the startup `useEffect` dependency list to `[]` so checks run once instead of restarting on every 1 s SSE tick.
   - Added a `2000 ms` per-check timeout (`CHECK_TIMEOUT_MS = 2000`), `Promise.allSettled` handling with explicit `'fallback'` status (`"using fallback data"`) + real error banner (`errorMsg`), and a `2600 ms` hard cap (`MAX_STARTUP_MS = 2600`) so startup always finishes in under 3 s and `Skip` works at any moment.

2. **Map Creation, Zoom Stability, Canvas Renderer & In-Place Layer Updates** (`frontend/src/components/NerMap.jsx`):
   - Stored `onPickLocation` and `onSelectEntity` in refs (`onPickLocationRef`, `onSelectEntityRef`) and changed the Leaflet map initialization `useEffect` dependency list to `[]` so the map is created once and never destroyed/re-created on SSE ticks across screens (`MissionPlannerScreen`, `WhatIfSimulatorScreen`, `OperationsScreens`).
   - Removed the automatic `map.flyToBounds(...)` from the `last_reroute_event` `useEffect` so background reroutes never snap back the user's zoom or pan; view/zoom changes now only happen on initial `setView` or explicit `focusRequest`.
   - Enabled Leaflet Canvas rendering (`preferCanvas: true`, `L.canvas({ padding: 0.5 })`) for vector layers (districts, road segments, multimodal corridors, settlements, trails, emergency/planned routes) instead of SVG `<path>` elements.
   - Replaced per-tick `clearLayers()` + recreate with in-place updates (`setStyle`, `setIcon`, `setTooltipContent`, `setLatLng`) keyed by state signatures (`districtLayersRef`, `segmentLayersRef`, `multimodalLayersRef`, `bridgeMarkersRef`, `settlementLayersRef`, `eventMarkersRef`, `vehicleMarkersRef`), built static warehouses/hospitals once per `network`, and gated `emergency` / `plannedRoutes` rebuilds on signature changes.
   - Removed per-frame `clientWidth`/`clientHeight` layout reads from the `rAF` loop and skipped hazard canvas clears/draws when `activeEventsRef.current` is empty.

3. **Keyless Tiles & Attribution** (`app.py`, `frontend/src/components/NerMap.jsx`):
   - Removed `basemaps.cartocdn.com` from `proxy_light_tiles` in `app.py` and switched directly to keyless OpenStreetMap (`https://tile.openstreetmap.org/{z}/{x}/{y}.png`) with `content-type` image validation and `404` on failure (no endless retry).
   - Updated `L.tileLayer` attribution in `frontend/src/components/NerMap.jsx` to `&copy; OpenStreetMap contributors` with `updateWhenZooming: false`, `updateWhenIdle: true`, and `keepBuffer: 2`.

---

## Step 3: Verification & Before / After Comparison

### Build & Live Server Verification
- **Frontend Production Build**: `npm run build` (`vite build`) succeeded (`dist/index.html` `0.91 kB`, `dist/assets/index-BEhbtGJw.js` `608.46 kB`, `dist/assets/index-C4PpMRgO.css` `50.53 kB`).
- **Live Endpoint Checks (`http://127.0.0.1:8010`)**:
  - `GET /`: `200 OK` (`909 B`, `97.7 ms`)
  - `GET /api/health`: `200 OK` (`362 B`, `26.3 ms`) — all 5 checks `true`
  - `GET /api/network`: `200 OK` (`124,024 B`, `15.1 ms`)
  - `GET /api/state`: `200 OK` (`190,058 B`, `239.3 ms`)
  - `GET /tiles/light/7/96/54.png`: `200 OK`, `image/png`, **`32,325 B`** (`2.6 ms` cached)

| Metric | Before (Step 1 Observed) | After (Step 3 Observed / Build) |
|---|---|---|
| Startup Polling | 16 cycles in ~6–7 s, stuck at `32%` (`Verifying`) | Single fetch per endpoint (`15.1–239.3 ms` each); `2000 ms` per-check timeout, `2600 ms` hard cap |
| Tile Payload (`/tiles/light/...`) | `200 OK`, `2,049 B` (CARTO `"API KEY REQUIRED"` watermark) | `200 OK`, `32,325 B` (real OpenStreetMap PNG tile) |
| Vector Renderer | `preferCanvas: false` (`36 <svg>`, `216 <path>`) | `preferCanvas: true` (`L.canvas`) + in-place layer updates |
| Live Browser UI Verification (60s zoom/pan & FPS) | Measured in browser (`508–769 ms` zoom click, `88–118 ms` DOM read) | **Not yet run in live browser** (`webview_browser` disconnected: `no active webview browser windows connected to Language Server`) |

