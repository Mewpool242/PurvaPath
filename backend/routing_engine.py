from __future__ import annotations

import heapq
from typing import Any, Dict, List, Optional, Tuple

from backend.config_loader import PlatformConfig
from backend.risk_engine import SegmentState

PRIORITY_MULTIPLIER = {
    "critical": 1.40,
    "high": 1.15,
    "normal": 1.00,
}


def _dijkstra(
    config: PlatformConfig,
    segments: Dict[str, SegmentState],
    source: str,
    destination: str,
    cargo: Dict[str, Any],
    priority: str = "normal",
    ignore_risk_and_blocks: bool = False,
    allow_limited_multimodal: bool = False,
    edge_overlap_penalty: Dict[str, float] | None = None,
) -> Optional[Tuple[List[str], List[str], float]]:
    if source not in config.nodes or destination not in config.nodes:
        return None
    if source == destination:
        return [source], [], 0.0

    prio_mult = PRIORITY_MULTIPLIER.get(priority, 1.0)
    aversion = float(cargo["risk_aversion"]) * prio_mult
    # Critical missions tighten acceptable risk tolerance
    max_ok_risk = float(cargo["max_acceptable_risk"]) / (1.0 + 0.08 * (prio_mult - 1.0))
    overlap = edge_overlap_penalty or {}

    pq: List[Tuple[float, str]] = [(0.0, source)]
    dist: Dict[str, float] = {source: 0.0}
    prev: Dict[str, Tuple[str, str]] = {}

    while pq:
        cost, u = heapq.heappop(pq)
        if cost > dist.get(u, float("inf")):
            continue
        if u == destination:
            break

        for v, eid in config.adjacency.get(u, []):
            seg = segments[eid]
            if seg.operational_status == "proposed":
                continue

            if not ignore_risk_and_blocks:
                if seg.is_blocked:
                    continue
                if seg.mode != "road" and not allow_limited_multimodal:
                    continue
            else:
                if seg.mode != "road":
                    continue

            base_cost = seg.distance_km * seg.terrain_difficulty
            if ignore_risk_and_blocks:
                w = base_cost
            else:
                r = seg.risk_score
                if r < 1.05:
                    risk_pen = seg.distance_km * aversion * max(0.0, r - 0.55) * 0.16
                else:
                    risk_pen = seg.distance_km * aversion * ((r - 0.45) ** 2) * 0.45
                if r > max_ok_risk:
                    risk_pen += 320.0 + seg.distance_km * aversion * 0.65

                cong_pen = seg.congestion_delay_mins * 1.4
                bridge_pen = max(0.0, (70 - seg.condition_rating) * 0.8) if seg.is_bridge else 0.0
                mode_pen = 145.0 if seg.mode != "road" else 0.0
                w = base_cost + risk_pen + cong_pen + bridge_pen + mode_pen

            if eid in overlap:
                w *= overlap[eid]

            new_cost = cost + w
            if new_cost < dist.get(v, float("inf")):
                dist[v] = new_cost
                prev[v] = (u, eid)
                heapq.heappush(pq, (new_cost, v))

    if destination not in dist:
        return None

    node_ids: List[str] = []
    edge_ids: List[str] = []
    curr = destination
    while curr != source:
        node_ids.append(curr)
        p_node, p_eid = prev[curr]
        edge_ids.append(p_eid)
        curr = p_node
    node_ids.append(source)
    node_ids.reverse()
    edge_ids.reverse()
    return node_ids, edge_ids, dist[destination]


def _assemble_route_details(
    config: PlatformConfig,
    segments: Dict[str, SegmentState],
    geometries: Dict[str, List[List[float]]],
    node_ids: List[str],
    edge_ids: List[str],
    cargo: Dict[str, Any],
    route_id: str,
    label: str,
    baseline_edge_ids: List[str] | None = None,
    baseline_total_eta_mins: float | None = None,
) -> Dict[str, Any]:
    speed_factor = float(cargo.get("speed_factor", 1.0))
    total_dist = 0.0
    base_eta_mins = 0.0
    disruption_delay_mins = 0.0
    congestion_delay_mins = 0.0
    risk_weighted_sum = 0.0
    v_weighted_sum = 0.0
    w_weighted_sum = 0.0
    terrain_weighted_sum = 0.0
    min_bridge_cond = 100
    max_risk = 0.0
    max_risk_district = ""
    blocked_edges_on_path: List[str] = []
    multimodal_modes: List[str] = []
    coords: List[List[float]] = []

    for idx, eid in enumerate(edge_ids):
        seg = segments[eid]
        u_id = node_ids[idx]
        total_dist += seg.distance_km
        seg_base_mins = (seg.distance_km / max(seg.speed_kmh * speed_factor, 10.0)) * 60.0
        base_eta_mins += seg_base_mins
        disruption_delay_mins += seg.disruption_delay_mins
        congestion_delay_mins += seg.congestion_delay_mins
        risk_weighted_sum += seg.risk_score * seg.distance_km
        v_weighted_sum += seg.v_score * seg.distance_km
        w_weighted_sum += seg.w_rain * seg.distance_km
        terrain_weighted_sum += seg.terrain_difficulty * seg.distance_km
        if seg.is_bridge and seg.condition_rating < min_bridge_cond:
            min_bridge_cond = seg.condition_rating
        if seg.risk_score > max_risk:
            max_risk = seg.risk_score
            max_risk_district = seg.district_name
        if seg.is_blocked:
            blocked_edges_on_path.append(eid)
        if seg.mode != "road" and seg.mode not in multimodal_modes:
            multimodal_modes.append(f"{seg.mode} ({seg.operational_status})")

        poly = geometries.get(eid)
        if not poly:
            u_n, v_n = config.nodes[seg.u], config.nodes[seg.v]
            poly = [[u_n["lat"], u_n["lon"]], [v_n["lat"], v_n["lon"]]]
        directed_poly = poly if u_id == seg.u else list(reversed(poly))
        if coords and directed_poly:
            coords.extend(directed_poly[1:])
        else:
            coords.extend(directed_poly)

    avg_risk = round(risk_weighted_sum / total_dist, 3) if total_dist > 0 else 0.0
    total_eta_mins = round(base_eta_mins + disruption_delay_mins, 1)
    delay_vs_baseline = (
        round(total_eta_mins - baseline_total_eta_mins, 1)
        if baseline_total_eta_mins is not None
        else 0.0
    )

    reason_parts: List[str] = []
    if baseline_edge_ids is not None and edge_ids != baseline_edge_ids:
        avoided = [eid for eid in baseline_edge_ids if eid not in edge_ids]
        avoided_segs = [segments[eid] for eid in avoided]
        worst_avoided = max(avoided_segs, key=lambda s: (1 if s.is_blocked else 0, s.risk_score), default=None)
        if worst_avoided and (worst_avoided.is_blocked or worst_avoided.risk_score >= 0.85):
            tag = "BLOCKED" if worst_avoided.is_blocked else f"R={worst_avoided.risk_score:.2f}"
            reason_parts.append(f"Avoids {worst_avoided.district_name}: {tag}")
        else:
            reason_parts.append("Risk-balanced alternate corridor")
    else:
        if blocked_edges_on_path:
            names = ", ".join(segments[eid].district_name for eid in blocked_edges_on_path[:2])
            reason_parts.append(f"Hits blocked segment(s) in {names}")
        elif max_risk >= 1.05:
            reason_parts.append(f"Peak corridor risk in {max_risk_district}: R={max_risk:.2f}")
        else:
            reason_parts.append(f"Primary corridor clear (peak {max_risk_district or 'corridor'} R={max_risk:.2f})")

    if multimodal_modes:
        reason_parts.append("Uses " + ", ".join(multimodal_modes))

    corridor_names = [config.nodes[nid]["name"].split(" (")[0] for nid in node_ids[1:-1]]
    via_summary = " → ".join(corridor_names[:4]) + (" → …" if len(corridor_names) > 4 else "")
    if via_summary:
        reason_parts.append(f"via {via_summary}")

    factor_breakdown = {
        "avg_vulnerability_v": round(v_weighted_sum / total_dist, 3) if total_dist > 0 else 0.0,
        "avg_rainfall_w": round(w_weighted_sum / total_dist, 3) if total_dist > 0 else 0.0,
        "avg_terrain_difficulty": round(terrain_weighted_sum / total_dist, 2) if total_dist > 0 else 1.0,
        "congestion_delay_mins": round(congestion_delay_mins, 1),
        "min_bridge_condition": min_bridge_cond,
    }

    return {
        "route_id": route_id,
        "label": label,
        "node_ids": node_ids,
        "edge_ids": edge_ids,
        "coords": coords,
        "distance_km": round(total_dist, 1),
        "base_eta_mins": round(base_eta_mins, 1),
        "disruption_delay_mins": round(disruption_delay_mins, 1),
        "total_eta_mins": total_eta_mins,
        "delay_vs_baseline_mins": delay_vs_baseline,
        "avg_risk_score": avg_risk,
        "max_risk_score": round(max_risk, 3),
        "uses_multimodal": len(multimodal_modes) > 0,
        "multimodal_modes": multimodal_modes,
        "blocked_edges": blocked_edges_on_path,
        "factor_breakdown": factor_breakdown,
        "reason": " | ".join(reason_parts),
    }


def plan_routes(
    config: PlatformConfig,
    segments: Dict[str, SegmentState],
    geometries: Dict[str, List[List[float]]],
    source: str,
    destination: str,
    cargo_id: str = "general",
    priority: str = "normal",
    allow_limited_multimodal: bool = False,
) -> Dict[str, Any]:
    cargo = config.cargo_types.get(cargo_id, config.cargo_types["general"])

    baseline_res = _dijkstra(
        config,
        segments,
        source,
        destination,
        cargo,
        priority="normal",
        ignore_risk_and_blocks=True,
        allow_limited_multimodal=False,
    )
    baseline_detail = None
    baseline_eids: List[str] = []
    baseline_eta: float | None = None
    if baseline_res:
        b_nodes, b_edges, _ = baseline_res
        baseline_eids = b_edges
        baseline_detail = _assemble_route_details(
            config, segments, geometries, b_nodes, b_edges, cargo, "baseline", "Baseline Shortest Highway"
        )
        baseline_eta = baseline_detail["total_eta_mins"]

    routes: List[Dict[str, Any]] = []
    seen_edge_tuples: set[tuple[str, ...]] = set()
    overlap_penalties: Dict[str, float] = {}
    used_multimodal_fallback = False

    for idx in range(3):
        res = _dijkstra(
            config,
            segments,
            source,
            destination,
            cargo,
            priority=priority,
            ignore_risk_and_blocks=False,
            allow_limited_multimodal=allow_limited_multimodal,
            edge_overlap_penalty=overlap_penalties,
        )
        if idx == 0 and res is None and not allow_limited_multimodal:
            res = _dijkstra(
                config,
                segments,
                source,
                destination,
                cargo,
                priority=priority,
                ignore_risk_and_blocks=False,
                allow_limited_multimodal=True,
                edge_overlap_penalty=overlap_penalties,
            )
            if res is not None:
                used_multimodal_fallback = True

        if not res:
            break

        r_nodes, r_edges, _ = res
        sig = tuple(r_edges)
        if sig not in seen_edge_tuples:
            seen_edge_tuples.add(sig)
            label = "Recommended Risk-Aware Route" if len(routes) == 0 else f"Alternative {len(routes)}"
            if len(routes) == 0 and used_multimodal_fallback:
                label = "Multimodal Emergency Fallback (Limited Rail/NW-2)"
            routes.append(
                _assemble_route_details(
                    config,
                    segments,
                    geometries,
                    r_nodes,
                    r_edges,
                    cargo,
                    f"route_{len(routes)}",
                    label,
                    baseline_edge_ids=baseline_eids,
                    baseline_total_eta_mins=baseline_eta,
                )
            )

        for eid in r_edges:
            overlap_penalties[eid] = overlap_penalties.get(eid, 1.0) * 1.85

    best = routes[0] if routes else None
    delay_avoided_mins = 0.0
    rerouted_vs_baseline = False
    if best and baseline_detail:
        rerouted_vs_baseline = best["edge_ids"] != baseline_detail["edge_ids"]
        delay_avoided_mins = round(max(0.0, baseline_detail["total_eta_mins"] - best["total_eta_mins"]), 1)

    return {
        "source": source,
        "destination": destination,
        "cargo_id": cargo["id"],
        "cargo_label": cargo["label"],
        "priority": priority,
        "allow_limited_multimodal": allow_limited_multimodal or used_multimodal_fallback,
        "multimodal_fallback_triggered": used_multimodal_fallback,
        "baseline_route": baseline_detail,
        "recommended_route": best,
        "routes": routes,
        "rerouted_vs_baseline": rerouted_vs_baseline,
        "delay_avoided_mins": delay_avoided_mins,
        "corridor_severed": best is None,
    }


def compute_emergency_hospital_routes(
    config: PlatformConfig,
    segments: Dict[str, SegmentState],
    geometries: Dict[str, List[List[float]]],
    relief_hubs: List[str] | None = None,
) -> Dict[str, Any]:
    """
    Computes best accessible relief routes from relief hubs to all configured NER hospitals.
    """
    hubs = [h for h in (relief_hubs or config.relief_hubs) if h in config.nodes]
    med_cargo = config.cargo_types.get("medicines", config.cargo_types["general"])

    reachable: List[Dict[str, Any]] = []
    unreachable: List[Dict[str, Any]] = []

    for hid, hosp in config.hospitals.items():
        target_node = hosp["node_id"]
        best_route = None
        best_hub = None

        for hub in hubs:
            res = _dijkstra(
                config,
                segments,
                hub,
                target_node,
                med_cargo,
                priority="critical",
                ignore_risk_and_blocks=False,
                allow_limited_multimodal=True,
            )
            if not res:
                continue
            r_nodes, r_edges, _ = res
            details = _assemble_route_details(
                config,
                segments,
                geometries,
                r_nodes,
                r_edges,
                med_cargo,
                f"emerg_{hid}",
                f"Emergency Relief ({hub} → {target_node})",
            )
            if best_route is None or details["total_eta_mins"] < best_route["total_eta_mins"]:
                best_route = details
                best_hub = hub

        entry = {
            "hospital_id": hid,
            "name": hosp["name"],
            "node_id": target_node,
            "district_id": hosp["district_id"],
            "state": hosp["state"],
            "lat": hosp["lat"],
            "lon": hosp["lon"],
            "approximate": bool(hosp.get("approximate", True)),
            "tier": hosp["tier"],
            "beds": hosp["beds"],
        }
        if best_route:
            entry["reachable"] = True
            entry["assigned_hub"] = best_hub
            entry["distance_km"] = best_route["distance_km"]
            entry["eta_mins"] = best_route["total_eta_mins"]
            entry["max_risk_score"] = best_route["max_risk_score"]
            entry["coords"] = best_route["coords"]
            entry["edge_ids"] = best_route["edge_ids"]
            entry["uses_multimodal"] = best_route["uses_multimodal"]
            reachable.append(entry)
        else:
            entry["reachable"] = False
            entry["assigned_hub"] = None
            entry["eta_mins"] = None
            entry["coords"] = []
            entry["edge_ids"] = []
            unreachable.append(entry)

    return {
        "relief_hubs": hubs,
        "reachable_count": len(reachable),
        "unreachable_count": len(unreachable),
        "reachable_hospitals": reachable,
        "unreachable_hospitals": unreachable,
    }
