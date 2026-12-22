"""Unit & closed-loop integration tests for Live Modbus TCP HIL Adapter & Gateway."""

from __future__ import annotations

import time

from fastapi.testclient import TestClient

from virtual_factory.plc_adapter import (
    ModbusHilPLCAdapter,
    PLCAdapterError,
    VirtualPLCModbusGateway,
)
from virtual_factory.plc_adapter.modbus_tcp import (
    ModbusSlaveServer,
    ModbusTCPClient,
    decode_modbus_registers,
    encode_modbus_registers,
)
from virtual_factory.scenes.conveyor_sorting import ConveyorSortingScene
from virtual_factory.server.app import create_app


def test_modbus_tcp_client_and_slave_server_roundtrip() -> None:
    srv = ModbusSlaveServer(host="127.0.0.1", port=0)
    try:
        cli = ModbusTCPClient(host="127.0.0.1", port=srv.port, timeout_s=1.0)
        cli.connect()

        cli.write_single_coil(3, True)
        assert cli.read_coils(0, 5) == [False, False, False, True, False]

        cli.write_multiple_coils(10, [True, False, True, True, False, True])
        assert cli.read_coils(10, 6) == [True, False, True, True, False, True]

        # Test INT, DINT, and REAL encoding/decoding
        real_words = encode_modbus_registers(42.5, "REAL")
        dint_words = encode_modbus_registers(-123456, "DINT")
        int_words = encode_modbus_registers(-350, "INT")
        cli.write_multiple_registers(20, real_words + dint_words + int_words)
        regs = cli.read_holding_registers(20, 5)
        assert abs(decode_modbus_registers(regs[0:2], "REAL") - 42.5) < 1e-4
        assert decode_modbus_registers(regs[2:4], "DINT") == -123456
        assert decode_modbus_registers(regs[4:5], "INT") == -350
        assert cli.tx_packets >= 5 and cli.rx_packets >= 5
        cli.close()
    finally:
        srv.close()


def test_modbus_hil_control_and_monitor_against_gateway() -> None:
    scene = ConveyorSortingScene()
    wmap = scene.default_wiring_map()
    st_code = scene.default_st_code()

    gw = VirtualPLCModbusGateway(
        st_code=st_code,
        wiring_map=wmap,
        scene_id=scene.scene_id,
        host="127.0.0.1",
        port=0,
        scan_ms=10,
    )
    try:
        # 1. Control mode: remote VirtualPLC Modbus Gateway drives outputs over TCP
        adp = ModbusHilPLCAdapter(
            host="127.0.0.1",
            port=gw.port,
            hil_mode="control",
            wiring_map=wmap,
            scene_id=scene.scene_id,
        )
        adp.load(st_code, scan_ms=10)
        adp.write_inputs(
            {
                "I_StopOk": True,
                "I_EStopOk": True,
                "I_MotorOlOk": True,
                "I_PusherRetLS": True,
                "I_StartPB": True,
            }
        )
        time.sleep(0.08)
        res = adp.step(2)
        assert res.snapshot["Q_BeltMotor"] is True
        assert res.snapshot["Q_TowerGreen"] is True
        status = adp.get_hil_status()
        assert status["connected"] is True
        assert status["tx_packets"] > 0
        assert status["rx_packets"] > 0
        adp.close()

        # 2. Monitor mode: non-intrusive shadow comparison
        mon = ModbusHilPLCAdapter(
            host="127.0.0.1",
            port=gw.port,
            hil_mode="monitor",
            wiring_map=wmap,
            scene_id=scene.scene_id,
        )
        mon.load(st_code, scan_ms=10)
        mon.write_inputs(
            {
                "I_StopOk": True,
                "I_EStopOk": True,
                "I_MotorOlOk": True,
                "I_PusherRetLS": True,
                "I_StartPB": True,
            }
        )
        mon_res = mon.step(2)
        assert mon_res.snapshot["Q_BeltMotor"] is True
        assert mon.get_hil_status()["hil_mode"] == "monitor"
        mon.close()
    finally:
        gw.close()


def test_modbus_hil_rest_endpoints_and_closed_loop_runner() -> None:
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        # 1. Start built-in test gateway
        r_gw = client.post("/api/hil/test_gateway/start", json={"host": "127.0.0.1", "port": 0})
        assert r_gw.status_code == 200
        gw_info = r_gw.json()["gateway"]
        assert gw_info["running"] is True
        port = gw_info["port"]

        # 2. Switch adapter to modbus_hil (control)
        r_sw = client.post(
            "/api/adapter",
            json={
                "mode": "modbus_hil",
                "modbus_host": "127.0.0.1",
                "modbus_port": port,
                "modbus_unit_id": 1,
                "hil_mode": "control",
            },
        )
        assert r_sw.status_code == 200
        st = r_sw.json()["state"]
        assert st["sim"]["adapter_mode"] == "modbus_hil"
        assert st["sim"]["hil_status"]["connected"] is True

        # 3. Pulse START operator action & step closed-loop over real TCP Modbus
        client.post("/api/operator", json={"action": "start_hold", "payload": {"pressed": True}})
        client.post("/api/sim/step", json={"steps": 3})
        client.post("/api/operator", json={"action": "start_hold", "payload": {"pressed": False}})
        r_step = client.post("/api/sim/step", json={"steps": 4})
        assert r_step.status_code == 200
        s2 = r_step.json()
        assert s2["plc"]["outputs"]["Q_BeltMotor"] is True
        assert s2["sim"]["hil_status"]["rx_packets"] >= 1
        # HR 2000..2003 state mirror syncs live state_label & RTT diagnostics over Modbus TCP
        assert s2["sim"]["hil_status"]["telemetry_synced"] is True
        assert s2["sim"]["hil_status"]["remote_state_raw"] != 0
        assert "IDLE" not in s2["plc"]["state_label"]
        assert s2["sim"]["hil_status"]["rtt_avg_ms"] >= 0.0

        # 4. Check /api/hil/status & /api/hil/tag_map consistency
        r_st = client.get("/api/hil/status")
        assert r_st.status_code == 200
        assert r_st.json()["adapter_mode"] == "modbus_hil"
        assert r_st.json()["test_gateway"]["running"] is True
        assert "telemetry_hr_base" in r_st.json()["test_gateway"]

        r_map = client.get("/api/hil/tag_map")
        assert r_map.status_code == 200
        assert len(r_map.json().get("telemetry_registers") or []) >= 3

        # 5. Switch back to direct and stop gateway
        r_back = client.post("/api/adapter", json={"mode": "direct"})
        assert r_back.status_code == 200
        assert r_back.json()["adapter_mode"] == "direct"

        r_stop = client.post("/api/hil/test_gateway/stop")
        assert r_stop.status_code == 200
        assert r_stop.json()["gateway"]["running"] is False

        # 6. Invalid port returns clean 400 error
        r_bad = client.post(
            "/api/adapter",
            json={"mode": "modbus_hil", "modbus_host": "127.0.0.1", "modbus_port": 1},
        )
        assert r_bad.status_code == 400


def test_modbus_hil_graceful_fallback_without_hr2000() -> None:
    scene = ConveyorSortingScene()
    wmap = scene.default_wiring_map()
    st_code = scene.default_st_code()
    # Small slave buffer (size=1200) covers 0+ and 1000+ I/O but NOT HR 2000..2003
    srv = ModbusSlaveServer(host="127.0.0.1", port=0, size=1200)
    try:
        adp = ModbusHilPLCAdapter(
            host="127.0.0.1",
            port=srv.port,
            hil_mode="control",
            wiring_map=wmap,
            scene_id=scene.scene_id,
        )
        adp.load(st_code, scan_ms=10)
        res = adp.step(1)
        assert isinstance(res.snapshot, dict)
        st = adp.get_hil_status()
        assert st["connected"] is True
        assert st["telemetry_synced"] is False
        adp.close()
    finally:
        srv.close()
