from __future__ import annotations

import asyncio
import base64
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional

import requests
from fastapi import Depends, FastAPI, Header, HTTPException, Response
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.auth import (
    authenticate_user,
    make_auth_dependencies,
    register_user,
    revoke_session,
    seed_demo_users,
)
from backend.config_loader import BASE_DIR, PlatformConfig, get_config
from backend.db import UPLOADS_DIR, Database
from backend.decision_engine import build_mission_decision_view, decide_resilience_step
from backend.routing_engine import plan_routes
from backend.simulator import SimulationManager

STATIC_DIR = BASE_DIR / "static"
FRONTEND_DIST = BASE_DIR / "frontend" / "dist"

ALLOWED_IMAGE_MIMES = {
    "image/png": ("png", b"\x89PNG\r\n\x1a\n"),
    "image/jpeg": ("jpg", b"\xff\xd8\xff"),
    "image/webp": ("webp", b"RIFF"),
}


class RegisterPayload(BaseModel):
    username: str = Field(..., min_length=3, max_length=40)
    password: str = Field(..., min_length=4, max_length=100)
    role: str = Field(..., pattern="^(driver|citizen|field_officer|admin)$")
    full_name: str = Field(default="", max_length=80)


class LoginPayload(BaseModel):
    username: str
    password: str


class RoutePlanPayload(BaseModel):
    source: str
    destination: str
    cargo_id: str = "general"
    priority: str = Field(default="normal", pattern="^(critical|high|normal)$")
    deadline_mins: Optional[float] = Field(default=None, ge=30.0, le=5000.0)
    allow_limited_multimodal: bool = False
    dispatch: bool = False
    route_index: int = 0


class DisruptionPayload(BaseModel):
    event_type: str
    edge_id: str
    severity: int = Field(default=3, ge=1, le=3)
    duration_ticks: Optional[int] = Field(default=None, ge=5, le=300)
    description: Optional[str] = None


class ScenarioPayload(BaseModel):
    scenario_id: str


class SimSettingsPayload(BaseModel):
    alpha: Optional[float] = Field(default=None, ge=0.0, le=3.0)
    season: Optional[str] = Field(default=None, pattern="^(pre_monsoon|monsoon|winter)$")
    category_filter: Optional[str] = Field(default=None, pattern="^(natural|all)$")
    weather_provider: Optional[str] = Field(default=None, pattern="^(simulated|open_meteo)$")
    emergency_mode: Optional[bool] = None
    relief_hubs: Optional[List[str]] = None
    auto_random: Optional[bool] = None
    speed_multiplier: Optional[float] = Field(default=None, ge=0.25, le=5.0)
    seed: Optional[int] = None


class ReportPayload(BaseModel):
    incident_type: str
    edge_id: Optional[str] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    severity: int = Field(default=2, ge=1, le=3)
    description: str = Field(..., min_length=3, max_length=400)
    photo_data_url: Optional[str] = None


class RetrainPayload(BaseModel):
    seed: int = 42


class DecisionActionPayload(BaseModel):
    decision: str = Field(..., pattern="^(approved|rejected)$")
    note: str = Field(default="", max_length=250)


def _save_validated_photo(data_url: str, max_bytes: int, uploads_dir: Path) -> str:
    if not data_url.startswith("data:") or ";base64," not in data_url:
        raise HTTPException(status_code=400, detail="Invalid photo encoding. Expected base64 data URL.")
    header, b64_part = data_url.split(";base64,", 1)
    mime = header[5:].lower().strip()
    if mime not in ALLOWED_IMAGE_MIMES:
        raise HTTPException(status_code=400, detail="Unsupported image type. Allowed: PNG, JPEG, WEBP.")

    try:
        raw = base64.b64decode(b64_part, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Corrupt base64 image data.") from exc

    if len(raw) == 0 or len(raw) > max_bytes:
        raise HTTPException(
            status_code=400,
            detail=f"Photo size ({len(raw)} bytes) exceeds limit ({max_bytes // (1024 * 1024)} MB).",
        )

    ext, magic = ALLOWED_IMAGE_MIMES[mime]
    if not raw.startswith(magic):
        raise HTTPException(status_code=400, detail="Photo content does not match declared image MIME type.")

    uploads_dir.mkdir(parents=True, exist_ok=True)
    filename = f"rep_{secrets.token_hex(10)}.{ext}"
    (uploads_dir / filename).write_bytes(raw)
    return filename


def create_app(
    db_path: Path | None = None,
    uploads_dir: Path | None = None,
    start_simulator: bool = True,
    fetch_osrm: bool = False,
) -> FastAPI:
    config: PlatformConfig = get_config()
    db = Database(db_path=db_path)
    upload_root = uploads_dir or UPLOADS_DIR
    seed_demo_users(db, config)
    sim = SimulationManager(db=db, config=config, fetch_osrm=fetch_osrm)

    get_optional_user, require_user, require_roles = make_auth_dependencies(lambda: db)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if start_simulator:
            sim.start_background_loop()
        yield
        sim.stop_background_loop()

    api = FastAPI(
        title=config.app_name,
        version="2.1.0",
        lifespan=lifespan,
    )
    api.state.db = db
    api.state.sim = sim
    api.state.config = config

    TILE_CACHE: Dict[tuple[int, int, int], bytes] = {}
    LIGHT_TILE_CACHE: Dict[tuple[int, int, int], bytes] = {}

    @api.get("/")
    def serve_dashboard():
        dist_index = FRONTEND_DIST / "index.html"
        if dist_index.exists():
            return FileResponse(str(dist_index))
        index_file = STATIC_DIR / "index.html"
        if index_file.exists():
            return FileResponse(str(index_file))
        return {"status": "ok", "app_name": config.app_name}

    @api.get("/sw.js")
    def serve_service_worker():
        sw_file = STATIC_DIR / "sw.js"
        if sw_file.exists():
            return FileResponse(str(sw_file), media_type="application/javascript")
        return Response(status_code=404)

    @api.get("/api/health")
    def health():
        ml_eval = (sim.ml_summary.get("meta") or {}).get("evaluation") or {}
        return {
            "status": "ok",
            "app_name": config.app_name,
            "nodes": len(config.nodes),
            "edges": len(config.edges),
            "bridges": sum(1 for e in config.edges.values() if e.get("is_bridge")),
            "hospitals": len(config.hospitals),
            "districts": len(config.districts),
            "suppliers": len(config.suppliers),
            "simulated_data": True,
            "checks": {
                "data_loaded": len(config.nodes) > 0 and len(config.edges) > 0,
                "risk_engine": len(sim.segments) == len(config.edges),
                "routing_graph": len(sim.geometries) > 0 and len(config.adjacency) == len(config.nodes),
                "simulator": bool(sim.db.get_sim_settings()),
                "ml_model": bool(sim.ml_predictor.bundle.get("model")),
            },
            "ml_metrics": {
                "f1": ml_eval.get("ml_f1"),
                "auc": ml_eval.get("ml_roc_auc"),
                "accuracy": ml_eval.get("ml_accuracy"),
            },
            "tick_count": sim.db.get_sim_settings().get("tick_count", 0),
        }

    @api.get("/tiles/light/{z}/{x}/{y}.png")
    def proxy_light_tiles(z: int, x: int, y: int):
        key = (z, x, y)
        if key in LIGHT_TILE_CACHE:
            return Response(content=LIGHT_TILE_CACHE[key], media_type="image/png")
        url = f"https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        headers = {"User-Agent": "PurvaPath_NER_Mobility_Platform/2.2 (academic-project)"}
        try:
            r = requests.get(url, headers=headers, timeout=4)
            content_type = r.headers.get("content-type", "")
            if r.status_code == 200 and content_type.startswith("image/") and len(r.content) > 100:
                LIGHT_TILE_CACHE[key] = r.content
                return Response(content=r.content, media_type="image/png")
        except Exception:
            pass
        return Response(status_code=404)

    @api.get("/tiles/{z}/{x}/{y}.png")
    def proxy_osm_tiles(z: int, x: int, y: int):
        key = (z, x, y)
        if key in TILE_CACHE:
            return Response(content=TILE_CACHE[key], media_type="image/png")
        url = f"https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        headers = {"User-Agent": "BMSITM_BCS506_NER_Mobility_Platform/2.1 (academic-project)"}
        try:
            r = requests.get(url, headers=headers, timeout=5)
            if r.status_code == 200:
                TILE_CACHE[key] = r.content
                return Response(content=r.content, media_type="image/png")
        except Exception:
            pass
        return Response(status_code=404)

    # ---------- Auth ----------
    @api.get("/api/auth/demo-accounts")
    def demo_accounts():
        return {
            "accounts": [
                {
                    "username": u["username"],
                    "password": u["password"],
                    "role": u["role"],
                    "full_name": u["full_name"],
                }
                for u in config.users_seed
            ]
        }

    @api.post("/api/auth/register")
    def auth_register(payload: RegisterPayload):
        return register_user(db, payload.username, payload.password, payload.role, payload.full_name)

    @api.post("/api/auth/login")
    def auth_login(payload: LoginPayload):
        return authenticate_user(db, payload.username, payload.password)

    @api.post("/api/auth/logout")
    def auth_logout(authorization: Optional[str] = Header(default=None)):
        if authorization and authorization.lower().startswith("bearer "):
            revoke_session(db, authorization.split(" ", 1)[1].strip())
        return {"status": "logged_out"}

    @api.get("/api/auth/me")
    def auth_me(user: Dict[str, Any] = Depends(require_user)):
        return {"user": user}

    # ---------- Network, Config & i18n ----------
    @api.get("/api/network")
    def get_network():
        return {
            "app_config": config.app_config,
            "nodes": list(config.nodes.values()),
            "edges": list(config.edges.values()),
            "hospitals": list(config.hospitals.values()),
            "hospitals_meta": config.hospitals_meta,
            "relief_hubs": config.relief_hubs,
            "geometries": sim.geometries,
            "districts_meta": config.districts_meta,
            "network_meta": config.network_meta,
            "cargo_types": list(config.cargo_types.values()),
            "disruption_types": list(config.disruption_types.values()),
            "alert_types": list(config.alert_types.values()),
            "scenarios": list(config.scenarios.values()),
            "i18n": config.i18n,
            "i18n_meta": config.i18n_meta,
            "suppliers": list(config.suppliers.values()),
            "suppliers_meta": config.suppliers_meta,
        }

    @api.get("/api/state")
    def get_state():
        return sim.get_snapshot()

    @api.get("/api/stream")
    async def sse_stream():
        loop = asyncio.get_running_loop()
        q = sim.subscribe_sse(loop)

        async def event_generator():
            try:
                import json

                yield f"data: {json.dumps(sim.get_snapshot())}\n\n"
                while True:
                    try:
                        data = await asyncio.wait_for(q.get(), timeout=10.0)
                        yield f"data: {data}\n\n"
                    except asyncio.TimeoutError:
                        yield ": keepalive\n\n"
            finally:
                sim.unsubscribe_sse(q)

        return StreamingResponse(
            event_generator(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
        )

    # ---------- Missions & Trip Planner ----------
    @api.post("/api/routes/plan")
    def route_plan(payload: RoutePlanPayload, user: Dict[str, Any] = Depends(require_user)):
        if payload.source not in config.nodes or payload.destination not in config.nodes:
            raise HTTPException(status_code=400, detail="Invalid source or destination node.")
        if payload.source == payload.destination:
            raise HTTPException(status_code=400, detail="Source and destination must be different towns.")

        if payload.dispatch:
            if user["role"] not in ("driver", "admin"):
                raise HTTPException(status_code=403, detail="Only driver or admin can create/dispatch missions.")
            try:
                return sim.create_mission_and_dispatch(
                    driver_username=user["username"],
                    source=payload.source,
                    destination=payload.destination,
                    cargo_id=payload.cargo_id,
                    priority=payload.priority,
                    deadline_mins=payload.deadline_mins,
                    allow_limited_multimodal=payload.allow_limited_multimodal,
                    route_index=payload.route_index,
                    dispatch=True,
                )
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc

        sim.recompute_risk_only()
        return {
            "plan": plan_routes(
                config,
                sim.segments,
                sim.geometries,
                payload.source,
                payload.destination,
                cargo_id=payload.cargo_id,
                priority=payload.priority,
                allow_limited_multimodal=payload.allow_limited_multimodal,
            )
        }

    # ---------- Alert Centre Actions ----------
    @api.post("/api/alerts/{alert_id}/acknowledge")
    def acknowledge_alert(alert_id: int, _user: Dict[str, Any] = Depends(require_user)):
        updated = db.update_alert_status(alert_id, "acknowledged")
        if not updated:
            raise HTTPException(status_code=404, detail="Alert not found.")
        sim.broadcast_state()
        return {"alert": updated}

    @api.post("/api/alerts/{alert_id}/resolve")
    def resolve_alert(alert_id: int, _user: Dict[str, Any] = Depends(require_roles("admin", "field_officer"))):
        updated = db.update_alert_status(alert_id, "resolved")
        if not updated:
            raise HTTPException(status_code=404, detail="Alert not found.")
        sim.broadcast_state()
        return {"alert": updated}

    # ---------- Admin Disruption, Emergency Mode & ML Retrain ----------
    @api.post("/api/admin/disruptions")
    def admin_trigger_disruption(
        payload: DisruptionPayload,
        user: Dict[str, Any] = Depends(require_roles("admin")),
    ):
        try:
            return sim.trigger_disruption(
                event_type=payload.event_type,
                edge_id=payload.edge_id,
                severity=payload.severity,
                duration_ticks=payload.duration_ticks,
                description=payload.description,
                source="manual",
                created_by=user["username"],
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @api.post("/api/admin/scenarios")
    def admin_trigger_scenario(
        payload: ScenarioPayload,
        user: Dict[str, Any] = Depends(require_roles("admin")),
    ):
        try:
            return sim.trigger_scenario(payload.scenario_id, triggered_by=user["username"])
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @api.post("/api/admin/disruptions/clear")
    def admin_clear_disruptions(user: Dict[str, Any] = Depends(require_roles("admin"))):
        return sim.clear_all_events(actor=user["username"])

    @api.post("/api/admin/settings")
    def admin_update_settings(
        payload: SimSettingsPayload,
        _user: Dict[str, Any] = Depends(require_roles("admin")),
    ):
        return sim.update_settings(
            alpha=payload.alpha,
            season=payload.season,
            category_filter=payload.category_filter,
            weather_provider=payload.weather_provider,
            emergency_mode=payload.emergency_mode,
            relief_hubs=payload.relief_hubs,
            auto_random=payload.auto_random,
            speed_multiplier=payload.speed_multiplier,
            seed=payload.seed,
        )

    @api.post("/api/admin/ml/retrain")
    def admin_retrain_ml(
        payload: RetrainPayload,
        user: Dict[str, Any] = Depends(require_roles("admin")),
    ):
        meta = sim.ml_predictor.retrain(seed=payload.seed)
        tick = db.get_sim_settings()["tick_count"]
        db.add_log(
            tick,
            "system",
            "info",
            f"ML GradientBoosting predictor retrained by {user['username']} (seed={payload.seed}). {meta['evaluation']['comparison_summary']}",
        )
        sim.recompute_all(record_metric=False)
        sim.broadcast_state()
        return {"ml_meta": meta}

    @api.post("/api/admin/reset")
    def admin_reset(user: Dict[str, Any] = Depends(require_roles("admin"))):
        db.clear_runtime_tables()
        sim.last_reroute_event = None
        sim.update_settings(emergency_mode=False, auto_random=False, weather_provider="simulated", alpha=0.8)
        sim._ensure_initial_seed()
        sim.recompute_all(record_metric=True)
        sim.broadcast_state()
        return {"status": "reset_complete"}

    # ---------- Decision Centre & Audit Log ----------
    @api.get("/api/decisions")
    def list_decisions(mission_id: Optional[str] = None):
        missions = db.list_missions()
        if not missions:
            return {"missions": [], "active_decision": None, "audit_log": db.list_decision_audit(limit=30)}
        target_id = mission_id
        if not target_id:
            prio_rank = {"critical": 0, "high": 1, "normal": 2}
            ordered = sorted(
                missions,
                key=lambda m: (
                    0 if m["status"] != "COMPLETED" else 1,
                    0 if m.get("deadline_at_risk") else 1,
                    prio_rank.get(m.get("priority", "normal"), 2),
                    -float(m.get("risk_score", 0.0)),
                ),
            )
            target_id = ordered[0]["id"]
        try:
            active_view = build_mission_decision_view(config, db, sim.segments, sim.geometries, target_id)
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {
            "missions": missions,
            "active_decision": active_view,
            "audit_log": db.list_decision_audit(limit=40),
        }

    @api.get("/api/decisions/audit/logs")
    def list_decision_audit_logs(mission_id: Optional[str] = None):
        return {"audit_log": db.list_decision_audit(mission_id=mission_id, limit=50)}

    @api.get("/api/decisions/{mission_id}")
    def get_mission_decision(mission_id: str):
        try:
            return build_mission_decision_view(config, db, sim.segments, sim.geometries, mission_id)
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @api.post("/api/decisions/{mission_id}/steps/{step_id}")
    def act_on_decision_step(
        mission_id: str,
        step_id: str,
        payload: DecisionActionPayload,
        user: Dict[str, Any] = Depends(require_roles("admin")),
    ):
        try:
            return decide_resilience_step(sim, mission_id, step_id, payload.decision, user, note=payload.note)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    # ---------- Field Reporting & Photo Upload ----------
    @api.post("/api/reports")
    def submit_report(payload: ReportPayload, user: Dict[str, Any] = Depends(require_user)):
        if payload.incident_type not in config.disruption_types:
            raise HTTPException(status_code=400, detail="Invalid incident type.")

        photo_filename = None
        if payload.photo_data_url:
            if user["role"] not in ("field_officer", "admin"):
                raise HTTPException(
                    status_code=403,
                    detail="Photograph attachments are restricted to Field Officers and Admins.",
                )
            max_bytes = int(config.app_config.get("MAX_PHOTO_UPLOAD_BYTES", 2097152))
            photo_filename = _save_validated_photo(payload.photo_data_url, max_bytes, upload_root)

        edge_id = payload.edge_id
        lat, lon = payload.lat, payload.lon

        if edge_id is None:
            if lat is None or lon is None:
                raise HTTPException(status_code=400, detail="Provide either edge_id or lat/lon coordinates.")
            best_d = float("inf")
            for eid, e in config.edges.items():
                u_n, v_n = config.nodes[e["u"]], config.nodes[e["v"]]
                mlat = (u_n["lat"] + v_n["lat"]) / 2.0
                mlon = (u_n["lon"] + v_n["lon"]) / 2.0
                d = (mlat - lat) ** 2 + (mlon - lon) ** 2
                if d < best_d:
                    best_d = d
                    edge_id = eid

        if edge_id not in config.edges:
            raise HTTPException(status_code=400, detail="Unknown corridor edge.")

        edge = config.edges[edge_id]
        u_n, v_n = config.nodes[edge["u"]], config.nodes[edge["v"]]
        if lat is None or lon is None:
            lat = round((u_n["lat"] + v_n["lat"]) / 2.0, 5)
            lon = round((u_n["lon"] + v_n["lon"]) / 2.0, 5)

        rep_id = db.add_report(
            {
                "reporter_username": user["username"],
                "reporter_role": user["role"],
                "incident_type": payload.incident_type,
                "edge_id": edge_id,
                "district_id": edge["district_id"],
                "lat": lat,
                "lon": lon,
                "severity": payload.severity,
                "description": payload.description,
                "photo_filename": photo_filename,
            }
        )
        tick = db.get_sim_settings()["tick_count"]
        db.add_log(
            tick,
            "report",
            "info",
            f"Field report #{rep_id} submitted by {user['username']} ({user['role']}) on {edge['road_name']} [UNVERIFIED].",
            {"report_id": rep_id, "edge_id": edge_id, "has_photo": bool(photo_filename)},
        )
        promoted = db.promote_nearby_consensus_reports(edge_id, min_distinct_reporters=3)
        if promoted > 0:
            db.add_log(
                tick,
                "report",
                "warning",
                f"Consensus reached (3+ independent reporters) on {edge['road_name']} — auto-verified.",
                {"edge_id": edge_id},
            )
            alerts = sim.recompute_all(record_metric=True)
            sim.broadcast_state(alerts=alerts)
        else:
            sim.broadcast_state()

        return {"report": db.get_report(rep_id), "auto_promoted": promoted > 0}

    @api.get("/api/reports/{report_id}/photo")
    def get_report_photo(report_id: int):
        rep = db.get_report(report_id)
        if not rep or not rep.get("photo_filename"):
            raise HTTPException(status_code=404, detail="Photo not found.")
        safe_name = Path(rep["photo_filename"]).name
        target = upload_root / safe_name
        if not target.exists():
            raise HTTPException(status_code=404, detail="Photo file missing.")
        return FileResponse(str(target))

    @api.post("/api/admin/reports/{report_id}/verify")
    def verify_report(report_id: int, user: Dict[str, Any] = Depends(require_roles("admin"))):
        rep = db.get_report(report_id)
        if not rep:
            raise HTTPException(status_code=404, detail="Report not found.")
        updated = db.update_report_status(report_id, "verified", user["username"])
        db.record_bottleneck_hit(rep["edge_id"], 45.0 * int(rep.get("severity", 2)))
        tick = db.get_sim_settings()["tick_count"]
        edge = config.edges[rep["edge_id"]]
        db.add_log(
            tick,
            "report",
            "warning",
            f"Report #{report_id} ({rep['incident_type']}) on {edge['road_name']} VERIFIED by {user['username']}.",
            {"report_id": report_id, "edge_id": rep["edge_id"]},
        )
        alerts = sim.recompute_all(record_metric=True)
        sim.broadcast_state(alerts=alerts)
        return {"report": updated, "alerts": alerts}

    @api.post("/api/admin/reports/{report_id}/reject")
    def reject_report(report_id: int, user: Dict[str, Any] = Depends(require_roles("admin"))):
        rep = db.get_report(report_id)
        if not rep:
            raise HTTPException(status_code=404, detail="Report not found.")
        updated = db.update_report_status(report_id, "rejected", user["username"])
        tick = db.get_sim_settings()["tick_count"]
        db.add_log(tick, "report", "info", f"Report #{report_id} rejected by {user['username']}.")
        sim.broadcast_state()
        return {"report": updated}

    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        api.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")
    if STATIC_DIR.exists():
        api.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

    return api


app = create_app(start_simulator=True, fetch_osrm=False)
