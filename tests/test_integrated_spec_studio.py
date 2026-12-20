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
    meta = get_plc_st_auto_sync_meta()
    assert meta.get("upstream_short_commit") == "5b055bd"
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

        # 7. Multi-format export (SCL & PLCopen XML) with safety header
        for fmt in ("scl", "plcopen"):
            r_exp = client.post(
                "/api/export/bundle",
                json={"st_code": st_code, "format": fmt, "control_spec": spec, "unit_name": "WaterTank"},
            )
            assert r_exp.status_code == 200
            exp = r_exp.json()
            assert exp["size_bytes"] > 100
            if fmt == "scl":
                assert "SAFETY RESPONSIBILITIES" in exp["content"]
