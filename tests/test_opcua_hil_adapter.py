"""Tests for live OPC UA HIL adapter (`control` & `monitor`) and built-in OPC UA gateway."""

from __future__ import annotations

import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from virtual_factory.plc_adapter.base import PLCAdapterError
from virtual_factory.plc_adapter.opcua_hil_adapter import (
    OpcUaHilPLCAdapter,
    VirtualPLCOpcUaGateway,
    ensure_opcua_certs,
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


def test_opcua_hil_basic256sha256_and_username_auth(tmp_path: Path) -> None:
    scene = create_scene("conveyor_sorting")
    st_code = scene.default_st_code()
    wmap = scene.default_wiring_map()

    client_cert, client_key = ensure_opcua_certs("client", cert_dir=tmp_path)
    gw = VirtualPLCOpcUaGateway(
        st_code=st_code,
        wiring_map=wmap,
        scene_id=scene.scene_id,
        host="127.0.0.1",
        port=0,
        scan_ms=10,
        security_policy="Basic256Sha256",
        security_mode="SignAndEncrypt",
        username="plc_op",
        password="secret123",
        cert_dir=tmp_path,
    )
    adapter = OpcUaHilPLCAdapter(
        endpoint_url=gw.endpoint_url,
        hil_mode="control",
        namespace_index=gw.status()["namespace_index"],
        wiring_map=wmap,
        scene_id=scene.scene_id,
        security_policy="Basic256Sha256",
        security_mode="SignAndEncrypt",
        username="plc_op",
        password="secret123",
        client_cert_path=str(client_cert),
        client_key_path=str(client_key),
    )
    bad_auth = OpcUaHilPLCAdapter(
        endpoint_url=gw.endpoint_url,
        hil_mode="control",
        namespace_index=gw.status()["namespace_index"],
        wiring_map=wmap,
        scene_id=scene.scene_id,
        security_policy="Basic256Sha256",
        security_mode="SignAndEncrypt",
        username="plc_op",
        password="wrong-password",
        client_cert_path=str(client_cert),
        client_key_path=str(client_key),
    )
    try:
        gw_st = gw.status()
        assert gw_st["security_policy"] == "Basic256Sha256"
        assert gw_st["security_mode"] == "SignAndEncrypt"
        assert gw_st["auth_required"] is True

        adapter.load(st_code, scan_ms=10)
        plant_sigs = scene.read_plant_signals()
        plc_in = wmap.map_plant_to_plc(plant_sigs)
        plc_in["I_StartPB"] = True
        adapter.write_inputs(plc_in)
        res = adapter.step(1)
        assert res.snapshot["Q_BeltMotor"] is True

        st = adapter.get_hil_status()
        assert st["connected"] is True
        assert st["security_policy"] == "Basic256Sha256"
        assert st["security_mode"] == "SignAndEncrypt"
        assert st["auth_mode"] == "username"
        assert st["username"] == "plc_op"
        assert "password" not in st

        # Wrong password must be rejected cleanly
        try:
            bad_auth.load(st_code, scan_ms=10)
            assert False, "Expected PLCAdapterError for invalid OPC UA credentials"
        except PLCAdapterError:
            pass
    finally:
        bad_auth.close()
        adapter.close()
        gw.close()


def test_opcua_hil_encrypted_rest_api_end_to_end() -> None:
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        r_gw = client.post(
            "/api/hil/opcua_gateway/start",
            json={
                "host": "127.0.0.1",
                "port": 0,
                "security_policy": "Basic256Sha256",
                "security_mode": "SignAndEncrypt",
                "username": "hil_admin",
                "password": "hil_pw_2027",
            },
        )
        assert r_gw.status_code == 200
        gw_info = r_gw.json()["gateway"]
        assert gw_info["security_policy"] == "Basic256Sha256"
        assert gw_info["auth_required"] is True

        r_sw = client.post(
            "/api/adapter",
            json={
                "mode": "opcua_hil",
                "opcua_endpoint": gw_info["endpoint_url"],
                "opcua_ns": gw_info["namespace_index"],
                "opcua_security_policy": "Basic256Sha256",
                "opcua_security_mode": "SignAndEncrypt",
                "opcua_username": "hil_admin",
                "opcua_password": "hil_pw_2027",
                "hil_mode": "control",
            },
        )
        assert r_sw.status_code == 200
        hil = r_sw.json()["state"]["sim"]["hil_status"]
        assert hil["connected"] is True
        assert hil["security_policy"] == "Basic256Sha256"
        assert hil["security_mode"] == "SignAndEncrypt"
        assert hil["auth_mode"] == "username"

        client.post("/api/operator", json={"action": "start_pulse"})
        r_step = client.post("/api/sim/step", json={"steps": 10})
        assert r_step.status_code == 200
        assert r_step.json()["plc"]["outputs"]["Q_BeltMotor"] is True

        client.post("/api/adapter", json={"mode": "direct"})
        client.post("/api/hil/opcua_gateway/stop")
