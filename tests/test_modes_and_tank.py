"""Tests for Scene #2 (Tank Level + Multi-Module S7-1200 Rack) and Modes A / B / C configuration."""

from fastapi.testclient import TestClient

from virtual_factory.engine.sim_runner import SimulationRunner
from virtual_factory.plc_adapter import DirectPLCAdapter
from virtual_factory.scenes.tank_level import TankLevelScene
from virtual_factory.server import create_app


def test_tank_level_closed_loop_fill_mix_drain():
    scene = TankLevelScene()
    adapter = DirectPLCAdapter()
    issues = adapter.check(scene.default_st_code())
    assert not [i for i in issues if i.severity == "error"], issues

    runner = SimulationRunner(scene=scene, adapter=adapter)
    assert len(runner.rack_modules) == 3  # CPU 1214C + SM 1231 AI4 + SM 1232 AQ2

    # Start -> FILLING
    runner.operator_action("start_pulse")
    state = runner.tick(10)
    assert state.plc.outputs["Q_InletPump"] is True
    assert "FILLING" in state.plc.state_label

    # Fill from 34% -> 80% at 12%/s (~3.9s -> 220 ticks) -> enters MIXING
    state = runner.tick(220)
    assert state.plc.outputs["Q_Mixer"] is True
    assert "MIXING" in state.plc.state_label

    # Mix for 4.0s (215 ticks) -> enters DRAINING with proportional valve 85%
    state = runner.tick(215)
    assert state.plc.outputs["Q_DrainValve"] is True
    assert state.plc.outputs["Q_DrainValvePct"] == 85.0
    assert "DRAINING" in state.plc.state_label

    # Drain down to <= 25% (~5.5s -> 350 ticks) -> C_BatchCount increments to 1
    state = runner.tick(350)
    assert state.plc.internals["C_BatchCount"] >= 1
    runner.close()


def test_modes_a_b_c_rest_endpoints():
    app = create_app(scene_id="conveyor_sorting", adapter_mode="direct", auto_start=False)
    with TestClient(app) as client:
        # Mode B: Update conveyor layout + add SM 1221 DI8 expansion module
        r = client.post(
            "/api/layout",
            json={
                "layout": {"belt_length_m": 4.8, "belt_speed_mps": 0.85, "pusher_x": 2.4},
                "rack_modules": [
                    {"slot": 1, "model": "CPU 1214C DC/DC/DC", "role": "cpu", "label": "CPU 1214C"},
                    {"slot": 2, "model": "SM 1221 DI8", "role": "di", "label": "SM 1221 DI8"},
                ],
            },
        )
        assert r.status_code == 200
        st = r.json()["state"]
        assert st["layout"]["belt_length_m"] == 4.8
        assert len(st["rack_modules"]) == 2

        # Mode A: Auto-infer wiring from custom-named Tank ST code
        tank_st = TankLevelScene().default_st_code()
        r_inf = client.post("/api/wiring/infer", json={"code": tank_st})
        assert r_inf.status_code == 200
        inf = r_inf.json()
        assert inf["recommended_scene_id"] == "tank_level"
        assert inf["matched_count"] == inf["total_count"]
        assert len(inf["recommended_rack"]) == 3

        # Mode C: Generate config from Chinese requirement text & deploy live
        r_gen = client.post(
            "/api/config/generate",
            json={"requirement": "工業液位槽控制，高液位 85%，低液位 20%，進水速率 15%/s"},
        )
        assert r_gen.status_code == 200
        gen = r_gen.json()
        assert gen["scene_id"] == "tank_level"
        assert gen["layout"]["high_setpoint_pct"] == 85.0
        assert gen["layout"]["low_setpoint_pct"] == 20.0

        r_dep = client.post(
            "/api/config/deploy",
            json={
                "scene_id": gen["scene_id"],
                "layout": gen["layout"],
                "rack_modules": gen["rack_modules"],
                "wiring_map": gen["wiring_map"],
                "code": gen["st_code"],
            },
        )
        assert r_dep.status_code == 200
        dep_state = r_dep.json()["state"]
        assert dep_state["scene_id"] == "tank_level"
        assert len(dep_state["world"]["tanks"]) == 1
        assert len(dep_state["rack_modules"]) == 3
