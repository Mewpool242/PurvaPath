import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Loader2, SkipForward, AlertCircle } from 'lucide-react';
import { apiFetch } from '../utils/api';
import { BrandMark, StatusPill } from './ui/Primitives';

const CHECK_TIMEOUT_MS = 2000;
const MAX_STARTUP_MS = 2600;

const INITIAL_CHECKS = [
  { id: 'data', label: 'Network & Settlement Data', detail: 'Loading 38 nodes and 59 corridors', status: 'pending' },
  { id: 'risk', label: 'Corridor Risk Engine', detail: 'Evaluating R(s,t) = V(d) × (1 + α·W)', status: 'pending' },
  { id: 'graph', label: 'Routing & Bypass Graph', detail: 'Verifying road & multimodal geometry cache', status: 'pending' },
  { id: 'sim', label: 'What-If Telemetry Engine', detail: 'Connecting simulator & weather provider', status: 'pending' },
  { id: 'ml', label: 'ML Disruption Predictor', detail: 'Loading GradientBoosting 6–12h classifier', status: 'pending' },
];

const SYNC_NODES = [
  { name: 'Gangtok', x: 132, y: 112 },
  { name: 'Guwahati', x: 256, y: 192 },
  { name: 'Shillong', x: 266, y: 238 },
  { name: 'Tezpur', x: 325, y: 162 },
  { name: 'Itanagar', x: 378, y: 136 },
  { name: 'Dibrugarh', x: 452, y: 98 },
  { name: 'Kohima', x: 404, y: 242 },
  { name: 'Imphal', x: 392, y: 296 },
  { name: 'Agartala', x: 238, y: 336 },
];

export default function StartupScreen({ onComplete, onDataReady }) {
  const [checks, setChecks] = useState(INITIAL_CHECKS);
  const [progress, setProgress] = useState(12);
  const [errorMsg, setErrorMsg] = useState(null);

  const onCompleteRef = useRef(onComplete);
  const onDataReadyRef = useRef(onDataReady);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);
  useEffect(() => {
    onDataReadyRef.current = onDataReady;
  }, [onDataReady]);

  useEffect(() => {
    let cancelled = false;
    let completed = false;
    const startMs = performance.now();

    const mark = (id, status, detail) => {
      if (cancelled) return;
      setChecks((prev) => prev.map((c) => (c.id === id ? { ...c, status, detail: detail || c.detail } : c)));
    };

    const finish = (delayMs = 0) => {
      if (cancelled || completed) return;
      completed = true;
      if (delayMs <= 0) {
        onCompleteRef.current?.();
      } else {
        setTimeout(() => {
          if (!cancelled) onCompleteRef.current?.();
        }, delayMs);
      }
    };

    // Hard cap so startup always finishes in under 3s even on slow/stalled endpoints
    const hardCapTimer = setTimeout(() => {
      if (cancelled || completed) return;
      setChecks((prev) =>
        prev.map((c) =>
          c.status === 'done' || c.status === 'fallback'
            ? c
            : { ...c, status: 'fallback', detail: 'Timed out — using fallback data' }
        )
      );
      setProgress(100);
      setErrorMsg((prev) => prev || 'Startup check timed out; using fallback data.');
      finish(250);
    }, MAX_STARTUP_MS);

    async function fetchWithTimeout(url) {
      return apiFetch(url, { timeoutMs: CHECK_TIMEOUT_MS });
    }

    async function runRealStartupChecks() {
      const errors = [];

      mark('data', 'checking');
      let health = null;
      try {
        health = await fetchWithTimeout('/api/health');
        if (cancelled) return;
        mark(
          'data',
          health.checks?.data_loaded ? 'done' : 'fallback',
          health.checks?.data_loaded
            ? `${health.nodes} towns · ${health.edges} corridors · ${health.bridges} bridges`
            : 'Health check incomplete — using fallback data'
        );
      } catch (err) {
        if (cancelled) return;
        errors.push(`Health: ${err.message}`);
        mark('data', 'fallback', 'Health check timed out — using fallback data');
      }
      setProgress(32);

      mark('risk', 'checking');
      mark('graph', 'checking');
      const [netRes, stateRes] = await Promise.allSettled([
        fetchWithTimeout('/api/network'),
        fetchWithTimeout('/api/state'),
      ]);
      if (cancelled) return;

      const networkData = netRes.status === 'fulfilled' ? netRes.value : null;
      const stateData = stateRes.status === 'fulfilled' ? stateRes.value : null;

      if (netRes.status === 'rejected') errors.push(`Network: ${netRes.reason?.message || 'failed'}`);
      if (stateRes.status === 'rejected') errors.push(`State: ${stateRes.reason?.message || 'failed'}`);

      if (stateData) {
        const segCount = Object.keys(stateData.segments || {}).length;
        mark(
          'risk',
          'done',
          `${segCount} segments scored (${stateData.weather_meta?.is_simulated ? 'Simulated' : 'Live'} weather)`
        );
      } else {
        mark('risk', 'fallback', 'Risk engine unavailable — using fallback data');
      }
      setProgress(58);

      if (networkData) {
        const geomCount = Object.keys(networkData.geometries || {}).length;
        mark('graph', 'done', `${geomCount} corridor geometries & ${networkData.suppliers?.length || 0} depots ready`);
      } else {
        mark('graph', 'fallback', 'Routing graph unavailable — using fallback data');
      }
      setProgress(78);

      mark('sim', 'checking');
      if (stateData) {
        mark(
          'sim',
          'done',
          `Tick #${stateData.settings?.tick_count ?? 0} · ${stateData.vehicles?.length || 0} active vehicle(s)`
        );
      } else {
        mark('sim', 'fallback', 'Simulator telemetry unavailable — using fallback data');
      }
      setProgress(90);

      mark('ml', 'checking');
      if (stateData?.ml_predictions) {
        const mlEval = stateData.ml_predictions?.meta?.evaluation || {};
        mark(
          'ml',
          'done',
          `Model ready · F1 ${mlEval.ml_f1 ?? '-'} · AUC ${mlEval.ml_roc_auc ?? '-'}`
        );
      } else {
        mark('ml', 'fallback', 'ML predictor unavailable — using fallback data');
      }
      setProgress(100);

      if (errors.length > 0) {
        setErrorMsg(errors.join(' | '));
      }

      if (networkData || stateData) {
        onDataReadyRef.current?.({ network: networkData, snapshot: stateData });
      }

      clearTimeout(hardCapTimer);
      const elapsed = performance.now() - startMs;
      const holdMs = Math.max(150, Math.min(600, 1100 - elapsed));
      finish(holdMs);
    }

    runRealStartupChecks();
    return () => {
      cancelled = true;
      clearTimeout(hardCapTimer);
    };
  }, []);

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#F4F6FA] via-[#EEF2F7] to-[#E8EFF7] flex items-center justify-center p-6">
      <div className="max-w-5xl w-full surface-card p-6 sm:p-10 grid lg:grid-cols-12 gap-8 items-center">
        {/* Left Checklist */}
        <div className="lg:col-span-7 space-y-6">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <BrandMark size={40} />
              <div>
                <div className="section-label text-[10px] text-accent">System Readiness Check</div>
                <h1 className="text-xl font-extrabold text-ink">PurvaPath Operations Grid</h1>
              </div>
            </div>
            <button
              type="button"
              onClick={onComplete}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-border bg-secondary/70 hover:bg-secondary text-xs font-semibold text-ink inline-flex items-center gap-1.5 transition-colors"
            >
              <span>Skip</span>
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-2.5" role="list" aria-label="Real startup diagnostics">
            {checks.map((item) => {
              const isDone = item.status === 'done';
              const isChecking = item.status === 'checking';
              const isFallback = item.status === 'fallback';
              const isErr = item.status === 'error';
              return (
                <div
                  key={item.id}
                  role="listitem"
                  className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                    isDone
                      ? 'bg-risk-safe-bg/45 border-emerald-200'
                      : isFallback
                      ? 'bg-amber-50/70 border-amber-200'
                      : isChecking
                      ? 'bg-accent-soft/60 border-teal-200'
                      : 'bg-secondary/50 border-border'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {isDone ? (
                      <CheckCircle2 className="w-4 h-4 text-risk-safe shrink-0" />
                    ) : isErr || isFallback ? (
                      <AlertCircle className={`w-4 h-4 shrink-0 ${isErr ? 'text-risk-high' : 'text-amber-600'}`} />
                    ) : isChecking ? (
                      <Loader2 className="w-4 h-4 text-accent animate-spin shrink-0" />
                    ) : (
                      <span className="w-4 h-4 rounded-full border-2 border-border-strong shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-ink truncate">{item.label}</div>
                      <div className="text-[11px] text-ink-secondary truncate">{item.detail}</div>
                    </div>
                  </div>
                  <StatusPill variant={isDone ? 'safe' : isFallback ? 'warn' : isChecking ? 'accent' : 'pending'}>
                    {isDone ? 'Ready' : isFallback ? 'Fallback' : isChecking ? 'Verifying' : 'Queued'}
                  </StatusPill>
                </div>
              );
            })}
          </div>

          {errorMsg && (
            <div className="rounded-xl bg-risk-high-bg border border-red-200 px-4 py-3 text-xs font-medium text-risk-high flex items-center justify-between gap-3">
              <span>Startup check failed: {errorMsg}</span>
              <button
                type="button"
                onClick={onComplete}
                className="px-3 py-1.5 rounded-lg bg-risk-high text-white font-semibold"
              >
                Continue Anyway
              </button>
            </div>
          )}

          {/* Progress bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="section-label text-[10px]">Live Subsystem Sync</span>
              <span className="font-mono font-bold text-ink tabular-nums">{progress}%</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-secondary overflow-hidden border border-border">
              <motion.div
                className="h-full rounded-full bg-accent"
                initial={{ width: '10%' }}
                animate={{ width: `${progress}%` }}
                transition={{ duration: 0.25, ease: 'easeOut' }}
              />
            </div>
          </div>
        </div>

        {/* Right Regional Node Sync Map */}
        <div className="lg:col-span-5 rounded-2xl bg-secondary/60 border border-border p-5">
          <div className="section-label text-[10px] mb-2">Regional Node Sync</div>
          <svg viewBox="85 50 410 340" className="w-full h-auto" aria-label="NER Regional Nodes">
            <path
              d="M115,180 L110,120 L145,95 L168,125 L200,152 L285,138 L345,102 L425,65 L495,88 L475,148 L430,185 L435,235 L420,295 L380,335 L335,382 L292,380 L282,325 L235,365 L212,332 L248,282 L195,248 L155,222 L105,205 Z"
              fill="#FFFFFF"
              stroke="#0E7C86"
              strokeOpacity="0.45"
              strokeWidth="1.8"
            />
            {SYNC_NODES.map((n, idx) => {
              const synced = progress >= 30 + idx * 7;
              return (
                <g key={n.name}>
                  <circle
                    cx={n.x}
                    cy={n.y}
                    r={synced ? 5.5 : 4}
                    fill={synced ? '#15803D' : '#94A3B8'}
                    stroke="#FFFFFF"
                    strokeWidth="2"
                  />
                  <text
                    x={n.x + 8}
                    y={n.y + 3}
                    fontSize="10"
                    fontWeight="600"
                    fill="#0F172A"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    {n.name}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
}
