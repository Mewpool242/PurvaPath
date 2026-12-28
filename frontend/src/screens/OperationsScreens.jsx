import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Camera,
  Check,
  Crosshair,
  HeartPulse,
  MapPin,
  Search,
  ShieldAlert,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import NerMap from '../components/NerMap';
import {
  Card,
  EmptyState,
  Modal,
  StatusPill,
  Tabs,
  Timeline,
} from '../components/ui/Primitives';
import { apiFetch, formatDuration, getRiskMeta, shortName } from '../utils/api';

/* ==================== 1. ALERTS SCREEN ==================== */
export function AlertsScreen({
  snapshot,
  network,
  user,
  lang,
  onToast,
  onFocusSegment,
}) {
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [roleOnly, setRoleOnly] = useState(false);

  const curRole = user?.role;
  const canResolve = curRole === 'admin' || curRole === 'field_officer';
  const allAlerts = snapshot?.alerts_centre || [];

  const formatAlertMsg = (a) => {
    const tpl =
      network?.i18n?.[lang]?.alerts?.[a.alert_type] ||
      network?.i18n?.en?.alerts?.[a.alert_type] ||
      a.message;
    let out = tpl;
    Object.entries(a.params || {}).forEach(([k, v]) => {
      out = out.replaceAll(`{${k}}`, String(v));
    });
    return out;
  };

  const filtered = useMemo(() => {
    return allAlerts.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (typeFilter !== 'all' && a.alert_type !== typeFilter) return false;
      if (roleOnly && curRole && !(a.roles || []).includes(curRole)) return false;
      return true;
    });
  }, [allAlerts, statusFilter, typeFilter, roleOnly, curRole]);

  const handleAction = async (id, action) => {
    try {
      await apiFetch(`/api/alerts/${id}/${action}`, { method: 'POST' });
      onToast?.(`Alert #${id} ${action}d.`, 'success');
    } catch (err) {
      onToast?.(err.message, 'critical');
    }
  };

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-risk-warn border border-amber-200 flex items-center justify-center">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <div className="section-label text-[10px]">Automated Corridor Watch</div>
            <h1 className="text-lg font-extrabold text-ink">Alert Centre</h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Tabs
            active={statusFilter}
            onChange={setStatusFilter}
            tabs={[
              { id: 'all', label: 'All', badge: allAlerts.length },
              {
                id: 'active',
                label: 'Active',
                badge: allAlerts.filter((a) => a.status === 'active').length,
              },
              { id: 'acknowledged', label: 'Acknowledged' },
              { id: 'resolved', label: 'Resolved' },
            ]}
          />
          <select
            aria-label="Filter by alert type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="min-h-[40px] px-3 rounded-xl border border-border bg-surface text-xs font-semibold text-ink"
          >
            <option value="all">All Alert Types</option>
            {(network?.alert_types || []).map((at) => (
              <option key={at.id} value={at.id}>
                {at.label}
              </option>
            ))}
          </select>
          {curRole && (
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink-secondary px-3 py-2 rounded-xl border border-border bg-secondary/55 cursor-pointer min-h-[40px]">
              <input
                type="checkbox"
                checked={roleOnly}
                onChange={(e) => setRoleOnly(e.target.checked)}
                className="w-4 h-4 accent-[#0E7C86]"
              />
              <span>My role only</span>
            </label>
          )}
        </div>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="No alerts match the current filter"
          description={
            allAlerts.length > 0
              ? `There are ${allAlerts.length} alert(s) under other statuses.`
              : 'All monitored corridors are currently operating within safe thresholds.'
          }
          action={
            allAlerts.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setTypeFilter('all');
                  setRoleOnly(false);
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-accent text-white text-xs font-bold"
              >
                Show All Alerts ({allAlerts.length})
              </button>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((a) => {
            const sevVariant =
              a.status !== 'active'
                ? a.status === 'resolved'
                  ? 'safe'
                  : 'info'
                : a.severity === 'critical'
                ? 'high'
                : 'warn';
            return (
              <Card key={a.id} className="p-4 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="section-label text-[10px]">
                      {a.alert_type.replace(/_/g, ' ')}
                    </span>
                    <StatusPill variant={sevVariant}>{a.status.toUpperCase()}</StatusPill>
                  </div>
                  <p className="text-sm font-semibold text-ink leading-relaxed">
                    {formatAlertMsg(a)}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
                  <span className="font-mono text-[11px] text-ink-muted">{a.created_at}</span>
                  <div className="flex items-center gap-2">
                    {a.params?.road && (
                      <button
                        type="button"
                        onClick={() => onFocusSegment?.(a.params.road)}
                        className="min-h-[36px] px-2.5 py-1 rounded-lg border border-border bg-secondary/70 hover:bg-secondary text-xs font-semibold text-ink inline-flex items-center gap-1"
                      >
                        <MapPin className="w-3.5 h-3.5 text-accent" />
                        <span>Map</span>
                      </button>
                    )}
                    {user && a.status === 'active' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleAction(a.id, 'acknowledge')}
                          className="min-h-[36px] px-3 py-1 rounded-lg border border-border bg-surface hover:bg-secondary text-xs font-semibold text-ink"
                        >
                          Acknowledge
                        </button>
                        {canResolve && (
                          <button
                            type="button"
                            onClick={() => handleAction(a.id, 'resolve')}
                            className="min-h-[36px] px-3 py-1 rounded-lg bg-risk-safe text-white text-xs font-bold"
                          >
                            Resolve
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ==================== 2. REPORTS & VERIFICATION QUEUE ==================== */
export function ReportsScreen({
  network,
  snapshot,
  user,
  isOffline,
  queuedCount,
  onRefreshOffline,
  onToast,
  focusRequest,
  reduceMotion,
}) {
  const activeEdges = useMemo(
    () => (network?.edges || []).filter((e) => e.operational_status !== 'proposed'),
    [network]
  );

  const [incidentType, setIncidentType] = useState('landslide');
  const [edgeId, setEdgeId] = useState('e_kohima_phek');
  const [pinnedCoords, setPinnedCoords] = useState(null);
  const [severity, setSeverity] = useState(3);
  const [description, setDescription] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState(null);
  const [pickMode, setPickMode] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [lightboxPhoto, setLightboxPhoto] = useState(null);

  const canPhoto = user?.role === 'field_officer' || user?.role === 'admin';
  const isAdmin = user?.role === 'admin';

  const edgeNameMap = useMemo(
    () => Object.fromEntries((network?.edges || []).map((e) => [e.id, shortName(e.road_name)])),
    [network]
  );

  const handlePhotoChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) {
      setPhotoDataUrl(null);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onToast?.('Photo exceeds 2 MB limit.', 'critical');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setPhotoDataUrl(reader.result);
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!description.trim() || description.trim().length < 3) {
      onToast?.('Please enter a short field observation (at least 3 characters).', 'warning');
      return;
    }
    const payload = {
      incident_type: incidentType,
      severity,
      description: description.trim(),
    };
    if (pinnedCoords) {
      payload.lat = pinnedCoords.lat;
      payload.lon = pinnedCoords.lon;
    } else {
      payload.edge_id = edgeId;
    }
    if (photoDataUrl && canPhoto) {
      payload.photo_data_url = photoDataUrl;
    }

    if (isOffline && window.NEROffline) {
      await window.NEROffline.enqueueReport(payload);
      await onRefreshOffline?.();
      setDescription('');
      setPhotoDataUrl(null);
      setPinnedCoords(null);
      onToast?.('Offline: Report saved to IndexedDB queue and will sync automatically.', 'warning');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setDescription('');
      setPhotoDataUrl(null);
      setPinnedCoords(null);
      onToast?.(
        res.auto_promoted
          ? `Report #${res.report.id} auto-verified via 3-source consensus!`
          : `Report #${res.report.id} submitted to Admin Verification Queue.`,
        res.auto_promoted ? 'warning' : 'success'
      );
    } catch (err) {
      onToast?.(err.message, 'critical');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async (id, action) => {
    try {
      await apiFetch(`/api/admin/reports/${id}/${action}`, { method: 'POST' });
      onToast?.(`Report #${id} ${action === 'verify' ? 'verified' : 'rejected'}.`, 'success');
    } catch (err) {
      onToast?.(err.message, 'critical');
    }
  };

  const reports = snapshot?.reports || [];
  const pendingCount = reports.filter((r) => r.status === 'unverified').length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Form + Mini Pin Map */}
      <div className="lg:col-span-5 space-y-4">
        <Card className="space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="section-label text-[10px]">Offline-First Crowdsourcing</div>
              <h2 className="text-lg font-extrabold text-ink">Submit Field Report</h2>
              <p className="text-xs text-ink-secondary">
                Starts UNVERIFIED until Admin approval or 3 independent confirmations.
              </p>
            </div>
            {isOffline && (
              <StatusPill variant="warn">
                <WifiOff className="w-3 h-3" /> Queuing ({queuedCount})
              </StatusPill>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label className="section-label text-[10px] block mb-1">Incident Type</label>
              <select
                value={incidentType}
                onChange={(e) => setIncidentType(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl border border-border bg-surface text-xs font-semibold text-ink"
              >
                {(network?.disruption_types || []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="section-label text-[10px]">Affected Corridor</label>
                <button
                  type="button"
                  onClick={() => setPickMode((m) => (m === 'report' ? null : 'report'))}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1 ${
                    pickMode === 'report'
                      ? 'bg-accent text-white border-accent'
                      : 'bg-secondary text-ink-secondary border-border'
                  }`}
                >
                  <Crosshair className="w-3 h-3" />
                  <span>{pickMode === 'report' ? 'Click Map Now' : 'Pin on Map'}</span>
                </button>
              </div>
              <select
                value={edgeId}
                onChange={(e) => {
                  setEdgeId(e.target.value);
                  setPinnedCoords(null);
                }}
                className="w-full min-h-[42px] px-3 rounded-xl border border-border bg-surface text-xs font-semibold text-ink"
              >
                {activeEdges.map((e) => (
                  <option key={e.id} value={e.id}>
                    {shortName(e.road_name)}
                  </option>
                ))}
              </select>
              <div className="mt-1.5 text-[11px] font-mono text-ink-secondary">
                Location:{' '}
                {pinnedCoords
                  ? `${pinnedCoords.lat.toFixed(4)}, ${pinnedCoords.lon.toFixed(4)}`
                  : edgeNameMap[edgeId] || edgeId}
              </div>
            </div>

            <div>
              <label className="section-label text-[10px] block mb-1">Severity</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  [1, '1 · Minor'],
                  [2, '2 · Hazard'],
                  [3, '3 · Blocked'],
                ].map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setSeverity(val)}
                    className={`min-h-[40px] rounded-xl text-xs font-bold border transition-all ${
                      severity === val
                        ? val === 3
                          ? 'bg-risk-high text-white border-risk-high'
                          : val === 2
                          ? 'bg-risk-warn text-white border-risk-warn'
                          : 'bg-accent text-white border-accent'
                        : 'bg-secondary/65 text-ink-secondary border-border'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="section-label text-[10px] block mb-1">Field Description</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe debris extent, lane availability, water level or bridge condition…"
                className="w-full p-3 rounded-xl border border-border bg-secondary/45 text-xs text-ink placeholder:text-ink-muted"
              />
            </div>

            {canPhoto && (
              <div className="space-y-2">
                <label className="section-label text-[10px] block">
                  Field Photograph (Field Officer / Admin, max 2 MB)
                </label>
                <label className="min-h-[44px] px-4 py-2.5 rounded-xl border border-dashed border-border-strong bg-secondary/50 hover:bg-secondary cursor-pointer flex items-center justify-center gap-2 text-xs font-semibold text-ink transition-colors">
                  <Upload className="w-4 h-4 text-accent" />
                  <span>{photoDataUrl ? 'Replace Photo Attachment' : 'Attach PNG / JPEG / WEBP Photo'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handlePhotoChange}
                    className="sr-only"
                  />
                </label>
                {photoDataUrl && (
                  <img
                    src={photoDataUrl}
                    alt="Selected incident preview"
                    className="w-full max-h-36 object-cover rounded-xl border border-border"
                  />
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={!user || submitting}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2"
            >
              <Camera className="w-4 h-4" />
              <span>{submitting ? 'Submitting…' : 'Submit Field Report'}</span>
            </button>
          </form>
        </Card>

        {pickMode === 'report' && (
          <NerMap
            network={network}
            snapshot={snapshot}
            pickMode="report"
            reduceMotion={reduceMotion}
            focusRequest={focusRequest}
            onPickLocation={(_, payload) => {
              if (payload.edge_id) {
                setEdgeId(payload.edge_id);
                setPinnedCoords(null);
              } else if (payload.lat !== undefined) {
                setPinnedCoords({ lat: payload.lat, lon: payload.lon });
              }
              setPickMode(null);
              onToast?.('Pinned incident location.', 'info');
            }}
            className="h-[260px]"
          />
        )}
      </div>

      {/* Right: Verification Queue */}
      <div className="lg:col-span-7 space-y-4">
        <Card className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="section-label text-[10px]">Admin Verification Queue</div>
              <h2 className="text-lg font-extrabold text-ink">Incoming Field Reports</h2>
            </div>
            <StatusPill variant={pendingCount > 0 ? 'warn' : 'safe'}>
              {pendingCount} pending
            </StatusPill>
          </div>

          {reports.length === 0 ? (
            <EmptyState
              icon={Camera}
              title="No field reports submitted yet"
              description="Submit a geo-tagged observation on the left to test verification and photo preview."
            />
          ) : (
            <div className="space-y-3">
              {reports.map((rep) => (
                <div
                  key={rep.id}
                  className="rounded-2xl border border-border bg-secondary/40 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-xs font-bold text-accent">#{rep.id}</span>{' '}
                      <span className="text-sm font-bold text-ink">
                        {rep.incident_type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                      </span>
                      <span className="text-xs text-ink-secondary">
                        {' '}
                        · {edgeNameMap[rep.edge_id] || rep.edge_id}
                      </span>
                    </div>
                    <StatusPill
                      variant={
                        rep.status === 'verified'
                          ? 'safe'
                          : rep.status === 'rejected'
                          ? 'rejected'
                          : 'warn'
                      }
                    >
                      {rep.status.toUpperCase()}
                    </StatusPill>
                  </div>

                  <p className="text-xs text-ink-secondary leading-relaxed">{rep.description}</p>

                  {rep.photo_filename && (
                    <button
                      type="button"
                      onClick={() => setLightboxPhoto(`/api/reports/${rep.id}/photo`)}
                      className="block w-full max-w-xs overflow-hidden rounded-xl border border-border hover:border-accent transition-colors"
                    >
                      <img
                        src={`/api/reports/${rep.id}/photo`}
                        alt={`Report #${rep.id} field photograph`}
                        className="w-full h-32 object-cover"
                      />
                    </button>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/70">
                    <span className="text-[11px] font-mono text-ink-muted">
                      By {rep.reporter_username} ({rep.reporter_role}) · {rep.created_at}
                    </span>

                    {isAdmin && rep.status === 'unverified' && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleVerify(rep.id, 'verify')}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-risk-safe text-white text-xs font-bold inline-flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Verify</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleVerify(rep.id, 'reject')}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-border bg-surface hover:bg-risk-high-bg hover:text-risk-high text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={Boolean(lightboxPhoto)}
        onClose={() => setLightboxPhoto(null)}
        title="Field Report Photo Evidence"
        maxWidth="max-w-2xl"
      >
        {lightboxPhoto && (
          <img src={lightboxPhoto} alt="Full size field report attachment" className="w-full rounded-xl" />
        )}
      </Modal>
    </div>
  );
}

/* ==================== 3. ANALYTICS, ACCESSIBILITY & EMERGENCY MODE ==================== */
function SvgLineChart({ title, series, history, unit = '' }) {
  const w = 480;
  const h = 175;
  const padL = 42;
  const padR = 16;
  const padT = 24;
  const padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const vals = series.flatMap((s) => history.map((pt) => Number(pt[s.key] || 0)));
  const maxVal = Math.max(1, ...vals);

  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="section-label">{title}</span>
        <div className="flex items-center gap-3 text-[11px] font-semibold">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5 text-ink-secondary">
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto" role="img" aria-label={title}>
        {[0, 1, 2, 3, 4].map((i) => {
          const y = padT + (innerH * i) / 4;
          const v = (maxVal * (4 - i)) / 4;
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#E3E8EF" strokeWidth="1" />
              <text
                x={padL - 6}
                y={y + 3.5}
                fontSize="10"
                fill="#64748B"
                textAnchor="end"
                fontFamily="JetBrains Mono, monospace"
              >
                {v.toFixed(maxVal >= 10 ? 0 : 1)}
                {unit}
              </text>
            </g>
          );
        })}

        {series.map((s) => {
          if (!history.length) return null;
          const pts = history.map((pt, idx) => {
            const x =
              padL + (history.length === 1 ? innerW / 2 : (innerW * idx) / (history.length - 1));
            const y = padT + innerH - (Number(pt[s.key] || 0) / maxVal) * innerH;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          });
          const last = pts[pts.length - 1].split(',');
          return (
            <g key={s.key}>
              {pts.length > 1 && (
                <polyline
                  fill="none"
                  stroke={s.color}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={pts.join(' ')}
                />
              )}
              <circle cx={last[0]} cy={last[1]} r="4" fill={s.color} stroke="#FFFFFF" strokeWidth="1.5" />
            </g>
          );
        })}

        {history.length > 0 && (
          <>
            <text x={padL} y={h - 6} fontSize="10" fill="#64748B" fontFamily="JetBrains Mono, monospace">
              T+{history[0].tick}
            </text>
            <text
              x={w - padR}
              y={h - 6}
              fontSize="10"
              fill="#64748B"
              textAnchor="end"
              fontFamily="JetBrains Mono, monospace"
            >
              T+{history[history.length - 1].tick}
            </text>
          </>
        )}
      </svg>
    </Card>
  );
}

export function AnalyticsAccessScreen({
  snapshot,
  user,
  onToast,
  onFocusNode,
  onNavigate,
}) {
  const [townSearch, setTownSearch] = useState('');
  const [togglingEmerg, setTogglingEmerg] = useState(false);

  const isAdmin = user?.role === 'admin';
  const emergOn = Boolean(snapshot?.settings?.emergency_mode);
  const conn = snapshot?.connectivity || {};
  const history = snapshot?.metrics_history || [];

  const filteredSettlements = useMemo(() => {
    const q = townSearch.trim().toLowerCase();
    return (conn.settlements || []).filter(
      (s) => !q || s.name.toLowerCase().includes(q) || s.state.toLowerCase().includes(q)
    );
  }, [conn, townSearch]);

  const toggleEmergency = async () => {
    setTogglingEmerg(true);
    try {
      await apiFetch('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify({ emergency_mode: !emergOn }),
      });
      onToast?.(!emergOn ? 'Emergency Hospital Mode ACTIVATED.' : 'Emergency Mode deactivated.', !emergOn ? 'critical' : 'info');
    } catch (err) {
      onToast?.(err.message, 'critical');
    } finally {
      setTogglingEmerg(false);
    }
  };

  const timelineItems = (snapshot?.logs || []).slice(0, 12).map((lg) => ({
    id: lg.id,
    tag: `${lg.category.toUpperCase()} · T+${lg.tick}`,
    time: lg.created_at,
    severity: lg.severity,
    text: lg.message,
  }));

  return (
    <div className="space-y-5">
      {/* Emergency Hospital Mode Banner Card */}
      <Card
        className={`flex flex-wrap items-center justify-between gap-4 ${
          emergOn ? 'border-red-300 bg-red-50/45 pattern-hazard-stripe' : ''
        }`}
      >
        <div className="flex items-center gap-3.5">
          <div
            className={`w-11 h-11 rounded-2xl flex items-center justify-center ${
              emergOn ? 'bg-risk-high text-white' : 'bg-red-50 text-risk-high border border-red-200'
            }`}
          >
            <HeartPulse className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="section-label text-[10px]">Medical Lifeline Routing</span>
              <StatusPill variant={emergOn ? 'high' : 'safe'} pulse={emergOn}>
                {emergOn ? 'EMERGENCY ACTIVE' : 'Standard Mode'}
              </StatusPill>
            </div>
            <h1 className="text-lg font-extrabold text-ink mt-0.5">
              Hospital Accessibility &amp; Resilience Analytics
            </h1>
          </div>
        </div>

        <button
          type="button"
          disabled={!isAdmin || togglingEmerg}
          onClick={toggleEmergency}
          className={`min-h-[44px] px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-all ${
            emergOn
              ? 'bg-surface border border-border text-ink hover:bg-secondary'
              : 'bg-risk-high text-white hover:bg-red-800 disabled:opacity-45'
          }`}
        >
          <ShieldAlert className="w-4 h-4" />
          <span>{emergOn ? 'Disable Emergency Mode' : 'Enable Emergency Hospital Mode'}</span>
        </button>
      </Card>

      {/* Emergency Hospital Routing Results */}
      {snapshot?.emergency && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {(snapshot.emergency.unreachable_hospitals || []).map((h) => (
            <Card key={h.hospital_id} className="p-4 border-red-300 bg-risk-high-bg/50 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-risk-high">{h.name}</span>
                <StatusPill variant="blocked">UNREACHABLE</StatusPill>
              </div>
              <div className="text-xs text-ink-secondary">
                {h.state} · {h.tier} · {h.beds} beds (coords approximate)
              </div>
            </Card>
          ))}
          {(snapshot.emergency.reachable_hospitals || []).slice(0, 6).map((h) => (
            <Card key={h.hospital_id} className="p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-ink truncate">{h.name}</span>
                <StatusPill variant="safe">REACHABLE</StatusPill>
              </div>
              <div className="text-xs text-ink-secondary font-mono">
                Hub: {h.assigned_hub} · {h.distance_km} km · ETA {formatDuration(h.eta_mins)}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <SvgLineChart
          title="Network Risk Over Time"
          history={history}
          series={[
            { key: 'avg_network_risk', label: 'Avg R(s,t)', color: '#0E7C86' },
            { key: 'max_network_risk', label: 'Peak R(s,t)', color: '#B45309' },
          ]}
        />
        <SvgLineChart
          title="Connectivity Index & Delay Avoided"
          history={history}
          series={[
            { key: 'avg_connectivity_index', label: 'Connectivity (0–100)', color: '#15803D' },
            { key: 'avg_delay_avoided_mins', label: 'Avg Delay Avoided (m)', color: '#0E7C86' },
          ]}
        />
      </div>

      {/* Bottlenecks + Settlements + Audit Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Bottlenecks */}
        <Card className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="section-label">Corridor Bottlenecks</span>
            <BarChart3 className="w-4 h-4 text-accent" />
          </div>
          {(snapshot?.bottlenecks || []).length === 0 ? (
            <EmptyState
              title="No corridor failures recorded"
              description="Triggered disruptions and blocked segments accumulate here."
            />
          ) : (
            <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
              {(snapshot.bottlenecks || []).map((b) => {
                const rm = getRiskMeta(b.current_risk, b.is_blocked);
                const failText = `${b.failure_count} ${b.failure_count === 1 ? 'failure' : 'failures'}`;
                return (
                  <div
                    key={b.edge_id}
                    className="rounded-xl border border-border bg-secondary/45 p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-ink truncate">
                        {shortName(b.road_name)}
                      </span>
                      <StatusPill variant={b.is_blocked ? 'high' : rm.tier === 'high' ? 'high' : 'warn'}>
                        {failText}
                      </StatusPill>
                    </div>
                    <div className="text-[11px] text-ink-secondary font-mono">
                      {b.district_name} · Delay {formatDuration(b.total_delay_caused_mins)} · R={b.current_risk}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Searchable Settlement Accessibility Index */}
        <Card className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="section-label">Settlement Index (0–100)</span>
            <span className="font-mono text-xs font-bold text-accent">
              Avg {conn.average_connectivity_index ?? 100}
            </span>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={townSearch}
              onChange={(e) => setTownSearch(e.target.value)}
              placeholder="Filter 38 towns or states…"
              className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-border bg-secondary/55 text-xs font-medium text-ink"
            />
          </div>
          <div className="space-y-2 max-h-[310px] overflow-y-auto pr-1">
            {filteredSettlements.map((s) => (
              <button
                key={s.node_id}
                type="button"
                onClick={() => {
                  onFocusNode?.(s);
                  onNavigate?.('command');
                }}
                className="w-full text-left rounded-xl border border-border bg-secondary/40 hover:bg-secondary p-2.5 flex items-center justify-between gap-2 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-ink truncate">{shortName(s.name)}</div>
                  <div className="text-[11px] text-ink-secondary">
                    {s.state} · {s.open_road_links}/{s.total_road_links} open links
                  </div>
                </div>
                <StatusPill
                  variant={
                    s.connectivity_index < 40
                      ? 'high'
                      : s.connectivity_index < 75
                      ? 'warn'
                      : 'safe'
                  }
                >
                  {s.connectivity_index}
                </StatusPill>
              </button>
            ))}
          </div>
        </Card>

        {/* System Event Timeline */}
        <Card className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="section-label">Event &amp; Audit Timeline</span>
            <AlertTriangle className="w-4 h-4 text-ink-secondary" />
          </div>
          <div className="max-h-[360px] overflow-y-auto pr-1">
            <Timeline items={timelineItems} />
          </div>
        </Card>
      </div>
    </div>
  );
}
