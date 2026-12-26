"""End-to-end tests for the integrated PLC_ST_Auto core & Control Specification Studio."""

from __future__ import annotations

import copy
import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from virtual_factory.config import get_plc_st_auto_path, get_plc_st_auto_sync_meta
from virtual_factory.server.app import create_app


def test_vendored_core_is_active_and_has_sync_meta() -> None:
    core_path = get_plc_st_auto_path()
    assert (core_path / "plc_st" / "spec.py").is_file()
    assert (core_path / "plc_st" / "spec_assets.py").is_file()
    assert (core_path / "plc_st" / "spec_draft.py").is_file()
    meta = get_plc_st_auto_sync_meta()
    assert meta.get("upstream_repo") == "dofliu/PLC_ST_Auto"
    assert len(str(meta.get("upstream_short_commit") or "")) >= 7
    assert meta.get("upstream_short_commit") == "06c947d"
    assert meta.get("source_mode") == "vendored"


def test_spec_studio_full_rest_workflow() -> None:
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        # 1. Core status
        r_core = client.get("/api/core/status")
        assert r_core.status_code == 200
        assert r_core.json()["core"]["source_mode"] == "vendored"

        # 2. List & load official water_tank spec example from vendored PLC_ST_Auto
        r_list = client.get("/api/spec/examples")
        assert r_list.status_code == 200
        ids = [e["id"] for e in r_list.json()["examples"]]
        assert "water_tank" in ids

        r_ex = client.get("/api/spec/example/water_tank")
        assert r_ex.status_code == 200
        bundle = r_ex.json()
        spec = bundle["spec"]
        st_code = bundle["st_code"]
        assert spec["spec_version"] == 1
        assert "PROGRAM WaterTank" in st_code

        # 3. Completeness check
        r_chk = client.post("/api/spec/check", json={"spec": spec})
        assert r_chk.status_code == 200
        chk = r_chk.json()
        assert chk["percent"] == 100.0
        assert chk["signoff_state"] == "unsigned"
        assert chk["recommended_rack"]["cpu"].startswith("CPU 121")

        # 4. Sign-off hash lock + stale detection after edit
        r_sign = client.post("/api/spec/sign", json={"spec": spec, "by": "QA Engineer"})
        assert r_sign.status_code == 200
        signed = r_sign.json()
        assert signed["signoff_state"] == "valid"

        modified = copy.deepcopy(signed["spec"])
        modified["units"][0]["setpoints"][0]["value"] = 350
        r_stale = client.post("/api/spec/check", json={"spec": modified})
        assert r_stale.status_code == 200
        assert r_stale.json()["signoff_state"] == "stale"

        # 5. ST <-> Spec check (clean & flipped polarity detection)
        r_prog_ok = client.post(
            "/api/spec/check_program",
            json={"spec": spec, "st_code": st_code, "unit_name": "WaterTank"},
        )
        assert r_prog_ok.status_code == 200
        assert r_prog_ok.json()["ok"] is True

        flipped_st = st_code.replace("AND estop_ok", "AND NOT estop_ok")
        if flipped_st != st_code:
            r_prog_bad = client.post(
                "/api/spec/check_program",
                json={"spec": spec, "st_code": flipped_st, "unit_name": "WaterTank"},
            )
            assert r_prog_bad.status_code == 200
            bad_issues = r_prog_bad.json()["issues"]
            assert any(i["source"] == "spec" and i["severity"] == "error" for i in bad_issues)

        # 6. E14 Derived Artifacts (tags CSV, prompt block, scenario invariants, safety assumptions)
        r_art = client.post("/api/spec/artifacts", json={"spec": spec, "unit_name": "WaterTank"})
        assert r_art.status_code == 200
        art = r_art.json()
        assert "contact" in art["tags_csv"]
        assert "CONTROL SPECIFICATION" in art["prompt_block"]
        assert len(art["scenario_skeleton"]["invariants"]) >= 2
        assert len(art["safety_assumptions"]) >= 2

        # 7. Multi-format export (SCL, PLCopen XML, GX Works3) with E14 safety assumptions
        for fmt in ("scl", "plcopen", "gx"):
            r_exp = client.post(
                "/api/export/bundle",
                json={"st_code": st_code, "format": fmt, "control_spec": spec, "unit_name": "WaterTank"},
            )
            assert r_exp.status_code == 200
            exp = r_exp.json()
            assert exp["size_bytes"] > 100
            if fmt == "scl":
                assert "SAFETY RESPONSIBILITIES" in exp["content"]
            if fmt in ("scl", "plcopen", "gx"):
                assert "ASSUMPTIONS" in exp["content"] or "安全責任" in exp["content"]

        # 8. E14 merge_invariants endpoint
        base_sc = {"name": "base", "scan_ms": 100, "steps": [{"name": "init", "set": {}, "ms": 200}]}
        r_m = client.post("/api/spec/merge_invariants", json={"scenario": base_sc, "spec": spec, "unit_name": "WaterTank"})
        assert r_m.status_code == 200
        merged_sc = r_m.json()["scenario"]
        assert len(merged_sc["invariants"]) >= 2


def test_e15_spec_draft_guard_and_deterministic_refine() -> None:
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        r_draft = client.post(
            "/api/spec/draft",
            json={
                "requirement": "槽液位控制輸送泵浦：含啟動/停止按鈕、NC急停、液位傳送器，需防乾轉保護。",
                "provider": "mock",
            },
        )
        assert r_draft.status_code == 200
        d = r_draft.json()
        assert d["ok"] is True
        # Mock reply deliberately hallucinates LEVEL_HIGH=80 and safety_relay without quote -> must be reverted
        assert len(d["reverted"]) >= 2
        unit = d["spec"]["units"][0]
        sp_high = next(s for s in unit["setpoints"] if s["name"] == "LEVEL_HIGH")
        assert sp_high["value"] == "TBD"
        assert sp_high["source"] == "tbd"

        # Auto-generated target questions can be answered deterministically without LLM
        qs = unit["open_questions"]
        q_high = next(q for q in qs if (q.get("target") or {}).get("name") == "LEVEL_HIGH")
        r_ref = client.post(
            "/api/spec/refine",
            json={
                "spec": d["spec"],
                "answers": {q_high["id"]: "85 %"},
                "use_llm": False,
            },
        )
        assert r_ref.status_code == 200
        ref = r_ref.json()
        sp_high_after = next(s for s in ref["spec"]["units"][0]["setpoints"] if s["name"] == "LEVEL_HIGH")
        assert sp_high_after["value"] == 85
        assert sp_high_after["source"] == "user"


def test_dynamic_scene_telemetry_and_stage1b_start_pb_guard() -> None:
    from virtual_factory.ai_builder.custom_generator import _verify_stage1
    from virtual_factory.engine.dynamic_scene import DynamicCustomScene

    scene_dir = ROOT / "custom_scenes" / "automated_car_wash_gantry"
    if scene_dir.is_dir():
        sc = DynamicCustomScene(scene_dir)
        lbl, alm, _ = sc.describe_plc_telemetry({"Step": 10, "AlarmCode": 0})
        assert "IDLE" not in lbl
        assert alm == 0
        lbl2, _, _ = sc.describe_plc_telemetry({"Q_GantryFwd": True})
        assert "RUNNING" in lbl2

    simple_st = (
        "PROGRAM WashMini\n"
        "VAR_INPUT\n  StartBtn : BOOL;\nEND_VAR\n"
        "VAR_OUTPUT\n  Q_Pump : BOOL;\nEND_VAR\n"
        "Q_Pump := StartBtn;\n"
        "END_PROGRAM\n"
    )
    bad_wmap = {
        "scene_id": "wash_mini",
        "entries": [
            {"plc_tag": "StartBtn", "plant_signal": "sensor.start_btn", "direction": "plant_to_plc", "data_type": "BOOL", "address": "%I0.0", "contact": "NO", "invert": False},
            {"plc_tag": "Q_Pump", "plant_signal": "actuator.pump", "direction": "plc_to_plant", "data_type": "BOOL", "address": "%Q0.0", "contact": "NO", "invert": False},
        ],
    }
    _, errs = _verify_stage1(simple_st, bad_wmap, "wash_mini")
    assert any("panel.start_pb" in e for e in errs)


def test_spec_time_scale_coordinator_and_real_word_addr_prompt() -> None:
    from virtual_factory.engine.sim_runner import SimulationRunner
    from virtual_factory.scenes import create_scene
    from virtual_factory.spec_studio.spec_service import (
        compute_spec_time_scale,
        spec_to_prompt_block,
        validate_spec,
    )

    spec = {
        "spec_version": 1,
        "project": "CIP Skid",
        "units": [
            {
                "name": "CipSequence",
                "io": [
                    {"name": "I_StartPB", "type": "BOOL", "direction": "IN", "address": "%I0.0", "contact": "NO", "active": "start"},
                    {"name": "AI_Cond", "type": "REAL", "direction": "IN", "address": "%IW112", "comment": "Conductivity"},
                ],
                "setpoints": [],
                "timeouts": [
                    {"name": "PRE_RINSE_TIME", "seconds": 10, "source": "user", "comment": "預沖洗時間"},
                    {"name": "CAUSTIC_WASH_TIME", "seconds": 20, "source": "user", "comment": "鹼洗時間"},
                    {"name": "CAUSTIC_WASH_TIMEOUT", "seconds": 45, "source": "user", "comment": "鹼洗逾時"},
                ],
                "sequences": [{"name": "Run", "steps": ["PreRinse", "Caustic"]}],
                "interlocks": [],
                "safety_functions": [],
                "open_questions": [],
            }
        ],
    }

    ts = compute_spec_time_scale(spec)
    assert ts["estimated_cycle_s"] == 30.0
    assert ts["time_scale"] == 5.0

    val = validate_spec(spec)
    assert val["time_scale_plan"]["time_scale"] == 5.0

    prompt_blk = spec_to_prompt_block(spec)
    assert "AT %I0.0" in prompt_blk
    assert "AT %IW112" not in prompt_blk
    assert "omit AT clause" in prompt_blk

    # ST fallback estimator
    st_sample = (
        "VAR CONSTANT\n"
        "  T_STEP1 : TIME := T#15s;\n"
        "  T_STEP2 : TIME := T#20s;\n"
        "  T_TIMEOUT : TIME := T#60s;\n"
        "END_VAR\n"
    )
    ts_st = compute_spec_time_scale(None, st_sample)
    assert ts_st["estimated_cycle_s"] == 35.0
    assert ts_st["time_scale"] == 5.0

    runner = SimulationRunner(scene=create_scene("conveyor_sorting"))
    try:
        runner.set_speed_scale(12.0)
        assert runner.speed_scale == 12.0
    finally:
        runner.close()


def test_spec_draft_bridge_retries_malformed_json(monkeypatch) -> None:
    from virtual_factory.ai_builder.llm_client import LLMResponse
    from virtual_factory.spec_studio import spec_generator as sg

    calls = {"n": 0}

    def fake_call_llm(**kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            return LLMResponse(provider="anthropic", model="mock", text='```json\n{"units": [{"name": "bad"\n```', elapsed_s=0.1)
        return LLMResponse(provider="anthropic", model="mock", text='```json\n{"units": [{"name": "OkUnit"}]}\n```', elapsed_s=0.1)

    monkeypatch.setattr(sg, "call_llm", fake_call_llm)
    bridge = sg._SpecDraftLLMBridge(provider="anthropic", model="mock")
    out = bridge.complete("sys", "usr")
    assert calls["n"] == 2
    assert "OkUnit" in out
