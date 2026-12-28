from __future__ import annotations

import asyncio
import json
import math
import random
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

from backend.alerts import generate_state_alerts
from backend.config_loader import PlatformConfig
from backend.connectivity import compute_connectivity_index
from backend.db import Database, utc_now_iso
from backend.geometry import load_or_build_geometry_cache
from backend.ml_predictor import DisruptionMLPredictor
from backend.risk_engine import SegmentState, evaluate_network_risk
from backend.routing_engine import compute_emergency_hospital_routes, plan_routes


def _interpolate_edge_position(poly: List[List[float]], forward: bool, progress: float) -> Tuple[float, float]:
    pts = poly if forward else list(reversed(poly))
    if len(pts) < 2:
        return pts[0][0], pts[0][1]
    t = max(0.0, min(1.0, progress))
    seg_lens = []
    total_len = 0.0
    for i in range(len(pts) - 1):
        d = math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
        seg_lens.append(d)
        total_len += d
    if total_len <= 1e-9:
        return pts[0][0], pts[0][1]
    target = t * total_len
    acc = 0.0
    for i, d in enumerate(seg_lens):
        if acc + d >= target or i == len(seg_lens) - 1:
            local_t = ((target - acc) / d) if d > 1e-9 else 0.0
            lat = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * local_t
            lon = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * local_t
            return round(lat, 5), round(lon, 5)
        acc += d
    return pts[-1][0], pts[-1][1]


class SimulationManager:
    """Central state coordinator: risk, ML predictions, missions, vehicles, alerts, emergency routing, bottlenecks, SSE."""

    def __init__(self, db: Database, config: PlatformConfig, fetch_osrm: bool = False) -> None:
        self.db = db
        self.config = config
        self.geometries = load_or_build_geometry_cache(config, fetch_osrm=fetch_osrm)
        self.ml_predictor = DisruptionMLPredictor(config)
        self._lock = threading.RLock()
        self._rng = random.Random(self.db.get_sim_settings()["seed"])
        self._subscribers: List[Tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = []
        self._bg_thread: Optional[threading.Thread] = None
        self._stop_flag = False

        self.segments: Dict[str, SegmentState] = {}
        self.district_summary: Dict[str, Dict[str, Any]] = {}
        self.weather_meta: Dict[str, Any] = {}
        self.connectivity_summary: Dict[str, Any] = {}
        self.ml_summary: Dict[str, Any] = {}
        self.emergency_summary: Optional[Dict[str, Any]] = None
        self.last_reroute_event: Optional[Dict[str, Any]] = None
        self._reroute_seq: int = 0

        self._ensure_initial_seed()
        self.recompute_all(record_metric=True)

    def _ensure_initial_seed(self) -> None:
        if not self.db.list_vehicles():
            self.recompute_risk_only()
            self.create_mission_and_dispatch(
                driver_username="driver1",
                source="siliguri",
                destination="guwahati",
                cargo_id="food_grains",
                priority="normal",
                deadline_mins=900.0,
                allow_limited_multimodal=False,
                dispatch=True,
                vehicle_id="TRUCK-NER-00",
                mission_id="MSN-SEED-00",
                log_dispatch=False,
            )
        if not self.db.list_logs(limit=1):
            self.db.add_log(
                0,
                "system",
                "info",
                f"{self.config.app_name} initialized (Simulated telemetry active).",
            )

    def recompute_risk_only(self) -> None:
        settings = self.db.get_sim_settings()
        events = self.db.list_active_events()
        verified_reports = self.db.list_reports(status="verified")
        self.segments, self.district_summary, self.weather_meta = evaluate_network_risk(
            self.config,
            events,
            verified_reports,
            alpha=float(settings["alpha"]),
            season=settings["season"],
            weather_provider_id=settings.get("weather_provider", "simulated"),
        )

    def _compute_supply_gaps(self, missions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        prio_order = {"critical": 1, "high": 2, "normal": 3}
        gaps = []
        for m in missions:
            if m["status"] == "COMPLETED":
                continue
            delay = round(max(0.0, float(m["eta_mins"]) - float(m["deadline_mins"])), 1)
            is_gap = m["status"] in ("BLOCKED", "DEADLINE_AT_RISK", "REROUTED") or m["deadline_at_risk"] or m["risk_score"] >= 1.05
            if not is_gap:
                continue
            cargo_meta = self.config.cargo_types.get(m["cargo_id"], {})
            dst_node = self.config.nodes.get(m["destination_node"], {})
            gaps.append({
                "mission_id": m["id"],
                "destination": dst_node.get("name", m["destination_node"]),
                "state": dst_node.get("state", ""),
                "cargo_id": m["cargo_id"],
                "cargo_label": cargo_meta.get("label", m["cargo_id"]),
                "cargo_priority_rank": cargo_meta.get("priority", 6),
                "mission_priority": m["priority"],
                "status": m["status"],
                "eta_mins": m["eta_mins"],
                "deadline_mins": m["deadline_mins"],
                "delay_over_deadline_mins": delay,
                "risk_score": m["risk_score"],
            })
        gaps.sort(key=lambda g: (prio_order.get(g["mission_priority"], 3), g["cargo_priority_rank"], -g["delay_over_deadline_mins"]))
        return gaps

    def _build_bottlenecks_view(self) -> List[Dict[str, Any]]:
        stats = self.db.list_bottlenecks()
        out = []
        for row in stats[:15]:
            seg = self.segments.get(row["edge_id"])
            if not seg:
                continue
            out.append({
                "edge_id": row["edge_id"],
                "road_name": seg.road_name,
                "district_name": seg.district_name,
                "is_bridge": seg.is_bridge,
                "failure_count": row["failure_count"],
                "total_delay_caused_mins": round(float(row["total_delay_caused_mins"]), 1),
                "current_risk": seg.risk_score,
                "is_blocked": seg.is_blocked,
                "last_disrupted_at": row["last_disrupted_at"],
            })
        return out

    def recompute_all(self, record_metric: bool = False) -> List[Dict[str, Any]]:
        with self._lock:
            settings = self.db.get_sim_settings()
            self.recompute_risk_only()
            reroute_alerts = self._check_and_reroute_vehicles()
            self._refresh_missions_from_vehicles()
            self.connectivity_summary = compute_connectivity_index(self.config, self.segments)
            self.ml_summary = self.ml_predictor.predict_segments(self.segments)

            if settings.get("emergency_mode"):
                self.emergency_summary = compute_emergency_hospital_routes(
                    self.config, self.segments, self.geometries, relief_hubs=settings.get("relief_hubs")
                )
            else:
                self.emergency_summary = None

            missions = self.db.list_missions()
            vehicles = self.db.list_vehicles()
            reports = self.db.list_reports()
            candidates = generate_state_alerts(
                self.config, self.segments, self.connectivity_summary, missions, vehicles, reports
            )
            self.db.sync_alerts(candidates)

            if record_metric:
                self._record_metrics_snapshot()
            return reroute_alerts

    def _refresh_missions_from_vehicles(self) -> None:
        vehicles_by_mission = {v["mission_id"]: v for v in self.db.list_vehicles() if v.get("mission_id")}
        for m in self.db.list_missions():
            v = vehicles_by_mission.get(m["id"])
            if not v:
                continue
            if v["status"] == "ARRIVED":
                m["status"] = "COMPLETED"
                m["eta_mins"] = round(float(m["elapsed_mins"]), 1)
                m["deadline_at_risk"] = False
            elif v["status"] == "BLOCKED_WAITING":
                m["status"] = "BLOCKED"
                m["deadline_at_risk"] = True
            else:
                rem_edges = v["route_edges"][v["edge_idx"]:]
                cargo = self.config.cargo_types.get(v["cargo_id"], self.config.cargo_types["general"])
                sf = float(cargo.get("speed_factor", 1.0))
                rem_eta = 0.0
                rem_risk_w = 0.0
                rem_dist = 0.0
                for idx_offset, eid in enumerate(rem_edges):
                    seg = self.segments.get(eid)
                    if not seg:
                        continue
                    frac = (1.0 - float(v["edge_progress"])) if idx_offset == 0 else 1.0
                    d = seg.distance_km * frac
                    rem_dist += d
                    rem_eta += (d / max(seg.speed_kmh * sf, 10.0)) * 60.0 + seg.disruption_delay_mins * frac
                    rem_risk_w += seg.risk_score * d
                total_eta = round(float(m["elapsed_mins"]) + rem_eta, 1)
                avg_r = round(rem_risk_w / rem_dist, 3) if rem_dist > 0 else m["risk_score"]
                at_risk = total_eta > float(m["deadline_mins"])
                m["eta_mins"] = total_eta
                m["risk_score"] = avg_r
                m["deadline_at_risk"] = at_risk
                if v["status"] == "REROUTED":
                    m["status"] = "DEADLINE_AT_RISK" if at_risk else "REROUTED"
                elif at_risk:
                    m["status"] = "DEADLINE_AT_RISK"
                else:
                    m["status"] = "ACTIVE"
            self.db.upsert_mission(m)

    def _record_metrics_snapshot(self) -> None:
        settings = self.db.get_sim_settings()
        road_segs = [s for s in self.segments.values() if s.operational_status != "proposed"]
        avg_risk = round(sum(s.risk_score for s in road_segs) / len(road_segs), 3) if road_segs else 0.0
        max_risk = round(max((s.risk_score for s in road_segs), default=0.0), 3)
        blocked_count = sum(1 for s in road_segs if s.is_blocked)
        events = self.db.list_active_events()
        vehicles = self.db.list_vehicles()
        rerouted_vehicles = [v for v in vehicles if v["reroute_count"] > 0]
        avg_delay_avoided = (
            round(sum(v["delay_avoided_mins"] for v in vehicles) / len(vehicles), 1) if vehicles else 0.0
        )
        self.db.add_metric_point(
            {
                "tick": settings["tick_count"],
                "timestamp": utc_now_iso(),
                "avg_network_risk": avg_risk,
                "max_network_risk": max_risk,
                "active_events_count": len(events),
                "blocked_segments_count": blocked_count,
                "vehicles_rerouted_count": len(rerouted_vehicles),
                "avg_delay_avoided_mins": avg_delay_avoided,
                "avg_connectivity_index": self.connectivity_summary.get("average_connectivity_index", 100.0),
                "isolated_settlements_count": self.connectivity_summary.get("isolated_count", 0),
            }
        )

    def _check_and_reroute_vehicles(self) -> List[Dict[str, Any]]:
        alerts: List[Dict[str, Any]] = []
        tick = self.db.get_sim_settings()["tick_count"]

        for v in self.db.list_vehicles():
            if v["status"] == "ARRIVED":
                continue
            route_edges: List[str] = v["route_edges"]
            route_nodes: List[str] = v["route_nodes"]
            edge_idx: int = v["edge_idx"]
            cargo = self.config.cargo_types.get(v["cargo_id"], self.config.cargo_types["general"])
            prio = v.get("priority", "normal")
            max_ok = float(cargo["max_acceptable_risk"]) / (1.4 if prio == "critical" else 1.0)

            if edge_idx >= len(route_edges):
                continue

            remaining_edges = route_edges[edge_idx:]
            needs_reroute = False
            trigger_seg: Optional[SegmentState] = None
            for eid in remaining_edges:
                seg = self.segments.get(eid)
                if not seg:
                    continue
                if seg.is_blocked or seg.risk_score > max_ok:
                    needs_reroute = True
                    trigger_seg = seg
                    break

            if not needs_reroute:
                continue

            curr_seg = self.segments.get(route_edges[edge_idx])
            if curr_seg and (curr_seg.is_blocked or curr_seg.risk_score > max_ok):
                anchor_node = route_nodes[edge_idx]
                reset_progress = True
            else:
                anchor_node = route_nodes[edge_idx + 1]
                reset_progress = False

            new_plan = plan_routes(
                self.config,
                self.segments,
                self.geometries,
                anchor_node,
                v["destination_node"],
                cargo_id=v["cargo_id"],
                priority=prio,
                allow_limited_multimodal=v["allow_limited_multimodal"],
            )
            new_rec = new_plan.get("recommended_route")

            if not new_rec:
                v["status"] = "BLOCKED_WAITING"
                v["last_reason"] = (
                    f"All corridors to {self.config.nodes[v['destination_node']]['name']} blocked near "
                    f"{trigger_seg.district_name if trigger_seg else 'corridor'}"
                )
                self.db.upsert_vehicle(v)
                msg = f"{v['id']} halted: {v['last_reason']}"
                self.db.add_log(tick, "reroute", "critical", msg, {"vehicle_id": v["id"]})
                alerts.append({"type": "reroute", "severity": "critical", "vehicle_id": v["id"], "message": msg})
                continue

            if reset_progress:
                prefix_nodes = route_nodes[: edge_idx + 1]
                prefix_edges = route_edges[:edge_idx]
                new_edge_idx = edge_idx
                new_progress = 0.0
                n_lat = self.config.nodes[anchor_node]["lat"]
                n_lon = self.config.nodes[anchor_node]["lon"]
            else:
                prefix_nodes = route_nodes[: edge_idx + 2]
                prefix_edges = route_edges[: edge_idx + 1]
                new_edge_idx = edge_idx
                new_progress = v["edge_progress"]
                n_lat = v["lat"]
                n_lon = v["lon"]

            stitched_nodes = prefix_nodes + new_rec["node_ids"][1:]
            stitched_edges = prefix_edges + new_rec["edge_ids"]
            if stitched_edges == route_edges:
                continue

            base_plan = plan_routes(
                self.config,
                self.segments,
                self.geometries,
                v["source_node"],
                v["destination_node"],
                cargo_id=v["cargo_id"],
                priority=prio,
                allow_limited_multimodal=True,
            )
            delay_avoided = max(float(new_plan["delay_avoided_mins"]), float(base_plan["delay_avoided_mins"]))
            if delay_avoided == 0.0 and trigger_seg and trigger_seg.is_blocked:
                delay_avoided = round(trigger_seg.disruption_delay_mins, 1)

            old_rem_base = sum(
                (self.segments[e].distance_km / max(self.segments[e].speed_kmh, 10.0)) * 60.0
                for e in remaining_edges
                if e in self.segments
            )
            extra_drive_mins = round(max(0.0, new_rec["base_eta_mins"] - old_rem_base), 1)
            delay_incurred = round(extra_drive_mins + new_rec["disruption_delay_mins"], 1)

            v["route_nodes"] = stitched_nodes
            v["route_edges"] = stitched_edges
            v["edge_idx"] = new_edge_idx
            v["edge_progress"] = new_progress
            v["current_edge_id"] = stitched_edges[new_edge_idx] if new_edge_idx < len(stitched_edges) else None
            v["lat"] = n_lat
            v["lon"] = n_lon
            v["status"] = "REROUTED"
            v["reroute_count"] = int(v["reroute_count"]) + 1
            v["delay_avoided_mins"] = round(float(v["delay_avoided_mins"]) + delay_avoided, 1)
            v["delay_incurred_mins"] = round(float(v["delay_incurred_mins"]) + delay_incurred, 1)
            v["last_reason"] = new_rec["reason"]
            self.db.upsert_vehicle(v)
            self._reroute_seq += 1
            self.last_reroute_event = {
                "seq": self._reroute_seq,
                "mission_id": v.get("mission_id"),
                "vehicle_id": v["id"],
                "old_edges": route_edges,
                "new_edges": stitched_edges,
                "old_nodes": route_nodes,
                "new_nodes": stitched_nodes,
                "approved_by": "auto_router",
            }

            trig_name = trigger_seg.district_name if trigger_seg else "corridor disruption"
            msg = (
                f"{v['id']} auto-rerouted around {trig_name} ({new_rec['reason']}). "
                f"Detour +{delay_incurred:.0f}m | Est. blocked delay avoided {delay_avoided:.0f}m."
            )
            self.db.add_log(
                tick,
                "reroute",
                "warning",
                msg,
                {"vehicle_id": v["id"], "delay_avoided_mins": delay_avoided, "delay_incurred_mins": delay_incurred},
            )
            alerts.append(
                {
                    "type": "reroute",
                    "severity": "warning",
                    "vehicle_id": v["id"],
                    "message": msg,
                    "delay_avoided_mins": delay_avoided,
                    "delay_incurred_mins": delay_incurred,
                }
            )
        return alerts

    def create_mission_and_dispatch(
        self,
        driver_username: str,
        source: str,
        destination: str,
        cargo_id: str = "general",
        priority: str = "normal",
        deadline_mins: Optional[float] = None,
        allow_limited_multimodal: bool = False,
        route_index: int = 0,
        dispatch: bool = True,
        vehicle_id: Optional[str] = None,
        mission_id: Optional[str] = None,
        log_dispatch: bool = True,
    ) -> Dict[str, Any]:
        with self._lock:
            self.recompute_risk_only()
            plan = plan_routes(
                self.config,
                self.segments,
                self.geometries,
                source,
                destination,
                cargo_id=cargo_id,
                priority=priority,
                allow_limited_multimodal=allow_limited_multimodal,
            )
            routes = plan["routes"]
            if not routes:
                raise ValueError(f"No passable route found from {source} to {destination}.")
            chosen = routes[min(route_index, len(routes) - 1)]
            baseline = plan.get("baseline_route") or chosen

            if deadline_mins is None:
                # Default realistic deadline = baseline ETA + buffer by priority
                buf = 1.15 if priority == "critical" else 1.30 if priority == "high" else 1.50
                deadline_mins = round(baseline["base_eta_mins"] * buf, 1)

            m_count = len(self.db.list_missions()) + 1
            mid = mission_id or f"MSN-{m_count:03d}"
            vid = vehicle_id or f"TRUCK-{driver_username.upper()[:5]}-{len(self.db.list_vehicles()) + 1:02d}"
            at_risk = float(chosen["total_eta_mins"]) > float(deadline_mins)

            mission_doc = {
                "id": mid,
                "driver_username": driver_username,
                "source_node": source,
                "destination_node": destination,
                "cargo_id": cargo_id,
                "priority": priority,
                "deadline_mins": float(deadline_mins),
                "elapsed_mins": 0.0,
                "eta_mins": float(chosen["total_eta_mins"]),
                "risk_score": float(chosen["avg_risk_score"]),
                "factor_breakdown": chosen["factor_breakdown"],
                "assigned_vehicle_id": vid if dispatch else None,
                "status": "DEADLINE_AT_RISK" if (dispatch and at_risk) else ("ACTIVE" if dispatch else "PLANNED"),
                "deadline_at_risk": at_risk,
            }
            self.db.upsert_mission(mission_doc)

            vehicle_doc = None
            if dispatch:
                start_node = self.config.nodes[source]
                vehicle_doc = {
                    "id": vid,
                    "mission_id": mid,
                    "driver_username": driver_username,
                    "cargo_id": cargo_id,
                    "priority": priority,
                    "source_node": source,
                    "destination_node": destination,
                    "allow_limited_multimodal": allow_limited_multimodal or plan["multimodal_fallback_triggered"],
                    "current_edge_id": chosen["edge_ids"][0] if chosen["edge_ids"] else None,
                    "edge_idx": 0,
                    "edge_progress": 0.0,
                    "route_nodes": chosen["node_ids"],
                    "route_edges": chosen["edge_ids"],
                    "baseline_nodes": baseline["node_ids"],
                    "baseline_edges": baseline["edge_ids"],
                    "lat": start_node["lat"],
                    "lon": start_node["lon"],
                    "status": "REROUTED" if plan["rerouted_vs_baseline"] else "EN_ROUTE",
                    "delay_avoided_mins": float(plan["delay_avoided_mins"]),
                    "delay_incurred_mins": float(chosen["disruption_delay_mins"]),
                    "reroute_count": 1 if plan["rerouted_vs_baseline"] else 0,
                    "last_reason": chosen["reason"],
                }
                self.db.upsert_vehicle(vehicle_doc)

            if log_dispatch:
                tick = self.db.get_sim_settings()["tick_count"]
                src_name = self.config.nodes[source]["name"].split(" (")[0]
                dst_name = self.config.nodes[destination]["name"].split(" (")[0]
                self.db.add_log(
                    tick,
                    "system",
                    "info",
                    f"Mission {mid} [{priority.upper()} {plan['cargo_label']}]: {src_name} → {dst_name} | Vehicle {vid} dispatched (ETA {chosen['total_eta_mins']}m / Deadline {deadline_mins}m).",
                    {"mission_id": mid, "vehicle_id": vid},
                )
            self.recompute_all(record_metric=True)
            self.broadcast_state()
            return {"mission": mission_doc, "vehicle": vehicle_doc, "plan": plan}

    def trigger_disruption(
        self,
        event_type: str,
        edge_id: str,
        severity: int = 3,
        duration_ticks: Optional[int] = None,
        description: Optional[str] = None,
        source: str = "manual",
        created_by: str = "admin",
        broadcast: bool = True,
    ) -> Dict[str, Any]:
        with self._lock:
            if event_type not in self.config.disruption_types:
                raise ValueError(f"Unknown disruption type: {event_type}")
            if edge_id not in self.config.edges:
                raise ValueError(f"Unknown edge_id: {edge_id}")

            dtype = self.config.disruption_types[event_type]
            edge = self.config.edges[edge_id]
            district = self.config.districts[edge["district_id"]]

            if dtype.get("allowed_states") and district["state"] not in dtype["allowed_states"]:
                raise ValueError(
                    f"{dtype['label']} is restricted to {', '.join(dtype['allowed_states'])} only (cannot occur in {district['state']})."
                )
            if dtype.get("requires_bridge") and not edge.get("is_bridge"):
                raise ValueError(
                    f"{dtype['label']} requires an explicit bridge segment (e.g., Bogibeel, Saraighat, Kolia Bhomora, Naranarayan, Coronation, Barail Viaduct)."
                )

            u_n, v_n = self.config.nodes[edge["u"]], self.config.nodes[edge["v"]]
            mid_lat = round((u_n["lat"] + v_n["lat"]) / 2.0, 5)
            mid_lon = round((u_n["lon"] + v_n["lon"]) / 2.0, 5)

            dur = int(duration_ticks or dtype.get("default_duration_ticks", 45))
            sev = max(1, min(3, int(severity)))
            blocks = sev >= int(dtype.get("blocks_on_severity", 3))
            desc = description or f"{dtype['label']} on {edge['road_name']}"

            ev_id = self.db.add_active_event(
                {
                    "event_type": event_type,
                    "edge_id": edge_id,
                    "district_id": district["id"],
                    "lat": mid_lat,
                    "lon": mid_lon,
                    "severity": sev,
                    "duration_ticks": dur,
                    "remaining_ticks": dur,
                    "rain_boost_mm": float(dtype.get("rain_boost_mm", 0.0)),
                    "blocks_road": blocks,
                    "description": desc,
                    "source": source,
                    "created_by": created_by,
                }
            )
            self.db.record_bottleneck_hit(edge_id, float(dtype.get("congestion_delay_mins", 35.0) or (45.0 * sev)))

            tick = self.db.get_sim_settings()["tick_count"]
            self.db.add_log(
                tick,
                "hazard",
                "critical" if blocks else "warning",
                f"{dtype['label']} triggered in {district['name']} ({edge['road_name']}): {desc}",
                {"event_id": ev_id, "edge_id": edge_id, "event_type": event_type, "severity": sev},
            )
            alerts = self.recompute_all(record_metric=True)
            if broadcast:
                self.broadcast_state(alerts=alerts)
            return {"event_id": ev_id, "alerts": alerts}

    def trigger_scenario(self, scenario_id: str, triggered_by: str = "admin") -> Dict[str, Any]:
        with self._lock:
            if scenario_id not in self.config.scenarios:
                raise ValueError(f"Unknown scenario preset: {scenario_id}")
            sc = self.config.scenarios[scenario_id]
            tick = self.db.get_sim_settings()["tick_count"]
            self.db.add_log(
                tick,
                "hazard",
                "critical",
                f"SCENARIO PRESET ACTIVATED: {sc['title']} ({sc['date']}) — {sc['summary']}",
                {"scenario_id": scenario_id},
            )
            created_ids: List[int] = []
            all_alerts: List[Dict[str, Any]] = []
            for ev in sc["events"]:
                res = self.trigger_disruption(
                    event_type=ev["type"],
                    edge_id=ev["edge_id"],
                    severity=ev.get("severity", 3),
                    duration_ticks=ev.get("duration_ticks", 60),
                    description=ev.get("description"),
                    source="preset",
                    created_by=triggered_by,
                    broadcast=False,
                )
                created_ids.append(res["event_id"])
                all_alerts.extend(res["alerts"])

            self.broadcast_state(alerts=all_alerts)
            return {"scenario": sc, "created_event_ids": created_ids, "alerts": all_alerts}

    def clear_all_events(self, actor: str = "admin") -> Dict[str, Any]:
        with self._lock:
            removed = self.db.clear_active_events()
            tick = self.db.get_sim_settings()["tick_count"]
            self.db.add_log(tick, "system", "info", f"All active disruptions ({removed}) cleared by {actor}.")
            alerts = self.recompute_all(record_metric=True)
            self.broadcast_state(alerts=alerts)
            return {"cleared": removed}

    def update_settings(
        self,
        alpha: Optional[float] = None,
        season: Optional[str] = None,
        category_filter: Optional[str] = None,
        weather_provider: Optional[str] = None,
        emergency_mode: Optional[bool] = None,
        relief_hubs: Optional[List[str]] = None,
        auto_random: Optional[bool] = None,
        speed_multiplier: Optional[float] = None,
        seed: Optional[int] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            updates: Dict[str, Any] = {}
            if alpha is not None:
                updates["alpha"] = round(max(0.0, min(3.0, float(alpha))), 2)
            if season is not None and season in ("pre_monsoon", "monsoon", "winter"):
                updates["season"] = season
            if category_filter is not None and category_filter in ("natural", "all"):
                updates["category_filter"] = category_filter
            if weather_provider is not None and weather_provider in ("simulated", "open_meteo"):
                updates["weather_provider"] = weather_provider
            if emergency_mode is not None:
                updates["emergency_mode"] = 1 if emergency_mode else 0
            if relief_hubs is not None:
                updates["relief_hubs"] = [h for h in relief_hubs if h in self.config.nodes] or self.config.relief_hubs
            if auto_random is not None:
                updates["auto_random"] = 1 if auto_random else 0
            if speed_multiplier is not None:
                updates["speed_multiplier"] = round(max(0.25, min(5.0, float(speed_multiplier))), 2)
            if seed is not None:
                updates["seed"] = int(seed)
                self._rng = random.Random(int(seed))

            res = self.db.update_sim_settings(**updates)
            alerts = self.recompute_all(record_metric=True)
            self.broadcast_state(alerts=alerts)
            return res

    def _maybe_spawn_random_event(self, settings: Dict[str, Any]) -> None:
        if not settings["auto_random"]:
            return
        if len(self.db.list_active_events()) >= 6:
            return
        if self._rng.random() > 0.18:
            return

        season = settings["season"]
        cat_filter = settings.get("category_filter", "all")
        road_edges = [e for e in self.config.edges.values() if e["mode"] == "road"]
        candidates: List[Tuple[str, str, float]] = []

        for edge in road_edges:
            dist = self.config.districts[edge["district_id"]]
            for dtype_id, dtype in self.config.disruption_types.items():
                if dtype.get("event_triggered_only"):
                    continue
                if cat_filter == "natural" and dtype.get("category") != "natural":
                    continue
                if dtype.get("requires_bridge") and not edge.get("is_bridge"):
                    continue
                if dtype["allowed_clusters"] and dist["cluster"] not in dtype["allowed_clusters"]:
                    continue
                if dtype["allowed_states"] and dist["state"] not in dtype["allowed_states"]:
                    continue
                s_boost = float(dtype["season_boost"].get(season, 1.0))
                w = float(dist["v_score"]) * float(dtype["random_weight"]) * s_boost
                if w > 0:
                    candidates.append((edge["id"], dtype_id, w))

        if not candidates:
            return
        total_w = sum(c[2] for c in candidates)
        pick = self._rng.uniform(0.0, total_w)
        acc = 0.0
        chosen_eid, chosen_dtype = candidates[0][0], candidates[0][1]
        for eid, dtype_id, w in candidates:
            acc += w
            if acc >= pick:
                chosen_eid, chosen_dtype = eid, dtype_id
                break

        sev = self._rng.choices([1, 2, 3], weights=[0.30, 0.45, 0.25])[0]
        dur = self._rng.randint(25, 50)
        self.trigger_disruption(
            event_type=chosen_dtype,
            edge_id=chosen_eid,
            severity=sev,
            duration_ticks=dur,
            source="random",
            created_by="auto_sim",
            broadcast=False,
        )

    def step_tick(self) -> Dict[str, Any]:
        with self._lock:
            settings = self.db.get_sim_settings()
            new_tick = int(settings["tick_count"]) + 1
            self.db.update_sim_settings(tick_count=new_tick)

            expired = self.db.decrement_and_expire_events()
            for ex in expired:
                self.db.add_log(
                    new_tick,
                    "system",
                    "info",
                    f"Cleared expired {ex['event_type']} on {self.config.edges[ex['edge_id']]['road_name']}.",
                )

            self._maybe_spawn_random_event(settings)
            self.recompute_risk_only()
            alerts = self._check_and_reroute_vehicles()

            # Track incremental bottleneck delay on currently disrupted edges
            for seg in self.segments.values():
                if seg.is_blocked or seg.disruption_delay_mins >= 20.0:
                    self.db.add_bottleneck_delay_tick(seg.edge_id, round(seg.disruption_delay_mins * 0.08, 1))

            speed_mult = float(settings["speed_multiplier"])
            missions_map = {m["id"]: m for m in self.db.list_missions()}

            for v in self.db.list_vehicles():
                if v["status"] in ("ARRIVED", "BLOCKED_WAITING"):
                    continue
                route_edges: List[str] = v["route_edges"]
                route_nodes: List[str] = v["route_nodes"]
                edge_idx: int = v["edge_idx"]
                if edge_idx >= len(route_edges):
                    v["status"] = "ARRIVED"
                    self.db.upsert_vehicle(v)
                    continue

                eid = route_edges[edge_idx]
                seg = self.segments.get(eid)
                if not seg or seg.is_blocked:
                    continue

                if v.get("mission_id") and v["mission_id"] in missions_map:
                    m = missions_map[v["mission_id"]]
                    m["elapsed_mins"] = round(float(m["elapsed_mins"]) + (8.0 * speed_mult), 1)
                    self.db.upsert_mission(m)

                step_dist_km = 5.5 * speed_mult * seg.speed_multiplier
                delta_prog = step_dist_km / max(seg.distance_km, 20.0)
                prog = float(v["edge_progress"]) + delta_prog

                while prog >= 1.0:
                    prog -= 1.0
                    edge_idx += 1
                    if edge_idx >= len(route_edges):
                        dest_node = self.config.nodes[v["destination_node"]]
                        v["edge_idx"] = len(route_edges)
                        v["edge_progress"] = 1.0
                        v["current_edge_id"] = None
                        v["lat"] = dest_node["lat"]
                        v["lon"] = dest_node["lon"]
                        v["status"] = "ARRIVED"
                        self.db.upsert_vehicle(v)
                        self.db.add_log(
                            new_tick,
                            "system",
                            "info",
                            f"{v['id']} arrived safely at {dest_node['name']}.",
                            {"vehicle_id": v["id"]},
                        )
                        break
                    eid = route_edges[edge_idx]
                    seg = self.segments.get(eid)
                else:
                    u_id = route_nodes[edge_idx]
                    forward = u_id == seg.u
                    poly = self.geometries.get(eid, [])
                    lat, lon = _interpolate_edge_position(poly, forward, prog)
                    v["edge_idx"] = edge_idx
                    v["edge_progress"] = round(prog, 4)
                    v["current_edge_id"] = eid
                    v["lat"] = lat
                    v["lon"] = lon
                    self.db.upsert_vehicle(v)

            self.recompute_all(record_metric=(new_tick % 3 == 0 or bool(alerts) or bool(expired)))
            self.broadcast_state(alerts=alerts)
            return {"tick": new_tick, "alerts": alerts}

    def get_snapshot(self, alerts: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        with self._lock:
            settings = self.db.get_sim_settings()
            events = self.db.list_active_events()
            missions = self.db.list_missions()
            vehicles = self.db.list_vehicles()
            reports = self.db.list_reports()
            alert_list = self.db.list_alerts()
            logs = self.db.list_logs(limit=40)
            history = self.db.list_metrics_history(limit=60)
            bottlenecks = self._build_bottlenecks_view()
            supply_gaps = self._compute_supply_gaps(missions)

            road_segs = [s for s in self.segments.values() if s.operational_status != "proposed"]
            blocked_count = sum(1 for s in road_segs if s.is_blocked)
            rerouted_count = sum(1 for v in vehicles if v["reroute_count"] > 0)
            missions_at_risk = sum(1 for m in missions if m.get("deadline_at_risk") and m["status"] != "COMPLETED")
            avg_delay_avoided = (
                round(sum(v["delay_avoided_mins"] for v in vehicles) / len(vehicles), 1) if vehicles else 0.0
            )
            avg_risk = round(sum(s.risk_score for s in road_segs) / len(road_segs), 3) if road_segs else 0.0
            unread_alerts = sum(1 for a in alert_list if a["status"] == "active" and not a["is_read"])

            return {
                "app_name": self.config.app_name,
                "simulated_data_notice": "SIMULATED DATA — BCS506 Academic Prototype; District V(d) values (except Dima Hasao=0.85 & Kamrup Metro=0.30 anchors) are documented assumptions to be calibrated.",
                "weather_meta": self.weather_meta,
                "timestamp": utc_now_iso(),
                "settings": settings,
                "kpis": {
                    "active_events": len(events),
                    "blocked_segments": blocked_count,
                    "missions_at_risk": missions_at_risk,
                    "vehicles_rerouted": rerouted_count,
                    "avg_delay_avoided_mins": avg_delay_avoided,
                    "avg_network_risk": avg_risk,
                    "avg_connectivity_index": self.connectivity_summary.get("average_connectivity_index", 100.0),
                    "isolated_settlements": self.connectivity_summary.get("isolated_count", 0),
                    "unread_alerts": unread_alerts,
                },
                "segments": {eid: s.to_dict() for eid, s in self.segments.items()},
                "districts": list(self.district_summary.values()),
                "active_events": events,
                "missions": missions,
                "vehicles": vehicles,
                "reports": reports,
                "alerts_centre": alert_list,
                "connectivity": self.connectivity_summary,
                "ml_predictions": self.ml_summary,
                "emergency": self.emergency_summary,
                "bottlenecks": bottlenecks,
                "supply_gaps": supply_gaps,
                "logs": logs,
                "metrics_history": history,
                "alerts": alerts or [],
                "decision_audit_log": self.db.list_decision_audit(limit=30),
                "last_reroute_event": self.last_reroute_event,
            }

    def subscribe_sse(self, loop: asyncio.AbstractEventLoop) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=20)
        with self._lock:
            self._subscribers.append((loop, q))
        return q

    def unsubscribe_sse(self, q: asyncio.Queue) -> None:
        with self._lock:
            self._subscribers = [(lp, sq) for lp, sq in self._subscribers if sq is not q]

    def broadcast_state(self, alerts: Optional[List[Dict[str, Any]]] = None) -> None:
        if not self._subscribers:
            return
        payload = json.dumps(self.get_snapshot(alerts=alerts))
        dead: List[asyncio.Queue] = []
        for loop, q in list(self._subscribers):
            try:
                def _put(queue=q, data=payload):
                    if queue.full():
                        try:
                            queue.get_nowait()
                        except asyncio.QueueEmpty:
                            pass
                    queue.put_nowait(data)

                loop.call_soon_threadsafe(_put)
            except Exception:
                dead.append(q)
        if dead:
            self._subscribers = [(lp, sq) for lp, sq in self._subscribers if sq not in dead]

    def start_background_loop(self) -> None:
        if self._bg_thread and self._bg_thread.is_alive():
            return
        self._stop_flag = False

        def _runner() -> None:
            while not self._stop_flag:
                try:
                    self.step_tick()
                except Exception:
                    pass
                time.sleep(1.0)

        self._bg_thread = threading.Thread(target=_runner, daemon=True, name="ner-sim-loop")
        self._bg_thread.start()

    def stop_background_loop(self) -> None:
        self._stop_flag = True
