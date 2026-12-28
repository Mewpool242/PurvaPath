import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import AppShell from './components/AppShell';
import LandingScreen from './components/LandingScreen';
import StartupScreen from './components/StartupScreen';
import {
  AuthModal,
  CommandPalette,
  DemoBanner,
  EntityDetailDrawer,
  GuidedTour,
} from './components/Overlays';
import { ToastStack } from './components/ui/Primitives';
import CommandCentreScreen from './screens/CommandCentreScreen';
import RoadIntelligenceScreen from './screens/RoadIntelligenceScreen';
import WhatIfSimulatorScreen from './screens/WhatIfSimulatorScreen';
import MissionPlannerScreen from './screens/MissionPlannerScreen';
import DecisionCentreScreen from './screens/DecisionCentreScreen';
import {
  AlertsScreen,
  AnalyticsAccessScreen,
  ReportsScreen,
} from './screens/OperationsScreens';
import { apiFetch } from './utils/api';

const STARTUP_SESSION_KEY = 'purvapath_startup_done';
const TOUR_DONE_KEY = 'purvapath_tour_done';

export default function App() {
  const [stage, setStage] = useState('landing'); // 'landing' | 'startup' | 'app'
  const [activeScreen, setActiveScreen] = useState('command');

  const [network, setNetwork] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [sseConnected, setSseConnected] = useState(false);

  const [user, setUser] = useState(null);
  const [demoAccounts, setDemoAccounts] = useState([]);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [selectedEdgeId, setSelectedEdgeId] = useState('e_lumding_haflong');
  const [selectedMissionId, setSelectedMissionId] = useState(null);
  const [drawerEntity, setDrawerEntity] = useState(null);
  const [focusRequest, setFocusRequest] = useState(null);

  const [cmdOpen, setCmdOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [lang, setLang] = useState(() => localStorage.getItem('ner_lang') || 'en');
  const [reduceMotion, setReduceMotion] = useState(
    () => localStorage.getItem('purvapath_reduce_motion') === 'true'
  );
  const [isOffline, setIsOffline] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);

  const [toasts, setToasts] = useState([]);
  const seenLogIdsRef = useRef(new Set());

  // 60-second scripted Demo Mode state
  const [demoState, setDemoState] = useState({
    active: false,
    stepIdx: 0,
    paused: false,
    caption: '',
  });
  const demoMissionRef = useRef(null);

  const addToast = useCallback((message, severity = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, severity }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Sync reduce-motion attribute on <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-reduce-motion', reduceMotion ? 'true' : 'false');
    localStorage.setItem('purvapath_reduce_motion', reduceMotion ? 'true' : 'false');
  }, [reduceMotion]);

  // Offline Queue Status
  const refreshOfflineStatus = useCallback(async () => {
    if (!window.NEROffline) return;
    const items = await window.NEROffline.listQueuedReports();
    setQueuedCount(items.length);
    setIsOffline(window.NEROffline.isEffectivelyOffline());
  }, []);

  const attemptOfflineSync = useCallback(async () => {
    if (!window.NEROffline) return;
    if (window.NEROffline.isEffectivelyOffline() || !localStorage.getItem('ner_token')) {
      await refreshOfflineStatus();
      return;
    }
    const res = await window.NEROffline.syncQueue(async (payload) => {
      await apiFetch('/api/reports', { method: 'POST', body: JSON.stringify(payload) });
    });
    await refreshOfflineStatus();
    if (res.synced > 0) {
      addToast(`Synced ${res.synced} queued field report(s) to server.`, 'success');
    }
  }, [refreshOfflineStatus, addToast]);

  // Bootstrap auth, demo accounts, and SSE stream
  useEffect(() => {
    if (window.NEROffline) window.NEROffline.registerSW();
    refreshOfflineStatus();

    apiFetch('/api/auth/demo-accounts')
      .then((res) => setDemoAccounts(res.accounts || []))
      .catch(() => {});

    const tok = localStorage.getItem('ner_token');
    if (tok) {
      apiFetch('/api/auth/me')
        .then((res) => setUser(res.user))
        .catch(() => {
          localStorage.removeItem('ner_token');
        });
    }

    const onOnline = () => attemptOfflineSync();
    const onOffline = () => refreshOfflineStatus();
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [attemptOfflineSync, refreshOfflineStatus]);

  // Load network & state + open SSE stream
  useEffect(() => {
    let es;
    let mounted = true;

    async function initData() {
      try {
        const [netData, snapData] = await Promise.all([
          network ? Promise.resolve(network) : apiFetch('/api/network'),
          apiFetch('/api/state'),
        ]);
        if (!mounted) return;
        if (!network) setNetwork(netData);
        setSnapshot(snapData);
      } catch (_) {}
    }

    initData();

    es = new EventSource('/api/stream');
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.onmessage = (event) => {
      try {
        const snap = JSON.parse(event.data);
        setSnapshot(snap);
        setSseConnected(true);
        const logs = snap.logs || [];
        const initBatch = seenLogIdsRef.current.size === 0;
        logs.forEach((lg) => {
          if (!seenLogIdsRef.current.has(lg.id)) {
            seenLogIdsRef.current.add(lg.id);
            if (!initBatch && lg.category === 'reroute') {
              addToast(lg.message, lg.severity === 'critical' ? 'critical' : 'warning');
            }
          }
        });
      } catch (_) {}
    };

    return () => {
      mounted = false;
      es?.close();
    };
  }, [addToast]);

  // Keyboard shortcut Ctrl+K / Cmd+K for Command Palette
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const enterAppFromLanding = () => {
    const done = sessionStorage.getItem(STARTUP_SESSION_KEY) === '1';
    if (done) {
      setStage('app');
      if (!localStorage.getItem(TOUR_DONE_KEY)) setTourOpen(true);
    } else {
      setStage('startup');
    }
  };

  const finishStartup = useCallback(() => {
    sessionStorage.setItem(STARTUP_SESSION_KEY, '1');
    setStage('app');
    if (!localStorage.getItem(TOUR_DONE_KEY)) setTourOpen(true);
  }, []);

  const handleStartupDataReady = useCallback(({ network: net, snapshot: snap }) => {
    if (net) setNetwork(net);
    if (snap) setSnapshot(snap);
  }, []);

  // ---------- 60-Second Guided Demo Mode ----------
  const DEMO_BEATS = [
    {
      caption: '1/6 · Dispatching critical medical supply mission (Guwahati → Imphal)…',
      run: async () => {
        // Ensure admin1 session so demo can dispatch, inject hazard, and approve decision
        const adminAcc = demoAccounts.find((a) => a.role === 'admin') || {
          username: 'admin1',
          password: 'admin123',
        };
        const authRes = await apiFetch('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username: adminAcc.username, password: adminAcc.password }),
        });
        localStorage.setItem('ner_token', authRes.token);
        setUser(authRes.user);
        await apiFetch('/api/admin/disruptions/clear', { method: 'POST' });

        setActiveScreen('planner');
        const planRes = await apiFetch('/api/routes/plan', {
          method: 'POST',
          body: JSON.stringify({
            source: 'guwahati',
            destination: 'imphal',
            cargo_id: 'medicines',
            priority: 'critical',
            dispatch: true,
          }),
        });
        demoMissionRef.current = planRes.mission?.id;
        setSelectedMissionId(planRes.mission?.id);
        addToast(`Demo: Dispatched ${planRes.mission?.id} (Guwahati → Imphal)`, 'info');
      },
    },
    {
      caption: '2/6 · Simulating monsoon landslide hazard on Lumding–Haflong (NH-27)…',
      run: async () => {
        setActiveScreen('simulator');
        setSelectedEdgeId('e_lumding_haflong');
        await apiFetch('/api/admin/disruptions', {
          method: 'POST',
          body: JSON.stringify({
            event_type: 'landslide',
            edge_id: 'e_lumding_haflong',
            severity: 1,
            duration_ticks: 45,
            description: 'Demo slope slip narrowing Lumding–Haflong mountain corridor',
          }),
        });
        addToast('Demo: Landslide warning injected on Lumding–Haflong', 'warning');
      },
    },
    {
      caption: '3/6 · Road Intelligence updates disruption probability & risk inputs…',
      run: async () => {
        setSelectedEdgeId('e_lumding_haflong');
        setActiveScreen('intelligence');
      },
    },
    {
      caption: '4/6 · Alert Centre flags corridor exposure for the critical mission…',
      run: async () => {
        setActiveScreen('alerts');
      },
    },
    {
      caption: '5/6 · Decision Centre: Approving Step 01 Reroute via safe bypass corridor…',
      run: async () => {
        setActiveScreen('decision');
        const mid = demoMissionRef.current;
        if (mid) {
          const dec = await apiFetch(`/api/decisions/${encodeURIComponent(mid)}`);
          const rerouteStep = dec.steps?.find((s) => s.step_type === 'reroute');
          if (rerouteStep && rerouteStep.status === 'pending') {
            await apiFetch(
              `/api/decisions/${encodeURIComponent(mid)}/steps/${encodeURIComponent(rerouteStep.id)}`,
              {
                method: 'POST',
                body: JSON.stringify({ decision: 'approved', note: '60s Guided Demo approval' }),
              }
            );
          }
        }
      },
    },
    {
      caption: '6/6 · Recovery complete: Vehicle rerouted onto safe bypass on Command Map!',
      run: async () => {
        setActiveScreen('command');
        addToast('Demo complete: Reroute animation & audit log verified!', 'success');
      },
    },
  ];

  const runDemoBeat = useCallback(
    async (idx) => {
      if (idx >= DEMO_BEATS.length) {
        setDemoState({ active: false, stepIdx: 0, paused: false, caption: '' });
        return;
      }
      const beat = DEMO_BEATS[idx];
      setDemoState((prev) => ({ ...prev, active: true, stepIdx: idx, caption: beat.caption }));
      try {
        await beat.run();
      } catch (err) {
        addToast(`Demo step error: ${err.message}`, 'critical');
      }
    },
    [demoAccounts, addToast]
  );

  const startDemoMode = () => {
    sessionStorage.setItem(STARTUP_SESSION_KEY, '1');
    setTourOpen(false);
    setStage('app');
    setDemoState({ active: true, stepIdx: 0, paused: false, caption: DEMO_BEATS[0].caption });
    runDemoBeat(0);
  };

  useEffect(() => {
    if (!demoState.active || demoState.paused) return;
    const timer = setTimeout(() => {
      const next = demoState.stepIdx + 1;
      if (next >= DEMO_BEATS.length) {
        setDemoState({ active: false, stepIdx: 0, paused: false, caption: '' });
      } else {
        runDemoBeat(next);
      }
    }, 9500);
    return () => clearTimeout(timer);
  }, [demoState.active, demoState.paused, demoState.stepIdx, runDemoBeat]);

  const handleToggleOffline = async () => {
    if (!window.NEROffline) return;
    const next = !window.NEROffline.isEffectivelyOffline();
    window.NEROffline.setSimulatedOffline(next);
    await refreshOfflineStatus();
    if (!next) {
      await attemptOfflineSync();
    } else {
      addToast('Offline simulation enabled — reports queue in IndexedDB.', 'warning');
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (_) {}
    localStorage.removeItem('ner_token');
    setUser(null);
    addToast('Signed out.', 'info');
  };

  const handleFocusNode = (node) => {
    const lat = node.lat;
    const lon = node.lon;
    if (lat !== undefined && lon !== undefined) {
      setFocusRequest({ lat, lon, zoom: 9, ts: Date.now() });
    }
  };

  const handleFocusSegmentByRoadName = (roadName) => {
    const seg = Object.values(snapshot?.segments || {}).find(
      (s) => s.road_name === roadName || s.road_name.includes(roadName)
    );
    if (seg) {
      setSelectedEdgeId(seg.edge_id);
      const uN = (network?.nodes || []).find((n) => n.id === seg.u);
      const vN = (network?.nodes || []).find((n) => n.id === seg.v);
      if (uN && vN) {
        setFocusRequest({ bounds: [[uN.lat, uN.lon], [vN.lat, vN.lon]], ts: Date.now() });
      }
      setActiveScreen('command');
    }
  };

  return (
    <MotionConfig reducedMotion={reduceMotion ? 'always' : 'user'}>
      {stage === 'landing' && (
        <LandingScreen
          onEnter={enterAppFromLanding}
          onStartDemo={startDemoMode}
          reduceMotion={reduceMotion}
        />
      )}

      {stage === 'startup' && (
        <StartupScreen
          onComplete={finishStartup}
          onDataReady={handleStartupDataReady}
        />
      )}

      {stage === 'app' && (
        <AppShell
          activeScreen={activeScreen}
          onNavigate={setActiveScreen}
          snapshot={snapshot}
          sseConnected={sseConnected}
          user={user}
          lang={lang}
          onLangChange={(l) => {
            setLang(l);
            localStorage.setItem('ner_lang', l);
          }}
          isOffline={isOffline}
          queuedCount={queuedCount}
          onToggleOffline={handleToggleOffline}
          onOpenAuth={() => setAuthModalOpen(true)}
          onLogout={handleLogout}
          onOpenCmdPalette={() => setCmdOpen(true)}
          onStartDemo={startDemoMode}
          onStartTour={() => setTourOpen(true)}
          reduceMotion={reduceMotion}
          onToggleReduceMotion={() => setReduceMotion((r) => !r)}
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={activeScreen}
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? false : { opacity: 0, y: -4 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
            >
              {activeScreen === 'command' && (
                <CommandCentreScreen
                  network={network}
                  snapshot={snapshot}
                  selectedEdgeId={selectedEdgeId}
                  onSelectEdge={setSelectedEdgeId}
                  onSelectEntity={setDrawerEntity}
                  onNavigate={setActiveScreen}
                  focusRequest={focusRequest}
                  reduceMotion={reduceMotion}
                />
              )}
              {activeScreen === 'intelligence' && (
                <RoadIntelligenceScreen
                  network={network}
                  snapshot={snapshot}
                  selectedEdgeId={selectedEdgeId}
                  onSelectEdge={setSelectedEdgeId}
                  user={user}
                  onToast={addToast}
                  reduceMotion={reduceMotion}
                />
              )}
              {activeScreen === 'simulator' && (
                <WhatIfSimulatorScreen
                  network={network}
                  snapshot={snapshot}
                  selectedEdgeId={selectedEdgeId}
                  onSelectEdge={setSelectedEdgeId}
                  onSelectEntity={setDrawerEntity}
                  onOpenReportModal={() => setActiveScreen('reports')}
                  user={user}
                  onToast={addToast}
                  focusRequest={focusRequest}
                  onFocusMap={(req) => setFocusRequest({ ...req, ts: Date.now() })}
                  reduceMotion={reduceMotion}
                />
              )}
              {activeScreen === 'planner' && (
                <MissionPlannerScreen
                  network={network}
                  snapshot={snapshot}
                  user={user}
                  onToast={addToast}
                  onNavigate={setActiveScreen}
                  onSelectEntity={setDrawerEntity}
                  onSelectMissionForDecision={setSelectedMissionId}
                  focusRequest={focusRequest}
                  onFocusMap={(req) => setFocusRequest({ ...req, ts: Date.now() })}
                  reduceMotion={reduceMotion}
                />
              )}
              {activeScreen === 'decision' && (
                <DecisionCentreScreen
                  snapshot={snapshot}
                  selectedMissionId={selectedMissionId}
                  onSelectMissionId={setSelectedMissionId}
                  user={user}
                  onToast={addToast}
                  onNavigate={setActiveScreen}
                  onOpenAuth={() => setAuthModalOpen(true)}
                  reduceMotion={reduceMotion}
                />
              )}
              {activeScreen === 'alerts' && (
                <AlertsScreen
                  snapshot={snapshot}
                  network={network}
                  user={user}
                  lang={lang}
                  onToast={addToast}
                  onFocusSegment={handleFocusSegmentByRoadName}
                />
              )}
              {activeScreen === 'reports' && (
                <ReportsScreen
                  network={network}
                  snapshot={snapshot}
                  user={user}
                  isOffline={isOffline}
                  queuedCount={queuedCount}
                  onRefreshOffline={refreshOfflineStatus}
                  onToast={addToast}
                  focusRequest={focusRequest}
                  reduceMotion={reduceMotion}
                />
              )}
              {activeScreen === 'analytics' && (
                <AnalyticsAccessScreen
                  snapshot={snapshot}
                  user={user}
                  onToast={addToast}
                  onFocusNode={handleFocusNode}
                  onNavigate={setActiveScreen}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </AppShell>
      )}

      {/* Overlays */}
      <EntityDetailDrawer
        entity={drawerEntity}
        onClose={() => setDrawerEntity(null)}
        onNavigate={setActiveScreen}
        onSelectEdge={setSelectedEdgeId}
        onSelectMission={setSelectedMissionId}
        onToast={addToast}
        user={user}
      />

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        network={network}
        onNavigate={(scr) => {
          if (stage !== 'app') setStage('app');
          setActiveScreen(scr);
        }}
        onFocusNode={handleFocusNode}
        onSelectEdge={setSelectedEdgeId}
        onLaunchScenario={async (sc) => {
          try {
            await apiFetch('/api/admin/scenarios', {
              method: 'POST',
              body: JSON.stringify({ scenario_id: sc.id }),
            });
            addToast(`Launched scenario: ${sc.title}`, 'critical');
            setActiveScreen('command');
          } catch (err) {
            addToast(err.message, 'critical');
          }
        }}
        onStartDemo={startDemoMode}
        user={user}
      />

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        accounts={demoAccounts}
        onAuthSuccess={(u) => {
          setUser(u);
          attemptOfflineSync();
        }}
        onToast={addToast}
      />

      <DemoBanner
        active={demoState.active}
        stepIdx={demoState.stepIdx}
        totalSteps={DEMO_BEATS.length}
        caption={demoState.caption}
        paused={demoState.paused}
        onTogglePause={() => setDemoState((d) => ({ ...d, paused: !d.paused }))}
        onNext={() => runDemoBeat(demoState.stepIdx + 1)}
        onStop={() => setDemoState({ active: false, stepIdx: 0, paused: false, caption: '' })}
      />

      <GuidedTour
        open={tourOpen && stage === 'app' && !demoState.active}
        onClose={() => {
          setTourOpen(false);
          localStorage.setItem(TOUR_DONE_KEY, '1');
        }}
        onNavigate={setActiveScreen}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </MotionConfig>
  );
}
