import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  CloudRain,
  Navigation,
  Radio,
  ShieldAlert,
  Truck,
} from 'lucide-react';
import NerMap from '../components/NerMap';
import {
  AnimatedNumber,
  Card,
  RingGauge,
  Skeleton,
  StatusPill,
} from '../components/ui/Primitives';
import { formatDuration, getRiskMeta, riskScoreToPct, shortName } from '../utils/api';

const WEATHER_HUBS = [
  { id: 'kamrup_metro', label: 'Guwahati, Assam' },
  { id: 'dima_hasao', label: 'Haflong, Dima Hasao' },
  { id: 'east_khasi_hills', label: 'Shillong, Meghalaya' },
  { id: 'cachar', label: 'Silchar, Assam' },
  { id: 'imphal_west', label: 'Imphal, Manipur' },
  { id: 'gangtok', label: 'Gangtok, Sikkim' },
];

export default function CommandCentreScreen({
  network,
  snapshot,
  selectedEdgeId,
  onSelectEdge,
  onSelectEntity,
  onNavigate,
  focusRequest,
  reduceMotion,
}) {
  const [weatherDistrictId, setWeatherDistrictId] = useState('kamrup_metro');

  const derived = useMemo(() => {
    if (!snapshot) return null;
    const segs = Object.values(snapshot.segments || {}).filter((s) => s.operational_status !== 'proposed');
    const roadSegs = segs.filter((s) => s.mode === 'road');
    const highRiskCount = roadSegs.filter((s) => s.risk_tier === 'high' || s.is_blocked).length;
    const blockedCount = roadSegs.filter((s) => s.is_blocked).length;

    const sortedByRisk = [...roadSegs].sort((a, b) => b.risk_score - a.risk_score);
    const activeSeg =
      (selectedEdgeId && snapshot.segments?.[selectedEdgeId]) || sortedByRisk[0] || roadSegs[0];

    const distSegs = roadSegs.filter((s) => s.district_id === weatherDistrictId);
    const avgRainMm = distSegs.length
      ? distSegs.reduce((acc, s) => acc + Number(s.rainfall_mm || 0), 0) / distSegs.length
      : 18;
    const avgW = distSegs.length
      ? distSegs.reduce((acc, s) => acc + Number(s.w_rain || 0), 0) / distSegs.length
      : 0.1;

    const missions = snapshot.missions || [];
    const prioScore = { critical: 0, high: 1, normal: 2 };
    const critMission =
      [...missions]
        .filter((m) => m.status !== 'COMPLETED')
        .sort(
          (a, b) =>
            (b.deadline_at_risk ? 1 : 0) - (a.deadline_at_risk ? 1 : 0) ||
            (prioScore[a.priority] ?? 2) - (prioScore[b.priority] ?? 2) ||
            Number(b.risk_score) - Number(a.risk_score)
        )[0] || missions[0];

    return {
      roadCount: roadSegs.length,
      highRiskCount,
      blockedCount,
      activeSeg,
      avgRainMm: Math.round(avgRainMm * 10) / 10,
      avgW: Math.round(avgW * 100) / 100,
      critMission,
    };
  }, [snapshot, selectedEdgeId, weatherDistrictId]);

  if (!snapshot || !derived) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-[54vh]" />
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
      </div>
    );
  }

  const k = snapshot.kpis || {};
  const wm = snapshot.weather_meta || {};
  const activeSeg = derived.activeSeg;
  const activeRiskMeta = getRiskMeta(activeSeg?.risk_tier, activeSeg?.is_blocked);
  const activeRiskPct = activeSeg ? riskScoreToPct(activeSeg.risk_score, activeSeg.is_blocked) : 20;
  const critMission = derived.critMission;
  const critVehicle = critMission
    ? (snapshot.vehicles || []).find((v) => v.id === critMission.assigned_vehicle_id)
    : null;
  const seasonLabel =
    snapshot.settings?.season === 'monsoon'
      ? 'Monsoon Peak'
      : snapshot.settings?.season === 'winter'
      ? 'Winter / Fog'
      : 'Pre-Monsoon';

  return (
    <div className="space-y-4">
      {/* Hero Map (~60% viewport height on desktop, 45vh on 390px mobile) */}
      <NerMap
        network={network}
        snapshot={snapshot}
        selectedEdgeId={selectedEdgeId}
        reduceMotion={reduceMotion}
        onSelectEntity={(ent) => {
          if (ent.type === 'segment') onSelectEdge(ent.data.edge_id);
          onSelectEntity(ent);
        }}
        focusRequest={focusRequest}
        className="h-[46vh] md:h-[57vh] min-h-[340px]"
      />

      {/* 4 Well-Spaced Command Cards */}
      <motion.div
        initial={reduceMotion ? false : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: 'easeOut' }}
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
      >
        {/* 1. System Status Card */}
        <Card className="flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-accent-soft text-accent flex items-center justify-center">
                <Activity className="w-4 h-4" />
              </div>
              <span className="section-label">System Status</span>
            </div>
            <StatusPill variant="live" pulse>
              Live
            </StatusPill>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-secondary/65 p-3 border border-border">
              <div className="text-[11px] text-ink-secondary font-medium">Corridors</div>
              <div className="text-xl font-extrabold text-ink tabular-nums mt-0.5">
                <AnimatedNumber value={derived.roadCount} />
              </div>
            </div>
            <div
              className={`rounded-xl p-3 border ${
                derived.highRiskCount > 0
                  ? 'bg-risk-high-bg/75 border-red-200 pattern-hazard-stripe'
                  : 'bg-risk-safe-bg/60 border-emerald-200'
              }`}
            >
              <div className="text-[11px] text-ink-secondary font-medium">High Risk</div>
              <div
                className={`text-xl font-extrabold tabular-nums mt-0.5 ${
                  derived.highRiskCount > 0 ? 'text-risk-high' : 'text-risk-safe'
                }`}
              >
                <AnimatedNumber value={derived.highRiskCount} />
              </div>
            </div>
            <div className="rounded-xl bg-secondary/65 p-3 border border-border">
              <div className="text-[11px] text-ink-secondary font-medium">Missions</div>
              <div className="text-xl font-extrabold text-ink tabular-nums mt-0.5">
                <AnimatedNumber value={(snapshot.missions || []).length} />
              </div>
            </div>
            <div className="rounded-xl bg-secondary/65 p-3 border border-border">
              <div className="text-[11px] text-ink-secondary font-medium">Connectivity</div>
              <div className="text-xl font-extrabold text-accent tabular-nums mt-0.5">
                <AnimatedNumber value={k.avg_connectivity_index ?? 100} decimals={1} />
              </div>
            </div>
          </div>
        </Card>

        {/* 2. Weather & Rainfall Card */}
        <Card className="flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center border border-sky-200">
                <CloudRain className="w-4 h-4" />
              </div>
              <span className="section-label">Rainfall &amp; Weather</span>
            </div>
            <StatusPill variant={wm.is_simulated ? 'simulated' : 'live'}>
              {wm.is_simulated ? 'SIMULATED' : 'Open-Meteo'}
            </StatusPill>
          </div>

          <div className="space-y-2.5">
            <select
              aria-label="Select monitoring hub for rainfall"
              value={weatherDistrictId}
              onChange={(e) => setWeatherDistrictId(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-border bg-secondary/70 text-xs font-semibold text-ink"
            >
              {WEATHER_HUBS.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.label}
                </option>
              ))}
            </select>

            <div className="flex items-baseline justify-between gap-2 pt-1">
              <div>
                <div className="text-3xl font-extrabold text-ink tabular-nums leading-none">
                  <AnimatedNumber value={derived.avgRainMm} decimals={1} suffix=" mm" />
                </div>
                <div className="text-xs text-ink-secondary mt-1">
                  24h precip · {seasonLabel}
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-xs font-bold text-accent">W = {derived.avgW}</div>
                <div className="text-[11px] text-ink-muted">α = {snapshot.settings?.alpha ?? 0.8}</div>
              </div>
            </div>
          </div>

          <div className="text-[11px] text-ink-secondary truncate pt-1 border-t border-border/70">
            Source: {wm.source_name || 'Built-In Simulation Engine'}
          </div>
        </Card>

        {/* 3. Selected-Corridor Risk Card with Ring Gauge */}
        <Card className="flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-risk-warn flex items-center justify-center border border-amber-200">
                <ShieldAlert className="w-4 h-4" />
              </div>
              <span className="section-label">Corridor Risk</span>
            </div>
            <StatusPill
              variant={
                activeRiskMeta.tier === 'blocked' || activeRiskMeta.tier === 'high'
                  ? 'high'
                  : activeRiskMeta.tier === 'medium'
                  ? 'warn'
                  : 'safe'
              }
            >
              {activeRiskMeta.label}
            </StatusPill>
          </div>

          {activeSeg && (
            <div className="flex items-center gap-4">
              <RingGauge
                pct={activeRiskPct}
                size={84}
                strokeWidth={8}
                tier={activeSeg.is_blocked ? 'blocked' : activeSeg.risk_tier}
                label={`R=${activeSeg.risk_score}`}
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-sm font-bold text-ink truncate" title={activeSeg.road_name}>
                  {shortName(activeSeg.road_name)}
                </div>
                <div className="text-xs text-ink-secondary truncate">{activeSeg.district_name}</div>
                <div className="text-[11px] font-mono text-ink-muted">
                  V={activeSeg.v_score} · W={activeSeg.w_rain} · +{formatDuration(activeSeg.disruption_delay_mins)}
                </div>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => onNavigate('intelligence')}
            className="min-h-[40px] w-full px-3.5 py-2 rounded-xl border border-border bg-secondary/70 hover:bg-secondary text-xs font-semibold text-ink inline-flex items-center justify-between transition-colors"
          >
            <span>Inspect in Road Intelligence</span>
            <ArrowRight className="w-3.5 h-3.5 text-accent" />
          </button>
        </Card>

        {/* 4. Critical Mission Card with ONE primary button */}
        <Card className="flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-accent-soft text-accent flex items-center justify-center">
                <Truck className="w-4 h-4" />
              </div>
              <span className="section-label">
                {critMission ? `Mission ${critMission.id}` : 'Critical Mission'}
              </span>
            </div>
            {critMission && (
              <StatusPill
                variant={
                  critMission.deadline_at_risk || critMission.status === 'BLOCKED'
                    ? 'high'
                    : critMission.priority === 'critical'
                    ? 'warn'
                    : 'safe'
                }
                pulse={critMission.deadline_at_risk}
              >
                {critMission.priority.toUpperCase()}
              </StatusPill>
            )}
          </div>

          {critMission ? (
            <div className="space-y-1.5">
              <div className="text-sm font-bold text-ink truncate">
                {critMission.cargo_id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} Supply
              </div>
              <div className="text-xs text-ink-secondary flex items-center gap-1.5">
                <Navigation className="w-3.5 h-3.5 text-accent shrink-0" />
                <span className="truncate">
                  {critMission.source_node} → {critMission.destination_node}
                </span>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-mono text-ink-secondary pt-1 tabular-nums">
                <span>ETA {formatDuration(critMission.eta_mins)}</span>
                <span>•</span>
                <span>DL {formatDuration(critMission.deadline_mins)}</span>
                {critVehicle && (
                  <>
                    <span>•</span>
                    <span className="truncate">{critVehicle.id}</span>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="text-xs text-ink-secondary py-2">
              No active freight missions yet. Dispatch a mission to track live telemetry.
            </div>
          )}

          <button
            type="button"
            onClick={() => onNavigate(critMission ? 'decision' : 'planner')}
            className="min-h-[42px] w-full px-4 py-2.5 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98]"
          >
            <Radio className="w-3.5 h-3.5" />
            <span>{critMission ? 'Open Decision Centre' : 'Plan New Mission'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </Card>
      </motion.div>
    </div>
  );
}
