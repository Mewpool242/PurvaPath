/* global NERMap, NERSchematic, NERAnalytics, NEROffline */
(() => {
  const state = {
    token: localStorage.getItem('ner_token') || null,
    user: null,
    network: null,
    latestSnapshot: null,
    authMode: 'login',
    pickMode: null,
    pinnedReportCoords: null,
    pendingPhotoDataUrl: null,
    seenLogIds: new Set(),
    lang: localStorage.getItem('ner_lang') || 'en',
  };

  const els = {
    userChip: document.getElementById('current-user-chip'),
    openAuthBtn: document.getElementById('open-auth-btn'),
    logoutBtn: document.getElementById('logout-btn'),
    authModal: document.getElementById('auth-modal'),
    closeAuthBtn: document.getElementById('close-auth-btn'),
    authForm: document.getElementById('auth-form'),
    authModeLogin: document.getElementById('auth-mode-login'),
    authModeRegister: document.getElementById('auth-mode-register'),
    regExtra: document.getElementById('register-extra-fields'),
    authUser: document.getElementById('auth-username'),
    authPass: document.getElementById('auth-password'),
    authFullName: document.getElementById('auth-fullname'),
    authRole: document.getElementById('auth-role'),
    authSubmitBtn: document.getElementById('auth-submit-btn'),
    authError: document.getElementById('auth-error'),
    demoAccountsList: document.getElementById('demo-accounts-list'),
    sseStatus: document.getElementById('sse-status'),
    toastContainer: document.getElementById('toast-container'),
  };

  function showToast(message, severity = 'info') {
    const div = document.createElement('div');
    div.className = `toast ${severity}`;
    div.setAttribute('role', 'alert');
    div.textContent = message;
    els.toastContainer.appendChild(div);
    setTimeout(() => div.remove(), 6500);
  }

  async function apiFetch(url, options = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    const res = await fetch(url, Object.assign({}, options, { headers }));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `Request failed (${res.status})`);
    return data;
  }

  // ---------- Multilingual Helpers ----------
  function t(section, key, fallback = '') {
    const langPack = state.network && state.network.i18n && state.network.i18n[state.lang];
    const enPack = state.network && state.network.i18n && state.network.i18n.en;
    return (langPack && langPack[section] && langPack[section][key])
      || (enPack && enPack[section] && enPack[section][key])
      || fallback;
  }

  function formatAlertMessage(alertObj) {
    const tpl = t('alerts', alertObj.alert_type, alertObj.message);
    let out = tpl;
    const params = alertObj.params || {};
    Object.keys(params).forEach((k) => {
      out = out.replaceAll(`{${k}}`, String(params[k]));
    });
    return out;
  }

  function applyLanguage() {
    if (!state.network || !state.network.i18n) return;
    document.getElementById('app-title-el').textContent = t('ui', 'title', state.network.app_config.APP_NAME);
    document.getElementById('sim-badge-el').textContent = t('ui', 'sim_badge', 'SIMULATED DATA');
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      const val = t('ui', k, el.textContent);
      if (val) el.textContent = val;
    });
    const pack = state.network.i18n[state.lang] || {};
    const notice = document.getElementById('lang-review-note');
    notice.textContent = pack.review_status === 'machine_translated_review_needed'
      ? `[${t('ui', 'lang_notice', 'Machine-translated — needs native-speaker review')}]`
      : '';
    updateOfflineBadge();
    if (state.latestSnapshot) renderSnapshot(state.latestSnapshot);
  }

  document.getElementById('lang-select').value = state.lang;
  document.getElementById('lang-select').addEventListener('change', (e) => {
    state.lang = e.target.value;
    localStorage.setItem('ner_lang', state.lang);
    applyLanguage();
  });

  // ---------- Offline Sync ----------
  async function updateOfflineBadge() {
    const queued = await NEROffline.listQueuedReports();
    const isOff = NEROffline.isEffectivelyOffline();
    const pill = document.getElementById('offline-status-pill');
    const prefix = isOff ? t('ui', 'offline', 'Offline — Queuing Locally') : t('ui', 'online', 'Online — Synced');
    pill.textContent = `${prefix} (${queued.length} queued)`;
    pill.className = `status-pill ${isOff ? 'offline-pill' : 'live-pill'}`;
    document.getElementById('toggle-offline-sim-btn').textContent = isOff && !navigator.onLine ? 'Offline (Browser)' : (isOff ? 'Go Back Online' : 'Simulate Offline');
  }

  async function attemptOfflineSync() {
    if (NEROffline.isEffectivelyOffline() || !state.token) {
      await updateOfflineBadge();
      return;
    }
    const res = await NEROffline.syncQueue(async (payload) => {
      await apiFetch('/api/reports', { method: 'POST', body: JSON.stringify(payload) });
    });
    await updateOfflineBadge();
    if (res.synced > 0) {
      showToast(`Synced ${res.synced} offline field report(s) to server (status: UNVERIFIED).`, 'success');
    }
  }

  document.getElementById('toggle-offline-sim-btn').addEventListener('click', async () => {
    const next = !NEROffline.isEffectivelyOffline();
    NEROffline.setSimulatedOffline(next);
    await updateOfflineBadge();
    if (!next) {
      await attemptOfflineSync();
    } else {
      showToast('Simulated offline mode enabled — field reports will queue locally in IndexedDB.', 'warning');
    }
  });
  window.addEventListener('online', () => { attemptOfflineSync(); });
  window.addEventListener('offline', () => { updateOfflineBadge(); });

  // ---------- Tabs & View Switcher ----------
  const tabBtns = Array.from(document.querySelectorAll('.nav-rail-btn'));
  function activateTab(tabName) {
    tabBtns.forEach((btn) => {
      const selected = btn.dataset.tab === tabName;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      const panel = document.getElementById(`panel-${btn.dataset.tab}`);
      if (panel) panel.hidden = !selected;
    });
  }
  tabBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        const next = tabBtns[(idx + 1) % tabBtns.length];
        next.focus();
        activateTab(next.dataset.tab);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        const prev = tabBtns[(idx - 1 + tabBtns.length) % tabBtns.length];
        prev.focus();
        activateTab(prev.dataset.tab);
      }
    });
  });

  document.getElementById('view-map-btn').addEventListener('click', () => {
    document.getElementById('map').hidden = false;
    document.getElementById('map-legend').hidden = false;
    document.getElementById('schematic-view').hidden = true;
    document.getElementById('view-map-btn').className = 'btn btn-primary btn-sm';
    document.getElementById('view-schematic-btn').className = 'btn btn-secondary btn-sm';
    NERMap.invalidateSize();
  });
  document.getElementById('view-schematic-btn').addEventListener('click', () => {
    document.getElementById('map').hidden = true;
    document.getElementById('map-legend').hidden = true;
    document.getElementById('schematic-view').hidden = false;
    document.getElementById('view-map-btn').className = 'btn btn-secondary btn-sm';
    document.getElementById('view-schematic-btn').className = 'btn btn-primary btn-sm';
    if (state.latestSnapshot) NERSchematic.render(state.network, state.latestSnapshot);
  });

  document.getElementById('dismiss-landing-btn').addEventListener('click', () => {
    document.getElementById('landing-banner').hidden = true;
  });

  // ---------- Auth UI ----------
  function updateAuthUI() {
    if (state.user) {
      els.userChip.textContent = `${state.user.full_name} [${state.user.role.toUpperCase()}]`;
      els.userChip.className = `role-chip ${state.user.role}`;
      els.logoutBtn.hidden = false;
      els.openAuthBtn.textContent = 'Switch Account';
    } else {
      els.userChip.textContent = 'Read-Only';
      els.userChip.className = 'role-chip';
      els.logoutBtn.hidden = true;
      els.openAuthBtn.textContent = 'Sign In / Register';
    }

    const role = state.user ? state.user.role : null;
    const isDriverOrAdmin = role === 'driver' || role === 'admin';
    const isAdmin = role === 'admin';
    const canPhoto = role === 'field_officer' || role === 'admin';

    document.getElementById('plan-dispatch-btn').disabled = !isDriverOrAdmin;
    document.getElementById('plan-preview-btn').disabled = !state.user;
    document.getElementById('planner-auth-msg').textContent = state.user ? '' : 'Sign in as Driver or Admin to create missions.';

    document.getElementById('trigger-hazard-btn').disabled = !isAdmin;
    document.getElementById('clear-events-btn').disabled = !isAdmin;
    document.getElementById('apply-sim-btn').disabled = !isAdmin;
    document.getElementById('reset-demo-btn').disabled = !isAdmin;
    document.getElementById('auto-random-toggle').disabled = !isAdmin;
    document.getElementById('retrain-ml-btn').disabled = !isAdmin;
    document.getElementById('toggle-emergency-btn').disabled = !isAdmin;
    document.querySelectorAll('.scenario-trigger-btn').forEach((b) => { b.disabled = !isAdmin; });

    document.getElementById('submit-report-btn').disabled = !state.user;
    document.getElementById('photo-upload-wrap').hidden = !canPhoto;

    if (role === 'admin') activateTab('sim');
    else if (role === 'field_officer' || role === 'citizen') activateTab('reports');
    else if (role === 'driver') activateTab('planner');
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    els.regExtra.hidden = mode !== 'register';
    els.authSubmitBtn.textContent = mode === 'register' ? 'Register & Sign In' : 'Sign In';
    els.authModeLogin.className = `btn btn-sm ${mode === 'login' ? 'btn-primary' : 'btn-secondary'}`;
    els.authModeRegister.className = `btn btn-sm ${mode === 'register' ? 'btn-primary' : 'btn-secondary'}`;
    els.authError.textContent = '';
  }

  function openAuthModal() { els.authModal.hidden = false; els.authUser.focus(); }
  function closeAuthModal() { els.authModal.hidden = true; }

  els.openAuthBtn.addEventListener('click', openAuthModal);
  els.closeAuthBtn.addEventListener('click', closeAuthModal);
  els.authModeLogin.addEventListener('click', () => setAuthMode('login'));
  els.authModeRegister.addEventListener('click', () => setAuthMode('register'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeAuthModal(); setPickMode(null); }
  });

  els.authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.authError.textContent = '';
    try {
      const endpoint = state.authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body = { username: els.authUser.value.trim(), password: els.authPass.value };
      if (state.authMode === 'register') {
        body.full_name = els.authFullName.value.trim();
        body.role = els.authRole.value;
      }
      const res = await apiFetch(endpoint, { method: 'POST', body: JSON.stringify(body) });
      state.token = res.token;
      state.user = res.user;
      localStorage.setItem('ner_token', res.token);
      closeAuthModal();
      updateAuthUI();
      if (state.latestSnapshot) renderSnapshot(state.latestSnapshot);
      showToast(`Signed in as ${res.user.username} (${res.user.role})`, 'success');
      await attemptOfflineSync();
    } catch (err) {
      els.authError.textContent = err.message;
    }
  });

  els.logoutBtn.addEventListener('click', async () => {
    try { await apiFetch('/api/auth/logout', { method: 'POST' }); } catch (_) {}
    state.token = null;
    state.user = null;
    localStorage.removeItem('ner_token');
    updateAuthUI();
    showToast('Logged out.', 'info');
  });

  async function loadDemoAccounts() {
    const data = await apiFetch('/api/auth/demo-accounts');
    els.demoAccountsList.innerHTML = '';
    (data.accounts || []).forEach((acc) => {
      const row = document.createElement('div');
      row.className = 'demo-account-row';
      row.innerHTML = `
        <div><strong>${acc.username}</strong> / <code>${acc.password}</code> <span class="badge badge-low">${acc.role}</span></div>
        <button type="button" class="btn btn-secondary btn-sm">Use ${acc.role}</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        els.authUser.value = acc.username;
        els.authPass.value = acc.password;
        setAuthMode('login');
        els.authForm.dispatchEvent(new Event('submit'));
      });
      els.demoAccountsList.appendChild(row);
    });
  }

  // ---------- Map Pinning ----------
  function setPickMode(mode) {
    state.pickMode = mode;
    NERMap.setPickMode(mode);
    document.querySelectorAll('.btn-pick').forEach((b) => { b.classList.remove('active'); b.setAttribute('aria-pressed', 'false'); });
    const mapBtn = { source: 'pick-source-btn', dest: 'pick-dest-btn', edge: 'pick-edge-btn', report: 'pick-report-btn' }[mode];
    if (mapBtn) {
      const el = document.getElementById(mapBtn);
      el.classList.add('active');
      el.setAttribute('aria-pressed', 'true');
    }
  }

  function handleMapPick(mode, payload) {
    if (mode === 'source' && payload.node_id) {
      document.getElementById('source-select').value = payload.node_id;
      showToast(`Origin set to ${payload.name}`, 'info');
      setPickMode(null);
    } else if (mode === 'dest' && payload.node_id) {
      document.getElementById('dest-select').value = payload.node_id;
      showToast(`Destination set to ${payload.name}`, 'info');
      setPickMode(null);
    } else if (mode === 'edge' && payload.edge_id) {
      document.getElementById('hazard-edge-select').value = payload.edge_id;
      showToast(`Selected corridor ${payload.edge_id}`, 'info');
      setPickMode(null);
    } else if (mode === 'report') {
      if (payload.edge_id) {
        document.getElementById('report-edge-select').value = payload.edge_id;
        state.pinnedReportCoords = null;
        document.getElementById('report-coords-display').value = `Corridor: ${payload.edge_id}`;
      } else if (payload.lat !== undefined) {
        state.pinnedReportCoords = { lat: payload.lat, lon: payload.lon };
        document.getElementById('report-coords-display').value = `${payload.lat.toFixed(4)}, ${payload.lon.toFixed(4)}`;
      }
      showToast('Pinned incident location on map', 'info');
      setPickMode(null);
    }
  }

  document.getElementById('pick-source-btn').addEventListener('click', () => setPickMode(state.pickMode === 'source' ? null : 'source'));
  document.getElementById('pick-dest-btn').addEventListener('click', () => setPickMode(state.pickMode === 'dest' ? null : 'dest'));
  document.getElementById('pick-edge-btn').addEventListener('click', () => setPickMode(state.pickMode === 'edge' ? null : 'edge'));
  document.getElementById('pick-report-btn').addEventListener('click', () => setPickMode(state.pickMode === 'report' ? null : 'report'));

  // ---------- Populate Config Controls ----------
  function populateTownSelectors(filterText = '') {
    const q = filterText.trim().toLowerCase();
    const srcSel = document.getElementById('source-select');
    const dstSel = document.getElementById('dest-select');
    const prevSrc = srcSel.value || 'guwahati';
    const prevDst = dstSel.value || 'imphal';
    const nodes = (state.network.nodes || []).filter((n) => !q || n.name.toLowerCase().includes(q) || n.state.toLowerCase().includes(q));
    [srcSel, dstSel].forEach((sel) => {
      sel.innerHTML = '';
      nodes.forEach((n) => {
        const opt = document.createElement('option');
        opt.value = n.id;
        opt.textContent = `${n.name} (${n.state})`;
        sel.appendChild(opt);
      });
    });
    if ([...srcSel.options].some((o) => o.value === prevSrc)) srcSel.value = prevSrc;
    if ([...dstSel.options].some((o) => o.value === prevDst)) dstSel.value = prevDst;
  }

  function populateDisruptionTypes(categoryFilter = 'all') {
    const hazardSel = document.getElementById('hazard-type-select');
    const prev = hazardSel.value;
    hazardSel.innerHTML = '';
    (state.network.disruption_types || [])
      .filter((d) => categoryFilter === 'all' || d.category === 'natural')
      .forEach((d) => {
        const opt = document.createElement('option');
        opt.value = d.id;
        opt.textContent = `${d.icon} ${d.label} [${d.category}]`;
        hazardSel.appendChild(opt);
      });
    if ([...hazardSel.options].some((o) => o.value === prev)) hazardSel.value = prev;
    const dObj = (state.network.disruption_types || []).find((x) => x.id === hazardSel.value);
    document.getElementById('hazard-type-desc').textContent = dObj ? dObj.description : '';
  }

  function populateStaticControls() {
    populateTownSelectors('');
    document.getElementById('town-filter').addEventListener('input', (e) => populateTownSelectors(e.target.value));

    const cargoSel = document.getElementById('cargo-select');
    cargoSel.innerHTML = '';
    (state.network.cargo_types || []).forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = `${c.label} (P${c.priority})`;
      cargoSel.appendChild(opt);
    });
    const updateCargoDesc = () => {
      const c = (state.network.cargo_types || []).find((x) => x.id === cargoSel.value);
      document.getElementById('cargo-desc').textContent = c ? c.description : '';
    };
    cargoSel.addEventListener('change', updateCargoDesc);
    updateCargoDesc();

    populateDisruptionTypes('all');
    document.getElementById('hazard-type-select').addEventListener('change', () => {
      const d = (state.network.disruption_types || []).find((x) => x.id === document.getElementById('hazard-type-select').value);
      document.getElementById('hazard-type-desc').textContent = d ? d.description : '';
    });

    const repTypeSel = document.getElementById('report-type-select');
    repTypeSel.innerHTML = '';
    (state.network.disruption_types || []).forEach((d) => {
      const opt = document.createElement('option');
      opt.value = d.id;
      opt.textContent = `${d.icon} ${d.label}`;
      repTypeSel.appendChild(opt);
    });

    const alertTypeFilter = document.getElementById('alert-type-filter');
    (state.network.alert_types || []).forEach((a) => {
      const opt = document.createElement('option');
      opt.value = a.id;
      opt.textContent = a.label;
      alertTypeFilter.appendChild(opt);
    });

    const hazardEdgeSel = document.getElementById('hazard-edge-select');
    const repEdgeSel = document.getElementById('report-edge-select');
    const activeEdges = (state.network.edges || []).filter((e) => e.operational_status !== 'proposed');
    [hazardEdgeSel, repEdgeSel].forEach((sel) => {
      sel.innerHTML = '';
      activeEdges.forEach((e) => {
        const opt = document.createElement('option');
        opt.value = e.id;
        opt.textContent = `${e.is_bridge ? '🌉 ' : ''}${e.road_name} [${e.mode}]`;
        sel.appendChild(opt);
      });
    });
    hazardEdgeSel.value = 'e_lumding_haflong';
    repEdgeSel.value = 'e_kohima_phek';

    const scWrap = document.getElementById('scenario-buttons');
    scWrap.innerHTML = '';
    (state.network.scenarios || []).forEach((sc) => {
      const card = document.createElement('div');
      card.className = 'list-item';
      card.innerHTML = `
        <strong>${sc.title}</strong>
        <div class="meta-note">${sc.summary}</div>
        <button type="button" class="btn btn-danger btn-sm scenario-trigger-btn" style="margin-top:6px;">Trigger ${sc.title}</button>
      `;
      card.querySelector('button').addEventListener('click', async () => {
        try {
          const res = await apiFetch('/api/admin/scenarios', { method: 'POST', body: JSON.stringify({ scenario_id: sc.id }) });
          showToast(`Triggered preset: ${sc.title}`, 'critical');
          (res.alerts || []).forEach((a) => showToast(a.message, a.severity));
        } catch (err) {
          showToast(err.message, 'critical');
        }
      });
      scWrap.appendChild(card);
    });

    const calNote = state.network.districts_meta && state.network.districts_meta.calibration_note;
    document.getElementById('calibration-note-text').textContent = calNote || '';
  }

  // ---------- Trip Planner & Missions ----------
  function renderPlanResults(plan) {
    NERMap.setPlannedRoutes(plan);
    const wrap = document.getElementById('route-results-list');
    const pill = document.getElementById('delay-avoided-pill');
    if (!plan) return;
    pill.textContent = `${plan.delay_avoided_mins}m avoided`;
    pill.className = `badge ${plan.delay_avoided_mins > 0 ? 'badge-verified' : 'badge-low'}`;

    let html = '';
    if (plan.baseline_route) {
      const b = plan.baseline_route;
      html += `
        <div class="route-card baseline">
          <div class="route-header"><span>${b.label}</span><span class="badge ${b.blocked_edges.length ? 'badge-blocked' : 'badge-low'}">Baseline</span></div>
          <div class="route-metrics"><span>${b.distance_km} km</span><span>ETA: ${b.total_eta_mins}m</span><span>Max R=${b.max_risk_score}</span></div>
          <div class="meta-note">${b.reason}</div>
        </div>`;
    }
    (plan.routes || []).forEach((r, idx) => {
      const cls = r.max_risk_score >= 1.05 ? 'badge-high' : r.max_risk_score >= 0.65 ? 'badge-medium' : 'badge-low';
      const fb = r.factor_breakdown || {};
      html += `
        <div class="route-card">
          <div class="route-header"><span>${r.label}</span><span class="badge ${cls}">Max R=${r.max_risk_score}</span></div>
          <div class="route-metrics">
            <span><strong>${r.distance_km} km</strong></span>
            <span><strong>ETA: ${r.total_eta_mins}m</strong> (vs base ${r.delay_vs_baseline_mins >= 0 ? '+' : ''}${r.delay_vs_baseline_mins}m)</span>
            <span>Avg R=${r.avg_risk_score}</span>
          </div>
          <div class="factor-grid">
            <span>Avg V(d): ${fb.avg_vulnerability_v ?? '-'}</span>
            <span>Rain W: ${fb.avg_rainfall_w ?? '-'}</span>
            <span>Terrain: ${fb.avg_terrain_difficulty ?? '-'}x</span>
            <span>Congestion: +${fb.congestion_delay_mins ?? 0}m</span>
          </div>
          <div class="meta-note">${r.reason}</div>
          <button type="button" class="btn btn-primary btn-sm dispatch-alt-btn" data-idx="${idx}" style="margin-top:6px;">Launch Mission on This Route</button>
        </div>`;
    });
    if (!plan.routes || plan.routes.length === 0) {
      html += `<p class="meta-note" style="color:#fda4af;">All road routes are severed. Enable limited rail &amp; NW-2 fallbacks above.</p>`;
    }
    wrap.innerHTML = html;
    wrap.querySelectorAll('.dispatch-alt-btn').forEach((btn) => {
      btn.addEventListener('click', () => submitRoutePlan(true, parseInt(btn.dataset.idx, 10)));
    });
  }

  async function submitRoutePlan(dispatch, routeIndex = 0) {
    try {
      const deadlineRaw = document.getElementById('deadline-input').value.trim();
      const payload = {
        source: document.getElementById('source-select').value,
        destination: document.getElementById('dest-select').value,
        cargo_id: document.getElementById('cargo-select').value,
        priority: document.getElementById('priority-select').value,
        allow_limited_multimodal: document.getElementById('multimodal-toggle').checked,
        dispatch,
        route_index: routeIndex,
      };
      if (deadlineRaw) payload.deadline_mins = parseFloat(deadlineRaw);
      const res = await apiFetch('/api/routes/plan', { method: 'POST', body: JSON.stringify(payload) });
      renderPlanResults(res.plan);
      if (dispatch && res.vehicle) {
        NERMap.setPlannedRoutes(null);
        showToast(`Mission ${res.mission.id} launched with ${res.vehicle.id}!`, 'success');
      }
    } catch (err) {
      showToast(err.message, 'critical');
    }
  }

  document.getElementById('plan-preview-btn').addEventListener('click', () => submitRoutePlan(false, 0));
  document.getElementById('plan-dispatch-btn').addEventListener('click', () => submitRoutePlan(true, 0));

  // ---------- Disruption Simulator, Weather Adapter, Emergency & ML ----------
  document.getElementById('category-filter-select').addEventListener('change', (e) => {
    populateDisruptionTypes(e.target.value);
    pushSimSettings();
  });

  document.getElementById('trigger-hazard-btn').addEventListener('click', async () => {
    try {
      const res = await apiFetch('/api/admin/disruptions', {
        method: 'POST',
        body: JSON.stringify({
          event_type: document.getElementById('hazard-type-select').value,
          edge_id: document.getElementById('hazard-edge-select').value,
          severity: parseInt(document.getElementById('hazard-severity').value, 10),
        }),
      });
      showToast('Disruption triggered on network.', 'warning');
      (res.alerts || []).forEach((a) => showToast(a.message, a.severity));
    } catch (err) {
      showToast(err.message, 'critical');
    }
  });

  document.getElementById('clear-events-btn').addEventListener('click', async () => {
    try {
      await apiFetch('/api/admin/disruptions/clear', { method: 'POST' });
      showToast('All active disruptions cleared.', 'success');
    } catch (err) {
      showToast(err.message, 'critical');
    }
  });

  async function pushSimSettings(extra = {}) {
    try {
      await apiFetch('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify(Object.assign({
          alpha: parseFloat(document.getElementById('sim-alpha').value),
          season: document.getElementById('sim-season').value,
          category_filter: document.getElementById('category-filter-select').value,
          weather_provider: document.getElementById('weather-provider-select').value,
          auto_random: document.getElementById('auto-random-toggle').checked,
          speed_multiplier: parseFloat(document.getElementById('sim-speed').value),
          seed: parseInt(document.getElementById('sim-seed').value, 10) || 42,
        }, extra)),
      });
    } catch (err) {
      showToast(err.message, 'critical');
    }
  }

  document.getElementById('sim-speed').addEventListener('input', (e) => {
    document.getElementById('sim-speed-val').textContent = `${parseFloat(e.target.value).toFixed(2)}x`;
  });
  document.getElementById('sim-alpha').addEventListener('input', (e) => {
    document.getElementById('sim-alpha-val').textContent = parseFloat(e.target.value).toFixed(2);
  });
  document.getElementById('auto-random-toggle').addEventListener('change', () => pushSimSettings());
  document.getElementById('sim-season').addEventListener('change', () => pushSimSettings());
  document.getElementById('weather-provider-select').addEventListener('change', () => pushSimSettings());
  document.getElementById('apply-sim-btn').addEventListener('click', () => { pushSimSettings(); showToast('Settings applied.', 'info'); });

  document.getElementById('reset-demo-btn').addEventListener('click', async () => {
    try {
      NERMap.setPlannedRoutes(null);
      await apiFetch('/api/admin/reset', { method: 'POST' });
      showToast('Platform reset to clean baseline.', 'success');
    } catch (err) {
      showToast(err.message, 'critical');
    }
  });

  document.getElementById('retrain-ml-btn').addEventListener('click', async () => {
    try {
      const seed = parseInt(document.getElementById('sim-seed').value, 10) || 42;
      const res = await apiFetch('/api/admin/ml/retrain', { method: 'POST', body: JSON.stringify({ seed }) });
      showToast(`ML model retrained (seed=${seed}). ${res.ml_meta.evaluation.comparison_summary}`, 'success');
    } catch (err) {
      showToast(err.message, 'critical');
    }
  });

  document.getElementById('toggle-emergency-btn').addEventListener('click', async () => {
    const currentlyOn = state.latestSnapshot && state.latestSnapshot.settings && state.latestSnapshot.settings.emergency_mode;
    await pushSimSettings({ emergency_mode: !currentlyOn });
    showToast(!currentlyOn ? 'Emergency Hospital Mode ACTIVATED.' : 'Emergency Mode deactivated.', !currentlyOn ? 'critical' : 'info');
  });

  // ---------- Field Reporting with Photo + Offline Sync ----------
  document.getElementById('report-photo-input').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    const preview = document.getElementById('report-photo-preview');
    if (!file) {
      state.pendingPhotoDataUrl = null;
      preview.hidden = true;
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showToast('Photo exceeds 2 MB limit.', 'critical');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      state.pendingPhotoDataUrl = reader.result;
      preview.src = reader.result;
      preview.hidden = false;
    };
    reader.readAsDataURL(file);
  });

  document.getElementById('submit-report-btn').addEventListener('click', async () => {
    const payload = {
      incident_type: document.getElementById('report-type-select').value,
      severity: parseInt(document.getElementById('report-severity').value, 10),
      description: document.getElementById('report-desc').value.trim(),
    };
    if (state.pinnedReportCoords) {
      payload.lat = state.pinnedReportCoords.lat;
      payload.lon = state.pinnedReportCoords.lon;
    } else {
      payload.edge_id = document.getElementById('report-edge-select').value;
    }
    if (state.pendingPhotoDataUrl && state.user && (state.user.role === 'field_officer' || state.user.role === 'admin')) {
      payload.photo_data_url = state.pendingPhotoDataUrl;
    }

    if (NEROffline.isEffectivelyOffline()) {
      await NEROffline.enqueueReport(payload);
      await updateOfflineBadge();
      showToast('Offline: Report + photo saved to IndexedDB queue. Will auto-sync when online.', 'warning');
      state.pendingPhotoDataUrl = null;
      document.getElementById('report-photo-input').value = '';
      document.getElementById('report-photo-preview').hidden = true;
      return;
    }

    try {
      const res = await apiFetch('/api/reports', { method: 'POST', body: JSON.stringify(payload) });
      showToast(
        res.auto_promoted
          ? `Report #${res.report.id} auto-verified via 3-source consensus!`
          : `Report #${res.report.id} submitted as UNVERIFIED.`,
        res.auto_promoted ? 'warning' : 'info'
      );
      state.pinnedReportCoords = null;
      state.pendingPhotoDataUrl = null;
      document.getElementById('report-coords-display').value = 'Auto-centered on selected corridor';
      document.getElementById('report-photo-input').value = '';
      document.getElementById('report-photo-preview').hidden = true;
    } catch (err) {
      showToast(err.message, 'critical');
    }
  });

  ['alert-status-filter', 'alert-type-filter', 'alert-role-only'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      if (state.latestSnapshot) renderSnapshot(state.latestSnapshot);
    });
  });

  // ---------- Render Live State ----------
  function renderSnapshot(snap) {
    state.latestSnapshot = snap;
    const k = snap.kpis || {};
    document.getElementById('kpi-active-events').textContent = k.active_events ?? 0;
    document.getElementById('kpi-blocked-segments').textContent = k.blocked_segments ?? 0;
    document.getElementById('kpi-missions-risk').textContent = k.missions_at_risk ?? 0;
    document.getElementById('kpi-vehicles-rerouted').textContent = k.vehicles_rerouted ?? 0;
    document.getElementById('kpi-delay-avoided').textContent = `${k.avg_delay_avoided_mins ?? 0}m`;
    document.getElementById('kpi-connectivity').textContent = k.avg_connectivity_index ?? 100;
    document.getElementById('kpi-isolated').textContent = k.isolated_settlements ?? 0;

    document.getElementById('kpi-card-events').classList.toggle('alert-active', (k.active_events || 0) > 0);
    document.getElementById('kpi-card-blocked').classList.toggle('alert-active', (k.blocked_segments || 0) > 0);
    document.getElementById('kpi-card-missions').classList.toggle('alert-active', (k.missions_at_risk || 0) > 0);
    document.getElementById('kpi-card-isolated').classList.toggle('alert-active', (k.isolated_settlements || 0) > 0);

    const unreadBadge = document.getElementById('alerts-unread-badge');
    const unread = k.unread_alerts || 0;
    unreadBadge.textContent = unread;
    unreadBadge.hidden = unread === 0;

    if (snap.weather_meta) {
      const wm = snap.weather_meta;
      document.getElementById('weather-source-pill').textContent =
        `Weather: ${wm.is_simulated ? 'SIMULATED' : 'LIVE Open-Meteo'} (${wm.fetched_at.slice(11, 19)})`;
    }

    if (snap.settings) {
      const s = snap.settings;
      if (document.activeElement !== document.getElementById('sim-alpha')) {
        document.getElementById('sim-alpha').value = s.alpha;
        document.getElementById('sim-alpha-val').textContent = Number(s.alpha).toFixed(2);
      }
      if (document.activeElement !== document.getElementById('sim-speed')) {
        document.getElementById('sim-speed').value = s.speed_multiplier;
        document.getElementById('sim-speed-val').textContent = `${Number(s.speed_multiplier).toFixed(2)}x`;
      }
      document.getElementById('auto-random-toggle').checked = Boolean(s.auto_random);
      document.getElementById('sim-season').value = s.season;
      document.getElementById('weather-provider-select').value = s.weather_provider || 'simulated';
      document.getElementById('emergency-header-pill').hidden = !s.emergency_mode;
      const emBtn = document.getElementById('toggle-emergency-btn');
      emBtn.textContent = s.emergency_mode ? 'Disable Emergency Mode' : 'Enable Emergency Mode';
    }

    // Missions & Vehicles
    const mList = document.getElementById('missions-list');
    const vehiclesById = {};
    (snap.vehicles || []).forEach((v) => { vehiclesById[v.id] = v; });
    mList.innerHTML = (snap.missions || [])
      .map((m) => {
        const v = vehiclesById[m.assigned_vehicle_id];
        const fb = m.factor_breakdown || {};
        const badgeCls = m.deadline_at_risk || m.status === 'BLOCKED' ? 'badge-blocked' : m.status === 'REROUTED' ? 'badge-medium' : 'badge-low';
        return `
        <div class="route-card ${m.deadline_at_risk ? 'at-risk' : ''}">
          <div class="route-header">
            <span>${m.id} · ${m.cargo_id} [${m.priority.toUpperCase()}]</span>
            <span class="badge ${badgeCls}">${m.status}</span>
          </div>
          <div class="route-metrics">
            <span>${m.source_node} → ${m.destination_node}</span>
            <span>ETA: ${m.eta_mins}m / DL: ${m.deadline_mins}m</span>
            <span>R=${m.risk_score}</span>
          </div>
          <div class="factor-grid">
            <span>V(d): ${fb.avg_vulnerability_v ?? '-'}</span>
            <span>Rain W: ${fb.avg_rainfall_w ?? '-'}</span>
            <span>Terrain: ${fb.avg_terrain_difficulty ?? '-'}x</span>
            <span>Bridge min: ${fb.min_bridge_condition ?? '-'}</span>
          </div>
          ${v ? `<div class="meta-note">🚚 ${v.id} (${v.status}) | Reroutes: ${v.reroute_count} | Avoided: ${v.delay_avoided_mins}m</div>` : ''}
        </div>`;
      })
      .join('');

    // Alert Centre
    const stFilter = document.getElementById('alert-status-filter').value;
    const tpFilter = document.getElementById('alert-type-filter').value;
    const roleOnly = document.getElementById('alert-role-only').checked;
    const curRole = state.user && state.user.role;
    const canResolve = curRole === 'admin' || curRole === 'field_officer';

    const alertsFiltered = (snap.alerts_centre || []).filter((a) => {
      if (stFilter !== 'all' && a.status !== stFilter) return false;
      if (tpFilter !== 'all' && a.alert_type !== tpFilter) return false;
      if (roleOnly && curRole && !(a.roles || []).includes(curRole)) return false;
      return true;
    });

    const alertListEl = document.getElementById('alerts-centre-list');
    alertListEl.innerHTML = '';
    if (alertsFiltered.length === 0) {
      alertListEl.innerHTML = '<p class="meta-note">No alerts matching current filters.</p>';
    } else {
      alertsFiltered.forEach((a) => {
        const translatedMsg = formatAlertMessage(a);
        const div = document.createElement('div');
        div.className = `list-item log-item ${a.severity}`;
        div.innerHTML = `
          <div class="route-header">
            <span>${a.alert_type.replace(/_/g, ' ').toUpperCase()}</span>
            <span class="badge badge-${a.status === 'active' ? a.severity : a.status}">${a.status.toUpperCase()}</span>
          </div>
          <div style="margin:4px 0;">${translatedMsg}</div>
          <div class="meta-note">${a.created_at}</div>
          ${
            state.user && a.status === 'active'
              ? `<div class="btn-grid" style="margin-top:5px;">
                   <button type="button" class="btn btn-secondary btn-sm ack-btn">Acknowledge</button>
                   ${canResolve ? '<button type="button" class="btn btn-success btn-sm res-btn">Resolve</button>' : ''}
                 </div>`
              : ''
          }
        `;
        if (state.user && a.status === 'active') {
          const ackBtn = div.querySelector('.ack-btn');
          if (ackBtn) {
            ackBtn.addEventListener('click', () => apiFetch(`/api/alerts/${a.id}/acknowledge`, { method: 'POST' }));
          }
          const resBtn = div.querySelector('.res-btn');
          if (resBtn) {
            resBtn.addEventListener('click', () => apiFetch(`/api/alerts/${a.id}/resolve`, { method: 'POST' }));
          }
        }
        alertListEl.appendChild(div);
      });
    }

    // Reports Queue
    const repList = document.getElementById('reports-queue-list');
    const reports = snap.reports || [];
    document.getElementById('pending-reports-count').textContent = `${reports.filter((r) => r.status === 'unverified').length} pending`;
    repList.innerHTML = '';
    const isAdmin = curRole === 'admin';
    reports.forEach((rep) => {
      const el = document.createElement('div');
      el.className = 'list-item';
      el.innerHTML = `
        <div class="route-header">
          <span>#${rep.id} ${rep.incident_type} (${rep.edge_id})</span>
          <span class="badge badge-${rep.status}">${rep.status.toUpperCase()}</span>
        </div>
        <div class="meta-note">By ${rep.reporter_username} (${rep.reporter_role}) — ${rep.description}</div>
        ${rep.photo_filename ? `<img class="report-thumb" src="/api/reports/${rep.id}/photo" alt="Report #${rep.id} field photo" />` : ''}
        ${
          isAdmin && rep.status === 'unverified'
            ? `<div class="btn-grid" style="margin-top:6px;">
                 <button type="button" class="btn btn-success btn-sm approve-rep-btn">Approve</button>
                 <button type="button" class="btn btn-secondary btn-sm reject-rep-btn">Reject</button>
               </div>`
            : ''
        }
      `;
      if (isAdmin && rep.status === 'unverified') {
        el.querySelector('.approve-rep-btn').addEventListener('click', async () => {
          const r = await apiFetch(`/api/admin/reports/${rep.id}/verify`, { method: 'POST' });
          showToast(`Report #${rep.id} verified.`, 'success');
          (r.alerts || []).forEach((al) => showToast(al.message, al.severity));
        });
        el.querySelector('.reject-rep-btn').addEventListener('click', () =>
          apiFetch(`/api/admin/reports/${rep.id}/reject`, { method: 'POST' })
        );
      }
      repList.appendChild(el);
    });

    // ML Predictions & Comparison
    const ml = snap.ml_predictions || {};
    const mlMeta = ml.meta || {};
    const evalM = mlMeta.evaluation || {};
    document.getElementById('ml-training-note').textContent = mlMeta.training_source || '';
    document.getElementById('ml-eval-comparison').innerHTML = `
      <strong>ML vs Rule Baseline (Simulated Held-Out Test):</strong><br>
      <span class="meta-note">ML GradientBoosting: Acc=${evalM.ml_accuracy ?? '-'} | F1=${evalM.ml_f1 ?? '-'} | AUC=${evalM.ml_roc_auc ?? '-'} | Brier=${evalM.ml_brier ?? '-'}</span><br>
      <span class="meta-note">Rule Baseline (R≥1.05): Acc=${evalM.rule_accuracy ?? '-'} | F1=${evalM.rule_f1 ?? '-'} | AUC=${evalM.rule_roc_auc ?? '-'}</span><br>
      <span class="meta-note" style="color:${evalM.ml_beats_rule_f1 ? '#6ee7b7' : '#fde68a'};">${evalM.comparison_summary || ''}</span>
    `;
    document.getElementById('ml-predictions-list').innerHTML = (ml.top_predictions || []).slice(0, 6).map((p) => {
      const bars = (p.top_contributions || []).slice(0, 3).map((c) => {
        const pct = Math.min(100, Math.round(Math.abs(c.contribution) * 280));
        const col = c.contribution >= 0 ? '#d55e00' : '#009e73';
        return `<div class="contrib-bar-row"><span style="width:125px;">${c.label.split(' ')[0]} (${c.contribution >= 0 ? '+' : ''}${c.contribution})</span><div class="contrib-bar-track"><div class="contrib-bar-fill" style="width:${pct}%;background:${col};"></div></div></div>`;
      }).join('');
      return `
        <div class="list-item">
          <div class="route-header">
            <span>${p.road_name.split(' (')[0]}</span>
            <span class="badge ${p.ml_disruption_prob >= 0.55 ? 'badge-high' : 'badge-low'}">ML ${(p.ml_disruption_prob * 100).toFixed(0)}% (conf ${p.ml_confidence})</span>
          </div>
          <div class="meta-note">Rule R=${p.rule_risk_score} (norm ${(p.rule_normalized_prob * 100).toFixed(0)}%) | Δ=${p.delta_vs_rule}</div>
          ${bars}
        </div>`;
    }).join('');

    // Emergency Mode Hospitals
    const emWrap = document.getElementById('emergency-hospitals-list');
    if (!snap.emergency) {
      emWrap.innerHTML = '<p class="meta-note">Emergency Mode is currently OFF.</p>';
    } else {
      const unreachHtml = (snap.emergency.unreachable_hospitals || []).map((h) => `
        <div class="list-item log-item critical">
          <strong>✕ UNREACHABLE: ${h.name} (${h.state})</strong>
          <div class="meta-note">Hospital coords approximate | Tier: ${h.tier} | Beds: ${h.beds}</div>
        </div>`).join('');
      const reachHtml = (snap.emergency.reachable_hospitals || []).map((h) => `
        <div class="list-item log-item">
          <strong>✓ ${h.name}</strong>
          <div class="meta-note">Hub: ${h.assigned_hub} | ${h.distance_km} km | ETA ${h.eta_mins}m | Max R=${h.max_risk_score}</div>
        </div>`).join('');
      emWrap.innerHTML = unreachHtml + reachHtml;
    }

    // District roll-up & settlements
    const conn = snap.connectivity || {};
    document.getElementById('district-rollup-list').innerHTML = (conn.district_rollup || []).slice(0, 12).map((d) => `
      <div class="list-item">
        <div class="route-header"><span>${d.district_name} (${d.state})</span><span class="badge ${d.connectivity_index < 50 ? 'badge-blocked' : 'badge-low'}">${d.connectivity_index}/100</span></div>
        <div class="meta-note">Cluster ${d.cluster} | Isolated towns: ${d.isolated_settlements}/${d.settlement_count}</div>
      </div>`).join('');

    document.getElementById('settlements-list').innerHTML = (conn.settlements || []).map((s) => `
      <div class="list-item">
        <div class="route-header"><span>${s.name}</span><span class="badge ${s.connectivity_index < 40 ? 'badge-blocked' : s.connectivity_index < 75 ? 'badge-medium' : 'badge-low'}">${s.connectivity_index}/100</span></div>
        <div class="meta-note">${s.state} | ${s.status} | Open roads: ${s.open_road_links}/${s.total_road_links}</div>
      </div>`).join('');

    // Bottlenecks & Supply Gaps
    document.getElementById('bottlenecks-list').innerHTML = (snap.bottlenecks || []).length
      ? snap.bottlenecks.map((b) => `
        <div class="list-item">
          <div class="route-header"><span>${b.road_name}</span><span class="badge ${b.is_blocked ? 'badge-blocked' : 'badge-high'}">${b.failure_count} fails</span></div>
          <div class="meta-note">${b.district_name} | Delay caused: ${b.total_delay_caused_mins}m | Live R=${b.current_risk}</div>
        </div>`).join('')
      : '<p class="meta-note">No corridor failures recorded yet in this run.</p>';

    document.getElementById('supply-gaps-list').innerHTML = (snap.supply_gaps || []).length
      ? snap.supply_gaps.map((g) => `
        <div class="list-item log-item critical">
          <div class="route-header"><span>${g.destination} (${g.cargo_label})</span><span class="badge badge-blocked">${g.mission_priority.toUpperCase()}</span></div>
          <div class="meta-note">Mission ${g.mission_id}: ETA ${g.eta_mins}m vs DL ${g.deadline_mins}m (+${g.delay_over_deadline_mins}m)</div>
        </div>`).join('')
      : '<p class="meta-note" style="color:#6ee7b7;">✓ No critical supply gaps or overdue missions.</p>';

    // Audit Logs & Toasts
    document.getElementById('event-logs-list').innerHTML = (snap.logs || []).map((lg) => {
      if (!state.seenLogIds.has(lg.id)) {
        const initBatch = state.seenLogIds.size === 0;
        state.seenLogIds.add(lg.id);
        if (!initBatch && lg.category === 'reroute') {
          showToast(lg.message, lg.severity === 'critical' ? 'critical' : 'warning');
        }
      }
      return `<div class="list-item log-item ${lg.severity}"><strong>[${lg.category.toUpperCase()}] T+${lg.tick}</strong> ${lg.message}<div class="meta-note">${lg.created_at}</div></div>`;
    }).join('');

    NERMap.updateState(snap);
    NERSchematic.render(state.network, snap);
    NERAnalytics.updateCharts(snap.metrics_history || []);
  }

  function connectSSE() {
    const es = new EventSource('/api/stream');
    es.onopen = () => {
      els.sseStatus.innerHTML = '<span class="pulse-dot" aria-hidden="true"></span><span>Live SSE Connected</span>';
    };
    es.onmessage = (event) => {
      try { renderSnapshot(JSON.parse(event.data)); } catch (_) {}
    };
    es.onerror = () => {
      els.sseStatus.innerHTML = '<span class="pulse-dot" aria-hidden="true"></span><span>Reconnecting SSE…</span>';
    };
  }

  async function bootstrap() {
    try {
      NEROffline.registerSW();
      await updateOfflineBadge();
      await loadDemoAccounts();
      if (state.token) {
        try {
          state.user = (await apiFetch('/api/auth/me')).user;
        } catch (_) {
          state.token = null;
          localStorage.removeItem('ner_token');
        }
      }
      state.network = await apiFetch('/api/network');
      NERMap.init(state.network, handleMapPick);
      populateStaticControls();
      updateAuthUI();
      applyLanguage();

      const snap = await apiFetch('/api/state');
      renderSnapshot(snap);
      connectSSE();

      if (!state.user) openAuthModal();
    } catch (err) {
      showToast(`Startup error: ${err.message}`, 'critical');
    }
  }

  bootstrap();
})();
