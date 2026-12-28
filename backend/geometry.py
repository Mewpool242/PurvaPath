from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Dict, List

import requests

from backend.config_loader import DATA_DIR, PlatformConfig


def _curved_corridor_polyline(
    lat1: float,
    lon1: float,
    lat2: float,
    lon2: float,
    edge_id: str,
    mode: str,
    steps: int = 8,
) -> List[List[float]]:
    """Generates a deterministic, smooth multi-point fallback polyline between two towns."""
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    dist = math.hypot(dlat, dlon) or 1e-6
    # Perpendicular normal vector for gentle visual separation (especially rail/waterway vs road)
    nx_vec = -dlon / dist
    ny_vec = dlat / dist

    if mode == "waterway":
        amp = min(0.14, dist * 0.14)
        sign = 1.0
    elif mode == "rail":
        amp = min(0.08, dist * 0.08)
        sign = -1.0
    else:
        # Subtle deterministic curve so bidirectional/parallel highways never overlap awkwardly
        seed_val = sum(ord(ch) for ch in edge_id) % 2
        sign = 1.0 if seed_val == 0 else -1.0
        amp = min(0.05, dist * 0.05)

    pts: List[List[float]] = []
    for i in range(steps + 1):
        t = i / steps
        # Smooth sinusoidal arc (zero at endpoints)
        wave = math.sin(math.pi * t)
        if mode == "waterway":
            wave += 0.35 * math.sin(3.0 * math.pi * t)
        lat = lat1 + dlat * t + nx_vec * amp * sign * wave
        lon = lon1 + dlon * t + ny_vec * amp * sign * wave
        pts.append([round(lat, 5), round(lon, 5)])
    return pts


def load_or_build_geometry_cache(
    config: PlatformConfig,
    cache_path: Path | None = None,
    fetch_osrm: bool = False,
) -> Dict[str, List[List[float]]]:
    """
    Loads cached edge polylines from data/road_geometry.json.
    Optionally fetches real road geometry from OSRM public API for road edges
    with graceful fallback to clean deterministic polylines.
    """
    target = cache_path or (DATA_DIR / "road_geometry.json")
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    cached: Dict[str, List[List[float]]] = {}
    if target.exists():
        try:
            with target.open("r", encoding="utf-8") as f:
                cached = json.load(f)
        except Exception:
            cached = {}

    updated = False
    for eid, edge in config.edges.items():
        if eid in cached and len(cached[eid]) >= 2:
            continue

        u_node = config.nodes[edge["u"]]
        v_node = config.nodes[edge["v"]]
        coords: List[List[float]] | None = None

        if fetch_osrm and edge["mode"] == "road":
            try:
                url = (
                    f"https://router.project-osrm.org/route/v1/driving/"
                    f"{u_node['lon']},{u_node['lat']};{v_node['lon']},{v_node['lat']}"
                    f"?overview=simplified&geometries=geojson"
                )
                resp = requests.get(url, timeout=4)
                if resp.status_code == 200:
                    data = resp.json()
                    routes = data.get("routes", [])
                    if routes:
                        raw_coords = routes[0]["geometry"]["coordinates"]
                        # Convert [lon, lat] -> [lat, lon]
                        coords = [[round(pt[1], 5), round(pt[0], 5)] for pt in raw_coords]
            except Exception:
                coords = None

        if not coords:
            coords = _curved_corridor_polyline(
                u_node["lat"],
                u_node["lon"],
                v_node["lat"],
                v_node["lon"],
                eid,
                edge["mode"],
            )

        cached[eid] = coords
        updated = True

    if updated or not target.exists():
        with target.open("w", encoding="utf-8") as f:
            json.dump(cached, f)

    return cached
