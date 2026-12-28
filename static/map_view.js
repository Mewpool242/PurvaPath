/* global L */
window.NERMap = (() => {
  let map = null;
  let networkMeta = null;
  let pickMode = null;
  let onPickCallback = null;
  let selectedRouteCoords = null;
  let selectedBaselineCoords = null;
  let selectedAltRoutes = [];

  const layers = {
    districts: L.layerGroup(),
    segments: L.layerGroup(),
    bridges: L.layerGroup(),
    multimodal: L.layerGroup(),
    routes: L.layerGroup(),
    emergency: L.layerGroup(),
    settlements: L.layerGroup(),
    hospitals: L.layerGroup(),
    events: L.layerGroup(),
    vehicles: L.layerGroup(),
  };

  const vehicleMarkers = new Map();
  const vehicleAnimTargets = new Map();

  const RISK_STYLES = {
    low: { color: '#009e73', dashArray: null, weight: 3.5, symbol: '✓ LOW' },
    medium: { color: '#e69f00', dashArray: '10, 6', weight: 4.5, symbol: '▲ MED' },
    high: { color: '#d55e00', dashArray: '10, 4, 2, 4', weight: 5.5, symbol: '⚠ HIGH' },
    blocked: { color: '#cc3366', dashArray: '4, 6', weight: 6, symbol: '✕ BLOCKED' },
  };

  function init(networkData, pickHandler) {
    networkMeta = networkData;
    onPickCallback = pickHandler;

    map = L.map('map', { zoomControl: true }).setView([25.75, 92.2], 7);
    L.tileLayer('/tiles/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
      minZoom: 5,
    }).addTo(map);

    Object.values(layers).forEach((lg) => lg.addTo(map));

    L.control.layers(
      null,
      {
        'Road Corridors (Risk)': layers.segments,
        'Bridges (Condition Rating)': layers.bridges,
        'District Vulnerability Shading': layers.districts,
        'Multimodal (Rail / NW-2)': layers.multimodal,
        'Planned / Active Routes': layers.routes,
        'Emergency Hospital Routes': layers.emergency,
        'Settlements & Isolation': layers.settlements,
        'Referral Hospitals (Approx.)': layers.hospitals,
        'Disruptions & Reports': layers.events,
        'Live Vehicles (Simulated GPS)': layers.vehicles,
      },
      { collapsed: true }
    ).addTo(map);

    map.on('click', (e) => {
      if (pickMode === 'report' && onPickCallback) {
        onPickCallback('report', { lat: e.latlng.lat, lon: e.latlng.lng });
      }
    });

    function animateFrame() {
      vehicleAnimTargets.forEach((target, vid) => {
        const marker = vehicleMarkers.get(vid);
        if (!marker) return;
        const curr = marker.getLatLng();
        const dLat = target.lat - curr.lat;
        const dLon = target.lon - curr.lng;
        if (Math.abs(dLat) > 0.0001 || Math.abs(dLon) > 0.0001) {
          marker.setLatLng([curr.lat + dLat * 0.22, curr.lng + dLon * 0.22]);
        }
      });
      requestAnimationFrame(animateFrame);
    }
    requestAnimationFrame(animateFrame);
  }

  function invalidateSize() {
    if (map) map.invalidateSize();
  }

  function setPickMode(mode) {
    pickMode = mode;
    const banner = document.getElementById('map-pick-banner');
    if (!mode) {
      banner.hidden = true;
      banner.textContent = '';
      return;
    }
    const labels = {
      source: 'Click any town marker on the map to set Origin',
      dest: 'Click any town marker on the map to set Destination',
      edge: 'Click any road segment on the map to target Disruption',
      report: 'Click anywhere on the map (or a road segment) to pin Incident',
    };
    banner.textContent = labels[mode] || 'Select on map';
    banner.hidden = false;
  }

  function setPlannedRoutes(plan) {
    if (!plan) {
      selectedRouteCoords = null;
      selectedBaselineCoords = null;
      selectedAltRoutes = [];
    } else {
      selectedBaselineCoords = plan.baseline_route ? plan.baseline_route.coords : null;
      selectedRouteCoords = plan.recommended_route ? plan.recommended_route.coords : null;
      selectedAltRoutes = (plan.routes || []).slice(1);
    }
    renderPlannedRoutes();
  }

  function renderPlannedRoutes() {
    layers.routes.clearLayers();
    if (selectedBaselineCoords && selectedBaselineCoords.length > 1) {
      L.polyline(selectedBaselineCoords, { color: '#94a3b8', weight: 4, dashArray: '8, 8', opacity: 0.85 })
        .bindPopup('<strong>Baseline Shortest Highway Route</strong>')
        .addTo(layers.routes);
    }
    selectedAltRoutes.forEach((alt) => {
      if (alt.coords && alt.coords.length > 1) {
        L.polyline(alt.coords, { color: '#a78bfa', weight: 3.5, dashArray: '6, 6', opacity: 0.65 })
          .bindPopup(`<strong>${alt.label}</strong><br>${alt.distance_km} km | ETA ${alt.total_eta_mins}m<br>${alt.reason}`)
          .addTo(layers.routes);
      }
    });
    if (selectedRouteCoords && selectedRouteCoords.length > 1) {
      const poly = L.polyline(selectedRouteCoords, { color: '#38bdf8', weight: 6.5, opacity: 0.95 })
        .bindPopup('<strong>Recommended Risk-Aware Route</strong>')
        .addTo(layers.routes);
      if (poly.bringToFront) poly.bringToFront();
    }
  }

  function updateState(state) {
    if (!map || !networkMeta) return;

    // 1. District shading
    layers.districts.clearLayers();
    (state.districts || []).forEach((d) => {
      const style = RISK_STYLES[d.risk_tier] || RISK_STYLES.low;
      const fillOpacity = d.risk_tier === 'low' ? 0.08 : d.risk_tier === 'medium' ? 0.16 : 0.25;
      L.circle(d.centroid, {
        radius: (d.radius_km || 25) * 1000,
        color: style.color,
        weight: 1,
        opacity: 0.4,
        fillColor: style.color,
        fillOpacity,
      })
        .bindPopup(
          `<strong>${d.name} (${d.state})</strong><br>` +
            `Cluster: ${d.cluster === 'A' ? 'A (Landslide Mountain)' : 'B (Riverine Flood Plain)'}<br>` +
            `Static V(d): ${d.v_score} (${d.calibration_status})<br>` +
            `Live Max R(s,t): <strong>${d.max_risk}</strong> [${style.symbol}]<br>` +
            `<small>${d.atlas_context}</small>`
        )
        .addTo(layers.districts);
    });

    // 2. Road, bridge & multimodal segments
    layers.segments.clearLayers();
    layers.bridges.clearLayers();
    layers.multimodal.clearLayers();
    const geoms = networkMeta.geometries || {};

    Object.values(state.segments || {}).forEach((seg) => {
      const coords = geoms[seg.edge_id];
      if (!coords || coords.length < 2) return;

      if (seg.mode === 'road') {
        const st = RISK_STYLES[seg.risk_tier] || RISK_STYLES.low;
        const line = L.polyline(coords, {
          color: st.color,
          weight: st.weight,
          dashArray: st.dashArray,
          opacity: 0.88,
        });
        line.on('click', () => {
          if (pickMode === 'edge' || pickMode === 'report') {
            if (onPickCallback) onPickCallback(pickMode, { edge_id: seg.edge_id, coords });
          }
        });
        const reasonsHtml = seg.reasons && seg.reasons.length ? `<br><em>${seg.reasons.join('<br>')}</em>` : '';
        line.bindPopup(
          `<strong>${seg.road_name}</strong><br>` +
            `District: ${seg.district_name} (Cluster ${seg.cluster}, V=${seg.v_score})<br>` +
            `Status: <strong>${st.symbol}</strong> | R=${seg.risk_score} (base=${seg.r_base}, W=${seg.w_rain})<br>` +
            `Surface: ${seg.surface_condition} | Capacity: ${seg.capacity_tonnes}T | Delay: +${seg.disruption_delay_mins}m` +
            reasonsHtml
        );
        line.addTo(layers.segments);

        if (seg.is_bridge) {
          const mid = coords[Math.floor(coords.length / 2)];
          const dmg = seg.condition_rating < 60 || seg.is_blocked;
          const bIcon = L.divIcon({
            className: 'custom-bridge-icon',
            html: `<div class="bridge-badge-icon ${dmg ? 'damaged' : ''}">🌉 ${seg.condition_rating}</div>`,
            iconSize: [44, 18],
            iconAnchor: [22, 9],
          });
          L.marker(mid, { icon: bIcon })
            .bindPopup(
              `<strong>${seg.bridge_name || 'Bridge Structure'}</strong><br>` +
                `Corridor: ${seg.road_name}<br>` +
                `Condition Rating: <strong>${seg.condition_rating}/100</strong> | Max Load: ${seg.capacity_tonnes}T`
            )
            .addTo(layers.bridges);
        }
      } else {
        const isProposed = seg.operational_status === 'proposed';
        const color = isProposed ? '#64748b' : seg.mode === 'rail' ? '#a855f7' : '#06b6d4';
        L.polyline(coords, {
          color,
          weight: isProposed ? 2.5 : 3.5,
          dashArray: isProposed ? '2, 8' : '3, 6',
          opacity: isProposed ? 0.55 : 0.85,
        })
          .bindPopup(
            `<strong>${seg.road_name}</strong><br>` +
              `Mode: ${seg.mode.toUpperCase()} [${seg.operational_status.toUpperCase()}]<br>` +
              `Distance: ${seg.distance_km} km | Risk R=${seg.risk_score}`
          )
          .addTo(layers.multimodal);
      }
    });

    // 3. Emergency hospital routes
    layers.emergency.clearLayers();
    if (state.emergency && state.emergency.reachable_hospitals) {
      state.emergency.reachable_hospitals.forEach((h) => {
        if (h.coords && h.coords.length > 1) {
          L.polyline(h.coords, { color: '#f43f5e', weight: 4.5, opacity: 0.82 })
            .bindPopup(`<strong>Emergency Relief Route → ${h.name}</strong><br>From hub: ${h.assigned_hub} | ETA ${h.eta_mins}m`)
            .addTo(layers.emergency);
        }
      });
    }

    // 4. Settlements
    layers.settlements.clearLayers();
    const settlements = (state.connectivity && state.connectivity.settlements) || [];
    settlements.forEach((s) => {
      const isIso = s.status === 'isolated' || s.status === 'corridor_severed' || s.status === 'road_cut_multimodal_only';
      const isDeg = s.status === 'degraded';
      const fill = isIso ? '#cc3366' : isDeg ? '#e69f00' : '#009e73';
      const radius = s.type === 'regional_hub' || s.type === 'capital' || s.type === 'corridor_hub' ? 7 : 5;

      const marker = L.circleMarker([s.lat, s.lon], {
        radius: isIso ? radius + 3 : radius,
        fillColor: fill,
        color: isIso ? '#fde047' : '#f8fafc',
        weight: isIso ? 3 : 1.5,
        fillOpacity: 0.95,
      });
      marker.on('click', () => {
        if (pickMode === 'source' || pickMode === 'dest') {
          if (onPickCallback) onPickCallback(pickMode, { node_id: s.node_id, name: s.name });
        }
      });
      marker.bindPopup(
        `<strong>${s.name}</strong> (${s.state})<br>` +
          `Connectivity Index: <strong>${s.connectivity_index}/100</strong> [${s.status.toUpperCase()}]<br>` +
          `Open Roads: ${s.open_road_links}/${s.total_road_links} | Pop: ${s.population.toLocaleString()}`
      );
      marker.addTo(layers.settlements);
    });

    // 5. Hospitals (approximate coordinates flagged)
    layers.hospitals.clearLayers();
    (networkMeta.hospitals || []).forEach((h) => {
      const hIcon = L.divIcon({
        className: 'custom-hosp-icon',
        html: `<div class="hospital-badge-icon" title="${h.name} (approximate)">+</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      L.marker([h.lat, h.lon], { icon: hIcon })
        .bindPopup(`<strong>${h.name}</strong><br>${h.tier} (${h.beds} beds)<br><small>Coordinates: approximate</small>`)
        .addTo(layers.hospitals);
    });

    // 6. Active disruptions & field reports
    layers.events.clearLayers();
    const dtypeMap = {};
    (networkMeta.disruption_types || []).forEach((d) => { dtypeMap[d.id] = d; });

    (state.active_events || []).forEach((ev) => {
      const dt = dtypeMap[ev.event_type] || {};
      const cls =
        ev.event_type === 'dense_fog'
          ? 'fog'
          : ev.event_type === 'congestion'
          ? 'traffic'
          : ev.event_type === 'cloudburst' || ev.event_type === 'riverine_flood'
          ? 'rain'
          : '';
      const icon = L.divIcon({
        className: 'custom-hazard-icon',
        html: `<div class="hazard-pulse ${cls}">${dt.icon || '⚠'}</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      L.marker([ev.lat, ev.lon], { icon })
        .bindPopup(
          `<strong>${dt.label || ev.event_type}</strong> (Sev ${ev.severity}) [SIMULATED]<br>` +
            `${ev.description}<br>Remaining: ${ev.remaining_ticks}s | Source: ${ev.source}`
        )
        .addTo(layers.events);
    });

    (state.reports || []).slice(0, 20).forEach((rep) => {
      if (rep.status === 'rejected') return;
      const color = rep.status === 'verified' ? '#009e73' : '#e69f00';
      L.circleMarker([rep.lat, rep.lon], {
        radius: 6,
        fillColor: color,
        color: '#ffffff',
        weight: 1.5,
        fillOpacity: 0.9,
      })
        .bindPopup(
          `<strong>Field Report #${rep.id} [${rep.status.toUpperCase()}]</strong><br>` +
            `Type: ${rep.incident_type} | By: ${rep.reporter_username} (${rep.reporter_role})<br>${rep.description}`
        )
        .addTo(layers.events);
    });

    // 7. Animated vehicles (SIMULATED GPS)
    const activeIds = new Set();
    (state.vehicles || []).forEach((v) => {
      activeIds.add(v.id);
      vehicleAnimTargets.set(v.id, { lat: v.lat, lon: v.lon });
      const cls = v.status === 'REROUTED' ? 'rerouted' : v.status === 'BLOCKED_WAITING' ? 'blocked' : '';
      const html = `<div class="vehicle-marker ${cls}" aria-label="Vehicle ${v.id}">🚚</div>`;

      let marker = vehicleMarkers.get(v.id);
      if (!marker) {
        const icon = L.divIcon({ className: 'custom-vehicle-icon', html, iconSize: [28, 28], iconAnchor: [14, 14] });
        marker = L.marker([v.lat, v.lon], { icon, zIndexOffset: 500 }).addTo(layers.vehicles);
        vehicleMarkers.set(v.id, marker);
      } else {
        marker.setIcon(L.divIcon({ className: 'custom-vehicle-icon', html, iconSize: [28, 28], iconAnchor: [14, 14] }));
      }
      marker.bindPopup(
        `<strong>${v.id}</strong> [${v.status}] (SIMULATED GPS)<br>` +
          `Mission: ${v.mission_id || '—'} | ${v.source_node} → ${v.destination_node}<br>` +
          `Cargo: ${v.cargo_id} (${v.priority}) | Reroutes: ${v.reroute_count} | Avoided: ${v.delay_avoided_mins}m`
      );
    });

    vehicleMarkers.forEach((m, vid) => {
      if (!activeIds.has(vid)) {
        layers.vehicles.removeLayer(m);
        vehicleMarkers.delete(vid);
        vehicleAnimTargets.delete(vid);
      }
    });

    renderVehicleActiveCorridor(state);
  }

  function renderVehicleActiveCorridor(state) {
    if (selectedRouteCoords) return;
    layers.routes.clearLayers();
    const vehicles = state.vehicles || [];
    if (!vehicles.length) return;
    const focusV = vehicles[vehicles.length - 1];
    const geoms = (networkMeta && networkMeta.geometries) || {};
    const collectCoords = (edgeIds, nodeIds) => {
      const pts = [];
      (edgeIds || []).forEach((eid, idx) => {
        const seg = state.segments[eid];
        const poly = geoms[eid];
        if (!seg || !poly) return;
        const dir = nodeIds[idx] === seg.u ? poly : [...poly].reverse();
        if (pts.length) pts.push(...dir.slice(1));
        else pts.push(...dir);
      });
      return pts;
    };

    if (focusV.status === 'REROUTED' && focusV.baseline_edges) {
      const bCoords = collectCoords(focusV.baseline_edges, focusV.baseline_nodes);
      if (bCoords.length > 1) {
        L.polyline(bCoords, { color: '#94a3b8', weight: 4, dashArray: '8, 8', opacity: 0.75 })
          .bindPopup(`Baseline Disrupted Route for ${focusV.id}`)
          .addTo(layers.routes);
      }
    }
    const aCoords = collectCoords(focusV.route_edges, focusV.route_nodes);
    if (aCoords.length > 1) {
      L.polyline(aCoords, { color: focusV.status === 'REROUTED' ? '#e69f00' : '#38bdf8', weight: 5.5, opacity: 0.9 })
        .bindPopup(`Active Route for ${focusV.id}: ${focusV.last_reason}`)
        .addTo(layers.routes);
    }
  }

  return { init, invalidateSize, updateState, setPickMode, setPlannedRoutes };
})();
