from __future__ import annotations

from collections import deque
from typing import Any, Dict, List, Set

from backend.config_loader import PlatformConfig
from backend.risk_engine import SegmentState


def _reachable_nodes(
    config: PlatformConfig,
    segments: Dict[str, SegmentState],
    start_node: str,
    allow_limited_multimodal: bool = False,
) -> Set[str]:
    if start_node not in config.nodes:
        return set()
    visited: Set[str] = {start_node}
    q = deque([start_node])
    while q:
        u = q.popleft()
        for v, eid in config.adjacency.get(u, []):
            if v in visited:
                continue
            seg = segments[eid]
            if seg.operational_status == "proposed" or seg.is_blocked:
                continue
            if seg.mode != "road" and not allow_limited_multimodal:
                continue
            visited.add(v)
            q.append(v)
    return visited


def compute_connectivity_index(
    config: PlatformConfig,
    segments: Dict[str, SegmentState],
) -> Dict[str, Any]:
    """
    Computes a 0–100 connectivity index per settlement plus district-wise roll-up.
    """
    road_from_ghy = _reachable_nodes(config, segments, "guwahati", allow_limited_multimodal=False)
    multi_from_ghy = _reachable_nodes(config, segments, "guwahati", allow_limited_multimodal=True)
    road_from_mainland = _reachable_nodes(config, segments, "malda_entry", allow_limited_multimodal=False)
    multi_from_mainland = _reachable_nodes(config, segments, "malda_entry", allow_limited_multimodal=True)

    settlements: List[Dict[str, Any]] = []
    isolated_count = 0
    degraded_count = 0
    district_buckets: Dict[str, List[Dict[str, Any]]] = {}

    for nid, node in config.nodes.items():
        adj = config.adjacency.get(nid, [])
        road_eids = [eid for _, eid in adj if segments[eid].mode == "road"]
        multi_eids = [
            eid for _, eid in adj
            if segments[eid].mode != "road" and segments[eid].operational_status != "proposed"
        ]

        total_roads = len(road_eids)
        open_roads = [eid for eid in road_eids if not segments[eid].is_blocked]
        open_multi = [eid for eid in multi_eids if not segments[eid].is_blocked]

        avg_adj_risk = (
            sum(segments[eid].risk_score for eid in road_eids) / total_roads
            if total_roads > 0
            else 1.0
        )

        density_score = min(40.0, total_roads * 13.5) + min(10.0, len(multi_eids) * 5.0)
        open_ratio = (len(open_roads) / total_roads) if total_roads > 0 else 0.0
        operational_score = 35.0 * open_ratio

        pop = float(node.get("population", 25000))
        pop_factor = min(1.0, pop / 150000.0)
        risk_dampening = max(0.0, 1.0 - max(0.0, avg_adj_risk - 0.35) * 0.65)
        resilience_score = (10.0 * risk_dampening) + (5.0 * pop_factor * open_ratio)

        road_connected = (nid in road_from_ghy) and (nid in road_from_mainland)
        multi_connected = (nid in multi_from_ghy) and (nid in multi_from_mainland)
        raw_index = density_score + operational_score + resilience_score

        if len(open_roads) == 0 or (nid not in road_from_ghy and nid not in multi_from_ghy):
            status = "isolated"
            index_val = min(15.0, raw_index * 0.25)
            isolated_count += 1
        elif not road_connected and multi_connected:
            status = "road_cut_multimodal_only"
            index_val = min(38.0, raw_index * 0.50)
            isolated_count += 1
        elif not road_connected:
            status = "corridor_severed"
            index_val = min(28.0, raw_index * 0.40)
            isolated_count += 1
        elif open_ratio < 1.0 or avg_adj_risk >= 0.95:
            status = "degraded"
            index_val = min(78.0, raw_index)
            degraded_count += 1
        else:
            status = "connected"
            index_val = min(100.0, raw_index)

        item = {
            "node_id": nid,
            "name": node["name"],
            "state": node["state"],
            "district_id": node["district_id"],
            "lat": node["lat"],
            "lon": node["lon"],
            "population": int(pop),
            "type": node["type"],
            "total_road_links": total_roads,
            "open_road_links": len(open_roads),
            "open_multimodal_links": len(open_multi),
            "avg_corridor_risk": round(avg_adj_risk, 3),
            "road_connected_to_hub": nid in road_from_ghy,
            "road_connected_to_mainland": nid in road_from_mainland,
            "multimodal_connected": multi_connected,
            "connectivity_index": round(index_val, 1),
            "status": status,
        }
        settlements.append(item)
        district_buckets.setdefault(node["district_id"], []).append(item)

    settlements.sort(key=lambda s: (s["connectivity_index"], s["name"]))
    avg_index = round(sum(s["connectivity_index"] for s in settlements) / len(settlements), 1) if settlements else 0.0

    # District-wise roll-up
    district_rollup: List[Dict[str, Any]] = []
    for did, items in district_buckets.items():
        dist = config.districts[did]
        d_avg = round(sum(x["connectivity_index"] for x in items) / len(items), 1)
        d_iso = sum(1 for x in items if x["status"] in ("isolated", "corridor_severed", "road_cut_multimodal_only"))
        district_rollup.append({
            "district_id": did,
            "district_name": dist["name"],
            "state": dist["state"],
            "cluster": dist["cluster"],
            "settlement_count": len(items),
            "isolated_settlements": d_iso,
            "connectivity_index": d_avg,
        })
    district_rollup.sort(key=lambda d: (d["connectivity_index"], d["district_name"]))

    return {
        "average_connectivity_index": avg_index,
        "isolated_count": isolated_count,
        "degraded_count": degraded_count,
        "total_settlements": len(settlements),
        "settlements": settlements,
        "district_rollup": district_rollup,
    }
