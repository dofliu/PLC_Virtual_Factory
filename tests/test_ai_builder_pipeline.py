"""Unit & integration tests for Multi-Provider AI Builder & DynamicCustomScene loader."""

from __future__ import annotations

import json
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

from virtual_factory.ai_builder.custom_generator import (
    _verify_stage1,
    _verify_stage2,
    _verify_stage3_js,
)
from virtual_factory.server.app import create_app


def test_ai_providers_endpoint_lists_three_providers_without_leaking_keys():
    app = create_app(scene_id="conveyor_sorting", auto_start=False)
    with TestClient(app) as client:
        res = client.get("/api/ai/providers")
        assert res.status_code == 200
        data = res.json()
        ids = [p["id"] for p in data["providers"]]
        assert ids == ["anthropic", "openai", "gemini"]
        for p in data["providers"]:
            assert isinstance(p["has_env_key"], bool)
            assert p["default_model"]
            assert len(p["models"]) >= 2
            # Never expose raw secret keys
            assert "api_key" not in p


def test_four_piece_verification_stages_offline():
    st_code = """
TYPE E_PressState : (
    IDLE := 0,
    PRESSING := 10,
    RETURNING := 20,
    ALARM := 90
); END_TYPE

PROGRAM MiniPress
VAR_INPUT
    I_StartPB : BOOL;
    I_StopOk : BOOL;
    I_ResetPB : BOOL;
    I_EStopOk : BOOL;
    I_PressDownLS : BOOL;
    I_PressUpLS : BOOL;
END_VAR
VAR_OUTPUT
    Q_PressDown : BOOL;
    Q_TowerGreen : BOOL;
    Q_TowerYellow : BOOL;
    Q_TowerRed : BOOL;
    Q_Buzzer : BOOL;
END_VAR
VAR
    state : E_PressState;
    AlarmCode : INT;
    C_CycleCount : DINT;
    rtStart : R_TRIG;
    tmrHold : TON;
END_VAR

rtStart(CLK := I_StartPB);
tmrHold(IN := (state = E_PressState#PRESSING) AND I_PressDownLS, PT := T#500ms);

IF NOT I_EStopOk THEN
    AlarmCode := 1;
    state := E_PressState#ALARM;
END_IF;

CASE state OF
    E_PressState#IDLE:
        IF rtStart.Q AND I_StopOk AND I_EStopOk THEN
            state := E_PressState#PRESSING;
        END_IF;
    E_PressState#PRESSING:
        IF NOT I_StopOk THEN
            state := E_PressState#IDLE;
        ELSIF tmrHold.Q THEN
            state := E_PressState#RETURNING;
        END_IF;
    E_PressState#RETURNING:
        IF I_PressUpLS THEN
            C_CycleCount := C_CycleCount + 1;
            state := E_PressState#PRESSING;
        END_IF;
    E_PressState#ALARM:
        IF I_ResetPB AND I_EStopOk THEN
            AlarmCode := 0;
            state := E_PressState#IDLE;
        END_IF;
END_CASE;

Q_PressDown := (state = E_PressState#PRESSING);
Q_TowerGreen := (state = E_PressState#PRESSING) OR (state = E_PressState#RETURNING);
Q_TowerYellow := (state = E_PressState#IDLE);
Q_TowerRed := (state = E_PressState#ALARM);
Q_Buzzer := (state = E_PressState#ALARM);
END_PROGRAM
"""
    wiring_dict = {
        "scene_id": "test_mini_press",
        "version": "1.0.0",
        "entries": [
            {"plc_tag": "I_StartPB", "plant_signal": "panel.start_pb", "direction": "plant_to_plc", "data_type": "BOOL", "address": "%IX0.0", "contact": "NO", "invert": False, "description": "Start"},
            {"plc_tag": "I_StopOk", "plant_signal": "panel.stop_pb_pressed", "direction": "plant_to_plc", "data_type": "BOOL", "address": "%IX0.1", "contact": "NC", "invert": True, "description": "Stop"},
            {"plc_tag": "I_ResetPB", "plant_signal": "panel.reset_pb", "direction": "plant_to_plc", "data_type": "BOOL", "address": "%IX0.2", "contact": "NO", "invert": False, "description": "Reset"},
            {"plc_tag": "I_EStopOk", "plant_signal": "panel.estop_latched", "direction": "plant_to_plc", "data_type": "BOOL", "address": "%IX0.3", "contact": "NC", "invert": True, "description": "E-Stop"},
            {"plc_tag": "I_PressDownLS", "plant_signal": "sensor.press_down_ls", "direction": "plant_to_plc", "data_type": "BOOL", "address": "%IX0.4", "contact": "NO", "invert": False, "description": "Down LS"},
            {"plc_tag": "I_PressUpLS", "plant_signal": "sensor.press_up_ls", "direction": "plant_to_plc", "data_type": "BOOL", "address": "%IX0.5", "contact": "NO", "invert": False, "description": "Up LS"},
            {"plc_tag": "Q_PressDown", "plant_signal": "actuator.press_down", "direction": "plc_to_plant", "data_type": "BOOL", "address": "%QX0.0", "contact": "ACTIVE_HIGH", "invert": False, "description": "Press"},
            {"plc_tag": "Q_TowerGreen", "plant_signal": "tower.green", "direction": "plc_to_plant", "data_type": "BOOL", "address": "%QX0.1", "contact": "ACTIVE_HIGH", "invert": False, "description": "Green"},
            {"plc_tag": "Q_TowerYellow", "plant_signal": "tower.yellow", "direction": "plc_to_plant", "data_type": "BOOL", "address": "%QX0.2", "contact": "ACTIVE_HIGH", "invert": False, "description": "Yellow"},
            {"plc_tag": "Q_TowerRed", "plant_signal": "tower.red", "direction": "plc_to_plant", "data_type": "BOOL", "address": "%QX0.3", "contact": "ACTIVE_HIGH", "invert": False, "description": "Red"},
            {"plc_tag": "Q_Buzzer", "plant_signal": "tower.buzzer", "direction": "plc_to_plant", "data_type": "BOOL", "address": "%QX0.4", "contact": "ACTIVE_HIGH", "invert": False, "description": "Buzzer"},
        ],
    }

    wmap, errs1 = _verify_stage1(st_code, wiring_dict, "test_mini_press")
    assert errs1 == [], f"Stage 1 errors: {errs1}"
    assert len(wmap.entries) == 11

    manifest = {
        "scene_id": "test_mini_press",
        "scene_name": "TEST · 迷你沖床",
        "faults": [{"id": "press_jam", "label": "沖頭卡阻", "category": "mechanical"}],
        "state_labels": {"0": "IDLE", "10": "PRESSING", "20": "RETURNING", "90": "ALARM"},
        "alarm_texts": {"0": "正常", "1": "急停"},
    }

    physics_code = """
from __future__ import annotations
from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene

class MiniPressPhysics(DynamicCustomScene):
    def reset_plant(self) -> None:
        self._stroke = 0.0
        self._cmd_down = False

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self._cmd_down = bool(plant_cmds.get("actuator.press_down", False))

    def step_plant(self, dt_s: float) -> None:
        if self.estop_latched or self.is_fault("press_jam"):
            return
        if self._cmd_down:
            self._stroke = min(1.0, self._stroke + 1.2 * dt_s)
        else:
            self._stroke = max(0.0, self._stroke - 1.5 * dt_s)

    def read_plant_sensors(self) -> dict[str, Any]:
        return {
            "sensor.press_down_ls": self._stroke >= 0.98,
            "sensor.press_up_ls": self._stroke <= 0.02,
        }

    def export_custom_state(self) -> dict[str, Any]:
        return {"stroke": round(self._stroke, 3)}
"""

    js_code = """
function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  function update(state, dt, elapsed) {
    const s = Number((state && state.world && state.world.custom && state.world.custom.stroke) || 0);
    root.position.y = s * 0.0;
  }
  return { root, update };
}
"""

    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp) / "test_mini_press"
        d.mkdir()
        (d / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        (d / "program.st").write_text(st_code, encoding="utf-8")
        (d / "wiring_map.json").write_text(json.dumps(wmap.model_dump()), encoding="utf-8")

        samples, errs2 = _verify_stage2(d, physics_code)
        assert errs2 == [], f"Stage 2 errors: {errs2}"
        assert "PRESSING" in samples["seen_states"]
        assert "RETURNING" in samples["seen_states"]

        errs3 = _verify_stage3_js(d, js_code)
        assert errs3 == [], f"Stage 3 JS errors: {errs3}"
