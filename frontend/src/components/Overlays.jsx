import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowRight,
  Compass,
  Play,
  Pause,
  Search,
  ShieldCheck,
  SkipForward,
  Square,
  UserCheck,
  X,
} from 'lucide-react';
import { Drawer, Modal, StatusPill } from './ui/Primitives';
import { apiFetch, formatDuration, getRiskMeta, riskScoreToPct, shortName } from '../utils/api';

/* ==================== RIGHT-SIDE DETAIL DRAWER ==================== */
export function EntityDetailDrawer({
  entity,
  onClose,
  onNavigate,
  onSelectEdge,
  onSelectMission,
  onToast,
  user,
}) {
  if (!entity) return null;
  const { type, data } = entity;

  let title = '';
  let subtitle = '';
  let badge = null;

  if (type === 'segment') {
    const rm = getRiskMeta(data.risk_tier, data.is_blocked);
    title = shortName(data.road_name);
    subtitle = `CORRIDOR ${data.edge_id} · ${data.district_name}`;
    badge = (
      <StatusPill variant={rm.tier === 'high' || rm.tier === 'blocked' ? 'high' : rm.tier === 'medium' ? 'warn' : 'safe'}>
        {rm.label}
      </StatusPill>
    );
  } else if (type === 'vehicle') {
    title = data.id;
    subtitle = `MISSION ${data.mission_id || 'UNASSIGNED'} · SIMULATED GPS`;
    badge = <StatusPill variant={data.status === 'REROUTED' ? 'warn' : data.status === 'BLOCKED_WAITING' ? 'high' : 'safe'}>{data.status}</StatusPill>;
  } else if (type === 'settlement') {
    title = shortName(data.name);
    subtitle = `${data.state} · SETTLEMENT NODE`;
    badge = <StatusPill variant={data.connectivity_index < 40 ? 'high' : data.connectivity_index < 75 ? 'warn' : 'safe'}>{data.connectivity_index}/100</StatusPill>;
  } else if (type === 'hospital') {
    title = data.name;
    subtitle = `${data.state} · ${data.tier}`;
    badge = <StatusPill variant="accent">{data.beds} Beds</StatusPill>;
  } else if (type === 'supplier') {
    title = data.name;
    subtitle = `${data.city}, ${data.state} · DEPOT`;
    badge = <StatusPill variant="simulated">SIMULATED</StatusPill>;
  } else if (type === 'event') {
    title = data.event_type.replace(/_/g, ' ').toUpperCase();
    subtitle = `ACTIVE DISRUPTION #${data.id}`;
    badge = <StatusPill variant={data.severity >= 3 ? 'high' : 'warn'}>Severity {data.severity}</StatusPill>;
  }

  return (
    <Drawer open={Boolean(entity)} onClose={onClose} title={title} subtitle={subtitle} badge={badge}>
      {type === 'segment' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-secondary/60 p-3 border border-border">
              <div className="text-ink-secondary">Risk Score R(s,t)</div>
              <div className="text-xl font-extrabold text-ink font-mono mt-0.5">{data.risk_score}</div>
              <div className="text-[11px] text-ink-muted">{riskScoreToPct(data.risk_score, data.is_blocked)}% normalized</div>
            </div>
            <div className="rounded-xl bg-secondary/60 p-3 border border-border">
              <div className="text-ink-secondary">Estimated Delay</div>
              <div className="text-xl font-extrabold text-ink font-mono mt-0.5">
                +{formatDuration(data.disruption_delay_mins)}
              </div>
              <div className="text-[11px] text-ink-muted">{data.distance_km} km · {data.surface_condition}</div>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-secondary/45 p-3.5 space-y-1.5 text-xs">
            <div className="section-label text-[10px]">Risk Engine Inputs</div>
            <div className="font-mono text-[11px] text-ink">
              V(d)={data.v_score} · α={data.alpha} · W(s,t)={data.w_rain} ({data.rainfall_mm}mm)
            </div>
            <div className="text-ink-secondary">
              Condition: {data.condition_rating}/100 · River Prox: {Math.round(data.river_proximity * 100)}% · Capacity: {data.capacity_tonnes}T
            </div>
          </div>

          {data.reasons?.length > 0 && (
            <div className="space-y-1.5">
              <div className="section-label text-[10px]">Active Factors</div>
              {data.reasons.map((r, i) => (
                <div key={i} className="rounded-xl border border-red-200 bg-risk-high-bg/50 p-2.5 text-xs text-ink">
                  {r}
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                onSelectEdge?.(data.edge_id);
                onClose();
                onNavigate('intelligence');
              }}
              className="min-h-[42px] px-4 py-2.5 rounded-xl bg-accent text-white text-xs font-bold inline-flex items-center justify-center gap-2"
            >
              <span>Analyze in Road Intelligence</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            {user?.role === 'admin' && data.mode === 'road' && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiFetch('/api/admin/disruptions', {
                      method: 'POST',
                      body: JSON.stringify({ event_type: 'landslide', edge_id: data.edge_id, severity: 2 }),
                    });
                    onToast?.(`Triggered warning landslide on ${shortName(data.road_name)}`, 'warning');
                  } catch (err) {
                    onToast?.(err.message, 'critical');
                  }
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-amber-300 bg-risk-warn-bg text-risk-warn text-xs font-bold"
              >
                Simulate Hazard on This Corridor
              </button>
            )}
          </div>
        </div>
      )}

      {type === 'vehicle' && (
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-border bg-secondary/50 p-3.5 space-y-1">
            <div className="font-bold text-ink">
              {data.source_node} → {data.destination_node}
            </div>
            <div className="text-ink-secondary">
              Cargo: {data.cargo_id} · Priority: {data.priority?.toUpperCase()}
            </div>
            <div className="font-mono text-[11px] text-ink-muted">
              Reroutes: {data.reroute_count} · Delay avoided: {formatDuration(data.delay_avoided_mins)}
            </div>
          </div>
          <p className="text-ink-secondary leading-relaxed">{data.last_reason || 'Proceeding along primary risk-aware corridor.'}</p>
          {data.mission_id && (
            <button
              type="button"
              onClick={() => {
                onSelectMission?.(data.mission_id);
                onClose();
                onNavigate('decision');
              }}
              className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-accent text-white text-xs font-bold inline-flex items-center justify-center gap-2"
            >
              <span>Open Mission in Decision Centre</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {type === 'settlement' && (
        <div className="space-y-3 text-xs">
          <div className="rounded-xl border border-border bg-secondary/50 p-3.5 space-y-1.5">
            <div>Population: <strong>{Number(data.population || 0).toLocaleString()}</strong></div>
            <div>Open Road Links: <strong>{data.open_road_links} / {data.total_road_links}</strong></div>
            <div>Status: <strong className="uppercase">{data.status}</strong></div>
            <div>Avg Corridor Risk: <strong>{data.avg_corridor_risk}</strong></div>
          </div>
        </div>
      )}

      {type === 'hospital' && (
        <div className="space-y-3 text-xs">
          <div className="rounded-xl border border-border bg-secondary/50 p-3.5 space-y-1.5">
            <div>Tier: <strong>{data.tier}</strong></div>
            <div>Capacity: <strong>{data.beds} beds</strong></div>
            <div>Anchor Node: <strong>{data.node_id}</strong></div>
            <div className="text-ink-muted">Coordinates marked approximate=true for logistics routing.</div>
          </div>
        </div>
      )}

      {type === 'supplier' && (
        <div className="space-y-3 text-xs">
          <div className="rounded-xl border border-border bg-secondary/50 p-3.5 space-y-1.5">
            <div>Category: <strong>{data.category}</strong></div>
            <div>Simulated Stock: <strong>{data.stock_units} units</strong></div>
            <div>Simulated Reliability: <strong>{data.reliability_pct}%</strong></div>
            <div>Supported Cargos: <strong>{(data.supported_cargos || []).join(', ')}</strong></div>
          </div>
        </div>
      )}

      {type === 'event' && (
        <div className="space-y-3 text-xs">
          <div className="rounded-xl border border-red-200 bg-risk-high-bg/45 p-3.5 space-y-1.5">
            <div className="font-bold text-ink">{data.description}</div>
            <div>Remaining ticks: <strong>{data.remaining_ticks}s</strong></div>
            <div>Source: <strong>{data.source}</strong> · Created by: <strong>{data.created_by}</strong></div>
          </div>
        </div>
      )}
    </Drawer>
  );
}

/* ==================== COMMAND PALETTE (Ctrl/Cmd + K) ==================== */
export function CommandPalette({
  open,
  onClose,
  network,
  onNavigate,
  onFocusNode,
  onSelectEdge,
  onLaunchScenario,
  onStartDemo,
  user,
}) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const items = [
      { kind: 'Screen', label: 'Command Centre (Map Overview)', action: () => onNavigate('command') },
      { kind: 'Screen', label: 'Road Intelligence & ML Forecast', action: () => onNavigate('intelligence') },
      { kind: 'Screen', label: 'Mission Planner (4-Step Dispatch)', action: () => onNavigate('planner') },
      { kind: 'Screen', label: 'Decision Centre (Resilience Plans)', action: () => onNavigate('decision') },
      { kind: 'Screen', label: 'What-If Disruption Simulator', action: () => onNavigate('simulator') },
      { kind: 'Screen', label: 'Alert Centre', action: () => onNavigate('alerts') },
      { kind: 'Screen', label: 'Field Reports & Photo Queue', action: () => onNavigate('reports') },
      { kind: 'Screen', label: 'Analytics, Bottlenecks & Emergency Mode', action: () => onNavigate('analytics') },
      { kind: 'Demo', label: 'Run 60-Second Guided Demo Storyline', action: () => onStartDemo?.() },
    ];

    (network?.scenarios || []).forEach((sc) => {
      items.push({
        kind: 'Scenario',
        label: `${sc.title} (${sc.date})`,
        action: () => onLaunchScenario?.(sc),
      });
    });
    (network?.nodes || []).slice(0, 38).forEach((n) => {
      items.push({
        kind: 'Town',
        label: `${n.name} — ${n.state}`,
        action: () => {
          onFocusNode?.(n);
          onNavigate('command');
        },
      });
    });
    (network?.edges || []).filter((e) => e.mode === 'road').forEach((e) => {
      items.push({
        kind: 'Corridor',
        label: shortName(e.road_name),
        action: () => {
          onSelectEdge?.(e.id);
          onNavigate('intelligence');
        },
      });
    });

    if (!q) return items.slice(0, 12);
    return items.filter((it) => it.label.toLowerCase().includes(q) || it.kind.toLowerCase().includes(q)).slice(0, 14);
  }, [query, network, onNavigate, onFocusNode, onSelectEdge, onLaunchScenario, onStartDemo, user]);

  return (
    <Modal open={open} onClose={onClose} title="Quick Command Palette (⌘K)" maxWidth="max-w-xl">
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-ink-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to screen, town, corridor, scenario, or demo…"
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-border bg-secondary/55 text-sm font-medium text-ink"
          />
        </div>
        <div className="max-h-72 overflow-y-auto divide-y divide-border/70">
          {results.map((r, i) => (
            <button
              key={`${r.kind}-${i}`}
              type="button"
              onClick={() => {
                r.action();
                onClose();
              }}
              className="w-full min-h-[42px] px-3 py-2 text-left hover:bg-secondary/70 rounded-xl flex items-center justify-between gap-3 transition-colors"
            >
              <span className="text-xs font-semibold text-ink truncate">{r.label}</span>
              <span className="section-label text-[10px] px-2 py-0.5 rounded bg-secondary text-ink-secondary shrink-0">
                {r.kind}
              </span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

/* ==================== AUTH & DEMO ROLE SWITCHER MODAL ==================== */
export function AuthModal({ open, onClose, accounts, onAuthSuccess, onToast }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState('driver');
  const [errMsg, setErrMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (u = username, p = password, customMode = mode) => {
    setErrMsg('');
    setBusy(true);
    try {
      const endpoint = customMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body =
        customMode === 'register'
          ? { username: u.trim(), password: p, role, full_name: fullName.trim() }
          : { username: u.trim(), password: p };
      const res = await apiFetch(endpoint, { method: 'POST', body: JSON.stringify(body) });
      localStorage.setItem('ner_token', res.token);
      onAuthSuccess?.(res.user);
      onToast?.(`Signed in as ${res.user.full_name} (${res.user.role})`, 'success');
      onClose();
    } catch (err) {
      setErrMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Operator Sign In & Demo Roles">
      <div className="space-y-4">
        <div className="rounded-2xl border border-border bg-secondary/55 p-3.5 space-y-2">
          <div className="section-label text-[10px] text-accent">1-Click Seeded Demo Accounts</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(accounts || []).map((acc) => (
              <button
                key={acc.username}
                type="button"
                onClick={() => submit(acc.username, acc.password, 'login')}
                className="min-h-[44px] p-2.5 rounded-xl border border-border bg-surface hover:border-accent text-left transition-all flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-ink truncate">{acc.full_name}</div>
                  <div className="font-mono text-[10px] text-ink-muted">
                    {acc.username} · {acc.role.toUpperCase()}
                  </div>
                </div>
                <UserCheck className="w-4 h-4 text-accent shrink-0" />
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`flex-1 min-h-[40px] rounded-xl text-xs font-bold border ${
              mode === 'login' ? 'bg-accent text-white border-accent' : 'bg-secondary text-ink border-border'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => setMode('register')}
            className={`flex-1 min-h-[40px] rounded-xl text-xs font-bold border ${
              mode === 'register' ? 'bg-accent text-white border-accent' : 'bg-secondary text-ink border-border'
            }`}
          >
            Register New Account
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="space-y-3"
        >
          <input
            type="text"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Username (e.g., admin1)"
            className="w-full min-h-[42px] px-3 rounded-xl border border-border bg-surface text-xs"
          />
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="w-full min-h-[42px] px-3 rounded-xl border border-border bg-surface text-xs"
          />
          {mode === 'register' && (
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Full Name"
                className="w-full min-h-[42px] px-3 rounded-xl border border-border bg-surface text-xs"
              />
              <select
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl border border-border bg-surface text-xs font-semibold"
              >
                <option value="driver">Driver</option>
                <option value="citizen">Citizen</option>
                <option value="field_officer">Field Officer</option>
                <option value="admin">Admin / Dispatcher</option>
              </select>
            </div>
          )}
          {errMsg && <div className="text-xs font-semibold text-risk-high">{errMsg}</div>}
          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-bold"
          >
            {busy ? 'Authenticating…' : mode === 'register' ? 'Create Account & Sign In' : 'Sign In'}
          </button>
        </form>
      </div>
    </Modal>
  );
}

/* ==================== 60s DEMO MODE CAPTION BAR ==================== */
export function DemoBanner({ active, stepIdx, totalSteps, caption, paused, onTogglePause, onNext, onStop }) {
  return (
    <AnimatePresence>
      {active && (
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[1350] w-[calc(100%-24px)] max-w-2xl glass-floating rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-accent/35"
          role="region"
          aria-label="Guided Demo Mode Storyline"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <StatusPill variant="accent" pulse={!paused}>
              DEMO {stepIdx + 1}/{totalSteps}
            </StatusPill>
            <p className="text-xs font-semibold text-ink leading-snug">{caption}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onTogglePause}
              className="min-h-[36px] px-2.5 rounded-xl border border-border bg-surface text-xs font-semibold text-ink inline-flex items-center gap-1"
            >
              {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{paused ? 'Resume' : 'Pause'}</span>
            </button>
            <button
              type="button"
              onClick={onNext}
              className="min-h-[36px] px-2.5 rounded-xl border border-border bg-surface text-xs font-semibold text-ink inline-flex items-center gap-1"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>Next</span>
            </button>
            <button
              type="button"
              onClick={onStop}
              className="min-h-[36px] px-2.5 rounded-xl bg-risk-high text-white text-xs font-bold inline-flex items-center gap-1"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop</span>
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ==================== SKIPPABLE FIRST-RUN TOUR ==================== */
const TOUR_STEPS = [
  {
    title: 'Hero Command Map & Detail Drawer',
    body: 'Click any road corridor, truck, bridge, hospital, or settlement on the light map to open its live formula inputs and details without leaving the screen.',
    targetScreen: 'command',
  },
  {
    title: 'Road Intelligence & ML Forecast',
    body: 'Switch to Road Intelligence for the schematic topology, 6–12h disruption probability, 5 factor bars, and exact risk formula breakdown.',
    targetScreen: 'intelligence',
  },
  {
    title: 'What-If Simulator & Field Reports',
    body: 'Inject landslides, floods, or bridge damage on any corridor—or launch historical NER presets like Dima Hasao 2022—and watch propagation live.',
    targetScreen: 'simulator',
  },
  {
    title: '4-Step Mission Planner',
    body: 'Select origin, destination, cargo, and priority. Hover any route card to preview its corridor on the map before dispatching.',
    targetScreen: 'planner',
  },
  {
    title: 'Human-Approved Decision Centre',
    body: 'AI recommends resilience steps and backup suppliers; an Admin/Dispatcher approves the reroute to animate the vehicle onto the safe bypass and log the decision.',
    targetScreen: 'decision',
  },
];

export function GuidedTour({ open, onClose, onNavigate }) {
  const [idx, setIdx] = useState(0);
  if (!open) return null;
  const step = TOUR_STEPS[idx];

  const advance = () => {
    if (idx + 1 >= TOUR_STEPS.length) {
      onClose();
      return;
    }
    const next = idx + 1;
    setIdx(next);
    onNavigate?.(TOUR_STEPS[next].targetScreen);
  };

  return (
    <div className="fixed bottom-5 right-5 z-[1360] w-[calc(100%-40px)] max-w-sm surface-card p-5 border-accent/40 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="section-label text-accent">
          Quick Tour · {idx + 1} / {TOUR_STEPS.length}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-xs font-semibold text-ink-secondary hover:text-ink px-2 py-1 rounded-lg"
        >
          Skip tour
        </button>
      </div>
      <div className="flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-xl bg-accent-soft text-accent flex items-center justify-center shrink-0">
          <Compass className="w-4 h-4" />
        </div>
        <div>
          <h3 className="text-sm font-bold text-ink">{step.title}</h3>
          <p className="text-xs text-ink-secondary mt-1 leading-relaxed">{step.body}</p>
        </div>
      </div>
      <div className="flex justify-between items-center pt-1">
        <div className="flex gap-1">
          {TOUR_STEPS.map((_, i) => (
            <span
              key={i}
              className={`h-1.5 rounded-full transition-all ${
                i === idx ? 'w-5 bg-accent' : 'w-1.5 bg-border-strong'
              }`}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={advance}
          className="min-h-[38px] px-4 py-1.5 rounded-xl bg-accent text-white text-xs font-bold inline-flex items-center gap-1.5"
        >
          <span>{idx + 1 === TOUR_STEPS.length ? 'Finish' : 'Next'}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
