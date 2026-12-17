"""End-to-end tests for Pilot Scene #3: 3-Axis Gantry Pick & Place + Dynamic 3D Skill Plugin."""

from __future__ import annotations

from fastapi.testclient import TestClient

from virtual_factory.engine.sim_runner import SimulationRunner
from virtual_factory.scenes.gantry_pick_place import GantryPickPlaceScene
from virtual_factory.server.app import create_app


def test_gantry_st_checks_clean_and_completes_pick_place_cycles():
    scene = GantryPickPlaceScene()
    runner = SimulationRunner(scene=scene)
    try:
        issues = runner.check_program(scene.default_st_code())
        errors = [i for i in issues if i.severity == "error"]
        assert errors == [], f"Unexpected ST errors: {errors}"

        # Verify 3-module S7-1200 rack & custom 3D plugin URL
        st0 = runner.get_state()
        assert st0.custom_plugin_url == "/api/custom_cell/gantry_pick_place/plugin.js"
        assert len(st0.rack_modules) == 3
        assert st0.rack_modules[1].model == "SM 1221 DI8"
        assert st0.rack_modules[2].model == "SM 1231 AI4"

        # Press START and run 350 ticks (7.0 s) -> should complete at least 1 full pick-and-place
        runner.operator_action("start_pulse", {"duration_s": 0.2})
        state = runner.tick(350)

        assert state.plc.alarm_code == 0, f"Unexpected alarm: {state.plc.alarm_text}"
        placed_plc = int(state.plc.internals.get("C_PlacedCount", 0) or 0)
        assert placed_plc >= 1, f"Expected >=1 placed part, got {placed_plc}, state={state.plc.state_label}"
        assert state.metrics.sorted_metal_ok >= 1
        assert sum(1 for s in state.world.custom["pallet_slots"] if s) >= 1
    finally:
        runner.close()


def test_gantry_z_axis_jam_alarm_and_recovery():
    scene = GantryPickPlaceScene()
    runner = SimulationRunner(scene=scene)
    try:
        runner.operator_action("start_pulse", {"duration_s": 0.2})
        runner.tick(15)
        runner.set_fault("z_axis_jam", True)
        # Wait > 3.5s for Z-axis timeout alarm (ALM-03)
        state = runner.tick(220)
        assert state.plc.alarm_code == 3, f"Expected ALM-03, got {state.plc.alarm_code} ({state.plc.alarm_text})"

        # Clear fault and press RESET
        runner.set_fault("z_axis_jam", False)
        runner.operator_action("reset_pulse", {"duration_s": 0.2})
        recovered = runner.tick(20)
        assert recovered.plc.alarm_code == 0
        assert "IDLE" in recovered.plc.state_label
    finally:
        runner.close()


def test_custom_plugin_endpoint_serves_javascript():
    app = create_app(scene_id="gantry_pick_place", auto_start=False)
    with TestClient(app) as client:
        res = client.get("/api/custom_cell/gantry_pick_place/plugin.js")
        assert res.status_code == 200
        assert "javascript" in res.headers.get("content-type", "")
        assert "function buildCustomCell" in res.text

        # Path traversal / invalid slug must be rejected
        bad = client.get("/api/custom_cell/bad-slug/plugin.js")
        assert bad.status_code == 404
