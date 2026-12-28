import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Flame,
  Play,
  Plus,
  RotateCcw,
  Sliders,
  Trash2,
} from 'lucide-react';
import NerMap from '../components/NerMap';
import {
  Card,
  EmptyState,
  SegmentedControl,
  StatusPill,
} from '../components/ui/Primitives';
import { apiFetch, shortName } from '../utils/api';

const PRIMARY_TYPES = [
  { value: 'landslide', label: 'Landslide' },
  { value: 'riverine_flood', label: 'Flood' },
  { value: 'bridge_damage', label: 'Bridge Failure' },
];

const DURATIONS = [
  { label: '6h', ticks: 18 },
  { label: '24h', ticks: 45 },
  { label: '48h', ticks: 75 },
  { label: '72h', ticks: 110 },
];

const QUICK_EDGES = [
  { id: 'e_lumding_haflong', label: 'Lumding–Haflong' },
  { id: 'e_haflong_silchar', label: 'Haflong–Silchar' },
  { id: 'e_jiribam_noney', label: 'Jiribam–Noney' },
  { id: 'e_gangtok_mangan', label: 'Gangtok–Mangan' },
  { id: 'e_pasighat_dibrugarh', label: 'Bogibeel Bridge' },
];

export default function WhatIfSimulatorScreen({
  network,
  snapshot,
  selectedEdgeId,
  onSelectEdge,
  onSelectEntity,
  onOpenReportModal,
  user,
  onToast,
  focusRequest,
  onFocusMap,
  reduceMotion,
}) {
  const [eventType, setEventType] = useState('landslide');
  const [durationTicks, setDurationTicks] = useState(45);
  const [severity, setSeverity] = useState(3);
  const [targetEdgeId, setTargetEdgeId] = useState(selectedEdgeId || 'e_lumding_haflong');
  const [pickMode, setPickMode] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const isAdmin = user?.role === 'admin';
  const activeEdges = useMemo(
    () => (network?.edges || []).filter((e) => e.operational_status !== 'proposed'),
    [network]
  );

  const effectiveEdgeId = useMemo(() => {
    if (eventType === 'bridge_damage') {
      const curr = activeEdges.find((e) => e.id === targetEdgeId);
      if (curr?.is_bridge) return curr.id;
      return activeEdges.find((e) => e.is_bridge)?.id || targetEdgeId;
    }
    return targetEdgeId;
  }, [eventType, targetEdgeId, activeEdges]);

  const handleSimulateImpact = async () => {
    setSubmitting(true);
    try {
      const res = await apiFetch('/api/admin/disruptions', {
        method: 'POST',
        body: JSON.stringify({
          event_type: eventType,
          edge_id: effectiveEdgeId,
          severity,
          duration_ticks: durationTicks,
        }),
      });
      const edge = activeEdges.find((e) => e.id === effectiveEdgeId);
      onSelectEdge(effectiveEdgeId);
      if (edge) {
        const uN = network.nodes.find((n) => n.id === edge.u);
        const vN = network.nodes.find((n) => n.id === edge.v);
        if (uN && vN) {
          onFocusMap?.({ bounds: [[uN.lat, uN.lon], [vN.lat, vN.lon]] });
        }
      }
      onToast?.(
        `Simulated ${eventType.replace(/_/g, ' ')} on ${shortName(edge?.road_name || effectiveEdgeId)}`,
        'warning'
      );
      (res.alerts || []).slice(0, 2).forEach((al) => onToast?.(al.message, al.severity));
    } catch (err) {
      onToast?.(err.message, 'critical');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClearAll = async () => {
    try {
      await apiFetch('/api/admin/disruptions/clear', { method: 'POST' });
      onToast?.('Cleared all active simulated disruptions.', 'success');
    } catch (err) {
      onToast?.(err.message, 'critical');
    }
  };

  const handleScenario = async (sc) => {
    try {
      const res = await apiFetch('/api/admin/scenarios', {
        method: 'POST',
        body: JSON.stringify({ scenario_id: sc.id }),
      });
      onToast?.(`Scenario launched: ${sc.title}`, 'critical');
      (res.alerts || []).slice(0, 2).forEach((al) => onToast?.(al.message, al.severity));
    } catch (err) {
      onToast?.(err.message, 'critical');
    }
  };

  const handleSettingChange = async (patch) => {
    try {
      await apiFetch('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      onToast?.('Simulator parameters updated.', 'info');
    } catch (err) {
      onToast?.(err.message, 'critical');
    }
  };

  const handleReset = async () => {
    try {
      await apiFetch('/api/admin/reset', { method: 'POST' });
      onToast?.('Platform reset to clean baseline.', 'success');
    } catch (err) {
      onToast?.(err.message, 'critical');
    }
  };

  const activeEvents = snapshot?.active_events || [];
  const reports = (snapshot?.reports || []).slice(0, 8);
  const settings = snapshot?.settings || {};

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Interactive Map */}
      <div className="lg:col-span-7 xl:col-span-8 space-y-4">
        <NerMap
          network={network}
          snapshot={snapshot}
          selectedEdgeId={effectiveEdgeId}
          pickMode={pickMode}
          reduceMotion={reduceMotion}
          focusRequest={focusRequest}
          onPickLocation={(mode, payload) => {
            if (mode === 'edge' && payload.edge_id) {
              setTargetEdgeId(payload.edge_id);
              onSelectEdge(payload.edge_id);
              setPickMode(null);
              onToast?.(`Selected corridor ${shortName(payload.seg?.road_name || payload.edge_id)}`, 'info');
            }
          }}
          onSelectEntity={(ent) => {
            if (ent.type === 'segment') {
              setTargetEdgeId(ent.data.edge_id);
              onSelectEdge(ent.data.edge_id);
            }
            onSelectEntity(ent);
          }}
          className="h-[46vh] lg:h-[68vh] min-h-[380px]"
        />
      </div>

      {/* Right: Parameters + Live Field Incidents */}
      <div className="lg:col-span-5 xl:col-span-4 space-y-4">
        <Card className="space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="section-label text-[10px]">Simulation Parameters</div>
              <h2 className="text-lg font-extrabold text-ink">What-If Simulator</h2>
              <p className="text-xs text-ink-secondary">
                Inject hazards into the risk engine &amp; observe reroute propagation.
              </p>
            </div>
            {!isAdmin && <StatusPill variant="warn">Admin Required</StatusPill>}
          </div>

          <div className="space-y-1.5">
            <label className="section-label text-[10px] block">Disruption Type</label>
            <SegmentedControl
              ariaLabel="Disruption type"
              options={PRIMARY_TYPES}
              value={PRIMARY_TYPES.some((t) => t.value === eventType) ? eventType : ''}
              onChange={(val) => setEventType(val)}
            />
            <select
              aria-label="All disruption types"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-border bg-secondary/55 text-xs font-semibold text-ink mt-1.5"
            >
              {(network?.disruption_types || []).map((dt) => (
                <option key={dt.id} value={dt.id}>
                  {dt.label} ({dt.category})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="section-label text-[10px] block">Duration</label>
              <div className="grid grid-cols-4 gap-1">
                {DURATIONS.map((d) => {
                  const active = durationTicks === d.ticks;
                  return (
                    <button
                      key={d.label}
                      type="button"
                      onClick={() => setDurationTicks(d.ticks)}
                      className={`min-h-[40px] rounded-xl text-xs font-bold border transition-all ${
                        active
                          ? 'bg-accent text-white border-accent shadow-sm'
                          : 'bg-secondary/65 text-ink-secondary border-border hover:bg-secondary'
                      }`}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="section-label text-[10px] block">Severity</label>
              <div className="grid grid-cols-3 gap-1">
                {[1, 2, 3].map((s) => {
                  const active = severity === s;
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSeverity(s)}
                      className={`min-h-[40px] rounded-xl text-xs font-bold border transition-all ${
                        active
                          ? s === 3
                            ? 'bg-risk-high text-white border-risk-high'
                            : s === 2
                            ? 'bg-risk-warn text-white border-risk-warn'
                            : 'bg-accent text-white border-accent'
                          : 'bg-secondary/65 text-ink-secondary border-border hover:bg-secondary'
                      }`}
                    >
                      S{s}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="section-label text-[10px]">Affected Corridor (or click map)</label>
              <button
                type="button"
                onClick={() => setPickMode((m) => (m === 'edge' ? null : 'edge'))}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border transition-colors ${
                  pickMode === 'edge'
                    ? 'bg-accent text-white border-accent'
                    : 'bg-secondary text-ink-secondary border-border hover:text-ink'
                }`}
              >
                <Crosshair className="w-3 h-3" />
                <span>{pickMode === 'edge' ? 'Picking…' : 'Click Map'}</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_EDGES.map((qe) => {
                const active = effectiveEdgeId === qe.id;
                return (
                  <button
                    key={qe.id}
                    type="button"
                    onClick={() => {
                      setTargetEdgeId(qe.id);
                      onSelectEdge(qe.id);
                    }}
                    className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-all ${
                      active
                        ? 'bg-risk-high-bg text-risk-high border-red-300'
                        : 'bg-secondary/65 text-ink-secondary border-border hover:bg-secondary'
                    }`}
                  >
                    {qe.label}
                  </button>
                );
              })}
            </div>

            <select
              aria-label="Target corridor segment"
              value={effectiveEdgeId}
              onChange={(e) => {
                setTargetEdgeId(e.target.value);
                onSelectEdge(e.target.value);
              }}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-border bg-secondary/55 text-xs font-semibold text-ink"
            >
              {activeEdges
                .filter((e) => eventType !== 'bridge_damage' || e.is_bridge)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.is_bridge ? '[Bridge] ' : ''}
                    {shortName(e.road_name)}
                  </option>
                ))}
            </select>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={!isAdmin || submitting}
              onClick={handleSimulateImpact}
              className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98]"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>{submitting ? 'Simulating…' : 'Simulate Impact'}</span>
            </button>
            <button
              type="button"
              disabled={!isAdmin}
              onClick={handleClearAll}
              title="Clear all active events"
              className="min-h-[46px] min-w-[46px] px-3 rounded-xl border border-border bg-secondary/75 hover:bg-secondary disabled:opacity-45 text-ink-secondary hover:text-ink inline-flex items-center justify-center"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>

          {/* Expandable Scenario Presets & Engine Controls */}
          <div className="border-t border-border pt-3">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full min-h-[40px] flex items-center justify-between text-xs font-bold text-ink-secondary hover:text-ink"
            >
              <span className="inline-flex items-center gap-2">
                <Sliders className="w-3.5 h-3.5 text-accent" />
                <span>Historical Event Presets &amp; Risk α ({settings.alpha ?? 0.8})</span>
              </span>
              {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-3 pt-2 border-t border-border/60">
                <div className="space-y-2">
                  <div className="section-label text-[10px]">Real NER Historical Presets</div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {(network?.scenarios || []).map((sc) => (
                      <div
                        key={sc.id}
                        className="rounded-xl border border-border bg-secondary/45 p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-ink truncate">{sc.title}</div>
                          <div className="text-[11px] text-ink-secondary truncate">{sc.date}</div>
                        </div>
                        <button
                          type="button"
                          disabled={!isAdmin}
                          onClick={() => handleScenario(sc)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-amber-300 bg-risk-warn-bg text-risk-warn hover:bg-amber-100 disabled:opacity-50 text-[11px] font-bold shrink-0"
                        >
                          Launch
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="section-label text-[10px] block mb-1">Season</label>
                    <select
                      disabled={!isAdmin}
                      value={settings.season || 'pre_monsoon'}
                      onChange={(e) => handleSettingChange({ season: e.target.value })}
                      className="w-full min-h-[38px] px-2.5 rounded-xl border border-border bg-secondary text-xs font-semibold"
                    >
                      <option value="pre_monsoon">Pre-Monsoon</option>
                      <option value="monsoon">Monsoon Peak</option>
                      <option value="winter">Winter / Fog</option>
                    </select>
                  </div>
                  <div>
                    <label className="section-label text-[10px] block mb-1">Weather Feed</label>
                    <select
                      disabled={!isAdmin}
                      value={settings.weather_provider || 'simulated'}
                      onChange={(e) => handleSettingChange({ weather_provider: e.target.value })}
                      className="w-full min-h-[38px] px-2.5 rounded-xl border border-border bg-secondary text-xs font-semibold"
                    >
                      <option value="simulated">Simulated Engine</option>
                      <option value="open_meteo">Open-Meteo Live</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="flex-1">
                    <label className="section-label text-[10px] block">
                      Risk α: {Number(settings.alpha ?? 0.8).toFixed(1)}
                    </label>
                    <input
                      type="range"
                      min="0"
                      max="2.5"
                      step="0.1"
                      disabled={!isAdmin}
                      value={settings.alpha ?? 0.8}
                      onChange={(e) => handleSettingChange({ alpha: parseFloat(e.target.value) })}
                      className="w-full accent-[#0E7C86]"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!isAdmin}
                    onClick={handleReset}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-red-200 bg-risk-high-bg text-risk-high text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </Card>

        {/* Live Field Incidents List */}
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="section-label">Live Field Incidents</span>
            <button
              type="button"
              onClick={() => onOpenReportModal?.()}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-accent-soft text-accent hover:bg-teal-100 text-xs font-bold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Report</span>
            </button>
          </div>

          {activeEvents.length === 0 && reports.length === 0 ? (
            <EmptyState
              icon={Flame}
              title="No active disruptions"
              description="Use Simulate Impact above or + Report to log a corridor hazard."
            />
          ) : (
            <div className="space-y-2.5 max-h-[290px] overflow-y-auto pr-1">
              {activeEvents.map((ev) => (
                <button
                  key={`ev-${ev.id}`}
                  type="button"
                  onClick={() => {
                    onSelectEdge(ev.edge_id);
                    onFocusMap?.({ lat: ev.lat, lon: ev.lon, zoom: 9 });
                  }}
                  className="w-full text-left rounded-xl border border-border bg-secondary/45 hover:bg-secondary p-3 space-y-1 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-ink uppercase">
                      {ev.event_type.replace(/_/g, ' ')}
                    </span>
                    <StatusPill variant={ev.severity >= 3 ? 'high' : ev.severity === 2 ? 'warn' : 'info'}>
                      {ev.severity >= 3 ? 'HIGH' : ev.severity === 2 ? 'MEDIUM' : 'LOW'}
                    </StatusPill>
                  </div>
                  <p className="text-xs text-ink-secondary line-clamp-2">{ev.description}</p>
                  <div className="text-[10px] font-mono text-ink-muted">
                    {ev.created_by} · {ev.remaining_ticks}s left · {ev.source}
                  </div>
                </button>
              ))}
              {reports.slice(0, 4).map((rep) => (
                <div
                  key={`rep-${rep.id}`}
                  className="rounded-xl border border-border bg-surface p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-ink">
                      Report #{rep.id} · {rep.incident_type.replace(/_/g, ' ')}
                    </span>
                    <StatusPill variant={rep.status === 'verified' ? 'safe' : rep.status === 'rejected' ? 'rejected' : 'warn'}>
                      {rep.status.toUpperCase()}
                    </StatusPill>
                  </div>
                  <p className="text-xs text-ink-secondary line-clamp-2">{rep.description}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
