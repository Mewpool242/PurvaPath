from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

from backend.config_loader import DATA_DIR

DEFAULT_DB_PATH = DATA_DIR / "ner_platform.sqlite"
UPLOADS_DIR = DATA_DIR / "uploads"
_DB_LOCK = threading.RLock()


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


class Database:
    """Thread-safe SQLite database covering users, missions, vehicles, events, alerts, reports, bottlenecks, and metrics."""

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path or DEFAULT_DB_PATH
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
        self.init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        with _DB_LOCK:
            conn = sqlite3.connect(str(self.db_path), timeout=10.0, check_same_thread=False)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA foreign_keys=ON;")
            try:
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL CHECK (role IN ('driver', 'citizen', 'field_officer', 'admin')),
                    full_name TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    username TEXT NOT NULL,
                    role TEXT NOT NULL,
                    full_name TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS sim_settings (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    alpha REAL NOT NULL DEFAULT 0.8,
                    season TEXT NOT NULL DEFAULT 'pre_monsoon',
                    category_filter TEXT NOT NULL DEFAULT 'all',
                    weather_provider TEXT NOT NULL DEFAULT 'simulated',
                    emergency_mode INTEGER NOT NULL DEFAULT 0,
                    relief_hubs_json TEXT NOT NULL DEFAULT '["guwahati","silchar","siliguri","dimapur"]',
                    auto_random INTEGER NOT NULL DEFAULT 0,
                    speed_multiplier REAL NOT NULL DEFAULT 1.0,
                    seed INTEGER NOT NULL DEFAULT 42,
                    tick_count INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS active_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_type TEXT NOT NULL,
                    edge_id TEXT NOT NULL,
                    district_id TEXT NOT NULL,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    severity INTEGER NOT NULL,
                    duration_ticks INTEGER NOT NULL,
                    remaining_ticks INTEGER NOT NULL,
                    rain_boost_mm REAL NOT NULL,
                    blocks_road INTEGER NOT NULL DEFAULT 0,
                    description TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT 'manual',
                    created_by TEXT NOT NULL DEFAULT 'system',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS incident_reports (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    reporter_username TEXT NOT NULL,
                    reporter_role TEXT NOT NULL,
                    incident_type TEXT NOT NULL,
                    edge_id TEXT NOT NULL,
                    district_id TEXT NOT NULL,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    severity INTEGER NOT NULL DEFAULT 2,
                    description TEXT NOT NULL,
                    photo_filename TEXT,
                    status TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified', 'verified', 'rejected')),
                    reviewed_by TEXT,
                    created_at TEXT NOT NULL,
                    reviewed_at TEXT
                );

                CREATE TABLE IF NOT EXISTS missions (
                    id TEXT PRIMARY KEY,
                    driver_username TEXT NOT NULL,
                    source_node TEXT NOT NULL,
                    destination_node TEXT NOT NULL,
                    cargo_id TEXT NOT NULL,
                    priority TEXT NOT NULL DEFAULT 'normal',
                    deadline_mins REAL NOT NULL,
                    elapsed_mins REAL NOT NULL DEFAULT 0.0,
                    eta_mins REAL NOT NULL,
                    risk_score REAL NOT NULL,
                    factor_breakdown_json TEXT NOT NULL DEFAULT '{}',
                    assigned_vehicle_id TEXT,
                    status TEXT NOT NULL,
                    deadline_at_risk INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS vehicles (
                    id TEXT PRIMARY KEY,
                    mission_id TEXT,
                    driver_username TEXT NOT NULL,
                    cargo_id TEXT NOT NULL,
                    priority TEXT NOT NULL DEFAULT 'normal',
                    source_node TEXT NOT NULL,
                    destination_node TEXT NOT NULL,
                    allow_limited_multimodal INTEGER NOT NULL DEFAULT 0,
                    current_edge_id TEXT,
                    edge_idx INTEGER NOT NULL DEFAULT 0,
                    edge_progress REAL NOT NULL DEFAULT 0.0,
                    route_nodes_json TEXT NOT NULL,
                    route_edges_json TEXT NOT NULL,
                    baseline_nodes_json TEXT NOT NULL,
                    baseline_edges_json TEXT NOT NULL,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    status TEXT NOT NULL,
                    delay_avoided_mins REAL NOT NULL DEFAULT 0.0,
                    delay_incurred_mins REAL NOT NULL DEFAULT 0.0,
                    reroute_count INTEGER NOT NULL DEFAULT 0,
                    last_reason TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS alerts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    alert_key TEXT UNIQUE NOT NULL,
                    alert_type TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    roles_json TEXT NOT NULL,
                    params_json TEXT NOT NULL,
                    message TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'acknowledged', 'resolved')),
                    is_read INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS bottleneck_stats (
                    edge_id TEXT PRIMARY KEY,
                    failure_count INTEGER NOT NULL DEFAULT 0,
                    total_delay_caused_mins REAL NOT NULL DEFAULT 0.0,
                    last_disrupted_at TEXT
                );

                CREATE TABLE IF NOT EXISTS event_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    tick INTEGER NOT NULL,
                    category TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    message TEXT NOT NULL,
                    details_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS metrics_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    tick INTEGER NOT NULL,
                    timestamp TEXT NOT NULL,
                    avg_network_risk REAL NOT NULL,
                    max_network_risk REAL NOT NULL,
                    active_events_count INTEGER NOT NULL,
                    blocked_segments_count INTEGER NOT NULL,
                    vehicles_rerouted_count INTEGER NOT NULL,
                    avg_delay_avoided_mins REAL NOT NULL,
                    avg_connectivity_index REAL NOT NULL,
                    isolated_settlements_count INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS decision_steps (
                    id TEXT PRIMARY KEY,
                    mission_id TEXT NOT NULL,
                    step_order INTEGER NOT NULL,
                    step_type TEXT NOT NULL,
                    title TEXT NOT NULL,
                    detail TEXT NOT NULL,
                    expected_impact TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
                    payload_json TEXT NOT NULL DEFAULT '{}',
                    decided_by TEXT,
                    decided_at TEXT,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS decision_audit_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    mission_id TEXT NOT NULL,
                    step_id TEXT NOT NULL,
                    step_type TEXT NOT NULL,
                    action TEXT NOT NULL,
                    actor_username TEXT NOT NULL,
                    actor_role TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    details_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL
                );
                """
            )
            cur = conn.execute("SELECT COUNT(*) AS cnt FROM sim_settings WHERE id=1")
            if cur.fetchone()["cnt"] == 0:
                conn.execute(
                    """
                    INSERT INTO sim_settings (
                        id, alpha, season, category_filter, weather_provider, emergency_mode,
                        relief_hubs_json, auto_random, speed_multiplier, seed, tick_count, updated_at
                    ) VALUES (1, 0.8, 'pre_monsoon', 'all', 'simulated', 0, '["guwahati","silchar","siliguri","dimapur"]', 0, 1.0, 42, 0, ?)
                    """,
                    (utc_now_iso(),),
                )

    def get_sim_settings(self) -> Dict[str, Any]:
        with self.connect() as conn:
            row = dict(conn.execute("SELECT * FROM sim_settings WHERE id=1").fetchone())
            row["relief_hubs"] = json.loads(row.pop("relief_hubs_json"))
            row["emergency_mode"] = bool(row["emergency_mode"])
            row["auto_random"] = bool(row["auto_random"])
            return row

    def update_sim_settings(self, **kwargs: Any) -> Dict[str, Any]:
        allowed = {
            "alpha",
            "season",
            "category_filter",
            "weather_provider",
            "emergency_mode",
            "relief_hubs_json",
            "auto_random",
            "speed_multiplier",
            "seed",
            "tick_count",
        }
        if "relief_hubs" in kwargs:
            kwargs["relief_hubs_json"] = json.dumps(kwargs.pop("relief_hubs"))
        updates = {k: v for k, v in kwargs.items() if k in allowed}
        if not updates:
            return self.get_sim_settings()
        updates["updated_at"] = utc_now_iso()
        cols = ", ".join(f"{k}=?" for k in updates)
        with self.connect() as conn:
            conn.execute(f"UPDATE sim_settings SET {cols} WHERE id=1", list(updates.values()))
        return self.get_sim_settings()

    # ---------- Events ----------
    def list_active_events(self) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            return [dict(r) for r in conn.execute("SELECT * FROM active_events ORDER BY id DESC").fetchall()]

    def add_active_event(self, ev: Dict[str, Any]) -> int:
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO active_events (
                    event_type, edge_id, district_id, lat, lon, severity,
                    duration_ticks, remaining_ticks, rain_boost_mm, blocks_road,
                    description, source, created_by, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ev["event_type"],
                    ev["edge_id"],
                    ev["district_id"],
                    ev["lat"],
                    ev["lon"],
                    int(ev["severity"]),
                    int(ev["duration_ticks"]),
                    int(ev["remaining_ticks"]),
                    float(ev["rain_boost_mm"]),
                    1 if ev.get("blocks_road") else 0,
                    ev["description"],
                    ev.get("source", "manual"),
                    ev.get("created_by", "system"),
                    utc_now_iso(),
                ),
            )
            return int(cur.lastrowid)

    def decrement_and_expire_events(self) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            conn.execute("UPDATE active_events SET remaining_ticks = remaining_ticks - 1")
            expired = [dict(r) for r in conn.execute("SELECT * FROM active_events WHERE remaining_ticks <= 0").fetchall()]
            if expired:
                conn.execute("DELETE FROM active_events WHERE remaining_ticks <= 0")
            return expired

    def clear_active_events(self) -> int:
        with self.connect() as conn:
            return conn.execute("DELETE FROM active_events").rowcount

    # ---------- Bottlenecks ----------
    def record_bottleneck_hit(self, edge_id: str, delay_mins: float) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO bottleneck_stats (edge_id, failure_count, total_delay_caused_mins, last_disrupted_at)
                VALUES (?, 1, ?, ?)
                ON CONFLICT(edge_id) DO UPDATE SET
                    failure_count = failure_count + 1,
                    total_delay_caused_mins = total_delay_caused_mins + excluded.total_delay_caused_mins,
                    last_disrupted_at = excluded.last_disrupted_at
                """,
                (edge_id, float(delay_mins), utc_now_iso()),
            )

    def add_bottleneck_delay_tick(self, edge_id: str, delay_increment: float) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO bottleneck_stats (edge_id, failure_count, total_delay_caused_mins, last_disrupted_at)
                VALUES (?, 0, ?, ?)
                ON CONFLICT(edge_id) DO UPDATE SET
                    total_delay_caused_mins = total_delay_caused_mins + excluded.total_delay_caused_mins
                """,
                (edge_id, float(delay_increment), utc_now_iso()),
            )

    def list_bottlenecks(self) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM bottleneck_stats ORDER BY failure_count DESC, total_delay_caused_mins DESC"
            ).fetchall()
            return [dict(r) for r in rows]

    # ---------- Reports ----------
    def list_reports(self, status: Optional[str] = None) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            if status:
                rows = conn.execute("SELECT * FROM incident_reports WHERE status=? ORDER BY id DESC", (status,)).fetchall()
            else:
                rows = conn.execute("SELECT * FROM incident_reports ORDER BY id DESC LIMIT 100").fetchall()
            return [dict(r) for r in rows]

    def add_report(self, rep: Dict[str, Any]) -> int:
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO incident_reports (
                    reporter_username, reporter_role, incident_type, edge_id, district_id,
                    lat, lon, severity, description, photo_filename, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified', ?)
                """,
                (
                    rep["reporter_username"],
                    rep["reporter_role"],
                    rep["incident_type"],
                    rep["edge_id"],
                    rep["district_id"],
                    rep["lat"],
                    rep["lon"],
                    int(rep.get("severity", 2)),
                    rep["description"],
                    rep.get("photo_filename"),
                    utc_now_iso(),
                ),
            )
            return int(cur.lastrowid)

    def get_report(self, report_id: int) -> Optional[Dict[str, Any]]:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM incident_reports WHERE id=?", (report_id,)).fetchone()
            return dict(row) if row else None

    def update_report_status(self, report_id: int, status: str, reviewer: str) -> Optional[Dict[str, Any]]:
        with self.connect() as conn:
            conn.execute(
                "UPDATE incident_reports SET status=?, reviewed_by=?, reviewed_at=? WHERE id=?",
                (status, reviewer, utc_now_iso(), report_id),
            )
            row = conn.execute("SELECT * FROM incident_reports WHERE id=?", (report_id,)).fetchone()
            return dict(row) if row else None

    def promote_nearby_consensus_reports(self, edge_id: str, min_distinct_reporters: int = 3) -> int:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT DISTINCT reporter_username FROM incident_reports WHERE edge_id=? AND status='unverified'",
                (edge_id,),
            ).fetchall()
            if len(rows) >= min_distinct_reporters:
                return conn.execute(
                    """
                    UPDATE incident_reports SET status='verified', reviewed_by=?, reviewed_at=?
                    WHERE edge_id=? AND status='unverified'
                    """,
                    (f"consensus_{len(rows)}_reporters", utc_now_iso(), edge_id),
                ).rowcount
            return 0

    # ---------- Missions & Vehicles ----------
    def list_missions(self) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute("SELECT * FROM missions ORDER BY created_at DESC").fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["factor_breakdown"] = json.loads(d.pop("factor_breakdown_json"))
                d["deadline_at_risk"] = bool(d["deadline_at_risk"])
                out.append(d)
            return out

    def upsert_mission(self, m: Dict[str, Any]) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO missions (
                    id, driver_username, source_node, destination_node, cargo_id, priority,
                    deadline_mins, elapsed_mins, eta_mins, risk_score, factor_breakdown_json,
                    assigned_vehicle_id, status, deadline_at_risk, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    elapsed_mins=excluded.elapsed_mins,
                    eta_mins=excluded.eta_mins,
                    risk_score=excluded.risk_score,
                    factor_breakdown_json=excluded.factor_breakdown_json,
                    assigned_vehicle_id=excluded.assigned_vehicle_id,
                    status=excluded.status,
                    deadline_at_risk=excluded.deadline_at_risk,
                    updated_at=excluded.updated_at
                """,
                (
                    m["id"],
                    m["driver_username"],
                    m["source_node"],
                    m["destination_node"],
                    m["cargo_id"],
                    m["priority"],
                    float(m["deadline_mins"]),
                    float(m.get("elapsed_mins", 0.0)),
                    float(m["eta_mins"]),
                    float(m["risk_score"]),
                    json.dumps(m.get("factor_breakdown", {})),
                    m.get("assigned_vehicle_id"),
                    m["status"],
                    1 if m.get("deadline_at_risk") else 0,
                    m.get("created_at") or utc_now_iso(),
                    utc_now_iso(),
                ),
            )

    def list_vehicles(self) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute("SELECT * FROM vehicles ORDER BY id ASC").fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["route_nodes"] = json.loads(d.pop("route_nodes_json"))
                d["route_edges"] = json.loads(d.pop("route_edges_json"))
                d["baseline_nodes"] = json.loads(d.pop("baseline_nodes_json"))
                d["baseline_edges"] = json.loads(d.pop("baseline_edges_json"))
                d["allow_limited_multimodal"] = bool(d["allow_limited_multimodal"])
                out.append(d)
            return out

    def upsert_vehicle(self, v: Dict[str, Any]) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO vehicles (
                    id, mission_id, driver_username, cargo_id, priority, source_node, destination_node,
                    allow_limited_multimodal, current_edge_id, edge_idx, edge_progress,
                    route_nodes_json, route_edges_json, baseline_nodes_json, baseline_edges_json,
                    lat, lon, status, delay_avoided_mins, delay_incurred_mins,
                    reroute_count, last_reason, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    mission_id=excluded.mission_id,
                    driver_username=excluded.driver_username,
                    cargo_id=excluded.cargo_id,
                    priority=excluded.priority,
                    source_node=excluded.source_node,
                    destination_node=excluded.destination_node,
                    allow_limited_multimodal=excluded.allow_limited_multimodal,
                    current_edge_id=excluded.current_edge_id,
                    edge_idx=excluded.edge_idx,
                    edge_progress=excluded.edge_progress,
                    route_nodes_json=excluded.route_nodes_json,
                    route_edges_json=excluded.route_edges_json,
                    baseline_nodes_json=excluded.baseline_nodes_json,
                    baseline_edges_json=excluded.baseline_edges_json,
                    lat=excluded.lat,
                    lon=excluded.lon,
                    status=excluded.status,
                    delay_avoided_mins=excluded.delay_avoided_mins,
                    delay_incurred_mins=excluded.delay_incurred_mins,
                    reroute_count=excluded.reroute_count,
                    last_reason=excluded.last_reason,
                    updated_at=excluded.updated_at
                """,
                (
                    v["id"],
                    v.get("mission_id"),
                    v["driver_username"],
                    v["cargo_id"],
                    v.get("priority", "normal"),
                    v["source_node"],
                    v["destination_node"],
                    1 if v.get("allow_limited_multimodal") else 0,
                    v.get("current_edge_id"),
                    int(v.get("edge_idx", 0)),
                    float(v.get("edge_progress", 0.0)),
                    json.dumps(v["route_nodes"]),
                    json.dumps(v["route_edges"]),
                    json.dumps(v["baseline_nodes"]),
                    json.dumps(v["baseline_edges"]),
                    float(v["lat"]),
                    float(v["lon"]),
                    v["status"],
                    float(v.get("delay_avoided_mins", 0.0)),
                    float(v.get("delay_incurred_mins", 0.0)),
                    int(v.get("reroute_count", 0)),
                    v.get("last_reason", ""),
                    utc_now_iso(),
                ),
            )

    # ---------- Alerts ----------
    def sync_alerts(self, candidate_alerts: List[Dict[str, Any]]) -> None:
        now = utc_now_iso()
        active_keys = {a["alert_key"] for a in candidate_alerts}
        with self.connect() as conn:
            for c in candidate_alerts:
                existing = conn.execute(
                    "SELECT id, status FROM alerts WHERE alert_key=?", (c["alert_key"],)
                ).fetchone()
                if existing is None:
                    conn.execute(
                        """
                        INSERT INTO alerts (
                            alert_key, alert_type, severity, roles_json, params_json,
                            message, status, is_read, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)
                        """,
                        (
                            c["alert_key"],
                            c["alert_type"],
                            c["severity"],
                            json.dumps(c["roles"]),
                            json.dumps(c["params"]),
                            c["message"],
                            now,
                            now,
                        ),
                    )
                else:
                    conn.execute(
                        "UPDATE alerts SET severity=?, params_json=?, message=?, updated_at=? WHERE id=?",
                        (c["severity"], json.dumps(c["params"]), c["message"], now, existing["id"]),
                    )
            # Auto-resolve stale condition alerts that no longer hold (except historical report/reroute notices)
            rows = conn.execute("SELECT id, alert_key, alert_type, status FROM alerts WHERE status='active'").fetchall()
            for r in rows:
                if r["alert_type"] not in ("new_verified_report", "delayed_delivery") and r["alert_key"] not in active_keys:
                    conn.execute("UPDATE alerts SET status='resolved', updated_at=? WHERE id=?", (now, r["id"]))

    def list_alerts(self) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute("SELECT * FROM alerts ORDER BY id DESC LIMIT 100").fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["roles"] = json.loads(d.pop("roles_json"))
                d["params"] = json.loads(d.pop("params_json"))
                d["is_read"] = bool(d["is_read"])
                out.append(d)
            return out

    def update_alert_status(self, alert_id: int, status: str) -> Optional[Dict[str, Any]]:
        with self.connect() as conn:
            conn.execute(
                "UPDATE alerts SET status=?, is_read=1, updated_at=? WHERE id=?",
                (status, utc_now_iso(), alert_id),
            )
            row = conn.execute("SELECT * FROM alerts WHERE id=?", (alert_id,)).fetchone()
            if not row:
                return None
            d = dict(row)
            d["roles"] = json.loads(d.pop("roles_json"))
            d["params"] = json.loads(d.pop("params_json"))
            d["is_read"] = bool(d["is_read"])
            return d

    # ---------- Logs & Metrics ----------
    def add_log(self, tick: int, category: str, severity: str, message: str, details: Dict[str, Any] | None = None) -> int:
        with self.connect() as conn:
            cur = conn.execute(
                "INSERT INTO event_logs (tick, category, severity, message, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (tick, category, severity, message, json.dumps(details or {}), utc_now_iso()),
            )
            return int(cur.lastrowid)

    def list_logs(self, limit: int = 50) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute("SELECT * FROM event_logs ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["details"] = json.loads(d.pop("details_json"))
                out.append(d)
            return out

    def add_metric_point(self, m: Dict[str, Any]) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO metrics_history (
                    tick, timestamp, avg_network_risk, max_network_risk,
                    active_events_count, blocked_segments_count,
                    vehicles_rerouted_count, avg_delay_avoided_mins,
                    avg_connectivity_index, isolated_settlements_count
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    int(m["tick"]),
                    m["timestamp"],
                    float(m["avg_network_risk"]),
                    float(m["max_network_risk"]),
                    int(m["active_events_count"]),
                    int(m["blocked_segments_count"]),
                    int(m["vehicles_rerouted_count"]),
                    float(m["avg_delay_avoided_mins"]),
                    float(m["avg_connectivity_index"]),
                    int(m["isolated_settlements_count"]),
                ),
            )
            conn.execute(
                "DELETE FROM metrics_history WHERE id NOT IN (SELECT id FROM metrics_history ORDER BY id DESC LIMIT 120)"
            )

    def list_metrics_history(self, limit: int = 60) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM (SELECT * FROM metrics_history ORDER BY id DESC LIMIT ?) ORDER BY id ASC", (limit,)
            ).fetchall()
            return [dict(r) for r in rows]

    def clear_runtime_tables(self) -> None:
        with self.connect() as conn:
            conn.execute("DELETE FROM active_events")
            conn.execute("DELETE FROM incident_reports")
            conn.execute("DELETE FROM missions")
            conn.execute("DELETE FROM vehicles")
            conn.execute("DELETE FROM alerts")
            conn.execute("DELETE FROM bottleneck_stats")
            conn.execute("DELETE FROM metrics_history")
            conn.execute("DELETE FROM event_logs")
            conn.execute("DELETE FROM decision_steps")
            conn.execute("DELETE FROM decision_audit_log")

    # ---------- Decision Centre ----------
    def list_decision_steps(self, mission_id: str) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM decision_steps WHERE mission_id=? ORDER BY step_order ASC",
                (mission_id,),
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["payload"] = json.loads(d.pop("payload_json"))
                out.append(d)
            return out

    def get_decision_step(self, mission_id: str, step_id: str) -> Optional[Dict[str, Any]]:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM decision_steps WHERE mission_id=? AND id=?",
                (mission_id, step_id),
            ).fetchone()
            if not row:
                return None
            d = dict(row)
            d["payload"] = json.loads(d.pop("payload_json"))
            return d

    def upsert_decision_step(self, step: Dict[str, Any]) -> None:
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO decision_steps (
                    id, mission_id, step_order, step_type, title, detail,
                    expected_impact, status, payload_json, decided_by, decided_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    step_order=excluded.step_order,
                    step_type=excluded.step_type,
                    title=excluded.title,
                    detail=excluded.detail,
                    expected_impact=excluded.expected_impact,
                    payload_json=excluded.payload_json,
                    updated_at=excluded.updated_at
                """,
                (
                    step["id"],
                    step["mission_id"],
                    int(step["step_order"]),
                    step["step_type"],
                    step["title"],
                    step["detail"],
                    step["expected_impact"],
                    step.get("status", "pending"),
                    json.dumps(step.get("payload", {})),
                    step.get("decided_by"),
                    step.get("decided_at"),
                    now,
                ),
            )

    def set_decision_step_status(
        self,
        mission_id: str,
        step_id: str,
        status: str,
        decided_by: str,
    ) -> Optional[Dict[str, Any]]:
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                "UPDATE decision_steps SET status=?, decided_by=?, decided_at=?, updated_at=? WHERE mission_id=? AND id=?",
                (status, decided_by, now, now, mission_id, step_id),
            )
            row = conn.execute(
                "SELECT * FROM decision_steps WHERE mission_id=? AND id=?",
                (mission_id, step_id),
            ).fetchone()
            if not row:
                return None
            d = dict(row)
            d["payload"] = json.loads(d.pop("payload_json"))
            return d

    def add_decision_audit(
        self,
        mission_id: str,
        step_id: str,
        step_type: str,
        action: str,
        actor_username: str,
        actor_role: str,
        summary: str,
        details: Dict[str, Any] | None = None,
    ) -> int:
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO decision_audit_log (
                    mission_id, step_id, step_type, action, actor_username,
                    actor_role, summary, details_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    mission_id,
                    step_id,
                    step_type,
                    action,
                    actor_username,
                    actor_role,
                    summary,
                    json.dumps(details or {}),
                    utc_now_iso(),
                ),
            )
            return int(cur.lastrowid)

    def list_decision_audit(self, mission_id: Optional[str] = None, limit: int = 50) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            if mission_id:
                rows = conn.execute(
                    "SELECT * FROM decision_audit_log WHERE mission_id=? ORDER BY id DESC LIMIT ?",
                    (mission_id, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM decision_audit_log ORDER BY id DESC LIMIT ?",
                    (limit,),
                ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["details"] = json.loads(d.pop("details_json"))
                out.append(d)
            return out
