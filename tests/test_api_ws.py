"""Tests for FastAPI REST endpoints and WebSocket state streaming."""

from fastapi.testclient import TestClient

from virtual_factory.server import create_app


def test_rest_and_websocket_flow():
    app = create_app(scene_id="conveyor_sorting", adapter_mode="direct", auto_start=False)
    with TestClient(app) as client:
        r = client.get("/api/health")
        assert r.status_code == 200
        assert r.json()["status"] == "ok"

        state = client.get("/api/state").json()
        assert state["scene_id"] == "conveyor_sorting"
        assert state["schema_version"].startswith("1.")
        assert len(state["world"]["conveyors"]) == 1
        assert len(state["world"]["sensors"]) == 4
        assert len(state["world"]["actuators"]) == 1

        # Check ST endpoint
        st_info = client.get("/api/st").json()
        chk = client.post("/api/st/check", json={"code": st_info["code"]}).json()
        assert chk["ok"] is True

        # Read-only S7-1200 hardware asset proxy from PLC_ST_Auto
        hw = client.get("/api/hw/s7_1200/index.json")
        assert hw.status_code == 200
        assert "CPU 1214C DC/DC/DC" in hw.json()["models"]

        # Verify timer telemetry is exposed
        assert any(t["name"] == "tmrJamSort" for t in state["plc"]["timers"])

        # WebSocket receives initial state & handles step
        with client.websocket_connect("/ws") as ws:
            msg = ws.receive_json()
            assert msg["type"] == "state"
            assert msg["data"]["scene_id"] == "conveyor_sorting"

            ws.send_json({"type": "operator", "action": "start_pulse", "payload": {}})
            msg2 = ws.receive_json()
            assert msg2["data"]["panel"]["start_pb"] is True

            ws.send_json({"type": "sim", "cmd": "step", "steps": 5})
            msg3 = ws.receive_json()
            assert msg3["data"]["plc"]["outputs"]["Q_BeltMotor"] is True
