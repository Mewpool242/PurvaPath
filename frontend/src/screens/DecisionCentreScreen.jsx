import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Check,
  Clock,
  FileCheck2,
  ShieldAlert,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import {
  AnimatedNumber,
  Card,
  ComparisonBar,
  EmptyState,
  Skeleton,
  StatusPill,
} from '../components/ui/Primitives';
import { apiFetch } from '../utils/api';

export default function DecisionCentreScreen({
  snapshot,
  selectedMissionId,
  onSelectMissionId,
  user,
  onToast,
  onNavigate,
  onOpenAuth,
  reduceMotion,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [actingStepId, setActingStepId] = useState(null);

  const isAdmin = user?.role === 'admin';
  const missions = snapshot?.missions || [];

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const url = selectedMissionId
          ? `/api/decisions?mission_id=${encodeURIComponent(selectedMissionId)}`
          : '/api/decisions';
        const res = await apiFetch(url);
        if (!cancelled) {
          setData(res.active_decision);
          if (!selectedMissionId && res.active_decision?.mission?.id) {
            onSelectMissionId?.(res.active_decision.mission.id);
          }
        }
      } catch (err) {
        if (!cancelled) onToast?.(err.message, 'critical');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [selectedMissionId, snapshot?.settings?.tick_count, snapshot?.active_events?.length, snapshot?.vehicles?.length]);

  const handleStepAction = async (step, decision) => {
    if (!data?.mission?.id) return;
    setActingStepId(step.id);
    try {
      const res = await apiFetch(
        `/api/decisions/${encodeURIComponent(data.mission.id)}/steps/${encodeURIComponent(step.id)}`,
        {
          method: 'POST',
          body: JSON.stringify({ decision }),
        }
      );
      setData(res.decision_view);
      if (decision === 'approved' && step.step_type === 'reroute' && res.reroute_applied) {
        onToast?.(
          `Reroute approved for ${data.mission.id} — vehicle route updated on map!`,
          'success'
        );
      } else {
        onToast?.(
          `Step "${step.title}" ${decision} and recorded in audit log.`,
          decision === 'approved' ? 'success' : 'warning'
        );
      }
    } catch (err) {
      onToast?.(err.message, 'critical');
    } finally {
      setActingStepId(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Skeleton className="lg:col-span-8 h-[480px]" />
          <Skeleton className="lg:col-span-4 h-[480px]" />
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <EmptyState
        icon={ShieldCheck}
        title="No active missions to review"
        description="Dispatch a logistics mission first to generate an AI-assisted resilience plan."
        action={
          <button
            type="button"
            onClick={() => onNavigate('planner')}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-accent text-white text-xs font-bold"
          >
            Go to Mission Planner
          </button>
        }
      />
    );
  }

  const m = data.mission;
  const sup = data.recommended_supplier;

  return (
    <div className="space-y-5">
      {/* Mission Selector Pills */}
      {missions.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <span className="section-label text-[10px] shrink-0">Active Missions:</span>
          {missions.map((item) => {
            const active = item.id === m.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectMissionId?.(item.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap transition-all ${
                  active
                    ? 'bg-accent text-white border-accent shadow-sm'
                    : 'bg-surface text-ink-secondary border-border hover:border-border-strong hover:text-ink'
                }`}
              >
                {item.id} · {item.source_node} → {item.destination_node}
              </button>
            );
          })}
        </div>
      )}

      {/* Decision Header Banner */}
      <Card
        className={`flex flex-wrap items-center justify-between gap-4 ${
          data.action_required ? 'border-red-300/80 ring-1 ring-red-200' : ''
        }`}
      >
        <div className="flex items-center gap-4 min-w-0">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
              data.action_required
                ? 'bg-risk-high-bg text-risk-high'
                : 'bg-accent-soft text-accent'
            }`}
          >
            <Truck className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="section-label text-accent">MISSION {m.id}</span>
              <StatusPill
                variant={
                  m.priority === 'critical' ? 'high' : m.priority === 'high' ? 'warn' : 'accent'
                }
              >
                {m.priority.toUpperCase()}
              </StatusPill>
              {data.action_required && (
                <StatusPill variant="high" pulse>
                  Action Required
                </StatusPill>
              )}
            </div>
            <h1 className="text-xl font-extrabold text-ink truncate mt-1">{m.title}</h1>
            <div className="text-xs font-medium text-ink-secondary">
              {m.source_label} → {m.destination_label} · Vehicle{' '}
              <span className="font-mono font-bold text-ink">{m.vehicle_id}</span> ({m.vehicle_status})
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('command')}
          className="min-h-[42px] px-4 py-2 rounded-xl border border-border bg-secondary/75 hover:bg-secondary text-xs font-bold text-ink inline-flex items-center gap-2"
        >
          <span>View Live Fleet on Map</span>
          <ArrowRight className="w-3.5 h-3.5 text-accent" />
        </button>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: 4-Step Resilience Plan */}
        <div className="lg:col-span-8 space-y-3.5">
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="section-label">Recommended Resilience Plan</span>
            <span className="text-xs text-ink-secondary">
              Engine-derived mitigation steps · Click Approve to execute
            </span>
          </div>

          {data.steps.map((step, idx) => {
            const isApproved = step.status === 'approved';
            const isRejected = step.status === 'rejected';
            const isActing = actingStepId === step.id;

            return (
              <motion.div
                key={step.id}
                initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, delay: idx * 0.05 }}
              >
                <Card
                  className={`p-5 transition-all ${
                    isApproved
                      ? 'border-emerald-300 bg-emerald-50/35'
                      : isRejected
                      ? 'border-border bg-secondary/40 opacity-85'
                      : idx === 0 && data.action_required
                      ? 'border-accent/50 ring-1 ring-accent/15'
                      : ''
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="flex items-start gap-4 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl font-mono text-sm font-extrabold flex items-center justify-center shrink-0 ${
                          isApproved
                            ? 'bg-risk-safe text-white'
                            : isRejected
                            ? 'bg-tertiary text-ink-secondary'
                            : 'bg-accent-soft text-accent border border-accent/25'
                        }`}
                      >
                        {String(step.step_order).padStart(2, '0')}
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <h2 className="text-base font-bold text-ink">{step.title}</h2>
                          <StatusPill
                            variant={
                              isApproved ? 'approved' : isRejected ? 'rejected' : 'pending'
                            }
                          >
                            {step.status.toUpperCase()}
                          </StatusPill>
                        </div>
                        <p className="text-xs text-ink-secondary leading-relaxed">{step.detail}</p>
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-secondary/80 border border-border text-[11px] font-semibold text-accent">
                          <span>Impact: {step.expected_impact}</span>
                        </div>
                        {step.decided_by && (
                          <div className="text-[11px] text-ink-muted font-mono">
                            {step.status.toUpperCase()} by {step.decided_by} · {step.decided_at}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={!isAdmin || isActing || isApproved}
                        onClick={() => handleStepAction(step, 'approved')}
                        title={
                          !isAdmin
                            ? 'Only Admin / Dispatcher can approve'
                            : isApproved
                            ? 'Already approved'
                            : 'Approve and execute step'
                        }
                        className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all ${
                          isApproved
                            ? 'bg-risk-safe-bg text-risk-safe border border-emerald-300 cursor-default'
                            : 'bg-accent hover:bg-accent-hover disabled:opacity-45 text-white shadow-sm'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{isActing ? 'Applying…' : isApproved ? 'Approved' : 'Approve'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={!isAdmin || isActing || isRejected}
                        onClick={() => handleStepAction(step, 'rejected')}
                        title={!isAdmin ? 'Only Admin / Dispatcher can reject' : 'Reject recommendation'}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl border border-border bg-secondary/75 hover:bg-risk-high-bg hover:text-risk-high hover:border-red-300 disabled:opacity-45 text-xs font-semibold text-ink-secondary inline-flex items-center gap-1.5 transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{isRejected ? 'Rejected' : 'Reject'}</span>
                      </button>
                    </div>
                  </div>
                </Card>
              </motion.div>
            );
          })}
        </div>

        {/* Right Summary Column */}
        <div className="lg:col-span-4 space-y-4">
          {/* Risk Before -> After */}
          <Card className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="section-label">Risk Reduction</span>
              <ShieldAlert className="w-4 h-4 text-risk-warn" />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="text-3xl font-extrabold text-risk-high tabular-nums">
                <AnimatedNumber value={data.risk_before_pct} suffix="%" />
              </div>
              <ArrowRight className="w-5 h-5 text-ink-muted" />
              <div className="text-3xl font-extrabold text-risk-safe tabular-nums">
                <AnimatedNumber value={data.risk_after_pct} suffix="%" />
              </div>
            </div>

            <ComparisonBar
              beforePct={data.risk_before_pct}
              afterPct={data.risk_after_pct}
              labelBefore="Current Corridor Exposure"
              labelAfter="Recommended Alternate Route"
            />

            <p className="text-[11px] text-ink-secondary leading-relaxed border-t border-border pt-2.5">
              {data.risk_formula}
            </p>
          </Card>

          {/* Recommended Backup Supplier */}
          <Card className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="section-label">Recommended Supplier</span>
              <StatusPill variant="simulated">SIMULATED</StatusPill>
            </div>

            {sup ? (
              <>
                <div>
                  <h3 className="text-base font-extrabold text-ink">{sup.name}</h3>
                  <div className="text-xs text-ink-secondary">
                    {sup.city}, {sup.state} · {sup.category}
                  </div>
                </div>

                <div className="divide-y divide-border text-xs tabular-nums">
                  <div className="py-2 flex justify-between">
                    <span className="text-ink-secondary">Available Stock</span>
                    <strong className="text-ink">{sup.stock_units} units</strong>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-ink-secondary">Route ETA</span>
                    <strong className="text-ink">{sup.eta_hours}h ({sup.distance_km} km)</strong>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-ink-secondary">Live Route Risk</span>
                    <strong className={sup.route_risk_pct >= 65 ? 'text-risk-high' : 'text-ink'}>
                      {sup.route_risk_pct}%
                    </strong>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-ink-secondary">Historical Reliability</span>
                    <strong className="text-risk-safe">{sup.reliability_pct}%</strong>
                  </div>
                  <div className="py-2 flex justify-between items-center">
                    <span className="text-ink-secondary font-semibold">Composite AI Score</span>
                    <span className="px-2.5 py-0.5 rounded-lg bg-accent-soft text-accent font-extrabold text-sm">
                      {sup.ai_score}/100
                    </span>
                  </div>
                </div>

                <div className="rounded-xl bg-secondary/65 border border-border p-2.5 text-[11px] text-ink-secondary font-mono leading-relaxed">
                  {data.supplier_formula}
                </div>
              </>
            ) : (
              <p className="text-xs text-ink-secondary">No backup supplier reachable on current links.</p>
            )}
          </Card>

          {/* Policy & Audit Log */}
          <Card className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="section-label">Authorisation Policy</span>
              <FileCheck2 className="w-4 h-4 text-accent" />
            </div>
            <div className="rounded-xl border border-amber-200 bg-risk-warn-bg/55 p-3 space-y-1.5">
              <div className="text-xs font-extrabold text-ink">{data.policy?.headline}</div>
              <p className="text-[11px] text-ink-secondary leading-relaxed">
                {data.policy?.description}
              </p>
              {!isAdmin && (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="mt-1 min-h-[34px] px-3 py-1 rounded-lg bg-surface border border-border text-[11px] font-bold text-accent hover:bg-secondary"
                >
                  Switch to Admin / Dispatcher →
                </button>
              )}
            </div>

            <div className="space-y-2 pt-1">
              <div className="section-label text-[10px]">Decision Audit Log (Who · When · What)</div>
              {(!data.audit_log || data.audit_log.length === 0) ? (
                <div className="text-xs text-ink-muted py-2 flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5" />
                  <span>No decisions recorded yet for {m.id}.</span>
                </div>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                  {data.audit_log.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-border bg-secondary/45 p-2.5 text-[11px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-ink">
                          {entry.actor_username} ({entry.actor_role})
                        </span>
                        <StatusPill variant={entry.action === 'approved' ? 'approved' : 'rejected'}>
                          {entry.action.toUpperCase()}
                        </StatusPill>
                      </div>
                      <p className="text-ink-secondary">{entry.summary}</p>
                      <div className="font-mono text-[10px] text-ink-muted">{entry.created_at}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
