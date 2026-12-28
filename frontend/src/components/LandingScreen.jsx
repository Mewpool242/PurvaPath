import React from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  Compass,
  FileWarning,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { BrandMark, StatusPill } from './ui/Primitives';

const NER_CITIES = [
  { id: 'siliguri', label: 'Siliguri', x: 118, y: 170, hub: true },
  { id: 'gangtok', label: 'Gangtok', x: 138, y: 112 },
  { id: 'guwahati', label: 'Guwahati', x: 256, y: 192, hub: true },
  { id: 'shillong', label: 'Shillong', x: 266, y: 235 },
  { id: 'tezpur', label: 'Tezpur', x: 325, y: 162 },
  { id: 'itanagar', label: 'Itanagar', x: 378, y: 136 },
  { id: 'dibrugarh', label: 'Dibrugarh', x: 452, y: 98, hub: true },
  { id: 'dimapur', label: 'Dimapur', x: 375, y: 224 },
  { id: 'kohima', label: 'Kohima', x: 404, y: 242 },
  { id: 'silchar', label: 'Silchar', x: 318, y: 288, hub: true },
  { id: 'imphal', label: 'Imphal', x: 392, y: 296 },
  { id: 'agartala', label: 'Agartala', x: 238, y: 336 },
  { id: 'aizawl', label: 'Aizawl', x: 316, y: 356 },
];

const NER_LINKS = [
  ['siliguri', 'gangtok', 'safe'],
  ['siliguri', 'guwahati', 'safe'],
  ['guwahati', 'shillong', 'warn'],
  ['shillong', 'silchar', 'safe'],
  ['guwahati', 'tezpur', 'safe'],
  ['tezpur', 'itanagar', 'safe'],
  ['tezpur', 'dibrugarh', 'safe'],
  ['guwahati', 'dimapur', 'safe'],
  ['dimapur', 'kohima', 'safe'],
  ['kohima', 'imphal', 'warn'],
  ['silchar', 'imphal', 'safe'],
  ['silchar', 'agartala', 'safe'],
  ['silchar', 'aizawl', 'safe'],
];

const FEATURE_CHIPS = [
  {
    num: '01',
    title: 'Predictive Risk Engine',
    desc: 'Terrain, rainfall & ML forecasting',
    icon: Activity,
  },
  {
    num: '02',
    title: 'Live Corridor Telemetry',
    desc: 'Animated fleet & hazard canvas',
    icon: Compass,
  },
  {
    num: '03',
    title: 'Human-Approved Reroutes',
    desc: 'Audited resilience decisions',
    icon: ShieldCheck,
  },
  {
    num: '04',
    title: 'Offline Field Sync',
    desc: 'Geo-tagged PWD & citizen reports',
    icon: FileWarning,
  },
];

export default function LandingScreen({ onEnter, onStartDemo, reduceMotion }) {
  const cityById = Object.fromEntries(NER_CITIES.map((c) => [c.id, c]));

  return (
    <div className="relative min-h-screen overflow-hidden bg-gradient-to-br from-[#F8FAFC] via-[#EEF2F7] to-[#E5EDF5] flex flex-col justify-between">
      {/* Faint topographic contour background */}
      <svg
        className="pointer-events-none absolute inset-0 w-full h-full opacity-55"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <g fill="none" stroke="#CBD5E1" strokeWidth="1.2">
          <path d="M-80 210 C 240 120, 420 310, 740 220 C 1020 140, 1210 260, 1520 180" />
          <path d="M-80 290 C 260 190, 460 390, 770 295 C 1060 210, 1230 330, 1520 250" />
          <path d="M-80 370 C 280 270, 500 460, 810 370 C 1100 285, 1260 400, 1520 325" />
          <path d="M-80 510 C 220 440, 480 610, 790 520 C 1080 430, 1280 560, 1520 485" />
          <path d="M-80 630 C 260 550, 520 710, 840 620 C 1110 545, 1300 660, 1520 590" />
          <path d="M-80 750 C 300 675, 560 800, 890 725 C 1150 665, 1320 760, 1520 700" />
          <circle cx="1060" cy="430" r="190" strokeDasharray="4 6" />
          <circle cx="1060" cy="430" r="280" strokeDasharray="3 8" />
        </g>
      </svg>

      {/* Top Navigation Bar */}
      <header className="relative z-10 max-w-7xl w-full mx-auto px-6 pt-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <BrandMark size={38} />
          <div>
            <div className="text-base font-extrabold tracking-tight text-ink">PurvaPath</div>
            <div className="section-label text-[10px] text-ink-secondary">NER Corridor Intelligence</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <StatusPill variant="simulated">Academic Prototype · Simulated Data</StatusPill>
          <button
            type="button"
            onClick={onStartDemo}
            className="hidden sm:inline-flex min-h-[40px] px-4 py-2 rounded-xl border border-border bg-surface/85 hover:bg-surface text-xs font-semibold text-ink shadow-sm transition-all"
          >
            60s Guided Demo
          </button>
        </div>
      </header>

      {/* Hero Main Split */}
      <main className="relative z-10 max-w-7xl w-full mx-auto px-6 py-8 lg:py-10 grid lg:grid-cols-12 gap-8 items-center">
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
          className="lg:col-span-6 space-y-6"
        >
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface border border-border shadow-sm">
            <span className="w-2 h-2 rounded-full bg-risk-safe" />
            <span className="section-label text-[10px]">North-Eastern Region · India</span>
          </div>

          <div className="space-y-4">
            <h1 className="text-4xl sm:text-5xl lg:text-[54px] font-extrabold tracking-tight text-ink leading-[1.08]">
              Keep lifeline freight moving when hills{' '}
              <span className="text-accent">close a road.</span>
            </h1>
            <p className="text-base sm:text-lg text-ink-secondary leading-relaxed max-w-xl">
              Risk-aware routing, ML disruption forecasting, and human-approved resilience plans across 38 towns and 59 corridors of North-East India.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={onEnter}
              className="min-h-[48px] px-6 py-3.5 rounded-2xl bg-accent hover:bg-accent-hover text-white font-bold text-sm inline-flex items-center gap-2.5 shadow-[0_4px_14px_rgba(14,124,134,0.28)] transition-all active:scale-[0.98]"
            >
              <span>Open Operations Grid</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </motion.div>

        {/* Stylised Animated NER Outline SVG */}
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.45, ease: 'easeOut', delay: 0.08 }}
          className="lg:col-span-6 relative"
        >
          <div className="surface-card p-4 sm:p-6 bg-white/85 backdrop-blur-md relative overflow-hidden">
            <div className="flex items-center justify-between mb-2">
              <span className="section-label text-[10px]">Schematic Corridor Mesh</span>
              <StatusPill variant="live" pulse>
                Network Monitored
              </StatusPill>
            </div>

            <svg
              viewBox="60 40 460 360"
              className="w-full h-auto max-h-[370px]"
              role="img"
              aria-label="Stylised animated North-East India logistics network outline"
            >
              {/* Stylised NER geopolitical silhouette */}
              <path
                d="M115,180 L110,120 L145,95 L168,125 L200,152 L285,138 L345,102 L425,65 L495,88 L475,148 L430,185 L435,235 L420,295 L380,335 L335,382 L292,380 L282,325 L235,365 L212,332 L248,282 L195,248 L155,222 L105,205 Z"
                fill="#E6F4F5"
                fillOpacity="0.52"
                stroke="#0E7C86"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              {/* Soft inner contour */}
              <path
                d="M148,175 L252,188 L330,158 L442,108 L402,240 L318,292 L240,332 Z"
                fill="none"
                stroke="#0E7C86"
                strokeOpacity="0.16"
                strokeWidth="1"
              />

              {/* Animated route strokes */}
              {NER_LINKS.map(([u, v, status], idx) => {
                const a = cityById[u];
                const b = cityById[v];
                const stroke = status === 'warn' ? '#B45309' : '#0E7C86';
                return (
                  <g key={`${u}-${v}`}>
                    <line
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke="#FFFFFF"
                      strokeWidth="5"
                      strokeLinecap="round"
                    />
                    <motion.line
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={stroke}
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeDasharray={status === 'warn' ? '6 5' : 'none'}
                      initial={reduceMotion ? false : { pathLength: 0.2, opacity: 0.5 }}
                      animate={{ pathLength: 1, opacity: 0.92 }}
                      transition={{ duration: 1.4, delay: idx * 0.06, ease: 'easeOut' }}
                    />
                  </g>
                );
              })}

              {/* Pulsing city nodes */}
              {NER_CITIES.map((c, idx) => (
                <g key={c.id}>
                  {c.hub && !reduceMotion && (
                    <motion.circle
                      cx={c.x}
                      cy={c.y}
                      r={10}
                      fill="none"
                      stroke="#0E7C86"
                      strokeWidth="1.5"
                      initial={{ r: 5, opacity: 0.7 }}
                      animate={{ r: 16, opacity: 0 }}
                      transition={{ duration: 2.6, repeat: Infinity, delay: idx * 0.3, ease: 'easeOut' }}
                    />
                  )}
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={c.hub ? 5.5 : 3.8}
                    fill={c.hub ? '#0E7C86' : '#15803D'}
                    stroke="#FFFFFF"
                    strokeWidth="2"
                  />
                  <text
                    x={c.x + 8}
                    y={c.y + 3}
                    fontSize="9.5"
                    fontWeight={c.hub ? '700' : '600'}
                    fill="#0F172A"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    {c.label}
                  </text>
                </g>
              ))}
            </svg>

            {/* Floating mini route status badge */}
            <div className="glass-floating rounded-2xl px-3.5 py-2.5 inline-flex items-center gap-3 absolute bottom-5 right-5">
              <div className="w-8 h-8 rounded-xl bg-risk-safe-bg text-risk-safe flex items-center justify-center">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <div className="section-label text-[9px]">Corridor Watch</div>
                <div className="text-xs font-bold text-ink">8 NER States · 59 Corridors</div>
              </div>
            </div>
          </div>
        </motion.div>
      </main>

      {/* Bottom 4 Feature Chips */}
      <footer className="relative z-10 max-w-7xl w-full mx-auto px-6 pb-8">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {FEATURE_CHIPS.map((chip) => {
            const Icon = chip.icon;
            return (
              <div
                key={chip.num}
                className="surface-card p-4 flex items-center gap-3.5 bg-white/90"
              >
                <div className="w-10 h-10 rounded-xl bg-accent-soft text-accent flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="section-label text-[10px] text-accent">{chip.num}</div>
                  <div className="text-sm font-bold text-ink truncate">{chip.title}</div>
                  <div className="text-xs text-ink-secondary truncate">{chip.desc}</div>
                </div>
              </div>
            );
          })}
        </div>
      </footer>
    </div>
  );
}
