from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict

BASE_DIR = Path(__file__).resolve().parent.parent
CONFIG_DIR = BASE_DIR / "config"
DATA_DIR = BASE_DIR / "data"


def load_json(path: Path) -> Dict[str, Any]:
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


_APP_CFG = load_json(CONFIG_DIR / "app_config.json")
APP_NAME: str = _APP_CFG["APP_NAME"]
APP_SHORT_NAME: str = _APP_CFG["APP_SHORT_NAME"]


class PlatformConfig:
    """Loads and validates all JSON config registries and network graph data."""

    def __init__(self, config_dir: Path | None = None) -> None:
        self.config_dir = config_dir or CONFIG_DIR
        self.app_config = load_json(self.config_dir / "app_config.json")
        self.app_name: str = self.app_config["APP_NAME"]

        districts_raw = load_json(self.config_dir / "districts.json")
        network_raw = load_json(self.config_dir / "network.json")
        hospitals_raw = load_json(self.config_dir / "hospitals.json")
        cargo_raw = load_json(self.config_dir / "cargo_types.json")
        disruptions_raw = load_json(self.config_dir / "disruption_types.json")
        alerts_raw = load_json(self.config_dir / "alert_types.json")
        scenarios_raw = load_json(self.config_dir / "scenarios.json")
        users_raw = load_json(self.config_dir / "users_seed.json")
        i18n_raw = load_json(self.config_dir / "i18n.json")
        suppliers_path = self.config_dir / "suppliers.json"
        suppliers_raw = load_json(suppliers_path) if suppliers_path.exists() else {"_meta": {}, "suppliers": []}

        self.districts_meta = districts_raw.get("_meta", {})
        self.districts = {d["id"]: d for d in districts_raw["districts"]}

        self.network_meta = network_raw.get("_meta", {})
        self.nodes = {n["id"]: n for n in network_raw["nodes"]}
        self.edges = {e["id"]: e for e in network_raw["edges"]}

        self.hospitals_meta = hospitals_raw.get("_meta", {})
        self.relief_hubs = hospitals_raw.get("relief_hubs", ["guwahati", "silchar", "siliguri", "dimapur"])
        self.hospitals = {h["id"]: h for h in hospitals_raw["hospitals"]}

        self.cargo_types = {c["id"]: c for c in cargo_raw["cargo_types"]}
        self.disruption_types = {d["id"]: d for d in disruptions_raw["disruption_types"]}
        self.alert_types = {a["id"]: a for a in alerts_raw["alert_types"]}
        self.scenarios = {s["id"]: s for s in scenarios_raw["scenarios"]}
        self.users_seed = users_raw["users"]
        self.i18n_meta = i18n_raw.get("_meta", {})
        self.i18n = i18n_raw.get("languages", {})
        self.suppliers_meta = suppliers_raw.get("_meta", {})
        self.suppliers = {s["id"]: s for s in suppliers_raw.get("suppliers", [])}

        self.adjacency: Dict[str, list[tuple[str, str]]] = {nid: [] for nid in self.nodes}
        for eid, edge in self.edges.items():
            u, v = edge["u"], edge["v"]
            if u in self.adjacency and v in self.adjacency:
                self.adjacency[u].append((v, eid))
                self.adjacency[v].append((u, eid))

    def validate(self) -> None:
        for nid, node in self.nodes.items():
            if node["district_id"] not in self.districts:
                raise ValueError(f"Node {nid} references unknown district {node['district_id']}")
        for eid, edge in self.edges.items():
            if edge["u"] not in self.nodes or edge["v"] not in self.nodes:
                raise ValueError(f"Edge {eid} references missing node")
            if edge["district_id"] not in self.districts:
                raise ValueError(f"Edge {eid} references unknown district {edge['district_id']}")
        for hid, hosp in self.hospitals.items():
            if hosp["node_id"] not in self.nodes:
                raise ValueError(f"Hospital {hid} references missing node {hosp['node_id']}")


_cached_config: PlatformConfig | None = None


def get_config() -> PlatformConfig:
    global _cached_config
    if _cached_config is None:
        _cached_config = PlatformConfig()
        _cached_config.validate()
    return _cached_config
