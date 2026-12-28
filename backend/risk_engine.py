from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List

from backend.config_loader import PlatformConfig
from backend.providers import get_weather_provider

RAIN_NORMALIZATION_MM = 200.0


@dataclass
class SegmentState:
    edge_id: str
    u: str
    v: str
    road_name: str
    district_id: str
    district_name: str
    state: str
    cluster: str
    mode: str
    operational_status: str
    distance_km: float
    terrain_difficulty: float
    speed_kmh: float
    is_bridge: bool
    bridge_name: str | None
    condition_rating: int
    surface_condition: str
    capacity_tonnes: int
    river_proximity: float
    v_score: float
    alpha: float
    rainfall_mm: float
    w_rain: float
    r_base: float
    hazard_delta: float
    risk_score: float
    risk_tier: str
    is_blocked: bool
    speed_multiplier: float
    congestion_delay_mins: float
    disruption_delay_mins: float
    upstream_event_count: int
    active_event_ids: List[int] = field(default_factory=list)
    active_hazard_types: List[str] = field(default_factory=list)
    reasons: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "edge_id": self.edge_id,
            "u": self.u,
            "v": self.v,
            "road_name": self.road_name,
            "district_id": self.district_id,
            "district_name": self.district_name,
            "state": self.state,
            "cluster": self.cluster,
            "mode": self.mode,
            "operational_status": self.operational_status,
            "distance_km": self.distance_km,
            "terrain_difficulty": self.terrain_difficulty,
            "speed_kmh": self.speed_kmh,
            "is_bridge": self.is_bridge,
            "bridge_name": self.bridge_name,
            "condition_rating": self.condition_rating,
            "surface_condition": self.surface_condition,
            "capacity_tonnes": self.capacity_tonnes,
            "river_proximity": self.river_proximity,
            "v_score": self.v_score,
            "alpha": self.alpha,
            "rainfall_mm": self.rainfall_mm,
            "w_rain": self.w_rain,
            "r_base": self.r_base,
            "hazard_delta": self.hazard_delta,
            "risk_score": self.risk_score,
            "risk_tier": self.risk_tier,
            "is_blocked": self.is_blocked,
            "speed_multiplier": self.speed_multiplier,
            "congestion_delay_mins": self.congestion_delay_mins,
            "disruption_delay_mins": self.disruption_delay_mins,
            "upstream_event_count": self.upstream_event_count,
            "active_event_ids": self.active_event_ids,
            "active_hazard_types": self.active_hazard_types,
            "reasons": self.reasons,
        }


def compute_base_risk(v_score: float, alpha: float, w_rain: float) -> float:
    """Core paper formula: R(s,t) = V(d) * (1 + alpha * W(s,t))."""
    return float(v_score) * (1.0 + float(alpha) * max(0.0, float(w_rain)))


def normalize_rainfall(rainfall_mm: float) -> float:
    """Normalizes 24h rainfall (mm) to W(s,t) in [0.0, 2.0]."""
    return min(2.0, max(0.0, float(rainfall_mm) / RAIN_NORMALIZATION_MM))


def classify_risk_tier(risk_score: float, is_blocked: bool) -> str:
    if is_blocked:
        return "blocked"
    if risk_score >= 1.05:
        return "high"
    if risk_score >= 0.65:
        return "medium"
    return "low"


def evaluate_network_risk(
    config: PlatformConfig,
    active_events: List[Dict[str, Any]],
    verified_incidents: List[Dict[str, Any]],
    alpha: float = 0.8,
    season: str = "pre_monsoon",
    weather_provider_id: str = "simulated",
) -> tuple[Dict[str, SegmentState], Dict[str, Dict[str, Any]], Dict[str, Any]]:
    """
    Evaluates segment R(s,t), bridge condition, congestion delay, spillover, and district rollups.
    """
    provider = get_weather_provider(weather_provider_id)
    weather_snap = provider.get_weather_snapshot(config, season)
    district_base_rain = weather_snap["district_rain_mm"]

    edge_rain_boost: Dict[str, float] = {eid: 0.0 for eid in config.edges}
    edge_hazard_delta: Dict[str, float] = {eid: 0.0 for eid in config.edges}
    edge_congestion: Dict[str, float] = {eid: 0.0 for eid in config.edges}
    edge_cond_penalty: Dict[str, int] = {eid: 0 for eid in config.edges}
    edge_upstream_cnt: Dict[str, int] = {eid: 0 for eid in config.edges}
    edge_blocked: Dict[str, bool] = {eid: False for eid in config.edges}
    edge_event_ids: Dict[str, List[int]] = {eid: [] for eid in config.edges}
    edge_hazard_types: Dict[str, List[str]] = {eid: [] for eid in config.edges}
    edge_reasons: Dict[str, List[str]] = {eid: [] for eid in config.edges}

    delta_map = {
        "landslide": 0.35,
        "cloudburst": 0.12,
        "riverine_flood": 0.28,
        "glof": 0.45,
        "earthquake": 0.55,
        "dense_fog": 0.14,
        "riverbank_erosion": 0.22,
        "bridge_damage": 0.42,
        "road_surface_failure": 0.30,
        "congestion": 0.08,
    }

    # 1. Direct active disruption events
    for ev in active_events:
        eid = ev.get("edge_id")
        if eid not in config.edges:
            continue
        edge = config.edges[eid]
        district = config.districts[edge["district_id"]]
        dtype_id = ev["event_type"]
        dtype = config.disruption_types.get(dtype_id, {})
        severity = int(ev.get("severity", dtype.get("default_severity", 2)))

        rain_scale = {1: 0.45, 2: 0.72, 3: 1.15}.get(severity, 0.72)
        rain_boost = float(ev.get("rain_boost_mm", dtype.get("rain_boost_mm", 0.0))) * rain_scale
        edge_rain_boost[eid] += rain_boost

        edge_hazard_delta[eid] += delta_map.get(dtype_id, 0.22) * severity
        cong_base = float(dtype.get("congestion_delay_mins", 0.0))
        if cong_base > 0:
            edge_congestion[eid] += round(cong_base * (0.5 + 0.4 * severity), 1)

        if dtype_id in ("bridge_damage", "road_surface_failure", "earthquake", "glof"):
            edge_cond_penalty[eid] += 18 * severity

        blocks_threshold = int(dtype.get("blocks_on_severity", 3))
        if ev.get("blocks_road") or severity >= blocks_threshold:
            edge_blocked[eid] = True

        if "id" in ev:
            edge_event_ids[eid].append(int(ev["id"]))
        if dtype_id not in edge_hazard_types[eid]:
            edge_hazard_types[eid].append(dtype_id)
        label = dtype.get("label", dtype_id)
        desc = ev.get("description") or f"{label} (Severity {severity})"
        status_note = "BLOCKED" if edge_blocked[eid] else f"Severity {severity}"
        edge_reasons[eid].append(f"{label}: {desc} [{status_note}]")

        # 2. Spillover to adjacent/downstream corridors
        if dtype.get("propagates_downstream", False):
            prop_type = dtype.get("propagation_type") or "riverine_flood"
            prop_note = dtype.get("propagation_note") or "Elevated risk from nearby disruption"
            u, v = edge["u"], edge["v"]
            neighbor_eids = {n_eid for _, n_eid in config.adjacency.get(u, [])}
            neighbor_eids.update(n_eid for _, n_eid in config.adjacency.get(v, []))
            neighbor_eids.discard(eid)

            for n_eid in neighbor_eids:
                n_edge = config.edges[n_eid]
                n_dist = config.districts[n_edge["district_id"]]
                if dtype_id in ("landslide", "glof", "cloudburst"):
                    factor = 0.65 if n_dist["cluster"] == "B" else 0.35
                else:
                    factor = 0.70
                edge_upstream_cnt[n_eid] += 1
                edge_rain_boost[n_eid] += rain_boost * factor * 0.55
                edge_hazard_delta[n_eid] += 0.22 * severity * factor
                if prop_type not in edge_hazard_types[n_eid]:
                    edge_hazard_types[n_eid].append(prop_type)
                edge_reasons[n_eid].append(
                    f"Propagated impact from {district['name']} ({dtype.get('label', dtype_id)}): {prop_note}"
                )

    # 3. Verified field reports only
    for rep in verified_incidents:
        if rep.get("status") != "verified":
            continue
        eid = rep.get("edge_id")
        if eid not in config.edges:
            continue
        severity = int(rep.get("severity", 2))
        itype = rep.get("incident_type", "landslide")
        edge_hazard_delta[eid] += 0.38 * severity
        if itype in ("landslide", "glof", "earthquake", "riverine_flood", "bridge_damage") and severity >= 2:
            edge_blocked[eid] = True
        if itype == "bridge_damage":
            edge_cond_penalty[eid] += 25 * severity
        if itype == "congestion":
            edge_congestion[eid] += 25.0 * severity
        if itype not in edge_hazard_types[eid]:
            edge_hazard_types[eid].append(itype)
        edge_reasons[eid].append(
            f"Verified Field Report ({itype}): {rep.get('description', 'Confirmed obstruction')}"
        )

    # 4. Final segment evaluation
    segments: Dict[str, SegmentState] = {}
    district_risks: Dict[str, List[float]] = {did: [] for did in config.districts}
    district_blocked: Dict[str, int] = {did: 0 for did in config.districts}
    district_events: Dict[str, int] = {did: 0 for did in config.districts}

    for eid, edge in config.edges.items():
        did = edge["district_id"]
        dist = config.districts[did]
        v_score = float(dist["v_score"])
        base_rain = float(district_base_rain.get(did, 18.0))
        rainfall_mm = base_rain + edge_rain_boost[eid]
        w_rain = normalize_rainfall(rainfall_mm)
        r_base = compute_base_risk(v_score, alpha, w_rain)

        # Bridge or poor surface condition adds mild structural risk
        base_cond = int(edge.get("condition_rating", 80))
        live_cond = max(10, base_cond - edge_cond_penalty[eid])
        cond_risk = max(0.0, (70 - live_cond) * 0.004)

        h_delta = edge_hazard_delta[eid] + cond_risk
        risk_score = round(r_base + h_delta, 3)

        is_blocked = edge_blocked[eid] or (edge["operational_status"] == "proposed")
        if not is_blocked and dist["cluster"] == "A" and risk_score >= 3.0:
            is_blocked = True
            edge_reasons[eid].append(f"Automatic safety closure: R={risk_score:.2f} exceeded critical threshold")

        tier = classify_risk_tier(risk_score, is_blocked)
        cong_mins = round(edge_congestion[eid], 1)

        if is_blocked:
            speed_mult = 0.0
            delay_mins = round(max(160.0, (edge["distance_km"] / max(edge["speed_kmh"], 10.0)) * 60.0 * 2.5), 1)
        else:
            fog_pen = 0.25 if "dense_fog" in edge_hazard_types[eid] else 0.0
            cong_pen = 0.22 if cong_mins > 0 else 0.0
            speed_mult = max(0.25, round(1.0 - max(0.0, risk_score - 0.45) * 0.36 - fog_pen - cong_pen, 2))
            base_mins = (edge["distance_km"] / max(edge["speed_kmh"], 10.0)) * 60.0
            delay_mins = round(base_mins * ((1.0 / speed_mult) - 1.0) + cong_mins, 1)

        surface = edge.get("surface_condition", "good")
        if "road_surface_failure" in edge_hazard_types[eid]:
            surface = "damaged"
        elif live_cond < 50:
            surface = "poor"

        seg = SegmentState(
            edge_id=eid,
            u=edge["u"],
            v=edge["v"],
            road_name=edge["road_name"],
            district_id=did,
            district_name=dist["name"],
            state=dist["state"],
            cluster=edge["cluster"],
            mode=edge["mode"],
            operational_status=edge["operational_status"],
            distance_km=float(edge["distance_km"]),
            terrain_difficulty=float(edge["terrain_difficulty"]),
            speed_kmh=float(edge["speed_kmh"]),
            is_bridge=bool(edge.get("is_bridge", False)),
            bridge_name=edge.get("bridge_name"),
            condition_rating=live_cond,
            surface_condition=surface,
            capacity_tonnes=int(edge.get("capacity_tonnes", 35)),
            river_proximity=float(edge.get("river_proximity", 0.5)),
            v_score=v_score,
            alpha=round(alpha, 2),
            rainfall_mm=round(rainfall_mm, 1),
            w_rain=round(w_rain, 3),
            r_base=round(r_base, 3),
            hazard_delta=round(h_delta, 3),
            risk_score=risk_score,
            risk_tier=tier,
            is_blocked=is_blocked,
            speed_multiplier=speed_mult,
            congestion_delay_mins=cong_mins,
            disruption_delay_mins=delay_mins,
            upstream_event_count=edge_upstream_cnt[eid],
            active_event_ids=edge_event_ids[eid],
            active_hazard_types=edge_hazard_types[eid],
            reasons=edge_reasons[eid],
        )
        segments[eid] = seg
        if edge["operational_status"] != "proposed":
            district_risks[did].append(risk_score)
            if is_blocked:
                district_blocked[did] += 1
            district_events[did] += len(edge_event_ids[eid])

    district_summary: Dict[str, Dict[str, Any]] = {}
    for did, dist in config.districts.items():
        scores = district_risks[did]
        if scores:
            max_r = max(scores)
            avg_r = sum(scores) / len(scores)
        else:
            w_def = normalize_rainfall(float(district_base_rain.get(did, 18.0)))
            max_r = avg_r = compute_base_risk(dist["v_score"], alpha, w_def)

        d_blocked = district_blocked[did] > 0
        district_summary[did] = {
            "id": did,
            "name": dist["name"],
            "state": dist["state"],
            "cluster": dist["cluster"],
            "v_score": dist["v_score"],
            "calibration_status": dist["calibration_status"],
            "atlas_context": dist["atlas_context"],
            "centroid": dist["centroid"],
            "radius_km": dist["radius_km"],
            "avg_risk": round(avg_r, 3),
            "max_risk": round(max_r, 3),
            "risk_tier": classify_risk_tier(max_r, d_blocked and max_r >= 1.45),
            "blocked_edges": district_blocked[did],
            "active_events": district_events[did],
        }

    weather_meta = {
        "provider_id": weather_snap["provider_id"],
        "source_name": weather_snap["source_name"],
        "is_simulated": weather_snap["is_simulated"],
        "fetched_at": weather_snap["fetched_at"],
    }
    return segments, district_summary, weather_meta
