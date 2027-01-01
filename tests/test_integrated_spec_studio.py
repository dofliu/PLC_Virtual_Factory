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
    assert (core_path / "plc_st" / "spec_edit.py").is_file()
    assert (core_path / "plc_st" / "spec_answers.py").is_file()
    assert (core_path / "plc_st" / "dialect.py").is_file()
    assert (core_path / "plc_st" / "reach.py").is_file()
    meta = get_plc_st_auto_sync_meta()
    assert meta.get("upstream_repo") == "dofliu/PLC_ST_Auto"
    assert len(str(meta.get("upstream_short_commit") or "")) >= 7
    assert meta.get("upstream_short_commit") == "5ad35ef"
    assert meta.get("source_mode") == "vendored"


def test_synced_99f35a1_replan_workspace_geothermal_and_qa1_reach() -> None:
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        # 1. E16 replan & E16 workspace_from_spec endpoints
        r_ex = client.get("/api/spec/example/water_tank")
        assert r_ex.status_code == 200
        spec = r_ex.json()["spec"]

        r_rep = client.post("/api/spec/replan", json={"spec": spec, "spare": 25})
        assert r_rep.status_code == 200
        rep = r_rep.json()
        assert rep["ok"] is True
        assert rep["recommended_rack"]["cpu"].startswith("CPU 121")
        assert rep["replan_notes"]
        assert "plan_stale" in rep
        assert "analog_scales" in rep

        r_ws = client.post("/api/spec/to_workspace", json={"spec": spec, "program": "MainTank"})
        assert r_ws.status_code == 200
        ws = r_ws.json()
        assert ws["ok"] is True
        assert ws["program"] == "MainTank"
        assert len(ws["pous"]) >= 2

        # 2. E17 geothermal multi-POU sample exposed in workspace examples
        r_list = client.get("/api/workspace/examples")
        assert r_list.status_code == 200
        ids = [e["id"] for e in r_list.json()["examples"]]
        assert "geothermal" in ids
        r_geo = client.get("/api/workspace/example/geothermal")
        assert r_geo.status_code == 200
        assert len(r_geo.json()["workspace"]["pous"]) >= 2

        # 3. QA1 reachability warning active through /api/st/check (unwritten BOOL alarm reset)
        qa1_st = (
            "PROGRAM PumpQA1\n"
            "VAR_INPUT\n  StartPB : BOOL;\nEND_VAR\n"
            "VAR_OUTPUT\n  Pump : BOOL;\n  Alarm : BOOL;\nEND_VAR\n"
            "VAR\n  ResetCmd : BOOL;\nEND_VAR\n"
            "IF ResetCmd THEN\n  Alarm := FALSE;\nEND_IF;\n"
            "IF StartPB THEN\n  Pump := TRUE;\nEND_IF;\n"
            "END_PROGRAM\n"
        )
        r_qa = client.post("/api/st/check", json={"code": qa1_st, "profile": "siemens-s7-1200"})
        assert r_qa.status_code == 200
        qa_msgs = [i["msg"] for i in r_qa.json()["issues"]]
        assert any("ResetCmd" in m or "永遠" in m or "不會執行" in m for m in qa_msgs)


def test_sanitize_nested_st_comments_for_iec_lexer() -> None:
    from virtual_factory.spec_studio.spec_generator import _sanitize_nested_st_comments
    from virtual_factory.spec_studio.spec_service import check_st_against_spec

    nested = (
        "PROGRAM CommentFix\n"
        "(* ASSUMPTIONS:\n"
        "   Default timeout used (* TBD *).\n"
        "   No separate sensor provided (* TBD *).\n"
        "*)\n"
        "VAR_INPUT\n  StartPB : BOOL;\nEND_VAR\n"
        "VAR_OUTPUT\n  RunCmd : BOOL;\nEND_VAR\n"
        "RunCmd := StartPB;\n"
        "END_PROGRAM\n"
    )
    cleaned = _sanitize_nested_st_comments(nested)
    assert "(* TBD *)" not in cleaned
    assert "[ TBD ]" in cleaned
    # Must parse cleanly through vendored PLC_ST_Auto checker (0 errors)
    spec = {
        "spec_version": 1,
        "project": "CommentFix",
        "units": [{"name": "CommentFix", "io": [{"name": "StartPB", "type": "BOOL", "direction": "IN"}, {"name": "RunCmd", "type": "BOOL", "direction": "OUT"}], "setpoints": [], "timeouts": [], "sequences": [], "interlocks": [], "safety_functions": [], "open_questions": []}],
    }
    res = check_st_against_spec(spec, cleaned)
    assert res["ok"] is True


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


def test_analog_scale_enrichment_timing_conflicts_and_polarity_guard() -> None:
    from virtual_factory.ai_builder.custom_generator import _verify_stage1
    from virtual_factory.engine.dynamic_scene import DynamicCustomScene
    from virtual_factory.engine.sim_runner import SimulationRunner
    from virtual_factory.plc_adapter.hw_bridge import evaluate_analog_telemetry
    from virtual_factory.spec_studio.spec_service import (
        check_spec_timing_conflicts,
        recommend_rack_from_spec,
        validate_spec,
    )
    from virtual_factory.wiring.mapper import WiringMap

    spec = {
        "spec_version": 1,
        "project": "CIP Skid",
        "units": [
            {
                "name": "CipSeq",
                "io": [
                    {"name": "I_StartPB", "type": "BOOL", "direction": "IN", "contact": "NO", "active": "start"},
                    {"name": "I_TankLevelOk", "type": "BOOL", "direction": "IN", "contact": "NC", "active": "ok", "fail_state": "FALSE"},
                    {"name": "AI_Cond", "type": "REAL", "direction": "IN", "kind": "AI", "comment": "回流電導度 0-100 mS/cm"},
                    {"name": "Q_Pump", "type": "BOOL", "direction": "OUT"},
                ],
                "setpoints": [],
                "timeouts": [
                    {"name": "HEAT_UP_TIMEOUT", "seconds": 30, "source": "user"},
                    {"name": "CAUSTIC_WASH_TIME", "seconds": 20, "source": "user"},
                    {"name": "CAUSTIC_WASH_TIMEOUT", "seconds": 45, "source": "user"},
                    {"name": "PRE_RINSE_TIME", "seconds": 12, "source": "user"},
                    {"name": "PRE_RINSE_TIMEOUT", "seconds": 10, "source": "user"},
                ],
                "sequences": [{"name": "Run", "steps": ["Wash"]}],
                "interlocks": [],
                "safety_functions": [],
                "open_questions": [],
            }
        ],
        "plan": {
            "rack": {
                "name": "CIP Rack",
                "cpu": "CPU 1214C DC/DC/DC",
                "slots": {"2": {"model": "SM 1231 AI4", "analog": {"AI.0": {"range": "4-20mA"}}}},
            }
        },
    }

    # 1. Analog scale & unit enriched automatically from spec comments
    rec = recommend_rack_from_spec(spec)
    ai0 = rec["slots"]["2"]["analog"]["AI.0"]
    assert ai0["scale"] == [0, 100]
    assert ai0["unit"] == "mS/cm"

    # 2. Cross-timeout conflict detection surfaced in validate_spec
    warns = check_spec_timing_conflicts(spec)
    assert any("PRE_RINSE_TIME" in w["msg"] for w in warns)
    assert any("升溫逾時" in w["msg"] and "CAUSTIC_WASH_TIMEOUT" in w["msg"] for w in warns)
    val = validate_spec(spec)
    assert any("時序矛盾" in i["msg"] for i in val["issues"])

    # 3. Stage 1B NO/NC polarity cross-check against control_spec
    st = (
        "PROGRAM PolMini\n"
        "VAR_INPUT\n  I_StartPB : BOOL;\n  I_TankLevelOk : BOOL;\n  AI_Cond : REAL;\nEND_VAR\n"
        "VAR_OUTPUT\n  Q_Pump : BOOL;\nEND_VAR\n"
        "Q_Pump := I_StartPB AND I_TankLevelOk;\n"
        "END_PROGRAM\n"
    )
    bad_wmap = {
        "scene_id": "pol_mini",
        "entries": [
            {"plc_tag": "I_StartPB", "plant_signal": "panel.start_pb", "direction": "plant_to_plc", "data_type": "BOOL", "address": "%I0.0", "contact": "NO", "invert": False},
            {"plc_tag": "I_TankLevelOk", "plant_signal": "sensor.level_ok", "direction": "plant_to_plc", "data_type": "BOOL", "address": "%I0.1", "contact": "NO", "invert": False},
            {"plc_tag": "AI_Cond", "plant_signal": "sensor.cond", "direction": "plant_to_plc", "data_type": "REAL", "address": "%IW96", "contact": "ANALOG", "invert": False},
            {"plc_tag": "Q_Pump", "plant_signal": "actuator.pump", "direction": "plc_to_plant", "data_type": "BOOL", "address": "%Q0.0", "contact": "NO", "invert": False},
        ],
    }
    _, errs = _verify_stage1(st, bad_wmap, "pol_mini", control_spec=spec)
    assert any("I_TankLevelOk" in e and "NC" in e for e in errs)

    # 4. Scaled REAL analog telemetry computes mA + overflow fault diagnostics
    rack_cfg = {k: v for k, v in rec.items() if k in ("name", "cpu", "slots")}
    wmap = WiringMap.model_validate(bad_wmap)
    tel_ok = evaluate_analog_telemetry(rack_cfg, wmap, {"AI_Cond": 50.0})
    assert tel_ok["AI_Cond"]["eng"] == 50.0
    assert tel_ok["AI_Cond"]["signal"] == 12.0
    assert tel_ok["AI_Cond"]["is_fault"] is False
    tel_ov = evaluate_analog_telemetry(rack_cfg, wmap, {"AI_Cond": 120.0})
    assert tel_ov["AI_Cond"]["state"] == "overflow"
    assert tel_ov["AI_Cond"]["is_fault"] is True

    # 5. Verify CIP scene NC polarity & scaled rack telemetry end-to-end
    from virtual_factory.ai_builder.custom_loader import load_custom_scene_from_dir

    cip_dir = ROOT / "custom_scenes" / "cip_cleaning_skid_station"
    if cip_dir.is_dir():
        runner = SimulationRunner(scene=load_custom_scene_from_dir(cip_dir))
        try:
            st0 = runner.tick(2)
            assert st0.plc.inputs["I_TankLevelOk"] is True
            assert st0.plc.alarm_code == 0
            assert st0.plc.analog_telemetry["AI_ConductivityMS"]["eng_unit"] == "mS/cm"
            assert st0.plc.analog_telemetry["AI_SupplyTempC"]["eng_unit"] == "°C"
            runner.set_fault("fault_tank_low_level", True)
            st_f = runner.tick(2)
            assert st_f.plc.inputs["I_TankLevelOk"] is False
        finally:
            runner.close()


def test_step3_cpu_analog_enrichment_and_stage2_real_eng_guards() -> None:
    import json
    import tempfile
    from virtual_factory.ai_builder.custom_generator import (
        _check_stage2_real_eng_mismatch,
        _verify_stage2,
    )
    from virtual_factory.plc_adapter.hw_bridge import evaluate_analog_telemetry
    from virtual_factory.spec_studio.spec_service import (
        _extract_analog_scale,
        recommend_rack_from_spec,
        validate_spec,
    )
    from virtual_factory.wiring.mapper import WiringMap

    # 1. Negative range, Ampere unit, and signal-range skipping (4-20 mA skipped in favor of -30..30 °C)
    assert _extract_analog_scale("4-20mA (-30..30 °C)") == ([-30, 30], "°C")
    assert _extract_analog_scale("主軸馬達電流 0-50 A") == ([0, 50], "A")

    # 2. CPU onboard AI enrichment & requirement fallback when io.comment omits scale
    cpu_only_spec = {
        "spec_version": 1,
        "project": "ColdRoomMini",
        "requirement": "AI_RoomTempC (REAL, -30..30 °C)：冷庫溫度\nAI_CurrentA (REAL, 0..50 A)：電流",
        "units": [
            {
                "name": "ColdRoomMini",
                "io": [
                    {"name": "I_StartPB", "type": "BOOL", "direction": "IN", "contact": "NO", "active": "start"},
                    {"name": "AI_RoomTempC", "type": "REAL", "direction": "IN", "kind": "AI", "comment": "冷庫溫度"},
                    {"name": "AI_CurrentA", "type": "REAL", "direction": "IN", "kind": "AI", "comment": "電流"},
                    {"name": "Q_Comp", "type": "BOOL", "direction": "OUT"},
                ],
                "setpoints": [],
                "timeouts": [],
                "sequences": [{"name": "Run", "steps": ["Cool"]}],
                "interlocks": [],
                "safety_functions": [],
                "open_questions": [],
            }
        ],
    }
    rec = recommend_rack_from_spec(cpu_only_spec)
    assert isinstance(rec["cpu"], dict)
    assert rec["cpu"]["analog"]["AI.0"]["range"] == "0-10V"
    assert rec["cpu"]["analog"]["AI.0"]["scale"] == [-30, 30]
    assert rec["cpu"]["analog"]["AI.0"]["unit"] == "°C"
    assert rec["cpu"]["analog"]["AI.1"]["scale"] == [0, 50]
    assert rec["cpu"]["analog"]["AI.1"]["unit"] == "A"

    val = validate_spec(cpu_only_spec)
    assert "%IW64" in val["analog_scales"]
    assert val["analog_scales"]["%IW64"]["eng_min"] == -30
    assert val["analog_scales"]["%IW64"]["unit"] == "°C"

    wmap = WiringMap.model_validate(
        {
            "scene_id": "cold_mini",
            "entries": [
                {"plc_tag": "I_StartPB", "plant_signal": "panel.start_pb", "direction": "plant_to_plc", "data_type": "BOOL", "address": "%I0.0", "contact": "NO", "invert": False},
                {"plc_tag": "AI_RoomTempC", "plant_signal": "sensor.room_temp_c", "direction": "plant_to_plc", "data_type": "REAL", "address": "%IW64", "contact": "ANALOG", "invert": False},
                {"plc_tag": "AI_CurrentA", "plant_signal": "sensor.current_a", "direction": "plant_to_plc", "data_type": "REAL", "address": "%IW66", "contact": "ANALOG", "invert": False},
                {"plc_tag": "Q_Comp", "plant_signal": "actuator.comp", "direction": "plc_to_plant", "data_type": "BOOL", "address": "%Q0.0", "contact": "NO", "invert": False},
            ],
        }
    )
    tel = evaluate_analog_telemetry(
        {k: v for k, v in rec.items() if k in ("name", "cpu", "slots")},
        wmap,
        {"AI_RoomTempC": -18.0, "AI_CurrentA": 25.0},
    )
    assert tel["AI_RoomTempC"]["data_type"] == "REAL"
    assert abs(tel["AI_RoomTempC"]["eng"] - (-18.0)) < 0.01
    assert abs(tel["AI_RoomTempC"]["pct"] - 20.0) <= 0.1
    assert abs(tel["AI_CurrentA"]["pct"] - 50.0) <= 0.1

    # 3. Stage 2 static guard catches accidental eng_to_raw() on REAL tags
    bad_physics_static = (
        "def read_plant_sensors(self):\n"
        "    return {'sensor.room_temp_c': self.eng_to_raw('%IW64', eng=-18.0)}\n"
    )
    static_errs = _check_stage2_real_eng_mismatch(bad_physics_static, wmap)
    assert len(static_errs) >= 1
    assert "REAL" in static_errs[0]

    # 4. Stage 2 runtime guard catches unflagged raw-magnitude (e.g. 16589) output on a REAL tag
    st_code = (
        "PROGRAM ColdMini\n"
        "VAR_INPUT\n  I_StartPB : BOOL;\n  AI_RoomTempC : REAL;\n  AI_CurrentA : REAL;\nEND_VAR\n"
        "VAR_OUTPUT\n  Q_Comp : BOOL;\nEND_VAR\n"
        "VAR\n  state : INT;\nEND_VAR\n"
        "IF I_StartPB THEN state := 10; END_IF;\n"
        "Q_Comp := (state = 10) AND (AI_CurrentA < 45.0);\n"
        "END_PROGRAM\n"
    )
    bad_physics_runtime = """
from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene

class BadRuntimeScene(DynamicCustomScene):
    def reset_plant(self) -> None:
        self._on = False
    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self._on = bool(plant_cmds.get("actuator.comp", False))
    def step_plant(self, dt_s: float) -> None:
        pass
    def read_plant_sensors(self) -> dict[str, Any]:
        return {"sensor.room_temp_c": -18.0, "sensor.current_a": 16589.0}
    def export_custom_state(self) -> dict[str, Any]:
        return {"on": self._on}
"""
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp) / "cold_mini"
        d.mkdir()
        (d / "manifest.json").write_text(json.dumps({"scene_id": "cold_mini", "faults": []}), encoding="utf-8")
        (d / "rack.json").write_text(json.dumps({k: v for k, v in rec.items() if k in ("name", "cpu", "slots")}), encoding="utf-8")
        (d / "program.st").write_text(st_code, encoding="utf-8")
        (d / "wiring_map.json").write_text(json.dumps(wmap.model_dump()), encoding="utf-8")
        _, rt_errs = _verify_stage2(d, bad_physics_runtime)
        assert any("REAL" in e and "16589" in e for e in rt_errs), f"Expected runtime REAL guard error, got: {rt_errs}"


def test_panel_override_guard_and_time_scale_blink_exclusion() -> None:
    import json
    from virtual_factory.ai_builder.custom_loader import load_custom_scene_from_dir
    from virtual_factory.engine.sim_runner import SimulationRunner
    from virtual_factory.spec_studio.spec_service import compute_spec_time_scale

    # 1. tBlink T#500ms must not mask setpoint dwell durations (12+4+4=20s -> 3x)
    spec_with_setpoints = {
        "spec_version": 1,
        "project": "DefrostTimeTest",
        "units": [
            {
                "name": "U1",
                "io": [],
                "setpoints": [
                    {"name": "COOLING_STAGE_TIME", "value": 12, "unit": "s", "source": "user"},
                    {"name": "PUMP_DOWN_TIME", "value": 4, "unit": "s", "source": "user"},
                    {"name": "DRIP_DELAY_TIME", "value": 4, "unit": "s", "source": "user"},
                    {"name": "MAX_DEFROST_TIME", "value": 25, "unit": "s", "source": "user"},
                ],
                "timeouts": [
                    {"name": "MAX_DEFROST_TIMEOUT", "seconds": 25, "source": "user"},
                ],
            }
        ],
    }
    st_with_blink = "tBlink(IN := NOT tBlink.Q, PT := T#500ms);\ntMax(IN := TRUE, PT := T#25s);\n"
    ts = compute_spec_time_scale(spec_with_setpoints, st_with_blink)
    assert ts["estimated_cycle_s"] == 45.0 or ts["estimated_cycle_s"] >= 20.0
    assert ts["time_scale"] >= 3.0

    # 2. Verify cold_storage_defrost_cell preserves OP-01 panel.* controls & analog scales
    cs_dir = ROOT / "custom_scenes" / "cold_storage_defrost_cell"
    if cs_dir.is_dir():
        runner = SimulationRunner(scene=load_custom_scene_from_dir(cs_dir))
        try:
            st0 = runner.tick(3)
            assert "IDLE" in st0.plc.state_label
            assert st0.plc.analog_telemetry["AI_RoomTempC"]["eng_unit"] == "°C"
            assert st0.plc.analog_telemetry["AI_SuctionPressBar"]["eng_unit"] == "bar"
            runner.operator_action("start_pulse", {"duration_s": 0.2})
            st_run = runner.tick(10)
            assert "COOLING" in st_run.plc.state_label
            runner.operator_action("stop_pulse", {"duration_s": 0.2})
            st_stop = runner.tick(12)
            assert "IDLE" in st_stop.plc.state_label
        finally:
            runner.close()


def test_synced_53f08ca_qa2_qa3_feedback_and_diagnostics() -> None:
    from virtual_factory.spec_studio.spec_service import check_st_against_spec

    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        # 1. QA3 bit-overlap safety warning carries feedback=True through /api/st/check
        overlap_st = (
            "PROGRAM BitOverlap\n"
            "VAR_INPUT\n"
            "  Level AT %ID0 : REAL;\n"
            "  StartPB AT %IX0.0 : BOOL;\n"
            "END_VAR\n"
            "VAR_OUTPUT\n"
            "  Pump : BOOL;\n"
            "END_VAR\n"
            "IF StartPB AND (Level < 5.0) THEN\n  Pump := TRUE;\nEND_IF;\n"
            "END_PROGRAM\n"
        )
        r_ov = client.post("/api/st/check", json={"code": overlap_st, "profile": "siemens-s7-1200"})
        assert r_ov.status_code == 200
        issues = r_ov.json()["issues"]
        assert any(i.get("feedback") is True and "safety:" in i["msg"] for i in issues), issues

        # 2. QA3 actionable unknown_func replacement & enum FB output mapping warning (7639937 regression fix)
        enum_fb_st = (
            "TYPE E_Mode : (IDLE := 0, RUN := 1); END_TYPE\n"
            "FUNCTION_BLOCK FB_Worker\n"
            "VAR_INPUT En : BOOL; END_VAR\n"
            "VAR_OUTPUT St : E_Mode; END_VAR\n"
            "IF En THEN St := E_Mode#RUN; ELSE St := E_Mode#IDLE; END_IF;\n"
            "END_FUNCTION_BLOCK\n"
            "PROGRAM MainEnum\n"
            "VAR\n"
            "  w : FB_Worker;\n"
            "  n : INT;\n"
            "  bad : INT;\n"
            "END_VAR\n"
            "w(En := TRUE, St => n);\n"
            "bad := INT_TO_INT(n);\n"
            "END_PROGRAM\n"
        )
        r_enum = client.post("/api/st/check", json={"code": enum_fb_st, "profile": "iec"})
        assert r_enum.status_code == 200
        enum_issues = r_enum.json()["issues"]
        assert any("CASE" in i["msg"] and i["severity"] == "warning" for i in enum_issues), enum_issues
        assert any("INT_TO_INT" in i["msg"] and "already INT" in i["msg"] for i in enum_issues), enum_issues

    # 3. check_st_against_spec exposes feedback_count & feedback flag on issues
    spec = {
        "spec_version": 1,
        "project": "BitOverlap",
        "units": [
            {
                "name": "BitOverlap",
                "io": [
                    {"name": "Level", "type": "REAL", "direction": "IN"},
                    {"name": "StartPB", "type": "BOOL", "direction": "IN"},
                    {"name": "Pump", "type": "BOOL", "direction": "OUT"},
                ],
                "setpoints": [],
                "timeouts": [],
                "sequences": [],
                "interlocks": [],
                "safety_functions": [],
                "open_questions": [],
            }
        ],
    }
    chk = check_st_against_spec(spec, overlap_st, profile="siemens-s7-1200")
    assert chk["feedback_count"] >= 1
    assert any(i.get("feedback") is True for i in chk["issues"])


def test_multi_sensor_single_line_analog_scale_extraction() -> None:
    from virtual_factory.spec_studio.spec_service import validate_spec

    spec = {
        "spec_version": 1,
        "project": "SolarScaleCheck",
        "requirement": (
            "日照強度 AI_SolarIrradianceWm2 (0..1200 W/m²)、"
            "風速感測 AI_WindSpeedMs (0..35 m/s)、"
            "方位角回饋 AI_AzimuthDeg (-90..90 deg)、"
            "仰角回饋 AI_ElevationDeg (0..85 deg)。"
        ),
        "units": [
            {
                "name": "Solar",
                "io": [
                    {"name": "I_StartPB", "type": "BOOL", "direction": "IN", "contact": "NO", "source": "user"},
                    {"name": "AI_SolarIrradianceWm2", "type": "REAL", "direction": "IN", "comment": "日照強度"},
                    {"name": "AI_WindSpeedMs", "type": "REAL", "direction": "IN", "comment": "風速感測"},
                    {"name": "AI_AzimuthDeg", "type": "REAL", "direction": "IN", "comment": "方位角回饋"},
                    {"name": "AI_ElevationDeg", "type": "REAL", "direction": "IN", "comment": "仰角回饋"},
                    {"name": "Q_Run", "type": "BOOL", "direction": "OUT"},
                ],
                "setpoints": [],
                "timeouts": [],
                "sequences": [],
                "interlocks": [],
                "safety_functions": [],
                "open_questions": [],
            }
        ],
    }
    res = validate_spec(spec)
    scales = res["analog_scales"]
    assert scales["%IW96"]["eng_min"] == 0 and scales["%IW96"]["eng_max"] == 1200 and scales["%IW96"]["unit"] == "W/m²"
    assert scales["%IW98"]["eng_min"] == 0 and scales["%IW98"]["eng_max"] == 35 and scales["%IW98"]["unit"] == "m/s"
    assert scales["%IW100"]["eng_min"] == -90 and scales["%IW100"]["eng_max"] == 90 and scales["%IW100"]["unit"] == "deg"
    assert scales["%IW102"]["eng_min"] == 0 and scales["%IW102"]["eng_max"] == 85 and scales["%IW102"]["unit"] == "deg"


def test_synced_5ad35ef_qa5_llm_retry_and_spec_telemetry(monkeypatch) -> None:
    import types
    import plc_st.llm as plc_llm
    from virtual_factory.ai_builder import llm_client

    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-fake-key-for-unit")
    monkeypatch.setattr(plc_llm.time, "sleep", lambda _s: None)

    class _FakeTransientError(Exception):
        def __init__(self, status_code: int, message: str, headers: dict | None = None):
            super().__init__(message)
            self.status_code = status_code
            self.message = message
            self.headers = headers or {}

    attempts = {"n": 0}

    class _FakeCompletions:
        def create(self, **_kwargs):
            attempts["n"] += 1
            if attempts["n"] <= 2:
                raise _FakeTransientError(429, "rate limit", {"Retry-After": "1"})
            msg = types.SimpleNamespace(content="OK_RETRY_RESPONSE")
            choice = types.SimpleNamespace(message=msg)
            return types.SimpleNamespace(choices=[choice])

    class _FakeOpenAI:
        def __init__(self, **_kwargs):
            self.chat = types.SimpleNamespace(completions=_FakeCompletions())

    import openai

    monkeypatch.setattr(openai, "OpenAI", _FakeOpenAI)
    resp = llm_client.call_llm(
        provider="openai",
        model="gpt-5.4",
        system_prompt="sys",
        user_prompt="usr",
        max_retries=3,
    )
    assert resp.text == "OK_RETRY_RESPONSE"
    assert attempts["n"] == 3
    assert len(resp.retries) == 2
    assert resp.retries[0]["status"] == 429

    # Hopeless quota error must NOT be retried
    quota_attempts = {"n": 0}

    class _QuotaCompletions:
        def create(self, **_kwargs):
            quota_attempts["n"] += 1
            raise _FakeTransientError(429, "insufficient_quota: billing_hard_limit reached")

    class _QuotaOpenAI:
        def __init__(self, **_kwargs):
            self.chat = types.SimpleNamespace(completions=_QuotaCompletions())

    monkeypatch.setattr(openai, "OpenAI", _QuotaOpenAI)
    try:
        llm_client.call_llm(
            provider="openai",
            model="gpt-5.4",
            system_prompt="sys",
            user_prompt="usr",
            max_retries=3,
        )
        assert False, "Expected LLMError for insufficient_quota"
    except llm_client.LLMError as exc:
        assert exc.status == 429
        assert exc.temporary is False
        assert quota_attempts["n"] == 1

    # Mock /api/spec/draft exposes retries telemetry list
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        r = client.post("/api/spec/draft", json={"requirement": "簡單泵浦啟停控制", "provider": "mock"})
        assert r.status_code == 200
        assert r.json()["retries"] == []


def test_step2_stub_guard_and_real_engineering_scales() -> None:
    from virtual_factory.spec_studio.spec_service import (
        check_st_against_spec,
        check_st_non_stub,
        validate_spec,
    )

    stub_st = (
        "PROGRAM DeadStub\n"
        "VAR_INPUT I_StartPB : BOOL; END_VAR\n"
        "VAR_OUTPUT Q_Up : BOOL; Q_Down : BOOL; END_VAR\n"
        "Q_Up := FALSE;\n"
        "Q_Down := FALSE;\n"
        "END_PROGRAM\n"
    )
    assert check_st_non_stub(stub_st) is not None

    real_st = (
        "PROGRAM FreightMini\n"
        "VAR_INPUT\n"
        "  I_StartPB : BOOL;\n"
        "  AI_CarLoadKg : REAL;\n"
        "END_VAR\n"
        "VAR_OUTPUT\n"
        "  Q_DoorCloseCmd : BOOL;\n"
        "  Q_OverloadBuzzer : BOOL;\n"
        "  AQ_DriveSpeedPct : REAL;\n"
        "END_VAR\n"
        "VAR CONSTANT\n"
        "  OVERLOAD_LIMIT_KG : REAL := 2000.0;\n"
        "END_VAR\n"
        "IF I_StartPB AND (AI_CarLoadKg < OVERLOAD_LIMIT_KG) THEN\n"
        "  Q_DoorCloseCmd := TRUE;\n"
        "  AQ_DriveSpeedPct := 85.0;\n"
        "ELSE\n"
        "  Q_DoorCloseCmd := FALSE;\n"
        "  AQ_DriveSpeedPct := 0.0;\n"
        "END_IF;\n"
        "Q_OverloadBuzzer := AI_CarLoadKg >= OVERLOAD_LIMIT_KG;\n"
        "END_PROGRAM\n"
    )
    assert check_st_non_stub(real_st) is None

    spec = {
        "spec_version": 1,
        "project": "FreightMini",
        "units": [
            {
                "name": "FreightMini",
                "io": [
                    {"name": "I_StartPB", "type": "BOOL", "direction": "IN", "contact": "NO"},
                    {"name": "AI_CarLoadKg", "type": "REAL", "direction": "IN", "address": "%IW64", "comment": "載重 0..2500 kg"},
                    {"name": "Q_DoorCloseCmd", "type": "BOOL", "direction": "OUT"},
                    {"name": "Q_OverloadBuzzer", "type": "BOOL", "direction": "OUT"},
                    {"name": "AQ_DriveSpeedPct", "type": "REAL", "direction": "OUT", "address": "%QW64", "comment": "速度 0..100 %"},
                ],
                "setpoints": [{"name": "OVERLOAD_LIMIT_KG", "value": 2000, "unit": "kg", "source": "user"}],
                "timeouts": [],
                "sequences": [{"name": "Run", "steps": ["Start"]}],
                "interlocks": [],
                "safety_functions": [],
                "open_questions": [],
            }
        ],
    }
    val = validate_spec(spec)
    scales = val["analog_scales"]
    assert scales["%IW64"]["unit"] == "kg" and scales["%IW64"]["eng_max"] == 2500
    assert "%QW64" in scales and scales["%QW64"]["unit"] == "%" and scales["%QW64"]["eng_max"] == 100

    chk = check_st_against_spec(spec, real_st, profile="siemens-s7-1200")
    assert chk["ok"] is True, chk["issues"]




