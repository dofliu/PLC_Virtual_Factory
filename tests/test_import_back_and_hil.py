"""Tests for TIA / Field-IDE Import-Back Audit & OPC UA / Modbus HIL Tag Map."""

from __future__ import annotations

import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from virtual_factory.server.app import create_app


def test_import_back_audit_diff_scl_normalization_and_hil_map() -> None:
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        ex = client.get("/api/spec/example/water_tank").json()
        spec = ex["spec"]
        baseline_st = ex["st_code"]

        # 1. Clean TIA-modified ST (exported to SCL then modified slightly)
        r_scl = client.post(
            "/api/export/bundle",
            json={"st_code": baseline_st, "format": "scl", "control_spec": spec, "unit_name": "WaterTank"},
        )
        assert r_scl.status_code == 200
        scl_modified = r_scl.json()["content"].replace("LEVEL_ON : INT := 300;", "LEVEL_ON : INT := 320;")

        r_audit = client.post(
            "/api/spec/import_back",
            json={
                "baseline_st": baseline_st,
                "imported_code": scl_modified,
                "control_spec": spec,
                "unit_name": "WaterTank",
                "engineer_note": "現場微調低液位啟動值",
            },
        )
        assert r_audit.status_code == 200
        aud = r_audit.json()
        assert aud["ok"] is True
        assert aud["diff"]["added"] >= 1
        assert "TIA SCL" in " ".join(aud["notes"])
        assert "report_markdown" in aud

        # 2. Accidental polarity flip in field edit must be BLOCKED by spec check
        bad_st = baseline_st.replace("IF NOT estop_ok", "IF estop_ok")
        r_bad = client.post(
            "/api/spec/import_back",
            json={"baseline_st": baseline_st, "imported_code": bad_st, "control_spec": spec, "unit_name": "WaterTank"},
        )
        assert r_bad.status_code == 200
        assert r_bad.json()["verdict"] == "blocked"

        # 3. HIL OPC UA / Modbus register map endpoint
        r_hil = client.get("/api/hil/tag_map")
        assert r_hil.status_code == 200
        hil = r_hil.json()
        assert hil["ok"] is True
        assert hil["count"] >= 5
        assert "modbus_address" in hil["csv"]
        assert "opcua_node_id" in hil["csv"]
