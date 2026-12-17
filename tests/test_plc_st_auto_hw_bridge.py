"""Tests for read-only PLC_ST_Auto E11 Rack & Analog Scaling hardware bridge."""

from __future__ import annotations

from fastapi.testclient import TestClient

from virtual_factory.plc_adapter.hw_bridge import (
    crosscheck_st_with_rack,
    evaluate_analog_telemetry,
    list_plc_st_auto_rack_examples,
    load_plc_st_auto_rack_example,
    parse_plc_st_auto_rack,
)
from virtual_factory.server.app import create_app
from virtual_factory.wiring.mapper import WiringEntry, WiringMap


def test_read_only_load_mixer_1215c_rack_and_analog_scaling():
    examples = list_plc_st_auto_rack_examples()
    ids = [e["id"] for e in examples]
    assert "mixer_1215c" in ids

    bundle = load_plc_st_auto_rack_example("mixer_1215c")
    parsed = parse_plc_st_auto_rack(bundle["rack_config"])
    models = [m.model for m in parsed.rack_modules]
    assert "CPU 1215C DC/DC/DC" in models
    assert "SB 1231 AI1" in models
    assert "SM 1223 DI8/DQ8" in models

    # Verify PLC_ST_Auto's own checker + rack cross-check returns 0 errors
    issues = crosscheck_st_with_rack(bundle["st_code"], bundle["rack_config"])
    assert not any(i["severity"] == "error" for i in issues), f"Unexpected issues: {issues}"

    # Verify live S7-1200 raw <-> mA/V <-> engineering conversion & overflow fault detection
    wmap = WiringMap(
        scene_id="mixer_1215c",
        entries=[
            WiringEntry(plc_tag="AI_Temp", plant_signal="sensor.temp_raw", direction="plant_to_plc", data_type="INT", address="%IW64", contact="ANALOG"),
            WiringEntry(plc_tag="AI_Flow", plant_signal="sensor.flow_raw", direction="plant_to_plc", data_type="INT", address="%IW80", contact="ANALOG"),
            WiringEntry(plc_tag="AQ_Speed", plant_signal="actuator.speed_raw", direction="plc_to_plant", data_type="INT", address="%QW64", contact="ANALOG"),
        ],
    )
    # 60°C out of 0..150°C => raw 11059; 32767 => overflow fault!
    tel = evaluate_analog_telemetry(
        bundle["rack_config"],
        wmap,
        {"AI_Temp": 11059, "AI_Flow": 32767, "AQ_Speed": 16589},
    )
    assert tel["AI_Temp"]["state"] == "rated"
    assert not tel["AI_Temp"]["is_fault"]
    assert abs(tel["AI_Temp"]["eng"] - 60.0) < 0.2

    assert tel["AI_Flow"]["state"] == "overflow"
    assert tel["AI_Flow"]["is_fault"] is True

    assert tel["AQ_Speed"]["state"] == "rated"
    assert abs(tel["AQ_Speed"]["eng"] - 900.0) < 1.0


def test_plc_st_auto_examples_rest_endpoints():
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        r1 = client.get("/api/plc_st_auto/examples")
        assert r1.status_code == 200
        assert any(e["id"] == "mixer_1215c" for e in r1.json()["examples"])

        r2 = client.get("/api/plc_st_auto/examples/mixer_1215c")
        assert r2.status_code == 200
        b = r2.json()["bundle"]
        assert "PROGRAM MixerHeat" in b["st_code"]
        assert b["rack_config"]["cpu"]["model"] == "CPU 1215C DC/DC/DC"
