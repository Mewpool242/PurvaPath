import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Info,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';

export function BrandMark({ size = 34 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="36" height="36" rx="10" fill="#E6F4F5" stroke="#0E7C86" strokeOpacity="0.28" />
      <path
        d="M7 24.5C11.5 23 13.5 17 18 17C22.5 17 24.5 11.5 29 10.5"
        stroke="#0E7C86"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M7 13.5C12.5 13.5 15 24 21 24C24.5 24 26.5 21 29 20"
        stroke="#0F172A"
        strokeOpacity="0.28"
        strokeWidth="2"
        strokeDasharray="3 3"
        strokeLinecap="round"
      />
      <circle cx="7" cy="24.5" r="2.75" fill="#0E7C86" stroke="#FFFFFF" strokeWidth="1.5" />
      <circle cx="18" cy="17" r="3" fill="#15803D" stroke="#FFFFFF" strokeWidth="1.5" />
      <circle cx="29" cy="10.5" r="2.75" fill="#0E7C86" stroke="#FFFFFF" strokeWidth="1.5" />
    </svg>
  );
}

export function Card({ children, className = '', hoverable = false, onClick, ...props }) {
  return (
    <div
      onClick={onClick}
      className={`surface-card p-5 transition-all duration-200 ${
        hoverable ? 'hover:border-border-strong hover:shadow-floating cursor-pointer' : ''
      } ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export function AnimatedNumber({ value, suffix = '', prefix = '', decimals = 0, className = '' }) {
  const num = Number(value || 0);
  const [display, setDisplay] = useState(num);
  const [flash, setFlash] = useState(false);
  const prevRef = useRef(num);

  useEffect(() => {
    const start = prevRef.current;
    const end = num;
    if (Math.abs(end - start) < 0.001) {
      setDisplay(end);
      return;
    }
    setFlash(true);
    const flashTimer = setTimeout(() => setFlash(false), 850);
    const startTime = performance.now();
    const duration = 380;
    let raf;
    const step = (now) => {
      const p = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(start + (end - start) * eased);
      if (p < 1) {
        raf = requestAnimationFrame(step);
      } else {
        prevRef.current = end;
      }
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(flashTimer);
    };
  }, [num]);

  const formatted = decimals > 0 ? display.toFixed(decimals) : Math.round(display).toLocaleString();
  return (
    <span className={`tabular-nums rounded px-0.5 transition-colors ${flash ? 'animate-value-flash' : ''} ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

export function StatTile({ label, value, suffix = '', hint, tone = 'neutral', icon: Icon, onClick }) {
  const toneClasses = {
    neutral: 'bg-secondary/70 border-border text-ink',
    safe: 'bg-risk-safe-bg/60 border-emerald-200 text-risk-safe',
    warn: 'bg-risk-warn-bg/70 border-amber-200 text-risk-warn pattern-warn-dots',
    high: 'bg-risk-high-bg/75 border-red-200 text-risk-high pattern-hazard-stripe',
    accent: 'bg-accent-soft/75 border-teal-200 text-accent',
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={`w-full text-left rounded-xl border p-3 transition-all min-h-[44px] ${toneClasses[tone] || toneClasses.neutral} ${
        onClick ? 'hover:shadow-sm cursor-pointer active:scale-[0.99]' : 'cursor-default'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="section-label text-[10px]">{label}</span>
        {Icon && <Icon className="w-3.5 h-3.5 opacity-80" aria-hidden="true" />}
      </div>
      <div className="mt-1 text-xl font-bold tracking-tight text-ink tabular-nums">
        <AnimatedNumber value={value} suffix={suffix} />
      </div>
      {hint && <div className="text-[11px] text-ink-secondary mt-0.5 truncate">{hint}</div>}
    </button>
  );
}

export function StatusPill({ variant = 'info', children, pulse = false, className = '' }) {
  const styles = {
    safe: {
      cls: 'bg-risk-safe-bg text-risk-safe border-emerald-300/80',
      Icon: CheckCircle2,
    },
    low: {
      cls: 'bg-risk-safe-bg text-risk-safe border-emerald-300/80',
      Icon: CheckCircle2,
    },
    warn: {
      cls: 'bg-risk-warn-bg text-risk-warn border-amber-300/80 pattern-warn-dots',
      Icon: AlertTriangle,
    },
    medium: {
      cls: 'bg-risk-warn-bg text-risk-warn border-amber-300/80 pattern-warn-dots',
      Icon: AlertTriangle,
    },
    high: {
      cls: 'bg-risk-high-bg text-risk-high border-red-300/80 pattern-hazard-stripe',
      Icon: ShieldAlert,
    },
    blocked: {
      cls: 'bg-risk-high-bg text-risk-high border-red-300/90 pattern-hazard-stripe',
      Icon: Ban,
    },
    rejected: {
      cls: 'bg-risk-high-bg text-risk-high border-red-300/80',
      Icon: XCircle,
    },
    pending: {
      cls: 'bg-secondary text-ink-secondary border-border-strong',
      Icon: Clock,
    },
    approved: {
      cls: 'bg-risk-safe-bg text-risk-safe border-emerald-300/80',
      Icon: CheckCircle2,
    },
    simulated: {
      cls: 'bg-amber-50 text-amber-800 border-amber-300/90',
      Icon: Sparkles,
    },
    live: {
      cls: 'bg-emerald-50 text-risk-safe border-emerald-300/90',
      Icon: CheckCircle2,
    },
    accent: {
      cls: 'bg-accent-soft text-accent border-teal-300/80',
      Icon: Info,
    },
    info: {
      cls: 'bg-secondary text-ink-secondary border-border',
      Icon: Info,
    },
  };
  const cfg = styles[variant] || styles.info;
  const Icon = cfg.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold leading-none whitespace-nowrap ${cfg.cls} ${className}`}
    >
      {pulse ? (
        <span className="relative flex h-2 w-2" aria-hidden="true">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-current opacity-60" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-current" />
        </span>
      ) : (
        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{children}</span>
    </span>
  );
}

export function RingGauge({ pct = 0, size = 86, strokeWidth = 8, tier = 'low', label = 'Risk' }) {
  const clamped = Math.max(0, Math.min(100, Number(pct || 0)));
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  const color =
    tier === 'blocked' || tier === 'high'
      ? '#B91C1C'
      : tier === 'medium' || tier === 'warn'
      ? '#B45309'
      : '#15803D';
  const trackHalo =
    tier === 'blocked' || tier === 'high'
      ? '#FEE2E2'
      : tier === 'medium' || tier === 'warn'
      ? '#FEF3C7'
      : '#DCFCE7';

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" role="img" aria-label={`${label}: ${clamped}%`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={trackHalo}
          strokeWidth={strokeWidth}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circ}
          initial={{ strokeDashoffset: circ }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 0.65, ease: 'easeOut' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-lg font-extrabold tracking-tight text-ink tabular-nums leading-none">
          <AnimatedNumber value={clamped} suffix="%" />
        </span>
        <span className="text-[10px] font-medium text-ink-secondary mt-0.5">{label}</span>
      </div>
    </div>
  );
}

export function FactorBar({ label, pct, valueText, deltaText, tone = 'warn' }) {
  const clamped = Math.max(2, Math.min(100, Number(pct || 0)));
  const barColor =
    tone === 'high'
      ? 'bg-risk-high'
      : tone === 'safe'
      ? 'bg-risk-safe'
      : tone === 'accent'
      ? 'bg-accent'
      : 'bg-risk-warn';
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs gap-2">
        <span className="font-medium text-ink truncate">{label}</span>
        <div className="flex items-center gap-2 shrink-0 tabular-nums">
          {deltaText && (
            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-secondary text-ink-secondary">
              {deltaText}
            </span>
          )}
          <span className="font-bold text-ink">{valueText}</span>
        </div>
      </div>
      <div className="h-2.5 w-full rounded-full bg-secondary overflow-hidden border border-border/60">
        <motion.div
          className={`h-full rounded-full ${barColor}`}
          initial={{ width: 0 }}
          animate={{ width: `${clamped}%` }}
          transition={{ duration: 0.45, ease: 'easeOut' }}
        />
      </div>
    </div>
  );
}

export function ComparisonBar({ beforePct, afterPct, labelBefore = 'Current', labelAfter = 'After Reroute' }) {
  const b = Math.max(0, Math.min(100, Number(beforePct || 0)));
  const a = Math.max(0, Math.min(100, Number(afterPct || 0)));
  return (
    <div className="space-y-3">
      <div>
        <div className="flex justify-between text-xs mb-1">
          <span className="font-medium text-ink-secondary">{labelBefore}</span>
          <span className="font-bold text-risk-high tabular-nums">{b}% risk</span>
        </div>
        <div className="h-2.5 rounded-full bg-risk-high-bg overflow-hidden">
          <motion.div
            className="h-full rounded-full bg-risk-high"
            initial={{ width: 0 }}
            animate={{ width: `${b}%` }}
            transition={{ duration: 0.5, ease: 'easeOut' }}
          />
        </div>
      </div>
      <div>
        <div className="flex justify-between text-xs mb-1">
          <span className="font-medium text-ink-secondary">{labelAfter}</span>
          <span className="font-bold text-risk-safe tabular-nums">{a}% risk</span>
        </div>
        <div className="h-2.5 rounded-full bg-risk-safe-bg overflow-hidden">
          <motion.div
            className="h-full rounded-full bg-risk-safe"
            initial={{ width: 0 }}
            animate={{ width: `${a}%` }}
            transition={{ duration: 0.65, ease: 'easeOut', delay: 0.1 }}
          />
        </div>
      </div>
    </div>
  );
}

export function SegmentedControl({ options, value, onChange, ariaLabel = 'Options' }) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap gap-1 p-1 rounded-xl bg-secondary border border-border w-full"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={`flex-1 min-h-[40px] px-3 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
              active
                ? 'bg-surface text-accent shadow-sm border border-border'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function Tabs({ tabs, active, onChange }) {
  return (
    <div role="tablist" className="inline-flex gap-1 p-1 rounded-xl bg-secondary border border-border">
      {tabs.map((tab) => {
        const isSel = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isSel}
            onClick={() => onChange(tab.id)}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
              isSel ? 'bg-surface text-ink shadow-sm border border-border' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <span>{tab.label}</span>
            {tab.badge !== undefined && (
              <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-accent-soft text-accent font-mono tabular-nums">
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Stepper({ steps, activeStep, onStepClick }) {
  return (
    <ol className="grid grid-cols-4 gap-2" aria-label="Workflow steps">
      {steps.map((s, idx) => {
        const done = idx < activeStep;
        const current = idx === activeStep;
        return (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onStepClick?.(idx)}
              className={`w-full min-h-[44px] px-2.5 py-2 rounded-xl border text-left transition-all flex items-center gap-2 ${
                current
                  ? 'bg-accent-soft border-accent text-accent shadow-sm'
                  : done
                  ? 'bg-risk-safe-bg/60 border-emerald-200 text-risk-safe'
                  : 'bg-secondary/60 border-border text-ink-secondary hover:bg-secondary'
              }`}
            >
              <span
                className={`w-6 h-6 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                  current
                    ? 'bg-accent text-white'
                    : done
                    ? 'bg-risk-safe text-white'
                    : 'bg-surface text-ink-secondary border border-border'
                }`}
              >
                {done ? '✓' : idx + 1}
              </span>
              <span className="text-[11px] font-semibold truncate">{s.label}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function Drawer({ open, onClose, title, subtitle, badge, children }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-900/20 backdrop-blur-[2px] z-[1200]"
          />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ y: 40, opacity: 0.6 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0.6 }}
            transition={{ duration: 0.24, ease: 'easeOut' }}
            className="fixed bottom-0 left-0 right-0 sm:left-auto sm:right-3 sm:top-3 sm:bottom-3 w-full sm:w-[calc(100%-24px)] sm:max-w-[430px] max-h-[78vh] sm:max-h-none z-[1250] surface-card rounded-b-none sm:rounded-[18px] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-border flex items-start justify-between gap-3 bg-surface">
              <div className="min-w-0">
                {subtitle && <div className="section-label text-[10px] mb-1">{subtitle}</div>}
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base font-bold text-ink truncate">{title}</h2>
                  {badge}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close detail drawer"
                className="min-w-[40px] min-h-[40px] rounded-xl border border-border bg-secondary/70 hover:bg-secondary flex items-center justify-center text-ink-secondary hover:text-ink transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">{children}</div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

export function Modal({ open, onClose, title, children, maxWidth = 'max-w-lg' }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[1400] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/35 backdrop-blur-sm"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className={`relative w-full ${maxWidth} surface-card p-6 max-h-[90vh] overflow-y-auto`}
          >
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-lg font-bold text-ink">{title}</h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="min-w-[40px] min-h-[40px] rounded-xl border border-border bg-secondary/70 hover:bg-secondary flex items-center justify-center text-ink-secondary hover:text-ink"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function ToastStack({ toasts, onDismiss }) {
  return (
    <div
      className="fixed bottom-4 right-4 z-[1500] flex flex-col gap-2 max-w-[360px] w-[calc(100%-32px)] pointer-events-none"
      role="region"
      aria-live="polite"
      aria-label="Notifications"
    >
      <AnimatePresence>
        {toasts.map((t) => {
          const variant =
            t.severity === 'critical'
              ? 'high'
              : t.severity === 'warning'
              ? 'warn'
              : t.severity === 'success'
              ? 'safe'
              : 'accent';
          const borderAccent =
            variant === 'high'
              ? 'border-l-4 border-l-risk-high'
              : variant === 'warn'
              ? 'border-l-4 border-l-risk-warn'
              : variant === 'safe'
              ? 'border-l-4 border-l-risk-safe'
              : 'border-l-4 border-l-accent';
          return (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, x: 24, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, scale: 0.96 }}
              transition={{ duration: 0.22 }}
              role="alert"
              className={`pointer-events-auto surface-card p-3.5 flex items-start gap-2.5 ${borderAccent}`}
            >
              <StatusPill variant={variant} className="shrink-0 mt-0.5">
                {t.severity === 'critical'
                  ? 'Alert'
                  : t.severity === 'warning'
                  ? 'Notice'
                  : t.severity === 'success'
                  ? 'Done'
                  : 'Info'}
              </StatusPill>
              <p className="text-xs font-medium text-ink leading-relaxed flex-1">{t.message}</p>
              <button
                type="button"
                onClick={() => onDismiss(t.id)}
                aria-label="Dismiss toast"
                className="min-w-[28px] min-h-[28px] rounded-lg hover:bg-secondary flex items-center justify-center text-ink-muted hover:text-ink"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

export function Skeleton({ className = 'h-24 w-full' }) {
  return <div className={`animate-pulse rounded-2xl bg-secondary border border-border/60 ${className}`} />;
}

export function EmptyState({ icon: Icon = Info, title, description, action }) {
  return (
    <div className="rounded-2xl border border-dashed border-border-strong bg-secondary/40 p-6 text-center flex flex-col items-center gap-2">
      <div className="w-10 h-10 rounded-xl bg-surface border border-border flex items-center justify-center text-ink-secondary">
        <Icon className="w-5 h-5" />
      </div>
      <div className="text-sm font-bold text-ink">{title}</div>
      {description && <p className="text-xs text-ink-secondary max-w-sm">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Tooltip({ label, children }) {
  return (
    <div className="relative group inline-flex">
      {children}
      <span
        role="tooltip"
        className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute left-full ml-2.5 top-1/2 -translate-y-1/2 z-[1300] px-2.5 py-1.5 rounded-lg bg-ink text-white text-[11px] font-semibold whitespace-nowrap shadow-floating"
      >
        {label}
      </span>
    </div>
  );
}

export function Timeline({ items }) {
  if (!items || items.length === 0) {
    return <EmptyState title="No timeline events yet" description="System telemetry and dispatch decisions will appear here." />;
  }
  return (
    <ol className="relative border-l-2 border-border ml-2.5 space-y-3 pl-5">
      {items.map((item) => (
        <li key={item.id} className="relative">
          <span
            className={`absolute -left-[27px] top-1.5 w-3 h-3 rounded-full border-2 border-white ${
              item.severity === 'critical'
                ? 'bg-risk-high'
                : item.severity === 'warning'
                ? 'bg-risk-warn'
                : 'bg-accent'
            }`}
          />
          <div className="rounded-xl border border-border bg-secondary/45 p-3">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="section-label text-[10px]">{item.tag}</span>
              <span className="text-[11px] text-ink-muted font-mono">{item.time}</span>
            </div>
            <p className="text-xs font-medium text-ink leading-relaxed">{item.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
