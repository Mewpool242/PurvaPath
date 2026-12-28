import unittest

from backend.alerts import generate_state_alerts
from backend.config_loader import APP_NAME, PlatformConfig
from backend.connectivity import compute_connectivity_index
from backend.geometry import load_or_build_geometry_cache
from backend.risk_engine import compute_base_risk, evaluate_network_risk, normalize_rainfall
from backend.routing_engine import compute_emergency_hospital_routes, plan_routes


class TestRiskRoutingAndAlerts(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.config = PlatformConfig()
        cls.config.validate()
        cls.geometries = load_or_build_geometry_cache(cls.config, fetch_osrm=False)

    def test_app_name_neutral_and_config_anchors(self) -> None:
        self.assertNotIn("SARTHI", APP_NAME.upper())
        self.assertNotIn("PARVAAH", APP_NAME.upper())
        self.assertGreaterEqual(len(self.config.nodes), 30)
        self.assertIn("siliguri", self.config.nodes)
        self.assertIn("malda_entry", self.config.nodes)
        self.assertAlmostEqual(self.config.districts["dima_hasao"]["v_score"], 0.85, places=2)
        self.assertAlmostEqual(self.config.districts["kamrup_metro"]["v_score"], 0.30, places=2)
        bridges = [e for e in self.config.edges.values() if e.get("is_bridge")]
        self.assertGreaterEqual(len(bridges), 6)
        self.assertGreaterEqual(len(self.config.hospitals), 10)

    def test_risk_formula_exact(self) -> None:
        v = 0.85
        alpha = 1.0
        w = normalize_rainfall(100.0)
        self.assertAlmostEqual(w, 0.5, places=4)
        self.assertAlmostEqual(compute_base_risk(v, alpha, w), 0.85 * 1.5, places=4)

    def test_bridge_damage_and_congestion_effects(self) -> None:
        events = [
            {
                "id": 1,
                "event_type": "bridge_damage",
                "edge_id": "e_pasighat_dibrugarh",
                "severity": 3,
                "description": "Bogibeel pier scour warning",
            },
            {
                "id": 2,
                "event_type": "congestion",
                "edge_id": "e_siliguri_alipurduar",
                "severity": 2,
                "description": "Siliguri peak freight convoy build-up",
            },
        ]
        segs, _, weather_meta = evaluate_network_risk(self.config, events, [], alpha=0.8, season="pre_monsoon")
        self.assertTrue(weather_meta["is_simulated"])
        self.assertTrue(segs["e_pasighat_dibrugarh"].is_blocked)
        self.assertLess(segs["e_pasighat_dibrugarh"].condition_rating, 92)
        self.assertFalse(segs["e_siliguri_alipurduar"].is_blocked)
        self.assertGreater(segs["e_siliguri_alipurduar"].congestion_delay_mins, 0.0)

    def test_upstream_landslide_propagates_downstream(self) -> None:
        events = [
            {
                "id": 1,
                "event_type": "landslide",
                "edge_id": "e_haflong_silchar",
                "severity": 3,
                "description": "Slide in Dima Hasao",
            }
        ]
        segs, _, _ = evaluate_network_risk(self.config, events, [], alpha=0.8, season="pre_monsoon")
        self.assertTrue(segs["e_haflong_silchar"].is_blocked)
        cachar_seg = segs["e_silchar_jiribam"]
        self.assertGreater(cachar_seg.hazard_delta, 0.0)
        self.assertTrue(any("Propagated impact" in r for r in cachar_seg.reasons))

    def test_guwahati_to_imphal_reroutes_on_dima_hasao_block(self) -> None:
        segs_clear, _, _ = evaluate_network_risk(self.config, [], [], alpha=0.8, season="pre_monsoon")
        plan_clear = plan_routes(
            self.config, segs_clear, self.geometries, "guwahati", "imphal", "medicines", priority="critical"
        )
        self.assertIn("haflong", plan_clear["recommended_route"]["node_ids"])
        self.assertIn("factor_breakdown", plan_clear["recommended_route"])

        sc_events = [
            {"id": i + 1, "event_type": ev["type"], **ev}
            for i, ev in enumerate(self.config.scenarios["dima_hasao_2022"]["events"])
        ]
        segs_dis, _, _ = evaluate_network_risk(self.config, sc_events, [], alpha=0.8, season="pre_monsoon")
        plan_dis = plan_routes(
            self.config, segs_dis, self.geometries, "guwahati", "imphal", "medicines", priority="critical"
        )
        self.assertNotIn("haflong", plan_dis["recommended_route"]["node_ids"])
        self.assertTrue(plan_dis["rerouted_vs_baseline"])
        self.assertGreater(plan_dis["delay_avoided_mins"], 0.0)

    def test_connectivity_emergency_and_alert_generator(self) -> None:
        events = [
            {"id": 1, "event_type": "landslide", "edge_id": "e_gangtok_mangan", "severity": 3, "description": "Mantam slide"},
            {"id": 2, "event_type": "glof", "edge_id": "e_mangan_namchi", "severity": 3, "description": "Teesta surge"},
            {"id": 3, "event_type": "bridge_damage", "edge_id": "e_nagaon_tezpur", "severity": 3, "description": "Bridge alert"},
        ]
        segs, _, _ = evaluate_network_risk(self.config, events, [], alpha=0.8, season="monsoon")
        conn = compute_connectivity_index(self.config, segs)
        self.assertGreaterEqual(len(conn["district_rollup"]), 20)
        mangan = next(s for s in conn["settlements"] if s["node_id"] == "mangan")
        self.assertEqual(mangan["status"], "isolated")

        emerg = compute_emergency_hospital_routes(self.config, segs, self.geometries)
        unreach_ids = {h["hospital_id"] for h in emerg["unreachable_hospitals"]}
        self.assertIn("hosp_mangan", unreach_ids)
        self.assertGreater(emerg["reachable_count"], 5)

        missions = [{"id": "M-1", "cargo_id": "medicines", "status": "ACTIVE", "eta_mins": 540, "deadline_mins": 400, "deadline_at_risk": True}]
        vehicles = [{"id": "TRUCK-1", "reroute_count": 1, "status": "REROUTED", "delay_incurred_mins": 45, "delay_avoided_mins": 180}]
        reports = [{"id": 7, "edge_id": "e_kohima_phek", "incident_type": "landslide", "status": "verified", "reviewed_by": "admin1"}]
        alerts = generate_state_alerts(self.config, segs, conn, missions, vehicles, reports)
        types = {a["alert_type"] for a in alerts}
        self.assertIn("blocked_road", types)
        self.assertIn("bridge_damage", types)
        self.assertIn("inaccessible_region", types)
        self.assertIn("deadline_at_risk", types)
        self.assertIn("delayed_delivery", types)
        self.assertIn("new_verified_report", types)


if __name__ == "__main__":
    unittest.main()
