import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  ShieldAlert,
  AlertTriangle,
} from 'lucide-react';
import { bearingDeg, getRiskMeta, shortName } from '../utils/api';

function collectRouteCoords(edgeIds, nodeIds, segments, geometries) {
  const pts = [];
  (edgeIds || []).forEach((eid, idx) => {
    const seg = segments?.[eid];
    const poly = geometries?.[eid];
    if (!seg || !poly || !poly.length) return;
    const forward = !nodeIds || !nodeIds[idx] || nodeIds[idx] === seg.u;
    const dir = forward ? poly : [...poly].reverse();
    if (pts.length) pts.push(...dir.slice(1));
    else pts.push(...dir);
  });
  return pts;
}

function makeVehicleHtml(v, angle = 0) {
  const bg =
    v.status === 'BLOCKED_WAITING'
      ? '#B91C1C'
      : v.status === 'REROUTED'
      ? '#B45309'
      : v.priority === 'critical'
      ? '#0E7C86'
      : '#0F172A';
  const ring = v.status === 'REROUTED' ? 'rgba(180,83,9,0.28)' : 'rgba(14,124,134,0.22)';
  return `
    <div style="width:32px;height:32px;display:flex;align-items:center;justify-content:center;border-radius:9999px;background:${ring};">
      <div style="width:24px;height:24px;border-radius:9999px;background:${bg};border:2.5px solid #FFFFFF;box-shadow:0 2px 6px rgba(15,23,42,0.28);display:flex;align-items:center;justify-content:center;transform:rotate(${Math.round(
        angle
      )}deg);transition:transform 0.25s ease;">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="12 2 19 21 12 17 5 21 12 2" fill="#FFFFFF" />
        </svg>
      </div>
    </div>`;
}

function makeHospitalHtml() {
  return `
    <div style="width:22px;height:22px;border-radius:9999px;background:#FFFFFF;border:2px solid #B91C1C;box-shadow:0 2px 6px rgba(15,23,42,0.22);display:flex;align-items:center;justify-content:center;">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#B91C1C" stroke-width="3.2" stroke-linecap="round">
        <line x1="12" y1="5" x2="12" y2="19" />
        <line x1="5" y1="12" x2="19" y2="12" />
      </svg>
    </div>`;
}

function makeWarehouseHtml() {
  return `
    <div style="width:24px;height:24px;border-radius:8px;background:#0E7C86;border:2px solid #FFFFFF;box-shadow:0 2px 6px rgba(15,23,42,0.25);display:flex;align-items:center;justify-content:center;">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 21V9l9-5 9 5v12" />
        <path d="M9 21v-6h6v6" />
      </svg>
    </div>`;
}

function makeBridgeHtml(cond, damaged) {
  const bg = damaged ? '#FEE2E2' : '#FFFFFF';
  const fg = damaged ? '#B91C1C' : '#0F172A';
  const bd = damaged ? '#B91C1C' : '#CBD5E1';
  return `
    <div style="padding:1px 6px;border-radius:9999px;background:${bg};color:${fg};border:1.5px solid ${bd};box-shadow:0 1px 4px rgba(15,23,42,0.18);font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;display:inline-flex;align-items:center;gap:3px;white-space:nowrap;">
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4">
        <path d="M3 16h18M6 16v-5a6 6 0 0 1 12 0v5" />
      </svg>
      <span>${cond}</span>
    </div>`;
}

function makeEventHtml(ev) {
  const isCritical = ev.severity >= 3 || ev.blocks_road;
  const bg = isCritical ? '#B91C1C' : '#B45309';
  return `
    <div style="width:26px;height:26px;border-radius:9999px;background:${bg};border:2.5px solid #FFFFFF;box-shadow:0 3px 8px rgba(15,23,42,0.28);display:flex;align-items:center;justify-content:center;">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    </div>`;
}

export default function NerMap({
  network,
  snapshot,
  selectedEdgeId,
  previewRoutes,
  hoveredRouteIdx,
  pickMode,
  reduceMotion,
  onSelectEntity,
  onPickLocation,
  focusRequest,
  className = 'h-[58vh] min-h-[380px]',
}) {
  const mapElRef = useRef(null);
  const canvasRef = useRef(null);
  const mapRef = useRef(null);
  const canvasRendererRef = useRef(null);
  const layersRef = useRef(null);

  const districtLayersRef = useRef(new Map());
  const segmentLayersRef = useRef(new Map());
  const multimodalLayersRef = useRef(new Map());
  const bridgeMarkersRef = useRef(new Map());
  const settlementLayersRef = useRef(new Map());
  const eventMarkersRef = useRef(new Map());
  const staticNetworkRef = useRef(null);
  const emergencyKeyRef = useRef('');
  const plannedKeyRef = useRef('');

  const vehicleMarkersRef = useRef(new Map());
  const vehicleDataRef = useRef(new Map());
  const vehicleAnimRef = useRef(new Map());
  const vehicleTrailsRef = useRef(new Map());
  const activeEventsRef = useRef([]);
  const canvasHadEventsRef = useRef(false);
  const reduceMotionRef = useRef(reduceMotion);
  const lastRerouteSeqRef = useRef(0);
  const lastQuakeIdsRef = useRef(new Set());
  const pickModeRef = useRef(pickMode);
  const onPickLocationRef = useRef(onPickLocation);
  const onSelectEntityRef = useRef(onSelectEntity);

  const [quakeShake, setQuakeShake] = useState(false);
  const [legendOpen, setLegendOpen] = useState(true);
  const [visibleLayers, setVisibleLayers] = useState({
    segments: true,
    vehicles: true,
    events: true,
    bridges: true,
    hospitals: true,
    warehouses: true,
    districts: true,
    multimodal: true,
  });

  useEffect(() => {
    reduceMotionRef.current = reduceMotion;
  }, [reduceMotion]);

  useEffect(() => {
    pickModeRef.current = pickMode;
  }, [pickMode]);

  useEffect(() => {
    onPickLocationRef.current = onPickLocation;
  }, [onPickLocation]);

  useEffect(() => {
    onSelectEntityRef.current = onSelectEntity;
  }, [onSelectEntity]);

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const canvasRenderer = L.canvas({ padding: 0.5 });
    canvasRendererRef.current = canvasRenderer;

    const map = L.map(mapElRef.current, {
      zoomControl: false,
      preferCanvas: true,
      renderer: canvasRenderer,
    }).setView([25.82, 92.15], 7);

    L.control.zoom({ position: 'topright' }).addTo(map);
    L.tileLayer('/tiles/light/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
      minZoom: 5,
      updateWhenZooming: false,
      updateWhenIdle: true,
      keepBuffer: 2,
    }).addTo(map);

    const layers = {
      districts: L.layerGroup().addTo(map),
      multimodal: L.layerGroup().addTo(map),
      segments: L.layerGroup().addTo(map),
      rerouteAnim: L.layerGroup().addTo(map),
      plannedRoutes: L.layerGroup().addTo(map),
      emergency: L.layerGroup().addTo(map),
      trails: L.layerGroup().addTo(map),
      bridges: L.layerGroup().addTo(map),
      settlements: L.layerGroup().addTo(map),
      warehouses: L.layerGroup().addTo(map),
      hospitals: L.layerGroup().addTo(map),
      events: L.layerGroup().addTo(map),
      vehicles: L.layerGroup().addTo(map),
    };

    map.on('click', (e) => {
      if (pickModeRef.current === 'report' && onPickLocationRef.current) {
        onPickLocationRef.current('report', { lat: e.latlng.lat, lon: e.latlng.lng });
      }
    });

    mapRef.current = map;
    layersRef.current = layers;

    // Single animation loop for smooth vehicle movement + active hazard canvas
    let rafId;
    const particles = Array.from({ length: 42 }, (_, i) => ({
      seed: i * 13.7,
      offsetX: ((i * 37) % 100) / 100,
      offsetY: ((i * 53) % 100) / 100,
      speed: 0.6 + ((i * 19) % 10) / 10,
    }));

    const syncCanvasSize = () => {
      const c = canvasRef.current;
      const el = mapElRef.current;
      if (!c || !el) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
    };

    map.on('resize', syncCanvasSize);
    syncCanvasSize();

    const frame = (ts) => {
      // 1. Vehicle interpolation & rotation (no React re-render)
      const rm = reduceMotionRef.current;
      vehicleAnimRef.current.forEach((target, vid) => {
        const marker = vehicleMarkersRef.current.get(vid);
        if (!marker) return;
        const curr = marker.getLatLng();
        if (rm) {
          marker.setLatLng([target.lat, target.lon]);
          return;
        }
        const dLat = target.lat - curr.lat;
        const dLon = target.lon - curr.lon;
        if (Math.abs(dLat) > 0.00008 || Math.abs(dLon) > 0.00008) {
          const nextLat = curr.lat + dLat * 0.2;
          const nextLon = curr.lng + dLon * 0.2;
          marker.setLatLng([nextLat, nextLon]);
          const trail = vehicleTrailsRef.current.get(vid);
          if (trail) {
            const pts = trail.getLatLngs();
            pts.push([nextLat, nextLon]);
            if (pts.length > 18) pts.shift();
            trail.setLatLngs(pts);
          }
        }
      });

      // 2. Single-canvas weather/hazard effects (only draw when active events exist)
      const c = canvasRef.current;
      const events = activeEventsRef.current || [];
      if (c && mapRef.current && (events.length > 0 || canvasHadEventsRef.current)) {
        const ctx = c.getContext('2d');
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        ctx.save();
        ctx.clearRect(0, 0, c.width, c.height);
        if (events.length > 0) {
          canvasHadEventsRef.current = true;
          ctx.scale(dpr, dpr);
          const tSec = ts / 1000;

          events.forEach((ev, idx) => {
            const pt = map.latLngToContainerPoint([ev.lat, ev.lon]);
            const sev = Number(ev.severity || 2);
            const baseRadius = 18 + sev * 10;

            // Pulsing severity ring
            const phase = rm ? 0.45 : (tSec * (0.65 + sev * 0.2) + idx * 0.25) % 1;
            const ringR = baseRadius * (0.55 + phase * 1.15);
            const ringAlpha = (1 - phase) * 0.48;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, ringR, 0, Math.PI * 2);
            ctx.strokeStyle =
              ev.event_type === 'dense_fog'
                ? `rgba(100, 116, 139, ${ringAlpha})`
                : ev.event_type === 'cloudburst' || ev.event_type === 'riverine_flood'
                ? `rgba(14, 124, 134, ${ringAlpha})`
                : `rgba(185, 28, 28, ${ringAlpha})`;
            ctx.lineWidth = 2.2;
            ctx.stroke();

            if (!rm && (ev.event_type === 'cloudburst' || ev.event_type === 'riverine_flood')) {
              ctx.strokeStyle = 'rgba(14, 124, 134, 0.36)';
              ctx.lineWidth = 1.4;
              const zoneR = baseRadius * 1.65;
              particles.slice(0, 14).forEach((p) => {
                const py = ((p.offsetY + tSec * p.speed * 0.75) % 1) * zoneR * 2 - zoneR;
                const px = (p.offsetX - 0.5) * zoneR * 2;
                if (px * px + py * py <= zoneR * zoneR) {
                  ctx.beginPath();
                  ctx.moveTo(pt.x + px, pt.y + py);
                  ctx.lineTo(pt.x + px - 4, pt.y + py + 9);
                  ctx.stroke();
                }
              });
            }

            if (!rm && ev.event_type === 'dense_fog') {
              const zoneR = baseRadius * 1.8;
              particles.slice(0, 6).forEach((p) => {
                const driftX = Math.sin(tSec * 0.6 + p.seed) * (zoneR * 0.45);
                const driftY = Math.cos(tSec * 0.45 + p.seed) * (zoneR * 0.3);
                const g = ctx.createRadialGradient(pt.x + driftX, pt.y + driftY, 2, pt.x + driftX, pt.y + driftY, 26);
                g.addColorStop(0, 'rgba(148, 163, 184, 0.28)');
                g.addColorStop(1, 'rgba(148, 163, 184, 0)');
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(pt.x + driftX, pt.y + driftY, 26, 0, Math.PI * 2);
                ctx.fill();
              });
            }
          });
        } else {
          canvasHadEventsRef.current = false;
        }
        ctx.restore();
      }

      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      map.remove();
      mapRef.current = null;
      canvasRendererRef.current = null;
      layersRef.current = null;
      districtLayersRef.current.clear();
      segmentLayersRef.current.clear();
      multimodalLayersRef.current.clear();
      bridgeMarkersRef.current.clear();
      settlementLayersRef.current.clear();
      eventMarkersRef.current.clear();
      vehicleMarkersRef.current.clear();
      vehicleDataRef.current.clear();
      vehicleAnimRef.current.clear();
      vehicleTrailsRef.current.clear();
      staticNetworkRef.current = null;
      emergencyKeyRef.current = '';
      plannedKeyRef.current = '';
    };
  }, []);

  // Layer visibility toggles
  useEffect(() => {
    const map = mapRef.current;
    const layers = layersRef.current;
    if (!map || !layers) return;
    Object.entries(visibleLayers).forEach(([key, isOn]) => {
      const grp = layers[key];
      if (!grp) return;
      if (isOn && !map.hasLayer(grp)) grp.addTo(map);
      if (!isOn && map.hasLayer(grp)) map.removeLayer(grp);
    });
  }, [visibleLayers]);

  // Smooth fly-to on explicit focus request
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusRequest) return;
    const opts = { duration: reduceMotion ? 0 : 0.75 };
    if (focusRequest.bounds && focusRequest.bounds.length >= 2) {
      map.flyToBounds(focusRequest.bounds, { padding: [48, 48], maxZoom: 10, ...opts });
    } else if (focusRequest.lat !== undefined && focusRequest.lon !== undefined) {
      map.flyTo([focusRequest.lat, focusRequest.lon], focusRequest.zoom || 9, opts);
    }
  }, [focusRequest, reduceMotion]);

  // Update map layers in place whenever snapshot/network/selection changes
  useEffect(() => {
    const map = mapRef.current;
    const layers = layersRef.current;
    const renderer = canvasRendererRef.current;
    if (!map || !layers || !network || !snapshot) return;

    const geoms = network.geometries || {};
    const segments = snapshot.segments || {};
    activeEventsRef.current = snapshot.active_events || [];

    // Brief shake if a new earthquake event appeared
    (snapshot.active_events || []).forEach((ev) => {
      if (ev.event_type === 'earthquake' && !lastQuakeIdsRef.current.has(ev.id)) {
        lastQuakeIdsRef.current.add(ev.id);
        if (!reduceMotion) {
          setQuakeShake(true);
          setTimeout(() => setQuakeShake(false), 650);
        }
      }
    });

    // 1. District shading (in-place update)
    (snapshot.districts || []).forEach((d) => {
      const id = d.id || d.name;
      const rm = getRiskMeta(d.risk_tier);
      const fillOp = d.risk_tier === 'low' ? 0.05 : d.risk_tier === 'medium' ? 0.09 : 0.14;
      const key = `${d.risk_tier}`;
      const existing = districtLayersRef.current.get(id);
      if (existing) {
        if (existing.key !== key) {
          existing.layer.setStyle({ color: rm.color, fillColor: rm.color, fillOpacity: fillOp });
          existing.key = key;
        }
      } else {
        const layer = L.circle(d.centroid, {
          renderer,
          radius: (d.radius_km || 25) * 1000,
          color: rm.color,
          weight: 1,
          opacity: 0.25,
          fillColor: rm.color,
          fillOpacity: fillOp,
        }).addTo(layers.districts);
        districtLayersRef.current.set(id, { layer, key });
      }
    });

    // 2. Road, multimodal & bridge layers (in-place update, Canvas renderer)
    const hasSelectedEdge = Boolean(selectedEdgeId);

    Object.values(segments).forEach((seg) => {
      const coords = geoms[seg.edge_id];
      if (!coords || coords.length < 2) return;

      if (seg.mode === 'road') {
        const rm = getRiskMeta(seg.risk_tier, seg.is_blocked);
        const isSel = seg.edge_id === selectedEdgeId;
        const opacity = hasSelectedEdge ? (isSel ? 1 : 0.38) : 0.92;
        const segKey = `${rm.tier}|${isSel}|${hasSelectedEdge}|${seg.risk_score}|${seg.is_blocked}`;
        const existingSeg = segmentLayersRef.current.get(seg.edge_id);

        if (existingSeg) {
          existingSeg.data = seg;
          if (existingSeg.key !== segKey) {
            existingSeg.casing.setStyle({
              weight: (isSel ? rm.weight + 2.5 : rm.weight) + 3.5,
              opacity: isSel ? 0.98 : 0.85,
            });
            existingSeg.halo.setStyle({
              color: isSel ? '#0E7C86' : rm.color,
              weight: (isSel ? rm.weight + 3 : rm.weight) + 8,
              opacity: isSel || seg.is_blocked ? 0.22 : 0,
            });
            existingSeg.line.setStyle({
              color: rm.color,
              weight: isSel ? rm.weight + 2 : rm.weight,
              dashArray: rm.dashArray,
              opacity,
            });
            existingSeg.line.setTooltipContent(`${shortName(seg.road_name)} · ${rm.shortLabel} (R=${seg.risk_score})`);
            existingSeg.key = segKey;
          }
        } else {
          const casing = L.polyline(coords, {
            renderer,
            color: '#FFFFFF',
            weight: (isSel ? rm.weight + 2.5 : rm.weight) + 3.5,
            opacity: isSel ? 0.98 : 0.85,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(layers.segments);

          const halo = L.polyline(coords, {
            renderer,
            color: isSel ? '#0E7C86' : rm.color,
            weight: (isSel ? rm.weight + 3 : rm.weight) + 8,
            opacity: isSel || seg.is_blocked ? 0.22 : 0,
            interactive: false,
          }).addTo(layers.segments);

          const line = L.polyline(coords, {
            renderer,
            color: rm.color,
            weight: isSel ? rm.weight + 2 : rm.weight,
            dashArray: rm.dashArray,
            opacity,
            lineCap: 'round',
            lineJoin: 'round',
          });

          const entry = { casing, halo, line, data: seg, key: segKey };
          line.on('click', () => {
            const latestSeg = entry.data;
            if (pickModeRef.current === 'edge' || pickModeRef.current === 'report') {
              onPickLocationRef.current?.(pickModeRef.current, { edge_id: latestSeg.edge_id, seg: latestSeg });
              return;
            }
            onSelectEntityRef.current?.({ type: 'segment', data: latestSeg });
          });
          line.bindTooltip(`${shortName(seg.road_name)} · ${rm.shortLabel} (R=${seg.risk_score})`, {
            sticky: true,
          });
          line.addTo(layers.segments);
          segmentLayersRef.current.set(seg.edge_id, entry);
        }

        if (seg.is_bridge) {
          const dmg = seg.condition_rating < 60 || seg.is_blocked;
          const bKey = `${seg.condition_rating}|${dmg}`;
          const existingBridge = bridgeMarkersRef.current.get(seg.edge_id);
          if (existingBridge) {
            existingBridge.data = seg;
            if (existingBridge.key !== bKey) {
              existingBridge.marker.setIcon(
                L.divIcon({
                  className: '',
                  html: makeBridgeHtml(seg.condition_rating, dmg),
                  iconSize: [48, 20],
                  iconAnchor: [24, 10],
                })
              );
              existingBridge.key = bKey;
            }
          } else {
            const mid = coords[Math.floor(coords.length / 2)];
            const bMarker = L.marker(mid, {
              icon: L.divIcon({
                className: '',
                html: makeBridgeHtml(seg.condition_rating, dmg),
                iconSize: [48, 20],
                iconAnchor: [24, 10],
              }),
            });
            const bEntry = { marker: bMarker, data: seg, key: bKey };
            bMarker.on('click', () => onSelectEntityRef.current?.({ type: 'segment', data: bEntry.data }));
            bMarker.addTo(layers.bridges);
            bridgeMarkersRef.current.set(seg.edge_id, bEntry);
          }
        }
      } else {
        const isProp = seg.operational_status === 'proposed';
        const mKey = `${seg.mode}|${isProp}`;
        const existingMulti = multimodalLayersRef.current.get(seg.edge_id);
        if (existingMulti) {
          existingMulti.data = seg;
          if (existingMulti.key !== mKey) {
            const color = isProp ? '#94A3B8' : seg.mode === 'rail' ? '#6D28D9' : '#0369A1';
            existingMulti.line.setStyle({
              color,
              weight: isProp ? 2 : 3,
              dashArray: isProp ? '3, 7' : '5, 6',
              opacity: isProp ? 0.4 : 0.72,
            });
            existingMulti.key = mKey;
          }
        } else {
          const color = isProp ? '#94A3B8' : seg.mode === 'rail' ? '#6D28D9' : '#0369A1';
          const line = L.polyline(coords, {
            renderer,
            color,
            weight: isProp ? 2 : 3,
            dashArray: isProp ? '3, 7' : '5, 6',
            opacity: isProp ? 0.4 : 0.72,
          });
          const mEntry = { line, data: seg, key: mKey };
          line.on('click', () => onSelectEntityRef.current?.({ type: 'segment', data: mEntry.data }));
          line.addTo(layers.multimodal);
          multimodalLayersRef.current.set(seg.edge_id, mEntry);
        }
      }
    });

    // 3. Emergency hospital routes (only rebuild when signature changes)
    const emList = snapshot.emergency?.reachable_hospitals || [];
    const emKey = emList.map((h) => `${h.name}:${h.eta_mins}:${h.coords?.length || 0}`).join('|');
    if (emKey !== emergencyKeyRef.current) {
      emergencyKeyRef.current = emKey;
      layers.emergency.clearLayers();
      emList.forEach((h) => {
        if (h.coords && h.coords.length > 1) {
          L.polyline(h.coords, { renderer, color: '#FFFFFF', weight: 7, opacity: 0.9, interactive: false }).addTo(
            layers.emergency
          );
          L.polyline(h.coords, {
            renderer,
            color: '#B91C1C',
            weight: 3.5,
            dashArray: '8, 5',
            opacity: 0.85,
          })
            .bindTooltip(`Emergency Relief → ${h.name} (${h.eta_mins}m)`)
            .addTo(layers.emergency);
        }
      });
    }

    // 4. Planned route previews or active corridor flow (only rebuild when signature changes)
    let pKey = '';
    if (previewRoutes) {
      pKey = `preview:${hoveredRouteIdx ?? 'null'}:${(previewRoutes.routes || [])
        .map((r) => `${r.label}:${r.total_eta_mins}:${r.coords?.length || 0}`)
        .join('|')}`;
    } else if ((snapshot.vehicles || []).length > 0) {
      const vehicles = snapshot.vehicles || [];
      const activeV =
        vehicles.find((v) => v.status === 'REROUTED') ||
        vehicles.find((v) => v.priority === 'critical') ||
        vehicles[vehicles.length - 1];
      pKey = activeV
        ? `active:${activeV.id}:${activeV.status}:${(activeV.route_edges || []).join(',')}:${reduceMotion}`
        : '';
    }

    if (pKey !== plannedKeyRef.current) {
      plannedKeyRef.current = pKey;
      layers.plannedRoutes.clearLayers();
      if (previewRoutes) {
        if (previewRoutes.baseline_route?.coords?.length > 1) {
          L.polyline(previewRoutes.baseline_route.coords, {
            renderer,
            color: '#64748B',
            weight: 3.5,
            dashArray: '7, 7',
            opacity: 0.65,
          })
            .bindTooltip('Baseline Shortest Highway')
            .addTo(layers.plannedRoutes);
        }
        (previewRoutes.routes || []).forEach((r, idx) => {
          if (!r.coords || r.coords.length < 2) return;
          const isHovered = hoveredRouteIdx === idx || (hoveredRouteIdx == null && idx === 0);
          const opacity = isHovered ? 0.98 : 0.35;
          if (isHovered) {
            L.polyline(r.coords, { renderer, color: '#FFFFFF', weight: 10, opacity: 0.95, interactive: false }).addTo(
              layers.plannedRoutes
            );
            L.polyline(r.coords, {
              renderer,
              color: '#0E7C86',
              weight: 14,
              opacity: 0.16,
              interactive: false,
            }).addTo(layers.plannedRoutes);
          }
          const pLine = L.polyline(r.coords, {
            renderer,
            color: isHovered ? '#0E7C86' : '#64748B',
            weight: isHovered ? 5.5 : 3,
            opacity,
            className: isHovered && !reduceMotion ? 'route-flow-dash' : '',
            dashArray: isHovered ? '10, 6' : '4, 6',
          });
          pLine.bindTooltip(`${r.label} · ${r.total_eta_mins}m`);
          pLine.addTo(layers.plannedRoutes);
        });
      } else if ((snapshot.vehicles || []).length > 0) {
        const vehicles = snapshot.vehicles || [];
        const activeV =
          vehicles.find((v) => v.status === 'REROUTED') ||
          vehicles.find((v) => v.priority === 'critical') ||
          vehicles[vehicles.length - 1];
        if (activeV) {
          const aCoords = collectRouteCoords(activeV.route_edges, activeV.route_nodes, segments, geoms);
          if (aCoords.length > 1) {
            L.polyline(aCoords, { renderer, color: '#FFFFFF', weight: 9, opacity: 0.95, interactive: false }).addTo(
              layers.plannedRoutes
            );
            L.polyline(aCoords, {
              renderer,
              color: activeV.status === 'REROUTED' ? '#B45309' : '#0E7C86',
              weight: 4.5,
              dashArray: '10, 8',
              className: reduceMotion ? '' : 'route-flow-dash',
              opacity: 0.92,
            }).addTo(layers.plannedRoutes);
          }
        }
      }
    }

    // 5. Settlements (in-place update)
    ((snapshot.connectivity && snapshot.connectivity.settlements) || []).forEach((s) => {
      const isIso = ['isolated', 'corridor_severed', 'road_cut_multimodal_only'].includes(s.status);
      const isDeg = s.status === 'degraded';
      const fill = isIso ? '#B91C1C' : isDeg ? '#B45309' : '#15803D';
      const isMajor = ['regional_hub', 'capital', 'corridor_hub', 'gateway'].includes(s.type);
      const radius = isIso ? 8 : isMajor ? 6.5 : 4.5;
      const sKey = `${s.status}|${s.connectivity_index}`;
      const existing = settlementLayersRef.current.get(s.node_id);

      if (existing) {
        existing.data = s;
        if (existing.key !== sKey) {
          existing.marker.setStyle({ fillColor: fill, radius });
          existing.marker.setTooltipContent(`${shortName(s.name)} (${s.connectivity_index}/100)`);
          existing.key = sKey;
        }
      } else {
        const m = L.circleMarker([s.lat, s.lon], {
          renderer,
          radius,
          fillColor: fill,
          color: '#FFFFFF',
          weight: 2,
          fillOpacity: 0.96,
        });
        const sEntry = { marker: m, data: s, key: sKey };
        m.on('click', () => {
          const latest = sEntry.data;
          if (pickModeRef.current === 'source' || pickModeRef.current === 'dest') {
            onPickLocationRef.current?.(pickModeRef.current, { node_id: latest.node_id, name: latest.name });
            return;
          }
          onSelectEntityRef.current?.({ type: 'settlement', data: latest });
        });
        m.bindTooltip(`${shortName(s.name)} (${s.connectivity_index}/100)`);
        m.addTo(layers.settlements);
        settlementLayersRef.current.set(s.node_id, sEntry);
      }
    });

    // 6 & 7. Static Supplier Warehouses & Hospitals (built once per network)
    if (staticNetworkRef.current !== network) {
      staticNetworkRef.current = network;
      layers.warehouses.clearLayers();
      (network.suppliers || []).forEach((sup) => {
        const node = (network.nodes || []).find((n) => n.id === sup.node_id);
        if (!node) return;
        const wMarker = L.marker([node.lat + 0.025, node.lon - 0.025], {
          icon: L.divIcon({
            className: '',
            html: makeWarehouseHtml(),
            iconSize: [24, 24],
            iconAnchor: [12, 12],
          }),
        });
        wMarker.on('click', () =>
          onSelectEntityRef.current?.({ type: 'supplier', data: { ...sup, lat: node.lat, lon: node.lon } })
        );
        wMarker.bindTooltip(`${sup.name} (${sup.stock_units} units)`);
        wMarker.addTo(layers.warehouses);
      });

      layers.hospitals.clearLayers();
      (network.hospitals || []).forEach((h) => {
        const hMarker = L.marker([h.lat, h.lon], {
          icon: L.divIcon({
            className: '',
            html: makeHospitalHtml(),
            iconSize: [22, 22],
            iconAnchor: [11, 11],
          }),
        });
        hMarker.on('click', () => onSelectEntityRef.current?.({ type: 'hospital', data: h }));
        hMarker.bindTooltip(`${h.name} (${h.beds} beds)`);
        hMarker.addTo(layers.hospitals);
      });
    }

    // 8. Events & Verified Reports (in-place add/update/remove)
    const activeEventIds = new Set();
    (snapshot.active_events || []).forEach((ev) => {
      activeEventIds.add(ev.id);
      const eKey = `${ev.lat}|${ev.lon}|${ev.severity}|${ev.blocks_road}|${ev.event_type}`;
      const existing = eventMarkersRef.current.get(ev.id);
      if (existing) {
        existing.data = ev;
        if (existing.key !== eKey) {
          existing.marker.setLatLng([ev.lat, ev.lon]);
          existing.marker.setIcon(
            L.divIcon({
              className: '',
              html: makeEventHtml(ev),
              iconSize: [26, 26],
              iconAnchor: [13, 13],
            })
          );
          existing.marker.setTooltipContent(`${ev.event_type.replace(/_/g, ' ')} · Sev ${ev.severity}`);
          existing.key = eKey;
        }
      } else {
        const eMarker = L.marker([ev.lat, ev.lon], {
          icon: L.divIcon({
            className: '',
            html: makeEventHtml(ev),
            iconSize: [26, 26],
            iconAnchor: [13, 13],
          }),
          zIndexOffset: 400,
        });
        const eEntry = { marker: eMarker, data: ev, key: eKey };
        eMarker.on('click', () => onSelectEntityRef.current?.({ type: 'event', data: eEntry.data }));
        eMarker.bindTooltip(`${ev.event_type.replace(/_/g, ' ')} · Sev ${ev.severity}`);
        eMarker.addTo(layers.events);
        eventMarkersRef.current.set(ev.id, eEntry);
      }
    });
    eventMarkersRef.current.forEach((entry, eid) => {
      if (!activeEventIds.has(eid)) {
        layers.events.removeLayer(entry.marker);
        eventMarkersRef.current.delete(eid);
      }
    });

    // 9. Vehicles (persistent markers + fading trail + bearing rotation, in-place icon/tooltip)
    const activeIds = new Set();
    (snapshot.vehicles || []).forEach((v) => {
      activeIds.add(v.id);
      vehicleDataRef.current.set(v.id, v);
      const prevTarget = vehicleAnimRef.current.get(v.id);
      let angle = prevTarget?.angle || 45;
      if (prevTarget && (Math.abs(v.lat - prevTarget.lat) > 0.0002 || Math.abs(v.lon - prevTarget.lon) > 0.0002)) {
        angle = bearingDeg(prevTarget.lat, prevTarget.lon, v.lat, v.lon);
      } else if (v.route_nodes && v.route_nodes[v.edge_idx + 1]) {
        const nextN = (network.nodes || []).find((n) => n.id === v.route_nodes[v.edge_idx + 1]);
        if (nextN) angle = bearingDeg(v.lat, v.lon, nextN.lat, nextN.lon);
      }
      vehicleAnimRef.current.set(v.id, { lat: v.lat, lon: v.lon, angle });

      const iconKey = `${v.status}|${v.priority}|${Math.round(angle / 5)}`;
      const tipText = `${v.id} · ${v.status}`;
      let marker = vehicleMarkersRef.current.get(v.id);
      if (!marker) {
        const icon = L.divIcon({
          className: '',
          html: makeVehicleHtml(v, angle),
          iconSize: [32, 32],
          iconAnchor: [16, 16],
        });
        marker = L.marker([v.lat, v.lon], { icon, zIndexOffset: 700 }).addTo(layers.vehicles);
        marker._iconKey = iconKey;
        marker._tipText = tipText;
        marker.on('click', () => {
          const latestV = vehicleDataRef.current.get(v.id) || v;
          onSelectEntityRef.current?.({ type: 'vehicle', data: latestV });
        });
        marker.bindTooltip(tipText);
        vehicleMarkersRef.current.set(v.id, marker);

        const trail = L.polyline([[v.lat, v.lon]], {
          renderer,
          color: '#0E7C86',
          weight: 3,
          opacity: 0.35,
          dashArray: '3, 5',
          interactive: false,
        }).addTo(layers.trails);
        vehicleTrailsRef.current.set(v.id, trail);
      } else {
        if (marker._iconKey !== iconKey) {
          marker.setIcon(
            L.divIcon({
              className: '',
              html: makeVehicleHtml(v, angle),
              iconSize: [32, 32],
              iconAnchor: [16, 16],
            })
          );
          marker._iconKey = iconKey;
        }
        if (marker._tipText !== tipText) {
          marker.setTooltipContent(tipText);
          marker._tipText = tipText;
        }
      }
    });

    vehicleMarkersRef.current.forEach((m, vid) => {
      if (!activeIds.has(vid)) {
        layers.vehicles.removeLayer(m);
        vehicleMarkersRef.current.delete(vid);
        vehicleDataRef.current.delete(vid);
        vehicleAnimRef.current.delete(vid);
        const tr = vehicleTrailsRef.current.get(vid);
        if (tr) {
          layers.trails.removeLayer(tr);
          vehicleTrailsRef.current.delete(vid);
        }
      }
    });
  }, [network, snapshot, selectedEdgeId, previewRoutes, hoveredRouteIdx, reduceMotion]);

  // Signature Reroute Animation (old route fades red & breaks -> new route draws itself in without hijacking user zoom)
  useEffect(() => {
    const ev = snapshot?.last_reroute_event;
    const map = mapRef.current;
    const layers = layersRef.current;
    if (!ev || !ev.seq || ev.seq === lastRerouteSeqRef.current || !map || !layers || !network || !snapshot) return;
    lastRerouteSeqRef.current = ev.seq;

    const geoms = network.geometries || {};
    const segments = snapshot.segments || {};
    const oldCoords = collectRouteCoords(ev.old_edges, ev.old_nodes, segments, geoms);
    const newCoords = collectRouteCoords(ev.new_edges, ev.new_nodes, segments, geoms);

    layers.rerouteAnim.clearLayers();

    if (oldCoords.length > 1) {
      L.polyline(oldCoords, {
        renderer: canvasRendererRef.current,
        color: '#B91C1C',
        weight: 6,
        dashArray: '10, 8',
        className: reduceMotion ? '' : 'reroute-old-fade',
      }).addTo(layers.rerouteAnim);
    }

    if (newCoords.length > 1) {
      const casing = L.polyline([], {
        renderer: canvasRendererRef.current,
        color: '#FFFFFF',
        weight: 9.5,
        opacity: 0.95,
      }).addTo(layers.rerouteAnim);
      const drawLine = L.polyline([], {
        renderer: canvasRendererRef.current,
        color: '#0E7C86',
        weight: 5,
        opacity: 0.98,
        className: reduceMotion ? '' : 'route-flow-dash',
        dashArray: '10, 6',
      }).addTo(layers.rerouteAnim);

      if (reduceMotion) {
        casing.setLatLngs(newCoords);
        drawLine.setLatLngs(newCoords);
      } else {
        const start = performance.now();
        const dur = 1100;
        const step = (now) => {
          const t = Math.min(1, (now - start) / dur);
          const count = Math.max(2, Math.floor(t * newCoords.length));
          const slice = newCoords.slice(0, count);
          casing.setLatLngs(slice);
          drawLine.setLatLngs(slice);
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }
    }

    const cleanup = setTimeout(() => {
      layers.rerouteAnim.clearLayers();
    }, 5200);
    return () => clearTimeout(cleanup);
  }, [snapshot?.last_reroute_event, network, snapshot, reduceMotion]);

  const toggleLayer = (key) => setVisibleLayers((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <div
      className={`relative w-full overflow-hidden rounded-[20px] border border-border shadow-card bg-[#EAEFF5] ${className} ${
        quakeShake ? 'animate-quake-shake' : ''
      }`}
    >
      <div
        ref={mapElRef}
        className="w-full h-full"
        role="application"
        aria-label="Interactive GIS map of North-East India logistics corridors"
      />
      {/* Single high-performance canvas overlay for hazards & weather */}
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 z-[450]" aria-hidden="true" />

      {/* Map Pick Banner */}
      {pickMode && (
        <div
          role="status"
          aria-live="polite"
          className="absolute top-3 left-1/2 -translate-x-1/2 z-[900] px-4 py-2 rounded-full bg-accent text-white text-xs font-bold shadow-floating flex items-center gap-2"
        >
          <span className="w-2 h-2 rounded-full bg-white animate-ping" />
          <span>
            {pickMode === 'source'
              ? 'Click any settlement on the map to set Origin'
              : pickMode === 'dest'
              ? 'Click any settlement on the map to set Destination'
              : pickMode === 'edge'
              ? 'Click any road corridor on the map to select it'
              : 'Click any road corridor or coordinates to pin Incident'}
          </span>
        </div>
      )}

      {/* Compact Legend that doubles as a Layer Toggle */}
      <div className="absolute bottom-3 left-3 z-[850] glass-floating rounded-2xl max-w-[260px] overflow-hidden">
        <button
          type="button"
          onClick={() => setLegendOpen((o) => !o)}
          className="w-full min-h-[38px] px-3 py-2 flex items-center justify-between gap-2 text-xs font-bold text-ink hover:bg-white/60 transition-colors"
          aria-expanded={legendOpen}
        >
          <span className="inline-flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-accent" />
            <span>Layers &amp; Risk</span>
          </span>
          {legendOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
        </button>

        {legendOpen && (
          <div className="px-3 pb-3 pt-1 space-y-2 border-t border-border/70 text-[11px]">
            <div className="grid grid-cols-2 gap-1.5">
              <div className="inline-flex items-center gap-1.5 text-risk-safe font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Safe (&lt;0.65)</span>
              </div>
              <div className="inline-flex items-center gap-1.5 text-risk-warn font-semibold">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Warn (0.65+)</span>
              </div>
              <div className="inline-flex items-center gap-1.5 text-risk-high font-semibold">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>High (1.05+)</span>
              </div>
              <div className="inline-flex items-center gap-1.5 text-risk-high font-semibold">
                <Ban className="w-3.5 h-3.5 shrink-0" />
                <span>Blocked</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-1 pt-1 border-t border-border/60">
              {[
                ['segments', 'Roads'],
                ['vehicles', 'Fleet'],
                ['events', 'Hazards'],
                ['bridges', 'Bridges'],
                ['hospitals', 'Hospitals'],
                ['warehouses', 'Depots'],
                ['multimodal', 'Rail/NW2'],
                ['districts', 'Districts'],
              ].map(([key, label]) => {
                const active = visibleLayers[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleLayer(key)}
                    aria-pressed={active}
                    className={`px-2 py-1 rounded-lg text-[10px] font-semibold border transition-colors ${
                      active
                        ? 'bg-accent-soft text-accent border-accent/30'
                        : 'bg-secondary/70 text-ink-muted border-border line-through'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
