from __future__ import annotations

from typing import Any, Dict, List, Optional

from backend.config_loader import PlatformConfig
from backend.db import Database
from backend.risk_engine import SegmentState
from backend.routing_engine import _dijkstra, _assemble_route_details, plan_routes

SUPPLIER_SCORE_FORMULA = (
    "Score (0–100) = 0.35 × Reliability(%) + 0.30 × (100 − RouteRisk(%)) "
    "+ 0.20 × StockCoverage(%) + 0.15 × SpeedScore(%)"
)

RISK_PCT_FORMULA = (
    "Risk(%) = clamp(5, 95, round((0.60 × PeakSegmentR + 0.40 × WeightedAvgR) / 1.50 × 100)); "
    "95% if any segment is blocked."
)


def risk_score_to_pct(risk_score: float, is_blocked: bool = False) -> int:
    if is_blocked:
        return 95
    return int(round(min(95.0, max(5.0, (float(risk_score) / 1.5) * 100.0))))


def evaluate_edge_sequence_metrics(
    config: PlatformConfig,
    segments: Dict[str, SegmentState],
    edge_ids: List[str],
    cargo_id: str = "general",
) -> Dict[str, Any]:
    cargo = config.cargo_types.get(cargo_id, config.cargo_types["general"])
    sf = float(cargo.get("speed_factor", 1.0))
    total_dist = 0.0
    total_eta = 0.0
    risk_weighted = 0.0
    max_r = 0.0
    any_blocked = False
    worst_seg: Optional[SegmentState] = None

    for eid in edge_ids:
        seg = segments.get(eid)
        if not seg:
            continue
        total_dist += seg.distance_km
        base_m = (seg.distance_km / max(seg.speed_kmh * sf, 10.0)) * 60.0
        total_eta += base_m + seg.disruption_delay_mins
        risk_weighted += seg.risk_score * seg.distance_km
        if seg.risk_score > max_r:
            max_r = seg.risk_score
            worst_seg = seg
        if seg.is_blocked:
            any_blocked = True

    avg_r = (risk_weighted / total_dist) if total_dist > 0 else 0.4
    composite_r = round(0.60 * max_r + 0.40 * avg_r, 3)
    return {
        "distance_km": round(total_dist, 1),
        "eta_mins": round(total_eta, 1),
        "avg_risk": round(avg_r, 3),
        "max_risk": round(max_r, 3),
        "composite_risk": composite_r,
        "any_blocked": any_blocked,
        "risk_pct": risk_score_to_pct(composite_r, is_blocked=any_blocked),
        "worst_edge_id": worst_seg.edge_id if worst_seg else None,
        "worst_road_name": worst_seg.road_name if worst_seg else "corridor",
        "worst_district": worst_seg.district_name if worst_seg else "",
    }


def _find_alternate_route(
    config: PlatformConfig,
    segments: Dict[str, SegmentState],
    geometries: Dict[str, List[List[float]]],
    anchor_node: str,
    destination_node: str,
    current_edges: List[str],
    cargo_id: str,
    priority: str,
    allow_limited_multimodal: bool,
) -> Optional[Dict[str, Any]]:
    cargo = config.cargo_types.get(cargo_id, config.cargo_types["general"])
    # Penalize the highest-risk edge(s) on the current route so Dijkstra finds a genuine bypass
    curr_metrics = evaluate_edge_sequence_metrics(config, segments, current_edges, cargo_id=cargo_id)
    worst_eid = curr_metrics.get("worst_edge_id")
    penalties: Dict[str, float] = {}
    if worst_eid:
        penalties[worst_eid] = 6.0
    for eid in current_edges:
        if eid != worst_eid:
            penalties[eid] = 1.65

    res = _dijkstra(
        config,
        segments,
        anchor_node,
        destination_node,
        cargo,
        priority=priority,
        ignore_risk_and_blocks=False,
        allow_limited_multimodal=allow_limited_multimodal,
        edge_overlap_penalty=penalties,
    )
    if not res and not allow_limited_multimodal:
        res = _dijkstra(
            config,
            segments,
            anchor_node,
            destination_node,
            cargo,
            priority=priority,
            ignore_risk_and_blocks=False,
            allow_limited_multimodal=True,
            edge_overlap_penalty=penalties,
        )
    if not res:
        return None
    r_nodes, r_edges, _ = res
    if r_edges == current_edges:
        return None
    return _assemble_route_details(
        config,
        segments,
        geometries,
        r_nodes,
        r_edges,
        cargo,
        "decision_alt",
        "Decision Bypass Corridor",
    )


def _score_backup_suppliers(
    config: PlatformConfig,
    segments: Dict[str, SegmentState],
    geometries: Dict[str, List[List[float]]],
    mission: Dict[str, Any],
) -> List[Dict[str, Any]]:
    cargo_id = mission["cargo_id"]
    dst = mission["destination_node"]
    src = mission["source_node"]
    candidates: List[Dict[str, Any]] = []

    for sup in config.suppliers.values():
        if sup["node_id"] not in config.nodes:
            continue
        if cargo_id not in sup.get("supported_cargos", []) and "general" not in sup.get("supported_cargos", []):
            continue
        # Prefer backup hubs distinct from origin unless no other supplier reaches destination
        plan = plan_routes(
            config,
            segments,
            geometries,
            sup["node_id"],
            dst,
            cargo_id=cargo_id,
            priority=mission.get("priority", "normal"),
            allow_limited_multimodal=True,
        )
        rec = plan.get("recommended_route")
        if not rec and sup["node_id"] != dst:
            continue
        if sup["node_id"] == dst:
            eta_mins = float(sup.get("dispatch_prep_mins", 25))
            route_risk_pct = 8
            dist_km = 0.0
            via_label = f"Local depot at {sup['city']}"
        else:
            r_metrics = evaluate_edge_sequence_metrics(config, segments, rec["edge_ids"], cargo_id=cargo_id)
            eta_mins = round(rec["total_eta_mins"] + float(sup.get("dispatch_prep_mins", 25)), 1)
            route_risk_pct = r_metrics["risk_pct"]
            dist_km = rec["distance_km"]
            via_label = rec["reason"]

        rel_pct = float(sup.get("reliability_pct", 90))
        stock_units = int(sup.get("stock_units", 500))
        stock_cov_pct = min(100.0, round(stock_units / 10.0, 1))
        speed_score_pct = max(10.0, min(100.0, round(100.0 - (eta_mins / 12.0), 1)))
        ai_score = round(
            0.35 * rel_pct
            + 0.30 * (100.0 - float(route_risk_pct))
            + 0.20 * stock_cov_pct
            + 0.15 * speed_score_pct,
            1,
        )
        candidates.append({
            "id": sup["id"],
            "name": sup["name"],
            "node_id": sup["node_id"],
            "city": sup["city"],
            "state": sup["state"],
            "category": sup["category"],
            "stock_units": stock_units,
            "eta_mins": eta_mins,
            "eta_hours": round(eta_mins / 60.0, 1),
            "distance_km": dist_km,
            "route_risk_pct": route_risk_pct,
            "reliability_pct": rel_pct,
            "ai_score": ai_score,
            "is_backup_hub": sup["node_id"] != src,
            "via_summary": via_label,
            "simulated": True,
        })

    # Rank backup suppliers (different origin node) first when available
    candidates.sort(key=lambda c: (1 if c["is_backup_hub"] else 0, c["ai_score"]), reverse=True)
    return candidates


def build_mission_decision_view(
    config: PlatformConfig,
    db: Database,
    segments: Dict[str, SegmentState],
    geometries: Dict[str, List[List[float]]],
    mission_id: str,
) -> Dict[str, Any]:
    missions = db.list_missions()
    mission = next((m for m in missions if m["id"] == mission_id), None)
    if not mission:
        raise ValueError(f"Mission {mission_id} not found.")

    vehicles = db.list_vehicles()
    vehicle = next((v for v in vehicles if v.get("mission_id") == mission_id), None)

    cargo_meta = config.cargo_types.get(mission["cargo_id"], config.cargo_types["general"])
    src_node = config.nodes.get(mission["source_node"], {})
    dst_node = config.nodes.get(mission["destination_node"], {})
    src_label = src_node.get("name", mission["source_node"]).split(" (")[0]
    dst_label = dst_node.get("name", mission["destination_node"]).split(" (")[0]

    # Determine current active route metrics and best alternate route from routing engine
    if vehicle and vehicle.get("route_edges"):
        curr_edges = vehicle["route_edges"][vehicle["edge_idx"]:] or vehicle["route_edges"]
        anchor_node = (
            vehicle["route_nodes"][vehicle["edge_idx"]]
            if vehicle["edge_idx"] < len(vehicle["route_nodes"])
            else mission["source_node"]
        )
        prefix_nodes = vehicle["route_nodes"][: vehicle["edge_idx"] + 1]
        prefix_edges = vehicle["route_edges"][: vehicle["edge_idx"]]
        allow_multi = bool(vehicle.get("allow_limited_multimodal", False))
    else:
        base_plan = plan_routes(
            config, segments, geometries, mission["source_node"], mission["destination_node"],
            cargo_id=mission["cargo_id"], priority=mission.get("priority", "normal"),
        )
        rec0 = base_plan.get("recommended_route") or base_plan.get("baseline_route")
        curr_edges = rec0["edge_ids"] if rec0 else []
        anchor_node = mission["source_node"]
        prefix_nodes = [anchor_node]
        prefix_edges = []
        allow_multi = False

    curr_metrics = evaluate_edge_sequence_metrics(config, segments, curr_edges, cargo_id=mission["cargo_id"])
    alt_route = _find_alternate_route(
        config,
        segments,
        geometries,
        anchor_node,
        mission["destination_node"],
        curr_edges,
        cargo_id=mission["cargo_id"],
        priority=mission.get("priority", "normal"),
        allow_limited_multimodal=allow_multi,
    )

    existing_steps = {s["id"]: s for s in db.list_decision_steps(mission_id)}
    reroute_step_id = f"{mission_id}:reroute"
    reroute_existing = existing_steps.get(reroute_step_id)

    # If vehicle already rerouted against baseline and no lower-risk alt exists, show baseline vs current + alt
    baseline_edges = (vehicle.get("baseline_edges") if vehicle else None) or curr_edges
    baseline_metrics = evaluate_edge_sequence_metrics(config, segments, baseline_edges, cargo_id=mission["cargo_id"])

    if alt_route:
        alt_metrics = evaluate_edge_sequence_metrics(config, segments, alt_route["edge_ids"], cargo_id=mission["cargo_id"])
        # If current route is already safer than baseline (vehicle auto-rerouted) and alt is higher risk,
        # keep risk_before as baseline live risk when reroute isn't yet confirmed, or curr -> alt when alt improves
        if alt_metrics["risk_pct"] <= curr_metrics["risk_pct"]:
            risk_before_pct = curr_metrics["risk_pct"]
            risk_after_pct = alt_metrics["risk_pct"]
        elif vehicle and vehicle.get("reroute_count", 0) > 0 and baseline_metrics["risk_pct"] > curr_metrics["risk_pct"]:
            risk_before_pct = baseline_metrics["risk_pct"]
            risk_after_pct = curr_metrics["risk_pct"]
        else:
            risk_before_pct = curr_metrics["risk_pct"]
            risk_after_pct = alt_metrics["risk_pct"]

        delta_eta = round(alt_metrics["eta_mins"] - curr_metrics["eta_mins"], 1)
        eta_delta_txt = f"{'+' if delta_eta >= 0 else ''}{delta_eta:.0f} min"
        risk_diff = risk_after_pct - risk_before_pct
        risk_diff_txt = f"{risk_diff:+d}% risk"
        via_nodes = [config.nodes[n]["name"].split(" (")[0] for n in alt_route["node_ids"][1:-1]]
        via_txt = " → ".join(via_nodes[:3]) if via_nodes else "direct alternate corridor"
        step1_detail = (
            f"Switch {mission_id} off {curr_metrics['worst_road_name'].split(' (')[0]} "
            f"onto {alt_route['distance_km']} km corridor via {via_txt}."
        )
        step1_impact = f"Risk {risk_before_pct}% → {risk_after_pct}% ({eta_delta_txt}, {risk_diff_txt})"
        step1_payload = {
            "anchor_node": anchor_node,
            "prefix_nodes": prefix_nodes,
            "prefix_edges": prefix_edges,
            "new_node_ids": alt_route["node_ids"],
            "new_edge_ids": alt_route["edge_ids"],
            "alt_distance_km": alt_route["distance_km"],
            "alt_eta_mins": alt_metrics["eta_mins"],
            "risk_before_pct": risk_before_pct,
            "risk_after_pct": risk_after_pct,
            "reason": alt_route["reason"],
        }
    else:
        risk_before_pct = max(curr_metrics["risk_pct"], baseline_metrics["risk_pct"])
        risk_after_pct = curr_metrics["risk_pct"]
        step1_detail = f"Maintain monitored corridor via {src_label} → {dst_label} (no lower-risk bypass available)."
        step1_impact = f"Risk {risk_before_pct}% → {risk_after_pct}% (continuous telemetry monitoring)"
        step1_payload = {
            "anchor_node": anchor_node,
            "prefix_nodes": prefix_nodes,
            "prefix_edges": prefix_edges,
            "new_node_ids": vehicle["route_nodes"] if vehicle else [],
            "new_edge_ids": vehicle["route_edges"] if vehicle else [],
            "risk_before_pct": risk_before_pct,
            "risk_after_pct": risk_after_pct,
            "reason": "Monitored corridor active",
        }

    # Preserve decided risk numbers once reroute step is approved so UI summary stays consistent
    if reroute_existing and reroute_existing["status"] == "approved":
        p_old = reroute_existing.get("payload", {})
        if "risk_before_pct" in p_old and "risk_after_pct" in p_old:
            risk_before_pct = int(p_old["risk_before_pct"])
            risk_after_pct = int(p_old["risk_after_pct"])

    # Backup supplier ranking
    suppliers_ranked = _score_backup_suppliers(config, segments, geometries, mission)
    rec_supplier = suppliers_ranked[0] if suppliers_ranked else None

    # Nearest forward depot / hospital buffer for pre-positioning
    dest_hospitals = [h for h in config.hospitals.values() if h["node_id"] == mission["destination_node"]]
    depot_target = dest_hospitals[0]["name"] if dest_hospitals else f"{dst_label} Forward Relief Depot"
    prep_units = 500 if mission["cargo_id"] in ("medicines", "food_grains") else 350

    # Early dispatch calculation
    deadline_gap = round(float(mission["eta_mins"]) - float(mission["deadline_mins"]), 1)
    lead_hours = 3 if deadline_gap > 60 else 2
    veh_id = vehicle["id"] if vehicle else "Assigned Freight Unit"

    steps_spec = [
        {
            "id": reroute_step_id,
            "mission_id": mission_id,
            "step_order": 1,
            "step_type": "reroute",
            "title": "Reroute via Alternate Corridor",
            "detail": step1_detail,
            "expected_impact": step1_impact,
            "payload": step1_payload,
        },
        {
            "id": f"{mission_id}:backup_supplier",
            "mission_id": mission_id,
            "step_order": 2,
            "step_type": "backup_supplier",
            "title": f"Activate Backup Supplier ({rec_supplier['city']})" if rec_supplier else "Activate Backup Supplier",
            "detail": (
                f"Switch primary supply feed to {rec_supplier['name']} ({rec_supplier['stock_units']} units ready, "
                f"{rec_supplier['reliability_pct']}% reliability)."
                if rec_supplier
                else "Engage secondary regional supplier reserve."
            ),
            "expected_impact": (
                f"Route risk {rec_supplier['route_risk_pct']}% · ETA {rec_supplier['eta_hours']}h · AI Score {rec_supplier['ai_score']}/100"
                if rec_supplier
                else "Ensures supply continuity"
            ),
            "payload": {"supplier": rec_supplier} if rec_supplier else {},
        },
        {
            "id": f"{mission_id}:preposition_inventory",
            "mission_id": mission_id,
            "step_order": 3,
            "step_type": "preposition_inventory",
            "title": "Pre-Position Forward Inventory",
            "detail": f"Stage {prep_units} reserve units at {depot_target} ahead of peak rainfall window.",
            "expected_impact": "Reduces stockout exposure for 48h window",
            "payload": {"depot": depot_target, "units": prep_units},
        },
        {
            "id": f"{mission_id}:early_dispatch",
            "mission_id": mission_id,
            "step_order": 4,
            "step_type": "early_dispatch",
            "title": "Authorise Early Dispatch",
            "detail": f"Clear priority departure +{lead_hours}h ahead of standard window for {veh_id}.",
            "expected_impact": (
                f"Offsets +{max(0.0, deadline_gap):.0f}m deadline pressure"
                if deadline_gap > 0
                else "Builds +120m schedule buffer against landslides"
            ),
            "payload": {"vehicle_id": veh_id, "lead_hours": lead_hours},
        },
    ]

    persisted_steps: List[Dict[str, Any]] = []
    for sp in steps_spec:
        ex = existing_steps.get(sp["id"])
        if ex and ex["status"] != "pending":
            # Keep decided title/impact stable after approval/rejection
            persisted_steps.append(ex)
        else:
            db.upsert_decision_step({**sp, "status": ex["status"] if ex else "pending"})
            persisted_steps.append(db.get_decision_step(mission_id, sp["id"]))

    action_required = bool(
        mission.get("deadline_at_risk")
        or mission["status"] in ("BLOCKED", "DEADLINE_AT_RISK", "REROUTED")
        or curr_metrics["risk_pct"] >= 50
    )

    return {
        "mission": {
            **mission,
            "title": f"{cargo_meta.get('label', mission['cargo_id'])} Supply",
            "source_label": src_label,
            "destination_label": dst_label,
            "vehicle_id": veh_id,
            "vehicle_status": vehicle["status"] if vehicle else "PLANNED",
        },
        "action_required": action_required,
        "risk_before_pct": risk_before_pct,
        "risk_after_pct": risk_after_pct,
        "risk_formula": RISK_PCT_FORMULA,
        "steps": persisted_steps,
        "recommended_supplier": rec_supplier,
        "suppliers_ranked": suppliers_ranked[:4],
        "supplier_formula": SUPPLIER_SCORE_FORMULA,
        "suppliers_simulated_notice": config.suppliers_meta.get(
            "simulated_notice",
            "SIMULATED DATA — Supplier stock and reliability come from seeded suppliers.json.",
        ),
        "policy": {
            "headline": "AI recommends, human approves.",
            "description": "Automated risk & routing models prepare resilience actions, but only an authorised Admin / Dispatcher can approve or reject execution.",
            "allowed_roles": ["admin"],
        },
        "audit_log": db.list_decision_audit(mission_id=mission_id, limit=30),
    }


def decide_resilience_step(
    sim: Any,
    mission_id: str,
    step_id: str,
    decision: str,
    actor: Dict[str, Any],
    note: str = "",
) -> Dict[str, Any]:
    if decision not in ("approved", "rejected"):
        raise ValueError("Decision must be 'approved' or 'rejected'.")

    # Ensure steps exist & are fresh
    view_before = build_mission_decision_view(sim.config, sim.db, sim.segments, sim.geometries, mission_id)
    step = next((s for s in view_before["steps"] if s["id"] == step_id), None)
    if not step:
        raise ValueError(f"Decision step {step_id} not found for mission {mission_id}.")

    updated_step = sim.db.set_decision_step_status(mission_id, step_id, decision, actor["username"])
    tick = sim.db.get_sim_settings()["tick_count"]

    reroute_applied = False
    reroute_event: Optional[Dict[str, Any]] = None

    if decision == "approved" and step["step_type"] == "reroute":
        payload = step.get("payload") or {}
        vehicles = sim.db.list_vehicles()
        vehicle = next((v for v in vehicles if v.get("mission_id") == mission_id), None)
        new_node_ids = payload.get("new_node_ids") or []
        new_edge_ids = payload.get("new_edge_ids") or []
        prefix_nodes = payload.get("prefix_nodes") or []
        prefix_edges = payload.get("prefix_edges") or []

        if vehicle and new_edge_ids and new_node_ids:
            old_edge_ids = list(vehicle["route_edges"])
            old_node_ids = list(vehicle["route_nodes"])
            stitched_nodes = (prefix_nodes[:-1] if prefix_nodes else []) + new_node_ids
            stitched_edges = prefix_edges + new_edge_ids
            if not stitched_nodes:
                stitched_nodes = new_node_ids

            # Even if stitched_edges equals old_edge_ids (already rerouted), record baseline and trigger map replay
            old_m = evaluate_edge_sequence_metrics(sim.config, sim.segments, old_edge_ids, cargo_id=vehicle["cargo_id"])
            new_m = evaluate_edge_sequence_metrics(sim.config, sim.segments, stitched_edges, cargo_id=vehicle["cargo_id"])
            delay_avoided = round(max(0.0, float(payload.get("risk_before_pct", 0) - payload.get("risk_after_pct", 0)) * 1.8), 1)
            delay_incurred = round(max(0.0, new_m["eta_mins"] - old_m["eta_mins"]), 1)

            if stitched_edges != old_edge_ids:
                vehicle["baseline_nodes"] = old_node_ids
                vehicle["baseline_edges"] = old_edge_ids
                vehicle["route_nodes"] = stitched_nodes
                vehicle["route_edges"] = stitched_edges
                vehicle["current_edge_id"] = (
                    stitched_edges[vehicle["edge_idx"]]
                    if vehicle["edge_idx"] < len(stitched_edges)
                    else stitched_edges[-1]
                )
                vehicle["edge_progress"] = 0.0
                anchor = vehicle["route_nodes"][min(vehicle["edge_idx"], len(vehicle["route_nodes"]) - 1)]
                if anchor in sim.config.nodes:
                    vehicle["lat"] = sim.config.nodes[anchor]["lat"]
                    vehicle["lon"] = sim.config.nodes[anchor]["lon"]
            vehicle["status"] = "REROUTED"
            vehicle["reroute_count"] = int(vehicle.get("reroute_count", 0)) + 1
            vehicle["delay_avoided_mins"] = round(float(vehicle.get("delay_avoided_mins", 0.0)) + delay_avoided, 1)
            vehicle["delay_incurred_mins"] = round(float(vehicle.get("delay_incurred_mins", 0.0)) + delay_incurred, 1)
            vehicle["last_reason"] = f"Approved by {actor['username']}: {payload.get('reason', step['title'])}"
            sim.db.upsert_vehicle(vehicle)
            reroute_applied = True
            reroute_event = {
                "mission_id": mission_id,
                "vehicle_id": vehicle["id"],
                "old_edges": old_edge_ids,
                "new_edges": stitched_edges,
                "old_nodes": old_node_ids,
                "new_nodes": stitched_nodes,
                "risk_before_pct": payload.get("risk_before_pct"),
                "risk_after_pct": payload.get("risk_after_pct"),
                "approved_by": actor["username"],
            }

    action_word = "APPROVED" if decision == "approved" else "REJECTED"
    audit_summary = f"{action_word} '{step['title']}' for {mission_id} ({step['expected_impact']})"
    if note:
        audit_summary += f" — Note: {note}"

    sim.db.add_decision_audit(
        mission_id=mission_id,
        step_id=step_id,
        step_type=step["step_type"],
        action=decision,
        actor_username=actor["username"],
        actor_role=actor["role"],
        summary=audit_summary,
        details={
            "reroute_applied": reroute_applied,
            "note": note,
            "expected_impact": step["expected_impact"],
        },
    )
    sim.db.add_log(
        tick,
        "decision",
        "info" if decision == "approved" else "warning",
        f"[DECISION] {actor['username']} ({actor['role']}) {action_word} {step['title']} on {mission_id}.",
        {"mission_id": mission_id, "step_id": step_id, "decision": decision, "reroute_applied": reroute_applied},
    )

    alerts = sim.recompute_all(record_metric=True)
    if reroute_event:
        sim._reroute_seq += 1
        reroute_event["seq"] = sim._reroute_seq
        sim.last_reroute_event = reroute_event
    sim.broadcast_state(alerts=alerts)

    updated_view = build_mission_decision_view(sim.config, sim.db, sim.segments, sim.geometries, mission_id)
    return {
        "decision": decision,
        "step": updated_step,
        "reroute_applied": reroute_applied,
        "reroute_event": reroute_event,
        "decision_view": updated_view,
    }
