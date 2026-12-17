"""Tests for read-only DirectPLCAdapter against PLC_ST_Auto's VirtualPLC."""

from virtual_factory.plc_adapter import DirectPLCAdapter
from virtual_factory.scenes.conveyor_sorting import ConveyorSortingScene


def test_direct_adapter_check_and_load_demo_st():
    scene = ConveyorSortingScene()
    code = scene.default_st_code()
    adapter = DirectPLCAdapter()

    issues = adapter.check(code, profile="iec")
    errors = [i for i in issues if i.severity == "error"]
    assert errors == [], f"Demo ST should have zero static errors, got: {errors}"

    meta = adapter.load(code, scan_ms=10)
    names = {m.name for m in meta}
    assert "I_StartPB" in names
    assert "Q_BeltMotor" in names
    assert "Q_PusherExtend" in names

    # Verify wiring map has 100% ok bindings
    bindings = scene.default_wiring_map().inspect_bindings(meta)
    assert all(b["bound_status"] == "ok" for b in bindings), bindings

    adapter.write_inputs({"I_StopOk": True, "I_EStopOk": True, "I_MotorOlOk": True, "I_PusherRetLS": True})
    res = adapter.step(1)
    assert res.cycles == 1
    assert res.snapshot["Q_BeltMotor"] is False
    assert res.snapshot["Q_TowerYellow"] is True
    adapter.close()
