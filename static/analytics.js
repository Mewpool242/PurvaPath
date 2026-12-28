window.NERAnalytics = (() => {
  function renderLineChart(svgEl, seriesList, yLabel) {
    if (!svgEl) return;
    const w = 380, h = 145, padL = 34, padR = 10, padT = 16, padB = 22;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;
    const allVals = seriesList.flatMap((s) => s.values);
    const maxVal = Math.max(1, ...allVals);

    let svg = `<rect x="0" y="0" width="${w}" height="${h}" fill="#0d1424" rx="4"/>`;
    for (let i = 0; i <= 4; i++) {
      const y = padT + (innerH * i) / 4;
      const val = (maxVal * (4 - i)) / 4;
      svg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#1e293b" stroke-width="1"/>`;
      svg += `<text x="${padL - 4}" y="${(y + 3).toFixed(1)}" fill="#94a3b8" font-size="9" text-anchor="end">${val.toFixed(1)}</text>`;
    }

    seriesList.forEach((s) => {
      const vals = s.values;
      if (vals.length === 0) return;
      const pts = vals.map((v, idx) => {
        const x = padL + (vals.length === 1 ? innerW / 2 : (innerW * idx) / (vals.length - 1));
        const y = padT + innerH - (v / maxVal) * innerH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      });
      if (pts.length > 1) {
        svg += `<polyline fill="none" stroke="${s.color}" stroke-width="2.2" points="${pts.join(' ')}" />`;
      }
      const lastPt = pts[pts.length - 1].split(',');
      svg += `<circle cx="${lastPt[0]}" cy="${lastPt[1]}" r="3" fill="${s.color}" />`;
    });

    let lx = padL;
    seriesList.forEach((s) => {
      svg += `<rect x="${lx}" y="3" width="8" height="8" fill="${s.color}" rx="2"/>`;
      svg += `<text x="${lx + 12}" y="10" fill="#cbd5e1" font-size="9">${s.label}</text>`;
      lx += 112;
    });
    svg += `<text x="${w - padR}" y="${h - 4}" fill="#64748b" font-size="9" text-anchor="end">${yLabel}</text>`;
    svgEl.innerHTML = svg;
  }

  function updateCharts(history) {
    const h = history || [];
    renderLineChart(
      document.getElementById('chart-risk'),
      [
        { label: 'Avg Risk', color: '#38bdf8', values: h.map((p) => p.avg_network_risk) },
        { label: 'Max Risk', color: '#d55e00', values: h.map((p) => p.max_network_risk) },
      ],
      'Ticks (Simulated)'
    );
    renderLineChart(
      document.getElementById('chart-delay'),
      [
        { label: 'Delay Avoided (m)', color: '#009e73', values: h.map((p) => p.avg_delay_avoided_mins) },
        { label: 'Blocked Edges', color: '#cc3366', values: h.map((p) => p.blocked_segments_count) },
      ],
      'Simulation Timeline'
    );
  }

  return { updateCharts };
})();
