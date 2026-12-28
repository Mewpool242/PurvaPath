from __future__ import annotations

from typing import Any, Dict, List

from backend.config_loader import PlatformConfig
from backend.risk_engine import SegmentState


def generate_state_alerts(
    config: PlatformConfig,
    segments: Dict[str, SegmentState],
    connectivity: Dict[str, Any],
    missions: List[Dict[str, Any]],
    vehicles: List[Dict[str, Any]],
    reports: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Derives active automated alerts strictly from simulation state across all 7 registered alert types.
    Returns candidate alert specs with deduplication keys and i18n template parameters.
    """
    candidates: List[Dict[str, Any]] = []

    def add_candidate(alert_key: str, alert_type: str, severity: str, params: Dict[str, Any]) -> None:
        atype_meta = config.alert_types.get(alert_type, {})
        en_tpl = config.i18n.get("en", {}).get("alerts", {}).get(alert_type, "{detail}")
        try:
            message_en = en_tpl.format(**params)
        except Exception:
            message_en = str(params)
        candidates.append({
            "alert_key": alert_key,
            "alert_type": alert_type,
            "severity": severity,
            "roles": atype_meta.get("roles", ["driver", "citizen", "field_officer", "admin"]),
            "params": params,
            "message": message_en,
        })

    # 1. Blocked roads, bridge damage, high-risk corridors
    for eid, seg in segments.items():
        if seg.operational_status == "proposed":
            continue
        if seg.is_bridge and (seg.condition_rating < 60 or "bridge_damage" in seg.active_hazard_types):
            add_candidate(
                f"bridge:{eid}",
                "bridge_damage",
                "critical",
                {
                    "bridge": seg.bridge_name or seg.road_name,
                    "road": seg.road_name,
                    "cond": seg.condition_rating,
                },
            )
        if seg.is_blocked:
            detail = seg.reasons[0] if seg.reasons else "Hazard closure"
            add_candidate(
                f"blocked:{eid}",
                "blocked_road",
                "critical",
                {
                    "road": seg.road_name,
                    "district": seg.district_name,
                    "detail": detail,
                },
            )
        elif seg.risk_score >= 1.15:
            add_candidate(
                f"highrisk:{eid}",
                "high_risk_corridor",
                "warning",
                {
                    "road": seg.road_name,
                    "district": seg.district_name,
                    "risk": f"{seg.risk_score:.2f}",
                    "v": f"{seg.v_score:.2f}",
                    "w": f"{seg.w_rain:.2f}",
                },
            )

    # 2. Inaccessible / isolated settlements
    for s in connectivity.get("settlements", []):
        if s["status"] in ("isolated", "corridor_severed", "road_cut_multimodal_only"):
            add_candidate(
                f"isolated:{s['node_id']}",
                "inaccessible_region",
                "critical",
                {
                    "town": s["name"],
                    "state": s["state"],
                    "idx": s["connectivity_index"],
                },
            )

    # 3. Delayed / rerouted vehicles
    for v in vehicles:
        if v.get("reroute_count", 0) > 0 and v.get("status") != "ARRIVED":
            add_candidate(
                f"reroute:{v['id']}:{v['reroute_count']}",
                "delayed_delivery",
                "warning",
                {
                    "vehicle": v["id"],
                    "incurred": round(float(v.get("delay_incurred_mins", 0.0)), 1),
                    "avoided": round(float(v.get("delay_avoided_mins", 0.0)), 1),
                },
            )

    # 4. Missions whose ETA exceeds deadline
    for m in missions:
        if m.get("status") in ("COMPLETED",):
            continue
        if m.get("deadline_at_risk"):
            add_candidate(
                f"deadline:{m['id']}",
                "deadline_at_risk",
                "critical",
                {
                    "mission": m["id"],
                    "cargo": m["cargo_id"],
                    "eta": round(float(m.get("eta_mins", 0.0)), 1),
                    "deadline": round(float(m.get("deadline_mins", 0.0)), 1),
                },
            )

    # 5. Verified field reports
    for rep in reports:
        if rep.get("status") == "verified":
            road = config.edges[rep["edge_id"]]["road_name"] if rep["edge_id"] in config.edges else rep["edge_id"]
            add_candidate(
                f"report:{rep['id']}",
                "new_verified_report",
                "warning",
                {
                    "id": rep["id"],
                    "type": rep["incident_type"],
                    "road": road,
                    "reviewer": rep.get("reviewed_by") or "admin",
                },
            )

    return candidates
