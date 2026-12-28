import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Camera,
  CheckCircle2,
  Compass,
  FileWarning,
  Globe,
  LayoutGrid,
  LogOut,
  Navigation,
  Play,
  Radio,
  Search,
  ShieldCheck,
  Sparkles,
  UserCircle2,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { BrandMark, StatusPill, Tooltip } from './ui/Primitives';

export const NAV_ITEMS = [
  { id: 'command', label: 'Command Centre', short: 'Command', icon: LayoutGrid },
  { id: 'intelligence', label: 'Road Intelligence', short: 'Intel', icon: Radio },
  { id: 'planner', label: 'Mission Planner', short: 'Planner', icon: Navigation },
  { id: 'decision', label: 'Decision Centre', short: 'Decision', icon: ShieldCheck },
  { id: 'simulator', label: 'What-If Simulator', short: 'What-If', icon: Zap },
  { id: 'alerts', label: 'Alert Centre', short: 'Alerts', icon: Bell },
  { id: 'reports', label: 'Field Reports', short: 'Reports', icon: Camera },
  { id: 'analytics', label: 'Analytics & Access', short: 'Analytics', icon: BarChart3 },
];

export default function AppShell({
  activeScreen,
  onNavigate,
  snapshot,
  sseConnected,
  user,
  lang,
  onLangChange,
  isOffline,
  queuedCount,
  onToggleOffline,
  onOpenAuth,
  onLogout,
  onOpenCmdPalette,
  onStartDemo,
  onStartTour,
  reduceMotion,
  onToggleReduceMotion,
  children,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [bellShake, setBellShake] = useState(false);
  const prevUnreadRef = useRef(0);
  const menuRef = useRef(null);

  const unreadCount = snapshot?.kpis?.unread_alerts || 0;
  const activeItem = NAV_ITEMS.find((i) => i.id === activeScreen) || NAV_ITEMS[0];
  const weatherSim = snapshot?.weather_meta?.is_simulated ?? true;
  const emergOn = Boolean(snapshot?.settings?.emergency_mode);

  useEffect(() => {
    if (unreadCount > prevUnreadRef.current && !reduceMotion) {
      setBellShake(true);
      const t = setTimeout(() => setBellShake(false), 650);
      prevUnreadRef.current = unreadCount;
      return () => clearTimeout(t);
    }
    prevUnreadRef.current = unreadCount;
  }, [unreadCount, reduceMotion]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const initials = user?.full_name
    ? user.full_name
        .split(' ')
        .map((w) => w[0])
        .slice(0, 2)
        .join('')
        .toUpperCase()
    : 'RO';

  return (
    <div className="min-h-screen bg-page text-ink flex flex-col">
      {/* Clean Single-Row Top Bar */}
      <header className="sticky top-0 z-[950] px-3 sm:px-6 pt-3 pb-2 bg-page/90 backdrop-blur-md">
        <div className="max-w-[1640px] mx-auto surface-card px-3 sm:px-4 py-2 flex items-center justify-between gap-2 sm:gap-3 rounded-2xl">
          {/* Left: Brand */}
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark size={34} />
            <div className="hidden sm:block min-w-0">
              <div className="text-sm font-extrabold tracking-tight text-ink leading-none">
                PurvaPath
              </div>
              <div className="section-label text-[9px] text-ink-muted mt-0.5 truncate">
                NER Mobility Grid
              </div>
            </div>
          </div>

          {/* Center: Active Screen Title Pill */}
          <div className="hidden md:flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-secondary border border-border">
            <span className="w-2 h-2 rounded-full bg-accent" />
            <span className="section-label text-[11px] text-ink">{activeItem.label}</span>
          </div>

          {/* Right: Status Pills & Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="hidden xl:flex items-center gap-1.5">
              <StatusPill variant={sseConnected ? 'live' : 'warn'} pulse={sseConnected}>
                {sseConnected ? 'SYSTEM LIVE' : 'RECONNECTING'}
              </StatusPill>
              <StatusPill variant={weatherSim ? 'simulated' : 'live'}>
                {weatherSim ? 'SIMULATED' : 'LIVE WEATHER'}
              </StatusPill>
              {emergOn && (
                <StatusPill variant="high" pulse>
                  EMERGENCY
                </StatusPill>
              )}
            </div>

            {/* Online / Offline Sync Toggle */}
            <button
              type="button"
              onClick={onToggleOffline}
              title="Toggle offline queue mode (IndexedDB)"
              className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors ${
                isOffline
                  ? 'bg-risk-high-bg text-risk-high border-red-300'
                  : 'bg-secondary/75 text-ink-secondary border-border hover:text-ink'
              }`}
            >
              {isOffline ? <WifiOff className="w-3.5 h-3.5" /> : <Wifi className="w-3.5 h-3.5 text-risk-safe" />}
              <span className="hidden sm:inline">{isOffline ? `Offline (${queuedCount})` : `Online · ${queuedCount}`}</span>
            </button>

            {/* Command Palette Button */}
            <button
              type="button"
              onClick={onOpenCmdPalette}
              aria-label="Open command palette"
              className="hidden sm:inline-flex min-h-[38px] px-2.5 py-1.5 rounded-xl border border-border bg-secondary/75 hover:bg-secondary text-xs font-semibold text-ink-secondary hover:text-ink items-center gap-1.5"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="font-mono text-[10px]">⌘K</span>
            </button>

            {/* 60s Demo Mode Button */}
            <button
              type="button"
              onClick={onStartDemo}
              className="min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl bg-accent-soft text-accent hover:bg-teal-100 border border-accent/25 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span className="hidden sm:inline">Demo</span>
            </button>

            {/* Language Selector */}
            <div className="hidden md:flex items-center relative">
              <Globe className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 pointer-events-none" />
              <select
                aria-label="Language"
                value={lang}
                onChange={(e) => onLangChange(e.target.value)}
                className="min-h-[38px] pl-7 pr-2 rounded-xl border border-border bg-secondary/75 text-xs font-bold text-ink"
              >
                <option value="en">EN</option>
                <option value="hi">HI</option>
                <option value="as">AS</option>
                <option value="bn">BN</option>
              </select>
            </div>

            {/* Alert Bell */}
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              aria-label={`Alerts (${unreadCount} unread)`}
              className={`relative min-w-[40px] min-h-[40px] rounded-xl border border-border bg-secondary/75 hover:bg-secondary flex items-center justify-center text-ink transition-colors ${
                bellShake ? 'animate-bell-shake' : ''
              }`}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-risk-high text-white text-[10px] font-extrabold flex items-center justify-center tabular-nums shadow-sm">
                  {unreadCount}
                </span>
              )}
            </button>

            {/* User Avatar Menu */}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                aria-expanded={menuOpen}
                aria-label="User account and preferences menu"
                className="min-h-[40px] px-2.5 py-1 rounded-xl border border-border bg-surface hover:border-accent flex items-center gap-2 transition-colors"
              >
                <span className="w-7 h-7 rounded-lg bg-accent text-white text-xs font-extrabold flex items-center justify-center">
                  {initials}
                </span>
                <span className="hidden lg:block text-left leading-tight">
                  <span className="block text-[11px] font-bold text-ink max-w-[110px] truncate">
                    {user ? user.username : 'Guest'}
                  </span>
                  <span className="block text-[10px] font-mono text-ink-muted uppercase">
                    {user ? user.role : 'Read-Only'}
                  </span>
                </span>
              </button>

              {menuOpen && (
                <div className="absolute right-0 mt-2 w-64 surface-card p-2 z-[1200] space-y-1 text-xs">
                  <div className="px-3 py-2 border-b border-border">
                    <div className="font-bold text-ink truncate">
                      {user ? user.full_name : 'Read-Only Observer'}
                    </div>
                    <div className="font-mono text-[10px] text-ink-muted uppercase mt-0.5">
                      Role: {user ? user.role : 'None'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenAuth();
                    }}
                    className="w-full min-h-[38px] px-3 py-2 rounded-xl hover:bg-secondary text-left font-semibold text-ink flex items-center gap-2"
                  >
                    <UserCircle2 className="w-4 h-4 text-accent" />
                    <span>{user ? 'Switch Demo Role / Account' : 'Sign In / Switch Role'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onToggleReduceMotion}
                    className="w-full min-h-[38px] px-3 py-2 rounded-xl hover:bg-secondary text-left font-semibold text-ink flex items-center justify-between"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-accent" />
                      <span>Reduce Motion</span>
                    </span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-secondary border border-border">
                      {reduceMotion ? 'ON' : 'OFF'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onStartTour?.();
                    }}
                    className="w-full min-h-[38px] px-3 py-2 rounded-xl hover:bg-secondary text-left font-semibold text-ink flex items-center gap-2"
                  >
                    <Compass className="w-4 h-4 text-accent" />
                    <span>Show Quick Tour</span>
                  </button>
                  {user && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onLogout();
                      }}
                      className="w-full min-h-[38px] px-3 py-2 rounded-xl hover:bg-risk-high-bg text-left font-semibold text-risk-high flex items-center gap-2"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Sign Out</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Area with Slim Floating Glass Icon Rail */}
      <div className="flex-1 max-w-[1640px] w-full mx-auto px-3 sm:px-6 pb-20 md:pb-6 pt-1 flex gap-4 items-start">
        {/* Desktop Floating Glass Rail */}
        <nav
          aria-label="Primary sections"
          className="hidden md:flex flex-col gap-1.5 p-2 rounded-[20px] glass-floating sticky top-[82px] shrink-0 z-[900]"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeScreen;
            return (
              <Tooltip key={item.id} label={item.label}>
                <button
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  className={`relative w-11 h-11 rounded-2xl flex items-center justify-center transition-all ${
                    active
                      ? 'bg-accent text-white shadow-[0_4px_12px_rgba(14,124,134,0.28)]'
                      : 'text-ink-secondary hover:bg-secondary hover:text-ink'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute -left-2 top-2.5 bottom-2.5 w-1 rounded-r-full bg-accent"
                    />
                  )}
                  <Icon className="w-5 h-5" />
                  {item.id === 'alerts' && unreadCount > 0 && !active && (
                    <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-risk-high" />
                  )}
                </button>
              </Tooltip>
            );
          })}
        </nav>

        {/* Active Screen Surface */}
        <main className="flex-1 min-w-0">{children}</main>
      </div>

      {/* Mobile 390px Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-2 left-2 right-2 z-[950] glass-floating rounded-2xl px-1.5 py-1.5 flex items-center justify-around gap-1"
      >
        {NAV_ITEMS.slice(0, 6).map((item) => {
          const Icon = item.icon;
          const active = item.id === activeScreen;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-label={item.label}
              className={`min-h-[44px] flex-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
                active ? 'bg-accent text-white' : 'text-ink-secondary'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-[54px]">{item.short}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
