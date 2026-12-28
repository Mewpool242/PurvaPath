import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Crosshair,
  MapPin,
  Package,
  Route,
  Send,
} from 'lucide-react';
import NerMap from '../components/NerMap';
import {
  Card,
  EmptyState,
  SegmentedControl,
  StatusPill,
  Stepper,
} from '../components/ui/Primitives';
import { apiFetch, formatDuration, getRiskMeta, shortName } from '../utils/api';

const STEPS = [
  { id: 'origin', label: 'Origin' },
  { id: 'dest', label: 'Destination' },
  { id: 'cargo', label: 'Cargo' },
  { id: 'routes', label: 'Routes' },
];

export default function MissionPlannerScreen({
  network,
  snapshot,
  user,
  onToast,
  onNavigate,
  onSelectEntity,
  onSelectMissionForDecision,
  focusRequest,
  onFocusMap,
  reduceMotion,
}) {
  const [step, setStep] = useState(0);
  const [townQuery, setTownQuery] = useState('');
  const [source, setSource] = useState('guwahati');
  const [destination, setDestination] = useState('imphal');
  const [cargoId, setCargoId] = useState('medicines');
  const [priority, setPriority] = useState('critical');
  const [deadlineMins, setDeadlineMins] = useState('');
  const [allowMultimodal, setAllowMultimodal] = useState(false);

  const [pickMode, setPickMode] = useState(null);
  const [planResult, setPlanResult] = useState(null);
  const [selectedRouteIdx, setSelectedRouteIdx] = useState(0);
  const [hoveredRouteIdx, setHoveredRouteIdx] = useState(null);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [dispatching, setDispatching] = useState(false);

  const canDispatch = user?.role === 'driver' || user?.role === 'admin';
  const nodes = useMemo(() => {
    const q = townQuery.trim().toLowerCase();
    return (network?.nodes || []).filter(
      (n) => !q || n.name.toLowerCase().includes(q) || n.state.toLowerCase().includes(q)
    );
  }, [network, townQuery]);

  const selectedCargo = useMemo(
    () => (network?.cargo_types || []).find((c) => c.id === cargoId),
    [network, cargoId]
  );

  const computeRoutes = async () => {
    if (source === destination) {
      onToast?.('Origin and destination must be different towns.', 'warning');
      return;
    }
    setLoadingPlan(true);
    try {
      const payload = {
        source,
        destination,
        cargo_id: cargoId,
        priority,
        allow_limited_multimodal: allowMultimodal,
        dispatch: false,
      };
      if (deadlineMins.trim()) payload.deadline_mins = parseFloat(deadlineMins);
      const res = await apiFetch('/api/routes/plan', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setPlanResult(res.plan);
      setSelectedRouteIdx(0);
      setStep(3);
      if (res.plan?.recommended_route?.coords?.length) {
        onFocusMap?.({ bounds: res.plan.recommended_route.coords });
      }
      onToast?.(
        `Evaluated ${(res.plan?.routes || []).length} risk-aware corridor option(s).`,
        'info'
      );
    } catch (err) {
      onToast?.(err.message, 'critical');
    } finally {
      setLoadingPlan(false);
    }
  };

  const dispatchSelectedMission = async () => {
    setDispatching(true);
    try {
      const payload = {
        source,
        destination,
        cargo_id: cargoId,
        priority,
        allow_limited_multimodal: allowMultimodal,
        dispatch: true,
        route_index: selectedRouteIdx,
      };
      if (deadlineMins.trim()) payload.deadline_mins = parseFloat(deadlineMins);
      const res = await apiFetch('/api/routes/plan', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setPlanResult(null);
      if (res.mission) {
        onSelectMissionForDecision?.(res.mission.id);
      }
      onToast?.(
        `Mission ${res.mission?.id} dispatched with ${res.vehicle?.id}!`,
        'success'
      );
    } catch (err) {
      onToast?.(err.message, 'critical');
    } finally {
      setDispatching(false);
    }
  };

  const activeMissions = (snapshot?.missions || []).slice(0, 6);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Live Map with Hover Route Preview */}
      <div className="lg:col-span-7 xl:col-span-7 space-y-4">
        <NerMap
          network={network}
          snapshot={snapshot}
          previewRoutes={planResult}
          hoveredRouteIdx={hoveredRouteIdx ?? selectedRouteIdx}
          pickMode={pickMode}
          reduceMotion={reduceMotion}
          focusRequest={focusRequest}
          onPickLocation={(mode, payload) => {
            if (mode === 'source' && payload.node_id) {
              setSource(payload.node_id);
              setPickMode(null);
              onToast?.(`Origin set to ${shortName(payload.name)}`, 'info');
            } else if (mode === 'dest' && payload.node_id) {
              setDestination(payload.node_id);
              setPickMode(null);
              onToast?.(`Destination set to ${shortName(payload.name)}`, 'info');
            }
          }}
          onSelectEntity={onSelectEntity}
          className="h-[46vh] lg:h-[68vh] min-h-[380px]"
        />
      </div>

      {/* Right: 4-Step Mission Planner + Active Missions */}
      <div className="lg:col-span-5 xl:col-span-5 space-y-4">
        <Card className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="section-label text-[10px]">4-Step Dispatch Workflow</div>
              <h2 className="text-lg font-extrabold text-ink">Mission Planner</h2>
            </div>
            {!user && <StatusPill variant="warn">Sign in to Dispatch</StatusPill>}
          </div>

          <Stepper steps={STEPS} activeStep={step} onStepClick={setStep} />

          {/* Step 0: Origin */}
          {step === 0 && (
            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="mp-town-search" className="section-label text-[10px]">
                  1. Select Origin Hub / Town
                </label>
                <button
                  type="button"
                  onClick={() => setPickMode((m) => (m === 'source' ? null : 'source'))}
                  className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 ${
                    pickMode === 'source'
                      ? 'bg-accent text-white border-accent'
                      : 'bg-secondary text-ink-secondary border-border hover:text-ink'
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>{pickMode === 'source' ? 'Click Town on Map' : 'Pin on Map'}</span>
                </button>
              </div>
              <input
                id="mp-town-search"
                type="text"
                value={townQuery}
                onChange={(e) => setTownQuery(e.target.value)}
                placeholder="Search Guwahati, Siliguri, Imphal, Tawang…"
                className="w-full min-h-[42px] px-3.5 rounded-xl border border-border bg-secondary/55 text-xs font-medium text-ink"
              />
              <select
                aria-label="Origin Town"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-border bg-surface text-sm font-semibold text-ink"
              >
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name} ({n.state})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-bold inline-flex items-center justify-center gap-2"
              >
                <span>Next: Destination</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Step 1: Destination */}
          {step === 1 && (
            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between gap-2">
                <label className="section-label text-[10px]">2. Select Destination Town</label>
                <button
                  type="button"
                  onClick={() => setPickMode((m) => (m === 'dest' ? null : 'dest'))}
                  className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 ${
                    pickMode === 'dest'
                      ? 'bg-accent text-white border-accent'
                      : 'bg-secondary text-ink-secondary border-border hover:text-ink'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{pickMode === 'dest' ? 'Click Town on Map' : 'Pin on Map'}</span>
                </button>
              </div>
              <select
                aria-label="Destination Town"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-border bg-surface text-sm font-semibold text-ink"
              >
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name} ({n.state})
                  </option>
                ))}
              </select>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setStep(0)}
                  className="min-h-[44px] px-4 rounded-xl border border-border bg-secondary text-xs font-semibold text-ink"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-bold inline-flex items-center justify-center gap-2"
                >
                  <span>Next: Cargo &amp; Priority</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Step 2: Cargo & Priority */}
          {step === 2 && (
            <div className="space-y-3 pt-1">
              <div>
                <label className="section-label text-[10px] block mb-1.5">3. Cargo Type</label>
                <select
                  aria-label="Cargo Type"
                  value={cargoId}
                  onChange={(e) => setCargoId(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-border bg-surface text-xs font-semibold text-ink"
                >
                  {(network?.cargo_types || []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} (Priority P{c.priority})
                    </option>
                  ))}
                </select>
                {selectedCargo && (
                  <p className="text-[11px] text-ink-secondary mt-1.5 leading-relaxed">
                    {selectedCargo.description}
                  </p>
                )}
              </div>

              <div>
                <label className="section-label text-[10px] block mb-1.5">Mission Priority</label>
                <SegmentedControl
                  ariaLabel="Mission priority"
                  value={priority}
                  onChange={setPriority}
                  options={[
                    { value: 'normal', label: 'Normal' },
                    { value: 'high', label: 'High' },
                    { value: 'critical', label: 'Critical' },
                  ]}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="section-label text-[10px] block mb-1">Deadline (mins, opt.)</label>
                  <input
                    type="number"
                    min="60"
                    max="4000"
                    value={deadlineMins}
                    onChange={(e) => setDeadlineMins(e.target.value)}
                    placeholder="Auto from priority"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-border bg-secondary/55 text-xs font-medium text-ink"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-ink pt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowMultimodal}
                    onChange={(e) => setAllowMultimodal(e.target.checked)}
                    className="w-4 h-4 accent-[#0E7C86]"
                  />
                  <span>Allow Rail / NW-2 fallback</span>
                </label>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="min-h-[44px] px-4 rounded-xl border border-border bg-secondary text-xs font-semibold text-ink"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={!user || loadingPlan}
                  onClick={computeRoutes}
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
                >
                  <Route className="w-4 h-4" />
                  <span>{loadingPlan ? 'Evaluating Corridors…' : 'Compare Route Options'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Step 3: Route Options */}
          {step === 3 && (
            <div className="space-y-3 pt-1">
              {!planResult ? (
                <div className="space-y-3">
                  <EmptyState
                    icon={Route}
                    title="No route comparison yet"
                    description="Compute risk-weighted corridors between your selected origin and destination."
                    action={
                      <button
                        type="button"
                        disabled={!user || loadingPlan}
                        onClick={computeRoutes}
                        className="min-h-[42px] px-4 py-2 rounded-xl bg-accent text-white text-xs font-bold"
                      >
                        {loadingPlan ? 'Evaluating…' : 'Compute Route Options'}
                      </button>
                    }
                  />
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-ink">
                      {shortName(source)} → {shortName(destination)}
                    </span>
                    <StatusPill variant={planResult.delay_avoided_mins > 0 ? 'safe' : 'info'}>
                      {formatDuration(planResult.delay_avoided_mins)} delay avoided
                    </StatusPill>
                  </div>

                  {planResult.baseline_route && (
                    <div className="rounded-xl border border-border bg-secondary/50 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2 font-bold text-ink-secondary">
                        <span>Baseline Shortest Highway</span>
                        <span className="font-mono">
                          {planResult.baseline_route.distance_km} km ·{' '}
                          {formatDuration(planResult.baseline_route.total_eta_mins)}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                    {(planResult.routes || []).map((r, idx) => {
                      const rm = getRiskMeta(r.max_risk_score, r.blocked_edges?.length > 0);
                      const isSel = selectedRouteIdx === idx;
                      return (
                        <button
                          key={r.route_id}
                          type="button"
                          onMouseEnter={() => setHoveredRouteIdx(idx)}
                          onMouseLeave={() => setHoveredRouteIdx(null)}
                          onClick={() => setSelectedRouteIdx(idx)}
                          className={`w-full text-left rounded-2xl border p-3.5 transition-all space-y-1.5 ${
                            isSel
                              ? 'border-accent bg-accent-soft/40 shadow-sm ring-1 ring-accent/30'
                              : 'border-border bg-surface hover:border-border-strong'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-ink">{r.label}</span>
                            <StatusPill
                              variant={
                                rm.tier === 'high' || rm.tier === 'blocked'
                                  ? 'high'
                                  : rm.tier === 'medium'
                                  ? 'warn'
                                  : 'safe'
                              }
                            >
                              Max R={r.max_risk_score}
                            </StatusPill>
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-ink tabular-nums">
                            <span>{r.distance_km} km</span>
                            <span>ETA {formatDuration(r.total_eta_mins)}</span>
                            <span
                              className={
                                r.delay_vs_baseline_mins <= 0 ? 'text-risk-safe' : 'text-risk-warn'
                              }
                            >
                              {r.delay_vs_baseline_mins >= 0 ? '+' : ''}
                              {Math.round(r.delay_vs_baseline_mins)}m vs base
                            </span>
                          </div>
                          <p className="text-[11px] text-ink-secondary leading-snug">{r.reason}</p>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="min-h-[46px] px-4 rounded-xl border border-border bg-secondary text-xs font-semibold text-ink"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={!canDispatch || dispatching || !(planResult.routes || []).length}
                      onClick={dispatchSelectedMission}
                      className="flex-1 min-h-[46px] px-4 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm"
                    >
                      <Send className="w-4 h-4" />
                      <span>{dispatching ? 'Dispatching…' : 'Dispatch Selected Mission'}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </Card>

        {/* Active Missions Strip */}
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Package className="w-4 h-4 text-accent" />
              <span className="section-label">Active Fleet Missions</span>
            </div>
            <span className="text-xs font-mono text-ink-muted">{activeMissions.length} active</span>
          </div>

          {activeMissions.length === 0 ? (
            <EmptyState title="No missions dispatched" description="Complete the 4-step planner above to launch a convoy." />
          ) : (
            <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
              {activeMissions.map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl border border-border bg-secondary/45 p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-ink">{m.id}</span>
                      <StatusPill
                        variant={
                          m.deadline_at_risk || m.status === 'BLOCKED'
                            ? 'high'
                            : m.status === 'REROUTED'
                            ? 'warn'
                            : 'safe'
                        }
                      >
                        {m.status}
                      </StatusPill>
                    </div>
                    <div className="text-xs font-semibold text-ink-secondary truncate mt-1">
                      {m.source_node} → {m.destination_node} · ETA {formatDuration(m.eta_mins)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectMissionForDecision?.(m.id);
                      onNavigate('decision');
                    }}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-border bg-surface hover:border-accent text-xs font-bold text-accent shrink-0"
                  >
                    Decision →
                  </button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
