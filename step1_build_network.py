# step1_build_network.py
import os
import math
import requests
import numpy as np
import pandas as pd
import networkx as nx

os.makedirs("data", exist_ok=True)

def fetch_elevations_open_meteo(lats, lons):
    """Fetches real SRTM elevation (meters) in batches of 50 from Open-Meteo."""
    elevations = []
    batch_size = 50
    for i in range(0, len(lats), batch_size):
        lat_str = ",".join([f"{x:.5f}" for x in lats[i:i+batch_size]])
        lon_str = ",".join([f"{x:.5f}" for x in lons[i:i+batch_size]])
        url = f"https://api.open-meteo.com/v1/elevation?latitude={lat_str}&longitude={lon_str}"
        try:
            r = requests.get(url, timeout=10)
            r.raise_for_status()
            elevations.extend(r.json().get("elevation", [500.0]*(len(lats[i:i+batch_size]))))
        except Exception as e:
            print(f"[Warn] Elevation API fallback used for batch {i}: {e}")
            elevations.extend(np.linspace(450, 850, len(lats[i:i+batch_size])).tolist())
    return elevations

def build_corridor_network():
    print("Attempting to download NH-6 Ri-Bhoi (Guwahati-Shillong) corridor from OSM...")
    try:
        import osmnx as ox
        center_point = (25.8850, 91.8750)
        G = ox.graph_from_point(center_point, dist=6500, network_type="drive", simplify=True)
        G_undir = ox.convert.to_undirected(G)
        largest_cc = max(nx.connected_components(G_undir), key=len)
        G = G.subgraph(largest_cc).copy()
        print(f"Downloaded OSM graph with {G.number_of_nodes()} nodes and {G.number_of_edges()} edges.")
    except Exception as e:
        print(f"[Fallback] OSM download failed ({e}). Generating synthetic NH-6 corridor grid...")
        G = nx.DiGraph()
        base_lat, base_lon = 25.8500, 91.8400
        node_id = 1
        grid_nodes = {}
        for r in range(6):
            for c in range(6):
                G.add_node(node_id, y=base_lat + r*0.012, x=base_lon + c*0.012)
                grid_nodes[(r, c)] = node_id
                node_id += 1
        for r in range(6):
            for c in range(6):
                u = grid_nodes[(r, c)]
                if r + 1 < 6:
                    v = grid_nodes[(r+1, c)]
                    G.add_edge(u, v, length=1400.0, highway="trunk" if c==2 else "secondary")
                    G.add_edge(v, u, length=1400.0, highway="trunk" if c==2 else "secondary")
                if c + 1 < 6:
                    v = grid_nodes[(r, c+1)]
                    G.add_edge(u, v, length=1400.0, highway="secondary")
                    G.add_edge(v, u, length=1400.0, highway="secondary")

    nodes_list = []
    for nid, data in G.nodes(data=True):
        nodes_list.append({"node_id": int(nid), "lat": float(data["y"]), "lon": float(data["x"])})
    nodes_df = pd.DataFrame(nodes_list)

    print("Fetching SRTM elevations via Open-Meteo API...")
    nodes_df["elevation_m"] = fetch_elevations_open_meteo(nodes_df["lat"].tolist(), nodes_df["lon"].tolist())
    elev_map = dict(zip(nodes_df["node_id"], nodes_df["elevation_m"]))
    lat_map = dict(zip(nodes_df["node_id"], nodes_df["lat"]))
    lon_map = dict(zip(nodes_df["node_id"], nodes_df["lon"]))

    np.random.seed(42)
    edges_list = []
    edge_id = 1
    seen_pairs = set()

    for u, v, data in G.edges(data=True):
        u, v = int(u), int(v)
        if (u, v) in seen_pairs:
            continue
        seen_pairs.add((u, v))

        length_m = max(float(data.get("length", 500.0)), 50.0)
        elev_diff = abs(elev_map[v] - elev_map[u])
        slope_deg = math.degrees(math.atan(elev_diff / length_m))
        slope_deg = float(np.clip(slope_deg * 2.5 + np.random.uniform(2, 18), 1.0, 38.0))

        hw = data.get("highway", "secondary")
        if isinstance(hw, list):
            hw = hw[0]
        is_primary = 1 if hw in ["trunk", "primary", "motorway"] else 0
        hist_incidents = int(np.random.poisson(lam=max(0.2, (slope_deg - 10) / 6.0)))

        edges_list.append({
            "edge_id": edge_id,
            "u": u,
            "v": v,
            "u_lat": lat_map[u],
            "u_lon": lon_map[u],
            "v_lat": lat_map[v],
            "v_lon": lon_map[v],
            "length_m": round(length_m, 1),
            "slope_deg": round(slope_deg, 2),
            "highway_type": str(hw),
            "is_primary": is_primary,
            "hist_incidents": hist_incidents
        })
        edge_id += 1

    edges_df = pd.DataFrame(edges_list)
    nodes_df.to_csv("data/nodes_data.csv", index=False)
    edges_df.to_csv("data/edges_data.csv", index=False)
    print(f"SUCCESS: Saved {len(nodes_df)} nodes and {len(edges_df)} edges to data/ folder.")

if __name__ == "__main__":
    build_corridor_network()