window.NERSchematic = (() => {
  const RISK_COLORS = {
    low: '#009e73',
    medium: '#e69f00',
    high: '#d55e00',
    blocked: '#cc3366',
  };

  function render(networkData, state) {
    const container = document.getElementById('schematic-view');
    if (!container || container.hidden || !networkData || !state) return;

    const nodes = networkData.nodes || [];
    const segs = state.segments || {};
    const hospitalsByNode = {};
    (networkData.hospitals || []).forEach((h) => {
      hospitalsByNode[h.node_id] = h;
    });

    const w = 920;
    const h = 580;
    const minLat = 22.6, maxLat = 28.3;
    const minLon = 87.9, maxLon = 95.6;
    const project = (lat, lon) => {
      const x = 50 + ((lon - minLon) / (maxLon - minLon)) * (w - 100);
      const y = h - 40 - ((lat - minLat) / (maxLat - minLat)) * (h - 90);
      return [x, y];
    };

    const nodePos = {};
    nodes.forEach((n) => {
      nodePos[n.id] = project(n.lat, n.lon);
    });

    const activeVehiclesAtNode = {};
    (state.vehicles || []).forEach((v) => {
      const target = v.route_nodes && v.route_nodes[v.edge_idx];
      if (target) activeVehiclesAtNode[target] = v;
    });

    let svg = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:100%;min-height:460px;background:#0b1120;border:1px solid #2c384e;border-radius:8px;" role="img" aria-label="Network schematic topology view">`;
    svg += `<text x="16" y="24" fill="#38bdf8" font-size="13" font-weight="700">NER Corridor, Bridge, Rail/NW-2 &amp; Hospital Schematic Topology (Live State)</text>`;

    Object.values(segs).forEach((seg) => {
      const p1 = nodePos[seg.u];
      const p2 = nodePos[seg.v];
      if (!p1 || !p2) return;
      const isRoad = seg.mode === 'road';
      const color = isRoad ? (RISK_COLORS[seg.risk_tier] || '#009e73') : (seg.mode === 'rail' ? '#a855f7' : '#06b6d4');
      const dash = seg.is_blocked ? '4,5' : isRoad ? '' : '3,5';
      svg += `<line x1="${p1[0].toFixed(1)}" y1="${p1[1].toFixed(1)}" x2="${p2[0].toFixed(1)}" y2="${p2[1].toFixed(1)}" stroke="${color}" stroke-width="${seg.is_blocked ? 4 : isRoad ? 2.5 : 1.8}" stroke-dasharray="${dash}" opacity="${seg.operational_status === 'proposed' ? 0.35 : 0.85}"/>`;
      if (seg.is_bridge) {
        const mx = (p1[0] + p2[0]) / 2;
        const my = (p1[1] + p2[1]) / 2;
        svg += `<rect x="${mx - 6}" y="${my - 6}" width="12" height="12" rx="2" fill="${seg.condition_rating < 60 ? '#cc3366' : '#f59e0b'}" stroke="#0b1120" stroke-width="1"/>`;
      }
      if (seg.is_blocked) {
        const mx = (p1[0] + p2[0]) / 2;
        const my = (p1[1] + p2[1]) / 2;
        svg += `<text x="${mx}" y="${my + 4}" fill="#ffffff" font-size="11" font-weight="700" text-anchor="middle">✕</text>`;
      }
    });

    const connMap = {};
    ((state.connectivity && state.connectivity.settlements) || []).forEach((s) => {
      connMap[s.node_id] = s;
    });

    nodes.forEach((n) => {
      const [x, y] = nodePos[n.id];
      const c = connMap[n.id];
      const isIso = c && (c.status === 'isolated' || c.status === 'corridor_severed' || c.status === 'road_cut_multimodal_only');
      const fill = isIso ? '#cc3366' : n.type === 'gateway' || n.type === 'regional_hub' ? '#38bdf8' : '#009e73';
      const r = n.type === 'regional_hub' || n.type === 'capital' || n.type === 'corridor_hub' ? 7 : 4.5;
      svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${fill}" stroke="#f8fafc" stroke-width="1.5"/>`;
      if (hospitalsByNode[n.id]) {
        svg += `<text x="${(x + 9).toFixed(1)}" y="${(y - 5).toFixed(1)}" fill="#fb7185" font-size="10" font-weight="700">+</text>`;
      }
      if (activeVehiclesAtNode[n.id]) {
        svg += `<text x="${(x - 10).toFixed(1)}" y="${(y - 7).toFixed(1)}" font-size="12">🚚</text>`;
      }
      const shortName = n.name.split(' (')[0];
      svg += `<text x="${(x + 7).toFixed(1)}" y="${(y + 4).toFixed(1)}" fill="#cbd5e1" font-size="9">${shortName}</text>`;
    });

    svg += `</svg>`;
    container.innerHTML = svg;
  }

  return { render };
})();
