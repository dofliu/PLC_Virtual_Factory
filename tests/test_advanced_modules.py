"""Tests for integrated PLC_ST_Auto advanced modules:
  - E9: RAG / Plant SOP TF-IDF VectorStore
  - E4/E6/E7: Scenario Runner with CASE state coverage & fast-forward
  - E8b: Multi-POU Workspace examples & sequential verification + merge
"""

from __future__ import annotations

import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from virtual_factory.config import get_plc_st_auto_path
from virtual_factory.server.app import create_app


def test_e9_rag_sop_lifecycle_and_search() -> None:
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        r_sample = client.post("/api/rag/sample")
        assert r_sample.status_code == 200
        d = r_sample.json()
        assert d["ok"] is True
        assert d["doc_count"] >= 1
        assert d["chunk_count"] >= 3

        r_search = client.post("/api/rag/search", json={"query": "急停 堵料", "k": 3})
        assert r_search.status_code == 200
        hits = r_search.json()["hits"]
        assert len(hits) >= 1
        assert hits[0]["text"]

        r_add = client.post(
            "/api/rag/add",
            json={"name": "SOP-CUSTOM.md", "text": "高溫烘乾艙目標溫度 85°C，超溫 110°C 立即硬體跳脫。"},
        )
        assert r_add.status_code == 200
        assert r_add.json()["doc_count"] == d["doc_count"] + 1

        r_clear = client.post("/api/rag/clear")
        assert r_clear.status_code == 200
        assert r_clear.json()["doc_count"] == 0


def test_e4_e6_scenario_runner_and_e8b_workspace() -> None:
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        # 1. Scenario runner on water_tank.st
        st_path = get_plc_st_auto_path() / "examples" / "spec" / "water_tank.st"
        st_code = st_path.read_text(encoding="utf-8")
        sc = {
            "name": "water_tank_smoke",
            "scan_ms": 100,
            "steps": [
                {"name": "idle", "set": {"estop_ok": True, "overflow_ok": True, "auto_on": True, "level": 500}, "cycles": 5, "expect": {"pump": False}},
                {"name": "low_start", "set": {"level": 200}, "cycles": 3, "expect": {"pump": True}},
                {"name": "estop_cut", "set": {"estop_ok": False}, "cycles": 2, "expect": {"pump": False}},
            ],
        }
        r_sc = client.post("/api/scenario/run", json={"st_code": st_code, "scenario": sc, "fast_forward": True})
        assert r_sc.status_code == 200
        res = r_sc.json()
        assert res["ok"] is True
        assert res["passed"] == 3

        # 2. Multi-POU workspace examples
        r_ws_list = client.get("/api/workspace/examples")
        assert r_ws_list.status_code == 200
        ids = [x["id"] for x in r_ws_list.json()["examples"]]
        assert "tank" in ids

        r_tank = client.get("/api/workspace/example/tank")
        assert r_tank.status_code == 200
        pous = r_tank.json()["workspace"]["pous"]
        assert len(pous) >= 2
