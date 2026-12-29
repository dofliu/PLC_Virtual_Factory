"""Tests for live OPC UA HIL adapter (`control` & `monitor`) and built-in OPC UA gateway."""

from __future__ import annotations

import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from virtual_factory.plc_adapter.opcua_hil_adapter import (
    OpcUaHilPLCAdapter,
    VirtualPLCOpcUaGateway,
)
from virtual_factory.scenes import create_scene
from virtual_factory.server.app import create_app


def test_opcua_hil_control_and_monitor_roundtrip() -> None:
    scene = create_scene("conveyor_sorting")
    st_code = scene.default_st_code()
    wmap = scene.default_wiring_map()

    gw = VirtualPLCOpcUaGateway(
        st_code=st_code,
        wiring_map=wmap,
        scene_id=scene.scene_id,
        host="127.0.0.1",
        port=0,
        scan_ms=10,
    )
    adapter = OpcUaHilPLCAdapter(
        endpoint_url=gw.endpoint_url,
        hil_mode="control",
        namespace_index=gw.status()["namespace_index"],
        wiring_map=wmap,
        scene_id=scene.scene_id,
    )
    mon = OpcUaHilPLCAdapter(
        endpoint_url=gw.endpoint_url,
        hil_mode="monitor",
        namespace_index=gw.status()["namespace_index"],
        wiring_map=wmap,
        scene_id=scene.scene_id,
    )
    try:
        assert gw.status()["running"] is True
        assert gw.status()["namespace_index"] == 3
        adapter.load(st_code, scan_ms=10)
        # Seed NC safety inputs TRUE & press START PB
        plant_sigs = scene.read_plant_signals()
        plc_in = wmap.map_plant_to_plc(plant_sigs)
        plc_in["I_StartPB"] = True
        adapter.write_inputs(plc_in)
        res = adapter.step(1)
        assert res.snapshot["Q_BeltMotor"] is True

        status = adapter.get_hil_status()
        assert status["connected"] is True
        assert status["protocol"] == "opcua"
        assert status["telemetry_synced"] is True
        assert status["rtt_ms"] >= 0.0
        assert status["tx_packets"] > 0

        # Non-intrusive monitor shadow mode checks remote nodes cleanly
        mon.load(st_code, scan_ms=10)
        mon_res = mon.step(1)
        assert "Q_BeltMotor" in mon_res.snapshot
        assert mon.get_hil_status()["connected"] is True
    finally:
        mon.close()
        adapter.close()
        gw.close()


def test_opcua_hil_rest_api_end_to_end() -> None:
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        # 1. Start built-in OPC UA test gateway
        r_gw = client.post("/api/hil/opcua_gateway/start", json={"host": "127.0.0.1", "port": 0})
        assert r_gw.status_code == 200
        gw_info = r_gw.json()["gateway"]
        assert gw_info["running"] is True
        ep = gw_info["endpoint_url"]
        assert ep.startswith("opc.tcp://127.0.0.1:")

        # 2. Switch adapter into opcua_hil control mode
        r_sw = client.post(
            "/api/adapter",
            json={
                "mode": "opcua_hil",
                "opcua_endpoint": ep,
                "opcua_ns": gw_info["namespace_index"],
                "hil_mode": "control",
            },
        )
        assert r_sw.status_code == 200
        st = r_sw.json()["state"]
        assert st["sim"]["adapter_mode"] == "opcua_hil"
        assert st["sim"]["hil_status"]["connected"] is True
        assert st["sim"]["hil_status"]["protocol"] == "opcua"

        # 3. Verify /api/hil/status reports live OPC UA gateway & client telemetry
        r_hs = client.get("/api/hil/status")
        assert r_hs.status_code == 200
        hs = r_hs.json()
        assert hs["adapter_mode"] == "opcua_hil"
        assert hs["opcua_gateway"]["running"] is True
        assert hs["hil"]["telemetry_synced"] is True

        # 4. Pulse Start and step 10 ticks over live OPC UA
        client.post("/api/operator", json={"action": "start_pulse"})
        r_step = client.post("/api/sim/step", json={"steps": 10})
        assert r_step.status_code == 200
        assert r_step.json()["plc"]["outputs"]["Q_BeltMotor"] is True

        # 5. Switch back to direct and stop OPC UA gateway cleanly
        r_dir = client.post("/api/adapter", json={"mode": "direct"})
        assert r_dir.status_code == 200
        r_stop = client.post("/api/hil/opcua_gateway/stop")
        assert r_stop.status_code == 200
        assert r_stop.json()["gateway"]["running"] is False
