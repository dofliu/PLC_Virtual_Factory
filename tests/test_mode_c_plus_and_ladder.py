"""Tests for Mode C+ Incremental Refinement (Impact Analysis & Snapshots/Rollback)
and Deterministic ST -> Ladder Logic AST extraction.
"""

from __future__ import annotations

import shutil
import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from virtual_factory.ai_builder.scene_refiner import (
    analyze_refine_impact,
    create_scene_snapshot,
    list_scene_versions,
    rollback_scene_version,
)
from virtual_factory.config import CUSTOM_SCENES_DIR
from virtual_factory.ladder import st_to_ladder
from virtual_factory.server.app import create_app


def test_refine_impact_analyzer_classifies_scopes() -> None:
    assert analyze_refine_impact("把護欄顏色改成高可見安全黃") == "3d"
    assert analyze_refine_impact("把輸送帶速度提升到 1.2 m/s 並調整卡料門檻") == "physics"
    assert analyze_refine_impact("修改啟動延時邏輯從 3 秒改成 5 秒") == "logic"
    assert analyze_refine_impact("加一站視覺檢測並新增感測器點位與 SM 1221") == "full"
    assert analyze_refine_impact("anything", requested_scope="3d") == "3d"


def test_snapshot_and_rollback_roundtrip() -> None:
    src = CUSTOM_SCENES_DIR / "geothermal_flash_steam_plant"
    if not src.is_dir():
        return
    tmp_id = "zz_tmp_snapshot_test"
    tmp_dir = CUSTOM_SCENES_DIR / tmp_id
    if tmp_dir.exists():
        shutil.rmtree(tmp_dir)
    shutil.copytree(src, tmp_dir)
    try:
        orig_st = (tmp_dir / "program.st").read_text(encoding="utf-8")
        ver_id = create_scene_snapshot(
            tmp_id, instruction="test backup", scope="logic", changed_files=["program.st"]
        )
        versions = list_scene_versions(tmp_id)
        assert any(v["version_id"] == ver_id for v in versions)

        # Mutate program.st then roll back
        (tmp_dir / "program.st").write_text("PROGRAM Mutated\nEND_PROGRAM\n", encoding="utf-8")
        assert "Mutated" in (tmp_dir / "program.st").read_text(encoding="utf-8")

        res = rollback_scene_version(tmp_id, ver_id)
        assert res["ok"] is True
        assert (tmp_dir / "program.st").read_text(encoding="utf-8") == orig_st
    finally:
        if tmp_dir.exists():
            shutil.rmtree(tmp_dir)


def test_live_ladder_extraction_and_rest_api() -> None:
    st_code = """
PROGRAM DemoLD
VAR_INPUT
  I_StartPB : BOOL;
  I_EStopOk : BOOL;
END_VAR
VAR_OUTPUT
  Q_Motor : BOOL;
  Q_Alarm : BOOL;
END_VAR
VAR
  tRun : TON;
END_VAR
tRun(IN := I_StartPB AND I_EStopOk, PT := T#3s);
Q_Motor := (I_StartPB OR Q_Motor) AND I_EStopOk;
Q_Alarm := tRun.Q AND NOT I_EStopOk;
END_PROGRAM
"""
    ld = st_to_ladder(st_code)
    assert ld["ok"] is True
    assert ld["program_name"] == "DemoLD"
    assert ld["rung_count"] == 3
    assert ld["rungs"][0]["kind"] == "fb"
    assert ld["rungs"][0]["fb_type"] == "TON"
    assert ld["rungs"][1]["kind"] == "coil"
    assert ld["rungs"][1]["target"] == "Q_Motor"

    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        r = client.get("/api/ladder")
        assert r.status_code == 200
        data = r.json()
        assert data["ok"] is True
        assert data["rung_count"] >= 3

        rp = client.post("/api/ladder/parse", json={"st_code": st_code})
        assert rp.status_code == 200
        assert rp.json()["rung_count"] == 3


def test_ld_to_st_compile_and_roundtrip() -> None:
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    rungs = [
        {
            "comment": "self-latching motor starter",
            "kind": "coil",
            "coil_type": "OUT",
            "target": "Q_MotorRun",
            "contacts": [
                {"tag": "I_EStopOk", "negated": False},
                {"tag": "I_StopOk", "negated": False},
                {"tag": "I_StartPB", "negated": False},
            ],
            "or_branches": [
                [
                    {"tag": "I_EStopOk", "negated": False},
                    {"tag": "I_StopOk", "negated": False},
                    {"tag": "Q_MotorRun", "negated": False},
                ]
            ],
        },
        {
            "comment": "fan delay TON",
            "kind": "fb",
            "fb_type": "TON",
            "target": "tmrFan",
            "preset": "T#2s",
            "contacts": [{"tag": "Q_MotorRun", "negated": False}],
        },
        {
            "comment": "cooling fan output",
            "kind": "coil",
            "coil_type": "OUT",
            "target": "Q_CoolFan",
            "contacts": [{"tag": "tmrFan.Q", "negated": False}],
        },
    ]
    with TestClient(app) as client:
        r = client.post(
            "/api/ladder/compile",
            json={"program_name": "MotorStarterLD", "rungs": rungs, "profile": "siemens-s7-1200"},
        )
        assert r.status_code == 200
        d = r.json()
        assert d["ok"] is True
        assert d["error_count"] == 0
        assert "PROGRAM MotorStarterLD" in d["st_code"]
        assert "tmrFan(IN := Q_MotorRun, PT := T#2s);" in d["st_code"]

        # Verify roundtrip back into Live Ladder AST parser!
        rp = client.post("/api/ladder/parse", json={"st_code": d["st_code"]})
        assert rp.status_code == 200
        assert rp.json()["ok"] is True
        assert rp.json()["rung_count"] == 3


def test_st_to_editable_ladder_and_project_ld_persistence(tmp_path: Path, monkeypatch) -> None:
    import virtual_factory.server.app as app_mod

    monkeypatch.setattr(app_mod, "CUSTOM_SCENES_DIR", tmp_path)
    proj = tmp_path / "ld_demo_cell"
    proj.mkdir()
    rungs = [
        {
            "comment": "self-latch",
            "kind": "coil",
            "coil_type": "OUT",
            "target": "Q_MotorRun",
            "contacts": [
                {"tag": "I_EStopOk", "negated": False},
                {"tag": "I_StartPB", "negated": False},
            ],
            "or_branches": [
                [
                    {"tag": "I_EStopOk", "negated": False},
                    {"tag": "Q_MotorRun", "negated": False},
                ]
            ],
        },
        {
            "comment": "delay fan",
            "kind": "fb",
            "fb_type": "TON",
            "target": "tmrFan",
            "preset": "T#2s",
            "contacts": [{"tag": "Q_MotorRun", "negated": False}],
            "or_branches": [],
        },
    ]

    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        # Save .ld.json + compiled program.st into temp custom scene
        rs = client.post(
            "/api/ladder/project/ld_demo_cell",
            json={"program_name": "LdDemo", "rungs": rungs, "apply_to_scene": True},
        )
        assert rs.status_code == 200
        saved = rs.json()
        assert saved["ok"] is True
        assert saved["saved_ld"] is True
        assert saved["applied_st"] is True
        assert (proj / "program.ld.json").is_file()
        assert (proj / "program.st").is_file()

        # Reload persisted project .ld.json directly
        rg = client.get("/api/ladder/project/ld_demo_cell")
        assert rg.status_code == 200
        gd = rg.json()
        assert gd["source"] == "project_ld"
        assert gd["rung_count"] == 2
        assert len(gd["rungs"][0]["or_branches"]) == 1

        # Extract editable LD back from compiled ST (verifying OR-branch preservation)
        re_ext = client.post("/api/ladder/extract_editable", json={"st_code": saved["st_code"]})
        assert re_ext.status_code == 200
        ed = re_ext.json()
        assert ed["ok"] is True
        assert ed["rung_count"] == 2
        assert len(ed["rungs"][0]["or_branches"]) == 1
        assert ed["rungs"][1]["kind"] == "fb"

        # Complex CASE assignment should be honestly reported as skipped
        case_st = (
            "PROGRAM ComplexCase\n"
            "VAR\n  step : INT;\nEND_VAR\n"
            "VAR_OUTPUT\n  Q_Run : BOOL;\nEND_VAR\n"
            "CASE step OF\n  0: step := 1;\nEND_CASE;\n"
            "Q_Run := TRUE;\n"
            "END_PROGRAM\n"
        )
        rc = client.post("/api/ladder/extract_editable", json={"st_code": case_st})
        assert rc.status_code == 200
        assert rc.json()["skipped_count"] >= 1
