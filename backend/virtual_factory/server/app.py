"""FastAPI REST + WebSocket Server for PLC Virtual Factory."""

from __future__ import annotations

import asyncio
import contextlib
import math
import mimetypes
import re
import time
from pathlib import Path
from typing import Any

# Ensure correct MIME types on Windows (init() first so registry cannot overwrite .js -> text/plain)
mimetypes.init()
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")

_ASSET_MEDIA_TYPES = {
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
    ".png": "image/png",
    ".webp": "image/webp",
}

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..ai_builder.custom_loader import delete_custom_scene_package, is_valid_scene_slug
from ..ai_builder.job_manager import BuildJobManager
from ..ai_builder.llm_client import get_provider_catalog
from ..ai_builder.scene_refiner import list_scene_versions, rollback_scene_version
from ..ladder import compile_ladder_to_st, st_to_editable_ladder, st_to_ladder
from ..config import (
    CUSTOM_SCENES_DIR,
    DEFAULT_PLC_HTTP_URL,
    FRONTEND_DIST_DIR,
    get_plc_st_auto_path,
    get_plc_st_auto_sync_meta,
)
from ..spec_studio import (
    check_st_against_spec,
    draft_spec_from_requirement,
    export_st_bundle,
    generate_st_from_spec,
    list_spec_examples,
    load_spec_example,
    merge_spec_invariants,
    refine_spec_with_answers,
    replan_spec,
    sign_spec,
    spec_to_prompt_block,
    spec_to_safety_assumptions,
    spec_to_scenario_skeleton,
    spec_to_tags_csv,
    spec_to_workspace,
    validate_spec,
)
from ..spec_studio.advanced_services import (
    RAGService,
    list_workspace_examples,
    load_workspace_example,
    run_st_scenario,
    verify_and_merge_workspace,
)
from ..spec_studio.import_back import run_import_back_audit
from ..plc_adapter.hil_bridge import build_hil_tag_map
from ..engine.sim_runner import SimulationRunner
from ..plc_adapter import (
    DirectPLCAdapter,
    PLCAdapterError,
    VirtualPLCModbusGateway,
    VirtualPLCOpcUaGateway,
    create_adapter,
)
from ..plc_adapter.hw_bridge import (
    list_plc_st_auto_rack_examples,
    load_plc_st_auto_rack_example,
    parse_plc_st_auto_rack,
)
from ..scenes import create_scene, list_scenes
from ..schema.scene_state import RackModuleSpec
from ..wiring.auto_infer import infer_wiring, recommend_scene_id
from ..wiring.mapper import WiringMap
from ..wiring.scene_generator import generate_scene_configuration


class StepRequest(BaseModel):
    steps: int = Field(default=1, ge=1, le=500)


class ResetRequest(BaseModel):
    warm: bool = False


class SpeedRequest(BaseModel):
    speed_scale: float = Field(default=1.0, ge=0.1, le=20.0)


class OperatorActionRequest(BaseModel):
    action: str
    payload: dict[str, Any] = Field(default_factory=dict)


class FaultRequest(BaseModel):
    fault_id: str
    active: bool


class STCheckRequest(BaseModel):
    code: str
    profile: str = "iec"


class STLoadRequest(BaseModel):
    code: str
    scan_ms: int = Field(default=10, ge=1, le=500)
    profile: str = "iec"
    reset_scene: bool = True


class AdapterSwitchRequest(BaseModel):
    mode: str = "direct"
    http_url: str | None = None
    modbus_host: str = "127.0.0.1"
    modbus_port: int = Field(default=502, ge=1, le=65535)
    modbus_unit_id: int = Field(default=1, ge=0, le=255)
    opcua_endpoint: str = "opc.tcp://127.0.0.1:4840"
    opcua_ns: int = Field(default=3, ge=1, le=255)
    opcua_security_policy: str = "None"
    opcua_security_mode: str = "None"
    opcua_username: str = ""
    opcua_password: str = ""
    opcua_client_cert: str = ""
    opcua_client_key: str = ""
    opcua_server_cert: str = ""
    hil_mode: str = "control"


class HilGatewayStartRequest(BaseModel):
    host: str = "127.0.0.1"
    port: int = Field(default=0, ge=0, le=65535)
    security_policy: str = "None"
    security_mode: str = "None"
    username: str = ""
    password: str = ""


class SceneSwitchRequest(BaseModel):
    scene_id: str


class LayoutUpdateRequest(BaseModel):
    layout: dict[str, Any] = Field(default_factory=dict)
    rack_modules: list[RackModuleSpec] | None = None


class WiringInferRequest(BaseModel):
    code: str
    scene_id: str | None = None


class ConfigGenerateRequest(BaseModel):
    requirement: str = ""
    code: str | None = None


class ConfigDeployRequest(BaseModel):
    scene_id: str
    layout: dict[str, Any] = Field(default_factory=dict)
    rack_modules: list[RackModuleSpec] | None = None
    wiring_map: WiringMap | None = None
    code: str | None = None


class AICustomSceneRequest(BaseModel):
    requirement: str = ""
    provider: str = "anthropic"
    model: str | None = None
    st_code: str | None = None
    rack_config: dict[str, Any] | None = None
    control_spec: dict[str, Any] | None = None
    tags_csv: str | None = None
    api_key: str | None = None
    base_url: str | None = None


class SpecCheckRequest(BaseModel):
    spec: dict[str, Any]


class SpecSignRequest(BaseModel):
    spec: dict[str, Any]
    by: str
    date: str | None = None


class SpecProgramCheckRequest(BaseModel):
    spec: dict[str, Any]
    st_code: str
    unit_name: str | None = None
    profile: str = "siemens-s7-1200"


class SpecDraftRequest(BaseModel):
    requirement: str
    provider: str = "openai"
    model: str | None = None
    api_key: str | None = None
    base_url: str | None = None


class SpecRefineRequest(BaseModel):
    spec: dict[str, Any]
    answers: dict[str, str] = Field(default_factory=dict)
    instruction: str = ""
    provider: str = "openai"
    model: str | None = None
    api_key: str | None = None
    base_url: str | None = None
    use_llm: bool = True


class SpecMergeInvariantsRequest(BaseModel):
    scenario: dict[str, Any] | str
    spec: dict[str, Any]
    unit_name: str | None = None


class SpecArtifactsRequest(BaseModel):
    spec: dict[str, Any]
    unit_name: str | None = None


class SpecGenerateSTRequest(BaseModel):
    spec: dict[str, Any]
    unit_name: str | None = None
    provider: str = "openai"
    model: str | None = None
    profile: str = "siemens-s7-1200"
    api_key: str | None = None
    base_url: str | None = None


class SpecReplanRequest(BaseModel):
    spec: dict[str, Any]
    spare: float | None = Field(default=None, ge=0.0, le=200.0)


class SpecToWorkspaceRequest(BaseModel):
    spec: dict[str, Any]
    program: str = "Main"


class AIRefineSceneRequest(BaseModel):
    scene_id: str
    instruction: str
    scope: str = "auto"
    provider: str = "openai"
    model: str | None = None
    api_key: str | None = None
    base_url: str | None = None


class RollbackSceneRequest(BaseModel):
    version_id: str


class LadderParseRequest(BaseModel):
    st_code: str
    max_rungs: int = Field(default=80, ge=1, le=200)


class LadderCompileRequest(BaseModel):
    program_name: str = "LadderMain"
    rungs: list[dict[str, Any]]
    profile: str = "siemens-s7-1200"


class LadderProjectSaveRequest(BaseModel):
    program_name: str = "LadderMain"
    rungs: list[dict[str, Any]]
    profile: str = "siemens-s7-1200"
    apply_to_scene: bool = False


class RAGAddRequest(BaseModel):
    name: str
    text: str


class RAGSearchRequest(BaseModel):
    query: str
    k: int = Field(default=4, ge=1, le=10)


class ScenarioRunRequest(BaseModel):
    st_code: str
    scenario: dict[str, Any]
    profile: str = "iec"
    fast_forward: bool = True
    rack_config: dict[str, Any] | None = None


class WorkspaceVerifyMergeRequest(BaseModel):
    pous: list[dict[str, Any]]
    profile: str = "iec"


class ImportBackRequest(BaseModel):
    baseline_st: str
    imported_code: str
    control_spec: dict[str, Any] | None = None
    unit_name: str | None = None
    profile: str = "siemens-s7-1200"
    engineer_note: str = ""


class ExportBundleRequest(BaseModel):
    st_code: str
    format: str = "scl"
    control_spec: dict[str, Any] | None = None
    unit_name: str | None = None


class ParseRackRequest(BaseModel):
    rack_config: dict[str, Any]


class ConnectionHub:
    def __init__(self) -> None:
        self._clients: set[WebSocket] = set()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self._clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self._clients.discard(ws)

    async def broadcast_json(self, payload: dict[str, Any]) -> None:
        if not self._clients:
            return
        dead: list[WebSocket] = []
        for ws in list(self._clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._clients.discard(ws)


def create_app(
    scene_id: str = "conveyor_sorting",
    adapter_mode: str = "direct",
    http_url: str | None = None,
    auto_start: bool = True,
) -> FastAPI:
    scene = create_scene(scene_id)
    adapter = create_adapter(mode=adapter_mode, http_url=http_url or DEFAULT_PLC_HTTP_URL)
    runner = SimulationRunner(scene=scene, adapter=adapter)
    if auto_start:
        runner.start()
    hub = ConnectionHub()
    job_manager = BuildJobManager()
    rag_service = RAGService()
    hil_gateway_holder: dict[str, VirtualPLCModbusGateway | None] = {"gw": None}
    opcua_gateway_holder: dict[str, VirtualPLCOpcUaGateway | None] = {"gw": None}

    @contextlib.asynccontextmanager
    async def lifespan(_app: FastAPI):
        stop_event = asyncio.Event()

        async def sim_loop() -> None:
            last_t = time.perf_counter()
            acc = 0.0
            while not stop_event.is_set():
                now = time.perf_counter()
                elapsed = min(0.1, now - last_t)
                last_t = now
                if runner.running:
                    dt_real = (runner.physics_dt_ms / 1000.0) / max(0.1, runner.speed_scale)
                    acc += elapsed
                    steps = int(acc // dt_real)
                    if steps > 0:
                        max_steps = (
                            5
                            if runner.adapter.mode in ("modbus_hil", "opcua_hil")
                            else max(5, min(25, math.ceil(runner.speed_scale * 1.5)))
                        )
                        steps = min(steps, max_steps)
                        acc -= steps * dt_real
                        state = runner.tick(steps)
                        await hub.broadcast_json({"type": "state", "data": state.model_dump()})
                else:
                    acc = 0.0
                await asyncio.sleep(0.01)

        task = asyncio.create_task(sim_loop())
        try:
            yield
        finally:
            stop_event.set()
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
            if hil_gateway_holder["gw"] is not None:
                hil_gateway_holder["gw"].close()
                hil_gateway_holder["gw"] = None
            if opcua_gateway_holder["gw"] is not None:
                opcua_gateway_holder["gw"].close()
                opcua_gateway_holder["gw"] = None
            runner.close()

    app = FastAPI(
        title="PLC Virtual Factory",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.state.runner = runner
    app.state.hub = hub

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    async def _push_state() -> dict[str, Any]:
        data = runner.get_state().model_dump()
        await hub.broadcast_json({"type": "state", "data": data})
        return data

    @app.get("/api/health")
    async def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "scene_id": runner.scene.scene_id,
            "adapter_mode": runner.adapter.mode,
            "running": runner.running,
        }

    @app.get("/api/scenes")
    async def get_scenes() -> dict[str, Any]:
        return {"scenes": list_scenes(), "active": runner.scene.scene_id}

    @app.post("/api/scene/switch")
    async def switch_scene(req: SceneSwitchRequest) -> dict[str, Any]:
        try:
            new_scene = create_scene(req.scene_id)
            runner.switch_scene(new_scene)
            if hil_gateway_holder["gw"] is not None:
                hil_gateway_holder["gw"].reload(runner.st_code, runner.wiring_map, runner.scene.scene_id)
            if opcua_gateway_holder["gw"] is not None:
                opcua_gateway_holder["gw"].reload(runner.st_code, runner.wiring_map, runner.scene.scene_id)
                if runner.adapter.mode == "opcua_hil":
                    runner.adapter.load(runner.st_code, scan_ms=runner.scan_ms)
        except (KeyError, PLCAdapterError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        state = await _push_state()
        return {"ok": True, "scene_id": runner.scene.scene_id, "state": state}

    @app.get("/api/layout")
    async def get_layout() -> dict[str, Any]:
        return {
            "scene_id": runner.scene.scene_id,
            "layout": runner.scene.get_layout(),
            "rack_modules": [m.model_dump() for m in runner.rack_modules],
        }

    @app.post("/api/layout")
    async def update_layout(req: LayoutUpdateRequest) -> dict[str, Any]:
        runner.apply_layout_and_rack(layout=req.layout, rack_modules=req.rack_modules)
        state = await _push_state()
        return {"ok": True, "state": state}

    @app.post("/api/wiring/infer")
    async def infer_wiring_api(req: WiringInferRequest) -> dict[str, Any]:
        """Mode A: parse ST code read-only and auto-infer scene, wiring, and S7-1200 rack."""
        probe = DirectPLCAdapter()
        try:
            meta = probe.load(req.code, scan_ms=10)
        except PLCAdapterError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        finally:
            probe.close()

        rec_scene_id = req.scene_id or recommend_scene_id(req.code, meta)
        target_scene = create_scene(rec_scene_id)
        inferred = infer_wiring(req.code, meta, target_scene.default_wiring_map())
        return {
            "ok": True,
            "recommended_scene_id": rec_scene_id,
            "recommended_scene_name": target_scene.scene_name,
            "wiring_map": inferred["wiring_map"].model_dump(),
            "diagnostics": inferred["diagnostics"],
            "matched_count": inferred["matched_count"],
            "total_count": inferred["total_count"],
            "recommended_rack": inferred["recommended_rack"],
        }

    @app.post("/api/config/generate")
    async def generate_config_api(req: ConfigGenerateRequest) -> dict[str, Any]:
        """Mode C: generate declarative scene layout, rack, and wiring from requirement + optional ST."""
        try:
            result = generate_scene_configuration(req.requirement, runner.adapter, st_code=req.code)
        except PLCAdapterError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"ok": True, **result}

    @app.post("/api/config/deploy")
    async def deploy_config_api(req: ConfigDeployRequest) -> dict[str, Any]:
        """Atomically deploy Mode A / B / C configuration into live Virtual Factory."""
        try:
            new_scene = create_scene(req.scene_id)
            runner.switch_scene(
                new_scene=new_scene,
                layout=req.layout or None,
                rack_modules=req.rack_modules,
                wiring_map=req.wiring_map,
                st_code=req.code,
            )
        except (KeyError, PLCAdapterError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        state = await _push_state()
        return {"ok": True, "state": state}

    @app.get("/api/ai/providers")
    async def get_ai_providers(refresh: bool = False) -> dict[str, Any]:
        """List supported LLM providers with live-fetched newest models and boolean env key status."""
        return {"providers": get_provider_catalog(refresh=refresh)}

    @app.get("/api/plc_st_auto/examples")
    async def get_plc_st_auto_examples() -> dict[str, Any]:
        """Read-only list of official PLC_ST_Auto rack bundles (rack.json + .st + .csv)."""
        return {"examples": list_plc_st_auto_rack_examples()}

    @app.get("/api/plc_st_auto/examples/{example_id}")
    async def get_plc_st_auto_example_detail(example_id: str) -> dict[str, Any]:
        if not re.fullmatch(r"[a-zA-Z0-9_-]+", example_id):
            raise HTTPException(status_code=404, detail="invalid example_id")
        try:
            return {"ok": True, "bundle": load_plc_st_auto_rack_example(example_id)}
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/plc_st_auto/parse_rack")
    async def parse_plc_st_auto_rack_api(req: ParseRackRequest) -> dict[str, Any]:
        try:
            parsed = parse_plc_st_auto_rack(req.rack_config)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"rack.json 解析失敗: {exc}") from exc
        return {
            "ok": True,
            "name": parsed.name,
            "rack_modules": [m.model_dump() for m in parsed.rack_modules],
            "analog_channels": list(parsed.analog_by_addr.values()),
            "issues": parsed.issues,
        }

    @app.get("/api/core/status")
    async def get_core_status() -> dict[str, Any]:
        """Return synced PLC_ST_Auto core metadata for the Unified Studio header."""
        meta = get_plc_st_auto_sync_meta()
        return {
            "ok": True,
            "core": meta,
            "spec_version": 1,
            "adapter_mode": runner.adapter.mode,
        }

    # --- Integrated Control Specification Studio APIs (E13 + E14 + E15) ---
    @app.get("/api/spec/examples")
    async def get_spec_examples() -> dict[str, Any]:
        return {"examples": list_spec_examples()}

    @app.get("/api/spec/example/{example_id:path}")
    async def get_spec_example_detail(example_id: str) -> dict[str, Any]:
        try:
            return {"ok": True, **load_spec_example(example_id)}
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/spec/check")
    async def api_spec_check(req: SpecCheckRequest) -> dict[str, Any]:
        try:
            return {"ok": True, **validate_spec(req.spec)}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/spec/replan")
    async def api_spec_replan(req: SpecReplanRequest) -> dict[str, Any]:
        try:
            return {"ok": True, **replan_spec(req.spec, spare=req.spare)}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/spec/to_workspace")
    async def api_spec_to_workspace(req: SpecToWorkspaceRequest) -> dict[str, Any]:
        try:
            return spec_to_workspace(req.spec, program=req.program)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/spec/sign")
    async def api_spec_sign(req: SpecSignRequest) -> dict[str, Any]:
        try:
            return {"ok": True, **sign_spec(req.spec, by=req.by, date=req.date)}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/spec/check_program")
    async def api_spec_check_program(req: SpecProgramCheckRequest) -> dict[str, Any]:
        try:
            return check_st_against_spec(req.spec, req.st_code, unit_name=req.unit_name, profile=req.profile)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/spec/artifacts")
    async def api_spec_artifacts(req: SpecArtifactsRequest) -> dict[str, Any]:
        try:
            return {
                "ok": True,
                "tags_csv": spec_to_tags_csv(req.spec, req.unit_name),
                "prompt_block": spec_to_prompt_block(req.spec, req.unit_name),
                "scenario_skeleton": spec_to_scenario_skeleton(req.spec, req.unit_name),
                "safety_assumptions": spec_to_safety_assumptions(req.spec, req.unit_name),
            }
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/spec/merge_invariants")
    async def api_spec_merge_invariants(req: SpecMergeInvariantsRequest) -> dict[str, Any]:
        try:
            return {"ok": True, "scenario": merge_spec_invariants(req.scenario, req.spec, req.unit_name)}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/spec/draft")
    async def api_spec_draft(req: SpecDraftRequest) -> dict[str, Any]:
        try:
            res = await asyncio.to_thread(
                draft_spec_from_requirement,
                requirement=req.requirement,
                provider=req.provider,
                model=req.model,
                api_key=req.api_key,
                base_url=req.base_url,
            )
            return {"ok": True, **res}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/spec/refine")
    async def api_spec_refine(req: SpecRefineRequest) -> dict[str, Any]:
        try:
            res = await asyncio.to_thread(
                refine_spec_with_answers,
                spec=req.spec,
                answers=req.answers,
                instruction=req.instruction,
                provider=req.provider,
                model=req.model,
                api_key=req.api_key,
                base_url=req.base_url,
                use_llm=req.use_llm,
            )
            return {"ok": True, **res}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/spec/generate_st")
    async def api_spec_generate_st(req: SpecGenerateSTRequest) -> dict[str, Any]:
        try:
            res = await asyncio.to_thread(
                generate_st_from_spec,
                spec=req.spec,
                unit_name=req.unit_name,
                provider=req.provider,
                model=req.model,
                profile=req.profile,
                api_key=req.api_key,
                base_url=req.base_url,
            )
            return {"ok": True, **res}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/export/bundle")
    async def api_export_bundle(req: ExportBundleRequest) -> dict[str, Any]:
        try:
            res = export_st_bundle(
                req.st_code,
                fmt=req.format,
                control_spec=req.control_spec,
                unit_name=req.unit_name,
            )
            return {"ok": True, **res}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/ai/custom_scene/generate")
    async def start_ai_custom_scene(req: AICustomSceneRequest) -> dict[str, Any]:
        """Start non-blocking 4-piece closed-loop AI custom production line generation."""
        if not req.requirement.strip() and not (req.st_code and req.st_code.strip()) and not req.control_spec:
            raise HTTPException(status_code=400, detail="請輸入產線需求、控制規格或匯入 PLC_ST_Auto ST 程式")
        job = job_manager.start_job(
            requirement=req.requirement,
            provider=req.provider,
            model=req.model,
            user_st_code=req.st_code,
            rack_config=req.rack_config,
            control_spec=req.control_spec,
            tags_csv=req.tags_csv,
            api_key=req.api_key,
            base_url=req.base_url,
        )
        return {"ok": True, "job_id": job.job_id, "job": job.to_dict()}

    @app.get("/api/ladder")
    async def api_get_live_ladder(max_rungs: int = 120) -> dict[str, Any]:
        """Return deterministic Ladder Logic rungs for the currently loaded ST program."""
        return st_to_ladder(runner.st_code, max_rungs=max(1, min(200, max_rungs)))

    # --- E9 RAG SOP Document Center ---
    @app.get("/api/rag/status")
    async def api_rag_status() -> dict[str, Any]:
        return rag_service.status()

    @app.post("/api/rag/sample")
    async def api_rag_sample() -> dict[str, Any]:
        try:
            return rag_service.load_sample_sop()
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/rag/add")
    async def api_rag_add(req: RAGAddRequest) -> dict[str, Any]:
        try:
            return rag_service.add_document(req.name, req.text)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/rag/search")
    async def api_rag_search(req: RAGSearchRequest) -> dict[str, Any]:
        try:
            return rag_service.search(req.query, k=req.k)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/rag/clear")
    async def api_rag_clear() -> dict[str, Any]:
        return rag_service.clear()

    # --- E4 / E6 / E7 Deterministic Scenario Runner + CASE Coverage ---
    @app.post("/api/scenario/run")
    async def api_scenario_run(req: ScenarioRunRequest) -> dict[str, Any]:
        try:
            return await asyncio.to_thread(
                run_st_scenario,
                st_code=req.st_code,
                scenario=req.scenario,
                profile=req.profile,
                fast_forward=req.fast_forward,
                rack_config=req.rack_config,
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    # --- E8b Multi-POU Workspace ---
    @app.get("/api/workspace/examples")
    async def api_workspace_examples() -> dict[str, Any]:
        return {"examples": list_workspace_examples()}

    @app.get("/api/workspace/example/{example_id}")
    async def api_workspace_example_detail(example_id: str) -> dict[str, Any]:
        try:
            return load_workspace_example(example_id)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/workspace/verify_merge")
    async def api_workspace_verify_merge(req: WorkspaceVerifyMergeRequest) -> dict[str, Any]:
        try:
            return await asyncio.to_thread(verify_and_merge_workspace, req.pous, profile=req.profile)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    # --- TIA / Field-IDE Import-Back Audit & HIL Register Map ---
    @app.post("/api/spec/import_back")
    async def api_spec_import_back(req: ImportBackRequest) -> dict[str, Any]:
        try:
            return run_import_back_audit(
                baseline_st=req.baseline_st,
                imported_code=req.imported_code,
                control_spec=req.control_spec,
                unit_name=req.unit_name,
                profile=req.profile,
                engineer_note=req.engineer_note,
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/hil/tag_map")
    async def api_hil_tag_map() -> dict[str, Any]:
        """Return deterministic OPC UA & Modbus TCP register map for the active 3D scene."""
        return build_hil_tag_map(runner.wiring_map, runner.scene.scene_id)

    @app.get("/api/hil/status")
    async def api_hil_status() -> dict[str, Any]:
        """Return live Modbus TCP / OPC UA HIL connection telemetry and local test gateway status."""
        hil_status = (
            runner.adapter.get_hil_status() if hasattr(runner.adapter, "get_hil_status") else None
        )
        gw = hil_gateway_holder["gw"]
        ogw = opcua_gateway_holder["gw"]
        return {
            "ok": True,
            "adapter_mode": runner.adapter.mode,
            "hil": hil_status,
            "test_gateway": gw.status() if gw is not None else {"running": False},
            "opcua_gateway": ogw.status() if ogw is not None else {"running": False},
        }

    @app.post("/api/hil/opcua_gateway/start")
    async def api_hil_opcua_gateway_start(req: HilGatewayStartRequest) -> dict[str, Any]:
        """Launch or reload the built-in VirtualPLC OPC UA Server Gateway for local HIL testing."""
        ogw = opcua_gateway_holder["gw"]
        req_pol = (req.security_policy or "None").strip()
        req_mode = (req.security_mode or ("None" if req_pol == "None" else "SignAndEncrypt")).strip()
        req_user = (req.username or "").strip()
        if ogw is not None:
            same_sec = (
                ogw.security_policy.lower() == req_pol.lower()
                and ogw.security_mode.lower() == req_mode.lower()
                and ogw.username == req_user
                and ogw._password == (req.password or "")
            )
            if same_sec:
                ogw.reload(runner.st_code, runner.wiring_map, runner.scene.scene_id)
                return {"ok": True, "gateway": ogw.status()}
            ogw.close()
            opcua_gateway_holder["gw"] = None
        try:
            ogw = VirtualPLCOpcUaGateway(
                st_code=runner.st_code,
                wiring_map=runner.wiring_map,
                scene_id=runner.scene.scene_id,
                host=req.host,
                port=req.port,
                scan_ms=runner.scan_ms,
                security_policy=req_pol,
                security_mode=req_mode,
                username=req_user,
                password=req.password or "",
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"啟動測試 OPC UA 閘道失敗: {exc}") from exc
        opcua_gateway_holder["gw"] = ogw
        return {"ok": True, "gateway": ogw.status()}

    @app.post("/api/hil/opcua_gateway/stop")
    async def api_hil_opcua_gateway_stop() -> dict[str, Any]:
        ogw = opcua_gateway_holder["gw"]
        if ogw is not None:
            ogw.close()
            opcua_gateway_holder["gw"] = None
        return {"ok": True, "gateway": {"running": False}}

    @app.post("/api/hil/test_gateway/start")
    async def api_hil_test_gateway_start(req: HilGatewayStartRequest) -> dict[str, Any]:
        """Launch or reload the built-in VirtualPLC Modbus TCP Slave Gateway for local HIL testing."""
        gw = hil_gateway_holder["gw"]
        if gw is not None:
            gw.reload(runner.st_code, runner.wiring_map, runner.scene.scene_id)
        else:
            try:
                gw = VirtualPLCModbusGateway(
                    st_code=runner.st_code,
                    wiring_map=runner.wiring_map,
                    scene_id=runner.scene.scene_id,
                    host=req.host,
                    port=req.port,
                    scan_ms=runner.scan_ms,
                )
            except OSError as exc:
                raise HTTPException(status_code=400, detail=f"啟動測試 Modbus 閘道失敗: {exc}") from exc
            hil_gateway_holder["gw"] = gw
        return {"ok": True, "gateway": gw.status()}

    @app.post("/api/hil/test_gateway/stop")
    async def api_hil_test_gateway_stop() -> dict[str, Any]:
        gw = hil_gateway_holder["gw"]
        if gw is not None:
            gw.close()
            hil_gateway_holder["gw"] = None
        return {"ok": True, "gateway": {"running": False}}

    @app.post("/api/ladder/parse")
    async def api_parse_ladder(req: LadderParseRequest) -> dict[str, Any]:
        return st_to_ladder(req.st_code, max_rungs=req.max_rungs)

    @app.post("/api/ladder/compile")
    async def api_compile_ladder(req: LadderCompileRequest) -> dict[str, Any]:
        try:
            return compile_ladder_to_st(
                program_name=req.program_name,
                rungs=req.rungs,
                profile=req.profile,
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/ladder/extract_editable")
    async def api_extract_editable_ladder(req: LadderParseRequest) -> dict[str, Any]:
        return st_to_editable_ladder(req.st_code, max_rungs=req.max_rungs)

    @app.get("/api/ladder/project/{scene_id}")
    async def api_get_project_ladder(scene_id: str) -> dict[str, Any]:
        import json as _json

        if not is_valid_scene_slug(scene_id):
            raise HTTPException(status_code=400, detail="無效的場景識別碼")
        scene_dir = CUSTOM_SCENES_DIR / scene_id
        if not scene_dir.is_dir():
            raise HTTPException(status_code=404, detail="找不到自訂產線專案")
        ld_file = scene_dir / "program.ld.json"
        if ld_file.is_file():
            data = _json.loads(ld_file.read_text(encoding="utf-8"))
            return {
                "ok": True,
                "scene_id": scene_id,
                "source": "project_ld",
                "program_name": str(data.get("program_name") or scene_id),
                "rungs": list(data.get("rungs") or []),
                "rung_count": len(data.get("rungs") or []),
                "skipped_count": 0,
                "skipped_reasons": [],
            }
        st_file = scene_dir / "program.st"
        if not st_file.is_file():
            raise HTTPException(status_code=404, detail="專案缺少 program.st 與 program.ld.json")
        extracted = st_to_editable_ladder(st_file.read_text(encoding="utf-8"), max_rungs=100)
        return {"scene_id": scene_id, **extracted}

    @app.post("/api/ladder/project/{scene_id}")
    async def api_save_project_ladder(scene_id: str, req: LadderProjectSaveRequest) -> dict[str, Any]:
        import json as _json

        if not is_valid_scene_slug(scene_id):
            raise HTTPException(status_code=400, detail="無效的場景識別碼")
        scene_dir = CUSTOM_SCENES_DIR / scene_id
        if not scene_dir.is_dir():
            raise HTTPException(status_code=404, detail="找不到自訂產線專案")
        compiled = compile_ladder_to_st(
            program_name=req.program_name,
            rungs=req.rungs,
            profile=req.profile,
        )
        ld_payload = {
            "schema_version": 1,
            "program_name": compiled["program_name"],
            "profile": req.profile,
            "rungs": req.rungs,
            "compiled_ok": bool(compiled["ok"]),
        }
        (scene_dir / "program.ld.json").write_text(
            _json.dumps(ld_payload, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        applied = False
        if req.apply_to_scene and compiled["ok"]:
            (scene_dir / "program.st").write_text(compiled["st_code"], encoding="utf-8")
            applied = True
            if runner.scene.scene_id == scene_id:
                runner.load_program(compiled["st_code"], scan_ms=runner.scan_ms, reset_scene=True)
                await _push_state()
        return {
            "ok": bool(compiled["ok"]),
            "scene_id": scene_id,
            "saved_ld": True,
            "applied_st": applied,
            **compiled,
        }

    @app.post("/api/ai/custom_scene/refine")
    async def start_ai_refine_scene(req: AIRefineSceneRequest) -> dict[str, Any]:
        """Mode C+: incrementally refine an existing custom scene in-place with version backup."""
        if not req.instruction.strip():
            raise HTTPException(status_code=400, detail="請輸入欲修改或擴充的內容指示")
        job = job_manager.start_refine_job(
            scene_id=req.scene_id,
            instruction=req.instruction,
            scope=req.scope,
            provider=req.provider,
            model=req.model,
            api_key=req.api_key,
            base_url=req.base_url,
        )
        return {"ok": True, "job_id": job.job_id, "job": job.to_dict()}

    @app.get("/api/custom_cell/{scene_id}/versions")
    async def api_list_scene_versions(scene_id: str) -> dict[str, Any]:
        try:
            return {"ok": True, "scene_id": scene_id, "versions": list_scene_versions(scene_id)}
        except (ValueError, FileNotFoundError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/custom_cell/{scene_id}/rollback")
    async def api_rollback_scene_version(scene_id: str, req: RollbackSceneRequest) -> dict[str, Any]:
        try:
            res = rollback_scene_version(scene_id, req.version_id)
            if runner.scene.scene_id == scene_id:
                runner.switch_scene(create_scene(scene_id))
                await _push_state()
            return res
        except (ValueError, FileNotFoundError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/ai/jobs/{job_id}")
    async def get_ai_job(job_id: str) -> dict[str, Any]:
        job = job_manager.get_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="job not found")
        return {"ok": True, "job": job}

    @app.delete("/api/custom_cell/{scene_id}")
    async def delete_custom_cell(scene_id: str) -> dict[str, Any]:
        """Delete an AI-generated custom scene package from disk."""
        try:
            deleted = delete_custom_scene_package(scene_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not deleted:
            raise HTTPException(status_code=404, detail="custom scene not found")
        if runner.scene.scene_id == scene_id:
            runner.switch_scene(create_scene("conveyor_sorting"))
            await _push_state()
        return {"ok": True, "scenes": list_scenes()}

    @app.get("/api/state")
    async def get_state() -> dict[str, Any]:
        return runner.get_state().model_dump()

    @app.post("/api/sim/start")
    async def sim_start() -> dict[str, Any]:
        runner.start()
        return await _push_state()

    @app.post("/api/sim/pause")
    async def sim_pause() -> dict[str, Any]:
        runner.pause()
        return await _push_state()

    @app.post("/api/sim/step")
    async def sim_step(req: StepRequest) -> dict[str, Any]:
        runner.tick(req.steps)
        return await _push_state()

    @app.post("/api/sim/reset")
    async def sim_reset(req: ResetRequest) -> dict[str, Any]:
        runner.reset(warm=req.warm)
        return await _push_state()

    @app.post("/api/sim/speed")
    async def sim_speed(req: SpeedRequest) -> dict[str, Any]:
        runner.set_speed_scale(req.speed_scale)
        return await _push_state()

    @app.post("/api/operator")
    async def operator_action(req: OperatorActionRequest) -> dict[str, Any]:
        try:
            runner.operator_action(req.action, req.payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return await _push_state()

    @app.post("/api/fault")
    async def set_fault(req: FaultRequest) -> dict[str, Any]:
        try:
            runner.set_fault(req.fault_id, req.active)
        except KeyError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return await _push_state()

    @app.get("/api/st")
    async def get_st() -> dict[str, Any]:
        return {
            "code": runner.st_code,
            "default_code": runner.scene.default_st_code(),
            "scan_ms": runner.scan_ms,
            "wiring": runner.get_wiring_status(),
        }

    @app.post("/api/st/check")
    async def check_st(req: STCheckRequest) -> dict[str, Any]:
        try:
            issues = runner.check_program(req.code, profile=req.profile)
        except PLCAdapterError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {
            "ok": not any(i.severity == "error" for i in issues),
            "issues": [
                {
                    "severity": i.severity,
                    "line": i.line,
                    "msg": i.msg,
                    "feedback": bool(getattr(i, "feedback", False)),
                }
                for i in issues
            ],
        }

    @app.post("/api/st/load")
    async def load_st(req: STLoadRequest) -> dict[str, Any]:
        try:
            wiring = runner.load_program(
                req.code,
                scan_ms=req.scan_ms,
                profile=req.profile,
                reset_scene=req.reset_scene,
            )
        except PLCAdapterError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        state = await _push_state()
        return {"ok": True, "wiring": wiring, "state": state}

    @app.get("/api/wiring")
    async def get_wiring() -> dict[str, Any]:
        return {
            "map": runner.wiring_map.model_dump(),
            "bindings": runner.get_wiring_status(),
        }

    _HW_FILE_RE = re.compile(r"^[a-z0-9][a-z0-9._-]*\.(webp|json)$")

    @app.get("/api/hw/{catalog}/{filename}")
    async def get_plc_hw_asset(catalog: str, filename: str):
        """Read-only proxy for PLC_ST_Auto's Blender-rendered PLC rack assets (zero writes)."""
        if not re.fullmatch(r"[a-z0-9_]+", catalog) or not _HW_FILE_RE.fullmatch(filename):
            raise HTTPException(status_code=404, detail="invalid hardware asset")
        hw_root = (get_plc_st_auto_path() / "plc_st" / "web" / "hw" / catalog).resolve()
        target = (hw_root / filename).resolve()
        if not str(target).startswith(str(hw_root)) or not target.is_file():
            raise HTTPException(status_code=404, detail="hardware asset not found")
        media_type = "image/webp" if target.suffix == ".webp" else "application/json; charset=utf-8"
        return FileResponse(str(target), media_type=media_type)

    @app.get("/api/custom_cell/{scene_id}/plugin.js")
    async def get_custom_cell_plugin(scene_id: str):
        """Serve a dynamically loaded Three.js 3D industrial cell plugin script."""
        if not re.fullmatch(r"[a-z0-9_]+", scene_id):
            raise HTTPException(status_code=404, detail="invalid scene_id")
        root = CUSTOM_SCENES_DIR.resolve()
        target = (root / scene_id / "cell_3d_plugin.js").resolve()
        if not str(target).startswith(str(root)) or not target.is_file():
            raise HTTPException(status_code=404, detail="custom cell 3D plugin not found")
        return FileResponse(
            str(target),
            media_type="application/javascript; charset=utf-8",
            headers={"Cache-Control": "no-store"},
        )

    @app.post("/api/wiring")
    async def update_wiring(wiring_map: WiringMap) -> dict[str, Any]:
        bindings = runner.update_wiring(wiring_map)
        state = await _push_state()
        return {"ok": True, "bindings": bindings, "state": state}

    @app.post("/api/adapter")
    async def switch_adapter(req: AdapterSwitchRequest) -> dict[str, Any]:
        try:
            runner.switch_adapter(
                mode=req.mode,
                http_url=req.http_url or DEFAULT_PLC_HTTP_URL,
                modbus_host=req.modbus_host,
                modbus_port=req.modbus_port,
                modbus_unit_id=req.modbus_unit_id,
                opcua_endpoint=req.opcua_endpoint,
                opcua_ns=req.opcua_ns,
                opcua_security_policy=req.opcua_security_policy,
                opcua_security_mode=req.opcua_security_mode,
                opcua_username=req.opcua_username,
                opcua_password=req.opcua_password,
                opcua_client_cert=req.opcua_client_cert,
                opcua_client_key=req.opcua_client_key,
                opcua_server_cert=req.opcua_server_cert,
                hil_mode=req.hil_mode,
            )
        except PLCAdapterError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        state = await _push_state()
        return {"ok": True, "adapter_mode": runner.adapter.mode, "state": state}

    @app.websocket("/ws")
    async def ws_endpoint(ws: WebSocket) -> None:
        await hub.connect(ws)
        try:
            await ws.send_json({"type": "state", "data": runner.get_state().model_dump()})
            while True:
                msg = await ws.receive_json()
                mtype = msg.get("type")
                if mtype == "operator":
                    runner.operator_action(msg["action"], msg.get("payload") or {})
                    await _push_state()
                elif mtype == "fault":
                    runner.set_fault(msg["fault_id"], bool(msg["active"]))
                    await _push_state()
                elif mtype == "sim":
                    cmd = msg.get("cmd")
                    if cmd == "start":
                        runner.start()
                    elif cmd == "pause":
                        runner.pause()
                    elif cmd == "step":
                        runner.tick(int(msg.get("steps", 1)))
                    elif cmd == "reset":
                        runner.reset(warm=bool(msg.get("warm", False)))
                    elif cmd == "speed":
                        runner.set_speed_scale(float(msg.get("speed_scale", 1.0)))
                    await _push_state()
                elif mtype == "ping":
                    await ws.send_json({"type": "pong"})
        except WebSocketDisconnect:
            hub.disconnect(ws)
        except Exception:
            hub.disconnect(ws)

    # Serve built React frontend if available (explicit media types to bypass broken Windows registry MIME)
    dist_dir: Path = FRONTEND_DIST_DIR
    if dist_dir.is_dir():
        assets_dir = (dist_dir / "assets").resolve()
        if assets_dir.is_dir():
            @app.get("/assets/{file_path:path}")
            async def serve_asset(file_path: str):
                target = (assets_dir / file_path).resolve()
                if not str(target).startswith(str(assets_dir)) or not target.is_file():
                    raise HTTPException(status_code=404, detail="asset not found")
                media_type = _ASSET_MEDIA_TYPES.get(target.suffix.lower())
                return FileResponse(str(target), media_type=media_type)

        @app.get("/")
        async def serve_index():
            return FileResponse(str(dist_dir / "index.html"), media_type="text/html; charset=utf-8")

    return app
