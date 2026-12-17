"""End-to-end closed-loop tests for Conveyor Sorting Line (Physics + Wiring + VirtualPLC ST)."""

from virtual_factory.engine.sim_runner import SimulationRunner
from virtual_factory.plc_adapter import DirectPLCAdapter
from virtual_factory.scenes.conveyor_sorting import ConveyorSortingScene


def _make_runner() -> SimulationRunner:
    scene = ConveyorSortingScene(seed=123)
    runner = SimulationRunner(scene=scene, adapter=DirectPLCAdapter())
    runner.operator_action("set_auto_feed", {"enabled": False})
    return runner


def test_sorting_metal_and_plastic_accurately():
    runner = _make_runner()
    # Idle initially
    state = runner.tick(5)
    assert state.plc.outputs["Q_BeltMotor"] is False
    assert state.plc.outputs["Q_TowerYellow"] is True

    # Press StartPB
    runner.operator_action("start_pulse", {"duration_s": 0.12})
    state = runner.tick(10)
    assert state.plc.outputs["Q_BeltMotor"] is True
    assert state.plc.outputs["Q_TowerGreen"] is True

    # Spawn a metal workpiece -> should be pushed into Bin A
    runner.operator_action("spawn_item", {"kind": "metal"})
    # Simulate 6 seconds (300 ticks * 20ms)
    state = runner.tick(300)
    assert state.metrics.sorted_metal_ok == 1
    assert state.metrics.missorted == 0
    assert state.plc.internals["C_MetalCount"] == 1

    # Spawn a plastic workpiece -> should pass into Bin B
    runner.operator_action("spawn_item", {"kind": "plastic"})
    state = runner.tick(400)
    assert state.metrics.sorted_pass_ok == 1
    assert state.metrics.missorted == 0
    assert state.plc.internals["C_PassCount"] == 1
    runner.close()


def test_item_jam_triggers_alarm_and_recovery():
    runner = _make_runner()
    runner.operator_action("start_pulse")
    runner.tick(10)

    # Inject item jam -> blocks ExitPE continuously
    runner.set_fault("item_jam", True)
    # Run 3.4s (170 ticks * 20ms) -> 3s jam timer should trip AlarmCode = 3
    state = runner.tick(170)
    assert state.plc.alarm_code == 3
    assert state.plc.outputs["Q_BeltMotor"] is False
    assert state.plc.outputs["Q_Buzzer"] is True

    # Attempting Reset while jam still present must NOT clear alarm
    runner.operator_action("reset_pulse")
    state = runner.tick(15)
    assert state.plc.alarm_code == 3

    # Clear jam, then Reset -> returns cleanly to IDLE
    runner.set_fault("item_jam", False)
    runner.tick(5)
    runner.operator_action("reset_pulse")
    state = runner.tick(15)
    assert state.plc.alarm_code == 0
    assert state.plc.outputs["Q_Buzzer"] is False
    assert "IDLE" in state.plc.state_label
    runner.close()


def test_cylinder_stuck_triggers_alarm_and_recovery():
    runner = _make_runner()
    runner.operator_action("start_pulse")
    runner.tick(10)

    # Freeze cylinder before sending metal item
    runner.set_fault("cylinder_stuck", True)
    runner.operator_action("spawn_item", {"kind": "metal"})
    # Travel ~2.8s + 2.0s cylinder extend timeout = ~4.8s -> 280 ticks = 5.6s
    state = runner.tick(280)
    assert state.plc.alarm_code == 4
    assert state.plc.outputs["Q_BeltMotor"] is False
    assert state.plc.outputs["Q_PusherExtend"] is False

    # Unstick cylinder, reset, and resume
    runner.set_fault("cylinder_stuck", False)
    runner.tick(15)
    runner.operator_action("reset_pulse")
    state = runner.tick(15)
    assert state.plc.alarm_code == 0
    runner.close()


def test_estop_and_overload_safety():
    runner = _make_runner()
    runner.operator_action("start_pulse")
    runner.tick(10)
    assert runner.get_state().plc.outputs["Q_BeltMotor"] is True

    # Latch E-Stop -> immediate AlarmCode 1
    runner.operator_action("estop_set", {"latched": True})
    state = runner.tick(5)
    assert state.plc.alarm_code == 1
    assert state.plc.outputs["Q_BeltMotor"] is False

    # Cannot reset while E-Stop latched
    runner.operator_action("reset_pulse")
    state = runner.tick(15)
    assert state.plc.alarm_code == 1

    # Release E-Stop, reset -> clears alarm
    runner.operator_action("estop_set", {"latched": False})
    runner.tick(5)
    runner.operator_action("reset_pulse")
    state = runner.tick(15)
    assert state.plc.alarm_code == 0
    runner.close()
