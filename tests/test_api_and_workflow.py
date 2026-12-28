import base64
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from app import create_app

# Minimal valid 1x1 PNG bytes
VALID_PNG_B64 = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


class TestAPIAndAcceptanceWorkflow(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "test_ner.sqlite"
        self.uploads_dir = Path(self.tmpdir.name) / "uploads"
        self.api = create_app(
            db_path=self.db_path,
            uploads_dir=self.uploads_dir,
            start_simulator=False,
            fetch_osrm=False,
        )
        self.client = TestClient(self.api)

    def tearDown(self) -> None:
        self.tmpdir.cleanup()

    def _login(self, username: str, password: str) -> dict:
        r = self.client.post("/api/auth/login", json={"username": username, "password": password})
        self.assertEqual(r.status_code, 200, r.text)
        return {"Authorization": f"Bearer {r.json()['token']}"}

    def test_four_role_auth_and_rbac(self) -> None:
        demo = self.client.get("/api/auth/demo-accounts").json()
        self.assertEqual({a["role"] for a in demo["accounts"]}, {"driver", "citizen", "field_officer", "admin"})

        cit_h = self._login("citizen1", "citizen123")
        off_h = self._login("officer1", "officer123")

        # Citizen cannot upload photo attachment or dispatch vehicles
        bad_photo = self.client.post(
            "/api/reports",
            headers=cit_h,
            json={
                "incident_type": "landslide",
                "edge_id": "e_kohima_phek",
                "severity": 2,
                "description": "Citizen photo attempt",
                "photo_data_url": VALID_PNG_B64,
            },
        )
        self.assertEqual(bad_photo.status_code, 403)

        # Field officer cannot trigger admin disruption
        forbidden = self.client.post(
            "/api/admin/disruptions",
            headers=off_h,
            json={"event_type": "landslide", "edge_id": "e_lumding_haflong", "severity": 3},
        )
        self.assertEqual(forbidden.status_code, 403)

    def test_ml_predictor_and_retrain(self) -> None:
        state = self.client.get("/api/state").json()
        ml = state["ml_predictions"]
        self.assertIn("evaluation", ml["meta"])
        self.assertIn("ml_f1", ml["meta"]["evaluation"])
        self.assertIn("rule_f1", ml["meta"]["evaluation"])
        self.assertGreater(len(ml["top_predictions"]), 5)
        first = ml["top_predictions"][0]
        self.assertGreaterEqual(first["ml_disruption_prob"], 0.0)
        self.assertLessEqual(first["ml_disruption_prob"], 1.0)
        self.assertGreater(len(first["top_contributions"]), 0)

        admin_h = self._login("admin1", "admin123")
        ret = self.client.post("/api/admin/ml/retrain", headers=admin_h, json={"seed": 99})
        self.assertEqual(ret.status_code, 200, ret.text)
        self.assertEqual(ret.json()["ml_meta"]["seed"], 99)

    def test_full_acceptance_workflow_end_to_end(self) -> None:
        # 1. Driver creates critical medicine mission Guwahati -> Imphal
        drv_h = self._login("driver1", "driver123")
        plan_res = self.client.post(
            "/api/routes/plan",
            headers=drv_h,
            json={
                "source": "guwahati",
                "destination": "imphal",
                "cargo_id": "medicines",
                "priority": "critical",
                "dispatch": True,
            },
        )
        self.assertEqual(plan_res.status_code, 200, plan_res.text)
        mission = plan_res.json()["mission"]
        vehicle = plan_res.json()["vehicle"]
        self.assertEqual(mission["priority"], "critical")
        self.assertIn("avg_vulnerability_v", mission["factor_breakdown"])
        self.assertIn("haflong", vehicle["route_nodes"])

        # Advance 2 ticks so vehicle moves visibly
        self.api.state.sim.step_tick()
        self.api.state.sim.step_tick()

        # 2. Admin triggers Dima Hasao 2022 preset -> auto-reroute + Alert Centre + Bottlenecks + Connectivity
        admin_h = self._login("admin1", "admin123")
        sc_res = self.client.post(
            "/api/admin/scenarios",
            headers=admin_h,
            json={"scenario_id": "dima_hasao_2022"},
        )
        self.assertEqual(sc_res.status_code, 200, sc_res.text)

        state_after = self.client.get("/api/state").json()
        rerouted_v = next(v for v in state_after["vehicles"] if v["id"] == vehicle["id"])
        self.assertEqual(rerouted_v["status"], "REROUTED")
        self.assertNotIn("haflong", rerouted_v["route_nodes"])
        self.assertGreater(len(state_after["alerts_centre"]), 0)
        self.assertGreater(len(state_after["bottlenecks"]), 0)
        self.assertGreater(state_after["kpis"]["vehicles_rerouted"], 0)

        # Acknowledge alert
        alert_id = state_after["alerts_centre"][0]["id"]
        ack = self.client.post(f"/api/alerts/{alert_id}/acknowledge", headers=drv_h)
        self.assertEqual(ack.status_code, 200)
        self.assertEqual(ack.json()["alert"]["status"], "acknowledged")

        # 3. Field Officer submits geo-tagged report with photo -> unverified until admin approves
        off_h = self._login("officer1", "officer123")
        rep_res = self.client.post(
            "/api/reports",
            headers=off_h,
            json={
                "incident_type": "landslide",
                "edge_id": "e_gangtok_mangan",
                "severity": 3,
                "description": "Mantam slide photo captured by PWD team",
                "photo_data_url": VALID_PNG_B64,
            },
        )
        self.assertEqual(rep_res.status_code, 200, rep_res.text)
        rep = rep_res.json()["report"]
        self.assertEqual(rep["status"], "unverified")
        self.assertIsNotNone(rep["photo_filename"])

        photo_get = self.client.get(f"/api/reports/{rep['id']}/photo")
        self.assertEqual(photo_get.status_code, 200)

        # Unverified does not block segment
        self.assertFalse(self.client.get("/api/state").json()["segments"]["e_gangtok_mangan"]["is_blocked"])

        # Admin approves -> blocks segment and isolates Mangan
        ver_res = self.client.post(f"/api/admin/reports/{rep['id']}/verify", headers=admin_h)
        self.assertEqual(ver_res.status_code, 200)
        self.assertTrue(self.client.get("/api/state").json()["segments"]["e_gangtok_mangan"]["is_blocked"])

        # Block secondary Mangan edge too and enable Emergency Mode -> Mangan hospital becomes unreachable
        self.client.post(
            "/api/admin/disruptions",
            headers=admin_h,
            json={"event_type": "glof", "edge_id": "e_mangan_namchi", "severity": 3},
        )
        em_res = self.client.post("/api/admin/settings", headers=admin_h, json={"emergency_mode": True})
        self.assertEqual(em_res.status_code, 200)
        emerg_state = self.client.get("/api/state").json()["emergency"]
        self.assertIsNotNone(emerg_state)
        unreach = {h["hospital_id"] for h in emerg_state["unreachable_hospitals"]}
        self.assertIn("hosp_mangan", unreach)

    def test_decision_centre_flow_and_rbac(self) -> None:
        drv_h = self._login("driver1", "driver123")
        off_h = self._login("officer1", "officer123")
        admin_h = self._login("admin1", "admin123")

        # Create a mission Guwahati -> Imphal
        plan_res = self.client.post(
            "/api/routes/plan",
            headers=drv_h,
            json={
                "source": "guwahati",
                "destination": "imphal",
                "cargo_id": "medicines",
                "priority": "critical",
                "dispatch": True,
            },
        )
        self.assertEqual(plan_res.status_code, 200)
        mission = plan_res.json()["mission"]
        vehicle = plan_res.json()["vehicle"]
        old_edges = list(vehicle["route_edges"])

        # Add warning disruption (sev 1 cloudburst) on Lumding-Haflong to elevate risk
        self.client.post(
            "/api/admin/disruptions",
            headers=admin_h,
            json={"event_type": "cloudburst", "edge_id": "e_lumding_haflong", "severity": 1},
        )

        # Fetch Decision Centre view
        dec_res = self.client.get(f"/api/decisions/{mission['id']}")
        self.assertEqual(dec_res.status_code, 200, dec_res.text)
        dec = dec_res.json()
        self.assertEqual(len(dec["steps"]), 4)
        self.assertIn("Score (0–100)", dec["supplier_formula"])
        self.assertTrue(dec["recommended_supplier"]["simulated"])
        self.assertGreaterEqual(dec["risk_before_pct"], 5)

        reroute_step = next(s for s in dec["steps"] if s["step_type"] == "reroute")
        supplier_step = next(s for s in dec["steps"] if s["step_type"] == "backup_supplier")

        # Driver and Field Officer cannot approve/reject
        for non_admin_h in (drv_h, off_h):
            forbidden = self.client.post(
                f"/api/decisions/{mission['id']}/steps/{reroute_step['id']}",
                headers=non_admin_h,
                json={"decision": "approved"},
            )
            self.assertEqual(forbidden.status_code, 403)

        # Admin approves reroute -> actually changes vehicle route and writes audit log
        app_res = self.client.post(
            f"/api/decisions/{mission['id']}/steps/{reroute_step['id']}",
            headers=admin_h,
            json={"decision": "approved", "note": "Dispatcher confirmed bypass"},
        )
        self.assertEqual(app_res.status_code, 200, app_res.text)
        body = app_res.json()
        self.assertTrue(body["reroute_applied"])
        self.assertIsNotNone(body["reroute_event"])

        state_after = self.client.get("/api/state").json()
        updated_v = next(v for v in state_after["vehicles"] if v["id"] == vehicle["id"])
        self.assertEqual(updated_v["status"], "REROUTED")
        self.assertNotEqual(updated_v["route_edges"], old_edges)

        # Admin rejects supplier step -> recorded in audit log
        rej_res = self.client.post(
            f"/api/decisions/{mission['id']}/steps/{supplier_step['id']}",
            headers=admin_h,
            json={"decision": "rejected", "note": "Primary Guwahati stock sufficient"},
        )
        self.assertEqual(rej_res.status_code, 200)
        audit = self.client.get(f"/api/decisions/audit/logs?mission_id={mission['id']}").json()["audit_log"]
        self.assertEqual(len(audit), 2)
        self.assertEqual({a["action"] for a in audit}, {"approved", "rejected"})
        self.assertEqual({a["actor_username"] for a in audit}, {"admin1"})


if __name__ == "__main__":
    unittest.main()
