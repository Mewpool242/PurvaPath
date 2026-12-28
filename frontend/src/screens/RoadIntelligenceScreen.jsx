import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Brain, RefreshCw, Sparkles } from 'lucide-react';
import {
  AnimatedNumber,
  Card,
  FactorBar,
  StatusPill,
} from '../components/ui/Primitives';
import { apiFetch, getRiskMeta, shortName } from '../utils/api';

// Curated schematic coordinates on 860x540 canvas to prevent label collisions
const NODE_LAYOUT_OVERRIDES = {
  malda_entry: [66, 395, 'right'],
  siliguri: [108, 226, 'left'],
  gangtok: [142, 134, 'right'],
  mangan: [118, 78, 'right'],
  namchi: [94, 168, 'left'],
  alipurduar: [216, 224, 'top'],
  dhubri: [232, 294, 'bottom'],
  bongaigaon: [302, 236, 'top'],
  goalpara: [308, 286, 'bottom'],
  guwahati: [406, 250, 'top'],
  nongpoh: [408, 306, 'right'],
  shillong: [414, 348, 'right'],
  tura: [274, 344, 'bottom'],
  jowai: [466, 362, 'right'],
  tezpur: [496, 178, 'top'],
  nagaon: [492, 236, 'bottom'],
  bhalukpong: [484, 128, 'left'],
  tawang: [414, 72, 'right'],
  itanagar: [586, 126, 'right'],
  jorhat: [614, 182, 'top'],
  dibrugarh: [718, 104, 'left'],
  tinsukia: [778, 92, 'right'],
  pasighat: [748, 48, 'right'],
  lumding: [544, 272, 'left'],
  haflong: [542, 324, 'right'],
  silchar: [524, 392, 'bottom'],
  karimganj: [458, 412, 'left'],
  dharmanagar: [422, 452, 'right'],
  agartala: [338, 488, 'left'],
  aizawl: [518, 466, 'right'],
  lunglei: [518, 514, 'right'],
  dimapur: [612, 260, 'top'],
  kohima: [666, 284, 'bottom'],
  phek: [724, 286, 'right'],
  jiribam: [586, 392, 'bottom'],
  noney: [634, 382, 'top'],
  imphal: [692, 386, 'right'],
  churachandpur: [668, 444, 'right'],
};

const QUICK_CORRIDOR_IDS = [
  'e_lumding_haflong',
  'e_haflong_silchar',
  'e_jiribam_noney',
  'e_noney_imphal',
  'e_gangtok_mangan',
  'e_guwahati_nongpoh',
];

export default function RoadIntelligenceScreen({
  network,
  snapshot,
  selectedEdgeId,
  onSelectEdge,
  user,
  onToast,
  reduceMotion,
}) {
  const [retraining, setRetraining] = useState(false);

  const roadEdges = useMemo(
    () =>
      Object.values(snapshot?.segments || {})
        .filter((s) => s.mode === 'road' && s.operational_status !== 'proposed')
        .sort((a, b) => b.risk_score - a.risk_score),
    [snapshot]
  );

  const activeEdgeId =
    selectedEdgeId && snapshot?.segments?.[selectedEdgeId]
      ? selectedEdgeId
      : roadEdges[0]?.edge_id || 'e_lumding_haflong';

  const activeSeg = snapshot?.segments?.[activeEdgeId] || roadEdges[0];
  const mlData = snapshot?.ml_predictions || {};
  const mlPred = mlData.by_edge?.[activeEdgeId];
  const mlMeta = mlData.meta || {};
  const mlEval = mlMeta.evaluation || {};

  const probPct = mlPred
    ? Math.round(mlPred.ml_disruption_prob * 100)
    : activeSeg
    ? Math.min(95, Math.round((activeSeg.risk_score / 1.5) * 100))
    : 25;
  const confPct = mlPred ? Math.round(mlPred.ml_confidence * 100) : 86;
  const riskMeta = getRiskMeta(
    probPct >= 65 ? 'high' : probPct >= 40 ? 'medium' : 'low',
    activeSeg?.is_blocked
  );

  // Build 5 honest factor bars directly from risk_engine + ML feature contributions
  const factorBars = useMemo(() => {
    if (!activeSeg) return [];
    const contribs = Object.fromEntries(
      (mlPred?.top_contributions || []).map((c) => [c.feature, c.contribution])
    );
    const fmtDelta = (key) => {
      const val = contribs[key];
      if (val === undefined) return null;
      return `${val >= 0 ? '+' : ''}${val.toFixed(3)}`;
    };

    const rainPct = Math.min(100, Math.round((activeSeg.w_rain / 2.0) * 100));
    const slopePct = Math.min(100, Math.round(((activeSeg.terrain_difficulty - 0.8) / 1.2) * 100));
    const histPrior = Math.min(100, Math.round(activeSeg.v_score * 100));
    const riverPct = Math.min(100, Math.round(activeSeg.river_proximity * 100));
    const condDeficitPct = Math.min(100, Math.round(Math.max(8, 100 - activeSeg.condition_rating)));

    return [
      {
        label: 'Rainfall Intensity W(s,t)',
        pct: rainPct,
        valueText: `${activeSeg.rainfall_mm} mm`,
        deltaText: fmtDelta('rainfall_intensity'),
        tone: rainPct > 55 ? 'high' : rainPct > 28 ? 'warn' : 'safe',
      },
      {
        label: 'Slope & Terrain Difficulty',
        pct: slopePct,
        valueText: `${activeSeg.terrain_difficulty}×`,
        deltaText: fmtDelta('slope_terrain'),
        tone: slopePct > 60 ? 'high' : slopePct > 35 ? 'warn' : 'safe',
      },
      {
        label: 'District Vulnerability V(d)',
        pct: histPrior,
        valueText: `${activeSeg.v_score}`,
        deltaText: fmtDelta('district_vulnerability'),
        tone: histPrior > 65 ? 'high' : histPrior > 42 ? 'warn' : 'safe',
      },
      {
        label: 'River / Floodplain Proximity',
        pct: riverPct,
        valueText: `${riverPct}%`,
        deltaText: fmtDelta('river_proximity'),
        tone: riverPct > 65 ? 'warn' : 'accent',
      },
      {
        label: 'Road & Bridge Condition',
        pct: activeSeg.condition_rating,
        valueText: `${activeSeg.condition_rating}/100`,
        deltaText: fmtDelta('road_bridge_condition'),
        tone: activeSeg.condition_rating < 60 ? 'high' : activeSeg.condition_rating < 78 ? 'warn' : 'safe',
      },
    ];
  }, [activeSeg, mlPred]);

  const plainExplanation = useMemo(() => {
    if (!activeSeg) return '';
    if (activeSeg.reasons && activeSeg.reasons.length > 0) {
      return `${activeSeg.reasons[0]}. Vulnerability V(d)=${activeSeg.v_score} combined with ${activeSeg.rainfall_mm}mm rainfall (W=${activeSeg.w_rain}) yields live risk R=${activeSeg.risk_score}.`;
    }
    return `Base corridor score R=${activeSeg.r_base} from district vulnerability V(d)=${activeSeg.v_score}, rainfall factor W=${activeSeg.w_rain}, and ${activeSeg.terrain_difficulty}× terrain gradient across ${activeSeg.district_name}.`;
  }, [activeSeg]);

  const handleRetrain = async () => {
    setRetraining(true);
    try {
      const res = await apiFetch('/api/admin/ml/retrain', {
        method: 'POST',
        body: JSON.stringify({ seed: snapshot?.settings?.seed || 42 }),
      });
      onToast?.(`ML predictor retrained: ${res.ml_meta.evaluation.comparison_summary}`, 'success');
    } catch (err) {
      onToast?.(err.message, 'critical');
    } finally {
      setRetraining(false);
    }
  };

  // Schematic positioning helper
  const nodePos = useMemo(() => {
    const pos = {};
    (network?.nodes || []).forEach((n) => {
      if (NODE_LAYOUT_OVERRIDES[n.id]) {
        const [x, y, dir] = NODE_LAYOUT_OVERRIDES[n.id];
        pos[n.id] = { x, y, dir };
      } else {
        const x = 60 + ((n.lon - 87.9) / (95.6 - 87.9)) * 740;
        const y = 500 - ((n.lat - 22.6) / (28.3 - 22.6)) * 440;
        pos[n.id] = { x, y, dir: 'right' };
      }
    });
    return pos;
  }, [network]);

  const hospitalsByNode = useMemo(() => {
    const map = {};
    (network?.hospitals || []).forEach((h) => {
      map[h.node_id] = h;
    });
    return map;
  }, [network]);

  const suppliersByNode = useMemo(() => {
    const map = {};
    (network?.suppliers || []).forEach((s) => {
      map[s.node_id] = s;
    });
    return map;
  }, [network]);

  const quickChips = useMemo(() => {
    const set = new Set(QUICK_CORRIDOR_IDS);
    roadEdges.slice(0, 3).forEach((s) => set.add(s.edge_id));
    return [...set].filter((id) => snapshot?.segments?.[id]).slice(0, 6);
  }, [roadEdges, snapshot]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Light Schematic Network Topology */}
      <Card className="lg:col-span-7 xl:col-span-8 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="section-label text-[10px]">Schematic Corridor Mesh</div>
            <h2 className="text-base font-bold text-ink">
              Suppliers, Warehouses, Hospitals &amp; Corridors
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-risk-safe-bg text-risk-safe">
              <span className="w-2.5 h-0.5 bg-risk-safe" /> Safe
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-risk-warn-bg text-risk-warn">
              <span className="w-2.5 h-0.5 bg-risk-warn" /> Warn
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-risk-high-bg text-risk-high">
              <span className="w-2.5 h-0.5 bg-risk-high" /> High / Blocked
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-accent-soft text-accent">
              ■ Depot
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-red-50 text-risk-high">
              + Hospital
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-[#F8FAFC] overflow-hidden">
          <svg
            viewBox="0 0 860 540"
            className="w-full h-auto min-h-[380px]"
            role="img"
            aria-label="Schematic network topology of NER suppliers, hubs, hospitals and corridors"
          >
            {/* Faint grid */}
            <defs>
              <pattern id="schemGrid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#E2E8F0" strokeWidth="0.7" />
              </pattern>
            </defs>
            <rect width="860" height="540" fill="url(#schemGrid)" />

            {/* Edges */}
            {Object.values(snapshot?.segments || {}).map((seg) => {
              const p1 = nodePos[seg.u];
              const p2 = nodePos[seg.v];
              if (!p1 || !p2) return null;
              const isRoad = seg.mode === 'road';
              const rm = getRiskMeta(seg.risk_tier, seg.is_blocked);
              const isSel = seg.edge_id === activeEdgeId;
              const stroke = isRoad ? rm.color : seg.mode === 'rail' ? '#6D28D9' : '#0369A1';
              const mx = (p1.x + p2.x) / 2;
              const my = (p1.y + p2.y) / 2;

              return (
                <g
                  key={seg.edge_id}
                  onClick={() => onSelectEdge(seg.edge_id)}
                  className="cursor-pointer"
                >
                  {isSel && (
                    <line
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke="#0E7C86"
                      strokeOpacity="0.24"
                      strokeWidth="12"
                      strokeLinecap="round"
                    />
                  )}
                  <line
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke="#FFFFFF"
                    strokeWidth={isSel ? 7 : 5}
                    strokeLinecap="round"
                  />
                  <line
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke={stroke}
                    strokeWidth={isSel ? 4.2 : isRoad ? 2.6 : 1.8}
                    strokeDasharray={seg.is_blocked ? '5,5' : isRoad ? undefined : '4,5'}
                    opacity={seg.operational_status === 'proposed' ? 0.35 : isSel ? 1 : 0.84}
                    strokeLinecap="round"
                  />
                  {seg.is_bridge && (
                    <rect
                      x={mx - 5}
                      y={my - 5}
                      width="10"
                      height="10"
                      rx="2.5"
                      fill={seg.condition_rating < 60 ? '#FEE2E2' : '#FEF3C7'}
                      stroke={seg.condition_rating < 60 ? '#B91C1C' : '#B45309'}
                      strokeWidth="1.5"
                    />
                  )}
                  {seg.is_blocked && (
                    <g>
                      <circle cx={mx} cy={my} r="8" fill="#B91C1C" stroke="#FFFFFF" strokeWidth="1.5" />
                      <text
                        x={mx}
                        y={my + 3.5}
                        fill="#FFFFFF"
                        fontSize="10"
                        fontWeight="800"
                        textAnchor="middle"
                      >
                        ✕
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Nodes, Suppliers, Hospitals & Collision-free Labels */}
            {(network?.nodes || []).map((n) => {
              const p = nodePos[n.id];
              if (!p) return null;
              const isHub = ['regional_hub', 'capital', 'corridor_hub', 'gateway'].includes(n.type);
              const hasSup = Boolean(suppliersByNode[n.id]);
              const hasHosp = Boolean(hospitalsByNode[n.id]);
              const conn = (snapshot?.connectivity?.settlements || []).find((s) => s.node_id === n.id);
              const isIso = conn && ['isolated', 'corridor_severed', 'road_cut_multimodal_only'].includes(conn.status);

              const dx = p.dir === 'left' ? -9 : p.dir === 'right' ? 9 : 0;
              const dy = p.dir === 'top' ? -10 : p.dir === 'bottom' ? 14 : 3;
              const anchor = p.dir === 'left' ? 'end' : p.dir === 'right' ? 'start' : 'middle';

              return (
                <g key={n.id}>
                  {hasSup && (
                    <rect
                      x={p.x - 10}
                      y={p.y - 10}
                      width="20"
                      height="20"
                      rx="6"
                      fill="#E6F4F5"
                      stroke="#0E7C86"
                      strokeWidth="1.4"
                    />
                  )}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isHub ? 6 : 4.2}
                    fill={isIso ? '#B91C1C' : isHub ? '#0E7C86' : '#15803D'}
                    stroke="#FFFFFF"
                    strokeWidth="2"
                  />
                  {hasHosp && (
                    <text
                      x={p.x + 6}
                      y={p.y - 6}
                      fill="#B91C1C"
                      fontSize="11"
                      fontWeight="900"
                    >
                      +
                    </text>
                  )}
                  <text
                    x={p.x + dx}
                    y={p.y + dy}
                    textAnchor={anchor}
                    fontSize={isHub ? '10.5' : '9.2'}
                    fontWeight={isHub ? '700' : '600'}
                    fill="#0F172A"
                    stroke="#F8FAFC"
                    strokeWidth="3"
                    paintOrder="stroke"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    {shortName(n.name)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </Card>

      {/* Right: Corridor Selector, Disruption Probability & Formula Breakdown */}
      <div className="lg:col-span-5 xl:col-span-4 space-y-4">
        <Card className="space-y-4">
          <div>
            <div className="section-label text-[10px] mb-2">Select Corridor</div>
            <div className="flex flex-wrap gap-1.5 mb-2.5">
              {quickChips.map((eid) => {
                const seg = snapshot.segments[eid];
                const active = eid === activeEdgeId;
                return (
                  <button
                    key={eid}
                    type="button"
                    onClick={() => onSelectEdge(eid)}
                    className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-all ${
                      active
                        ? 'bg-accent text-white border-accent shadow-sm'
                        : 'bg-secondary/75 text-ink-secondary border-border hover:bg-secondary hover:text-ink'
                    }`}
                  >
                    {shortName(seg.road_name).split('–').slice(0, 2).join('–')}
                  </button>
                );
              })}
            </div>
            <select
              aria-label="Choose any corridor"
              value={activeEdgeId}
              onChange={(e) => onSelectEdge(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-border bg-secondary/60 text-xs font-semibold text-ink"
            >
              {roadEdges.map((s) => (
                <option key={s.edge_id} value={s.edge_id}>
                  {shortName(s.road_name)} · R={s.risk_score} ({s.district_name})
                </option>
              ))}
            </select>
          </div>

          {activeSeg && (
            <>
              <div className="rounded-2xl border border-border bg-secondary/45 p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="section-label text-[10px]">6–12h Disruption Forecast</div>
                    <div className="text-sm font-bold text-ink mt-0.5">
                      {shortName(activeSeg.road_name)}
                    </div>
                  </div>
                  <StatusPill variant={riskMeta.tier === 'high' || riskMeta.tier === 'blocked' ? 'high' : riskMeta.tier === 'medium' ? 'warn' : 'safe'}>
                    {riskMeta.label}
                  </StatusPill>
                </div>

                <div className="flex items-end justify-between gap-4 pt-1">
                  <div
                    className={`text-5xl font-extrabold tracking-tight tabular-nums leading-none ${
                      riskMeta.tier === 'high' || riskMeta.tier === 'blocked'
                        ? 'text-risk-high'
                        : riskMeta.tier === 'medium'
                        ? 'text-risk-warn'
                        : 'text-risk-safe'
                    }`}
                  >
                    <AnimatedNumber value={probPct} suffix="%" />
                  </div>
                  <div className="text-right text-xs text-ink-secondary space-y-0.5 tabular-nums">
                    <div>
                      Window: <strong className="text-ink">6–12h</strong>
                    </div>
                    <div>
                      Confidence: <strong className="text-ink">{confPct}%</strong>
                    </div>
                    <div>
                      Rule R(s,t): <strong className="text-ink font-mono">{activeSeg.risk_score}</strong>
                    </div>
                  </div>
                </div>
              </div>

              {/* 5 Risk Factor Bars */}
              <div className="space-y-3">
                <div className="section-label text-[10px]">Risk Engine &amp; ML Feature Inputs</div>
                {factorBars.map((fb) => (
                  <FactorBar key={fb.label} {...fb} />
                ))}
              </div>

              {/* Formula Inputs + Plain Language Explanation */}
              <div className="rounded-xl border border-border bg-secondary/50 p-3.5 space-y-2">
                <div className="section-label text-[10px]">Formula &amp; Plain-Language Assessment</div>
                <div className="font-mono text-[11px] text-ink bg-surface border border-border rounded-lg px-2.5 py-1.5">
                  R = {activeSeg.v_score} × (1 + {activeSeg.alpha}×{activeSeg.w_rain}) + {activeSeg.hazard_delta} ={' '}
                  <strong>{activeSeg.risk_score}</strong>
                </div>
                <p className="text-xs text-ink-secondary leading-relaxed">{plainExplanation}</p>
              </div>
            </>
          )}
        </Card>

        {/* ML Evaluation & Retrain Card */}
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Brain className="w-4 h-4 text-accent" />
              <span className="section-label">ML Model vs Rule Baseline</span>
            </div>
            <StatusPill variant="simulated">Synthetic History</StatusPill>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center tabular-nums">
            <div className="rounded-xl bg-secondary/60 p-2.5 border border-border">
              <div className="text-[10px] text-ink-muted font-mono">ML F1</div>
              <div className="text-base font-extrabold text-ink">{mlEval.ml_f1 ?? '-'}</div>
            </div>
            <div className="rounded-xl bg-secondary/60 p-2.5 border border-border">
              <div className="text-[10px] text-ink-muted font-mono">ROC AUC</div>
              <div className="text-base font-extrabold text-ink">{mlEval.ml_roc_auc ?? '-'}</div>
            </div>
            <div className="rounded-xl bg-secondary/60 p-2.5 border border-border">
              <div className="text-[10px] text-ink-muted font-mono">Rule F1</div>
              <div className="text-base font-extrabold text-ink-secondary">{mlEval.rule_f1 ?? '-'}</div>
            </div>
          </div>
          <p className="text-[11px] text-ink-secondary leading-relaxed">
            {mlEval.comparison_summary} Trained on 2,400 simulated physics episodes.
          </p>
          <button
            type="button"
            onClick={handleRetrain}
            disabled={retraining || user?.role !== 'admin'}
            title={user?.role !== 'admin' ? 'Admin / Dispatcher role required to retrain model' : 'Retrain GradientBoosting classifier'}
            className="min-h-[40px] w-full px-3.5 py-2 rounded-xl border border-border bg-secondary/75 hover:bg-secondary disabled:opacity-50 text-xs font-semibold text-ink inline-flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${retraining ? 'animate-spin' : ''}`} />
            <span>{retraining ? 'Retraining Model…' : 'Retrain ML Model (Admin)'}</span>
          </button>
        </Card>
      </div>
    </div>
  );
}
