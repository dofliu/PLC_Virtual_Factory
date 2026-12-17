"""Physics model for Pilot Scene #3: 3-Axis Gantry Pick & Place Cell.

Its 3D representation is NOT hardcoded inside Three3DRenderer — instead it is
hot-loaded from `custom_scenes/gantry_pick_place/cell_3d_plugin.js` authored
strictly against `skills/threejs-industrial-cell/SKILL.md`.
"""

from __future__ import annotations

from typing import Any

from ...config import EXAMPLES_DIR
from ...engine.base_scene import BaseScene
from ...engine.fault_manager import FaultDefinition, FaultManager
from ...schema.scene_state import (
    FaultStatus,
    OperatorPanelState,
    RackModuleSpec,
    SortingMetrics,
    TowerLightState,
    WorldBounds,
    WorldState,
)
from ...wiring.mapper import WiringMap

GANTRY_ALARM_TEXT = {
    0: "正常",
    1: "急停觸發 (E-Stop)",
    2: "龍門伺服驅動過載 (Overload)",
    3: "Z 軸機構卡阻超時 (>3.5s)",
    4: "搬運途中夾爪掉料 (Part Lost)",
    5: "X 軸定位移動超時 (>4.5s)",
}

GANTRY_STATE_LABEL = {
    0: "IDLE (待機)",
    10: "MOVE_PICK (移往取料站)",
    20: "LOWER_PICK (Z軸下降取料)",
    30: "GRIP (夾爪夾緊中)",
    40: "LIFT_PICK (Z軸上升)",
    50: "MOVE_PLACE (搬運至棧板)",
    60: "LOWER_PLACE (Z軸下降放料)",
    70: "RELEASE (夾爪釋放)",
    80: "LIFT_PLACE (Z軸復歸)",
    90: "ALARM (異常警報)",
}

# 2x2 pallet local target offsets (X in mm relative to 1600mm place center, Y in mm relative to 110mm center)
_PALLET_TARGETS = [
    (1490.0, 40.0),   # Slot 0: Front-Left
    (1710.0, 40.0),   # Slot 1: Front-Right
    (1490.0, 180.0),  # Slot 2: Rear-Left
    (1710.0, 180.0),  # Slot 3: Rear-Right
]


class GantryPickPlaceScene(BaseScene):
    scene_id = "gantry_pick_place"
    scene_name = "三軸龍門取放工作站 (3D Skill 外掛實驗)"

    def __init__(self) -> None:
        self._example_dir = EXAMPLES_DIR / "gantry_pick_place"
        self._faults = FaultManager(
            [
                FaultDefinition(
                    id="z_axis_jam",
                    label="Z 軸滑軌機構卡死",
                    description="Z 軸鎖死於當前高度無法升降，觸發 3.5s 超時警報 (ALM-03)",
                    category="mechanical",
                ),
                FaultDefinition(
                    id="gripper_drop",
                    label="氣動夾爪失壓掉料",
                    description="搬運途中夾持氣壓喪失導致工件脫落，觸發掉料警報 (ALM-04)",
                    category="material",
                ),
                FaultDefinition(
                    id="servo_overload",
                    label="X/Z 軸伺服過載跳脫",
                    description="伺服驅動器熱保護跳脫 (I_ServoOlOk = FALSE) 並立即停止龍門",
                    category="electrical",
                ),
                FaultDefinition(
                    id="infeed_empty",
                    label="進料站缺料暫停",
                    description="停止自動補料並清空進料夾具，測試 PLC 等待進料互鎖邏輯",
                    category="material",
                ),
            ]
        )
        # Configurable Mode B parameters
        self._x_speed_mm_s: float = 920.0
        self._z_speed_mm_s: float = 680.0
        self._auto_clear_pallet_s: float = 3.2
        self._auto_feed: bool = True
        self.reset()

    def custom_plugin_url(self) -> str | None:
        return "/api/custom_cell/gantry_pick_place/plugin.js"

    def default_rack_modules(self) -> list[RackModuleSpec]:
        return [
            RackModuleSpec(
                slot=1,
                model="CPU 1214C DC/DC/DC",
                role="cpu",
                label="CPU 1214C (主控 I/O)",
            ),
            RackModuleSpec(
                slot=2,
                model="SM 1221 DI8",
                role="di",
                label="SM 1221 DI8 (軸極限/夾爪)",
            ),
            RackModuleSpec(
                slot=3,
                model="SM 1231 AI4",
                role="ai",
                label="SM 1231 AI4 (X/Z 軸編碼器)",
            ),
        ]

    def default_st_code(self) -> str:
        return (self._example_dir / "gantry_pick_place.st").read_text(encoding="utf-8")

    def default_wiring_map(self) -> WiringMap:
        return WiringMap.from_json_file(self._example_dir / "wiring_map.json")

    def get_layout(self) -> dict[str, Any]:
        return {
            "x_speed_mm_s": round(self._x_speed_mm_s, 1),
            "z_speed_mm_s": round(self._z_speed_mm_s, 1),
            "auto_clear_pallet_s": round(self._auto_clear_pallet_s, 1),
        }

    def apply_layout(self, layout: dict[str, Any]) -> dict[str, Any]:
        if "x_speed_mm_s" in layout:
            self._x_speed_mm_s = max(400.0, min(1800.0, float(layout["x_speed_mm_s"])))
        if "z_speed_mm_s" in layout:
            self._z_speed_mm_s = max(300.0, min(1200.0, float(layout["z_speed_mm_s"])))
        if "auto_clear_pallet_s" in layout:
            self._auto_clear_pallet_s = max(1.0, min(15.0, float(layout["auto_clear_pallet_s"])))
        return self.get_layout()

    def reset(self) -> None:
        self._faults.clear_all()
        # Kinematics: X in [0..1710] mm (0 = Infeed ST-A, 1490..1710 = Pallet ST-B slots)
        # Y in [40..180] mm (110 = Infeed center, 40/180 = Pallet front/rear rows)
        # Z in [0..550] mm (0 = fully UP safe clearance, 550 = fully DOWN at table)
        self._x_pos_mm: float = 0.0
        self._y_pos_mm: float = 110.0
        self._z_pos_mm: float = 0.0
        self._grip_stroke: float = 0.0  # 0.0 open -> 1.0 closed

        self._part_at_infeed: bool = True
        self._part_held: bool = False
        self._pallet_slots: list[bool] = [False, False, False, False]
        self._refill_timer_s: float = 0.0
        self._pallet_full_timer_s: float = 0.0

        # Actuator commands from PLC
        self._cmd_move_pick: bool = False
        self._cmd_move_place: bool = False
        self._cmd_z_lower: bool = False
        self._cmd_grip_close: bool = False

        # Tower light
        self._tower_green: bool = False
        self._tower_yellow: bool = False
        self._tower_red: bool = False
        self._tower_buzzer: bool = False

        # Operator panel
        self._start_pb_pulse_s: float = 0.0
        self._stop_pb_pulse_s: float = 0.0
        self._reset_pb_pulse_s: float = 0.0
        self._estop_latched: bool = False

        # Metrics
        self._spawned: int = 1
        self._placed_total: int = 0
        self._dropped_count: int = 0

    def _next_pallet_slot_index(self) -> int:
        for i, occ in enumerate(self._pallet_slots):
            if not occ:
                return i
        return 0

    def _target_place_xy(self) -> tuple[float, float]:
        idx = self._next_pallet_slot_index()
        return _PALLET_TARGETS[idx]

    def apply_actuators(self, plant_cmds: dict[str, Any]) -> None:
        self._cmd_move_pick = bool(plant_cmds.get("actuator.move_to_pick", False))
        self._cmd_move_place = bool(plant_cmds.get("actuator.move_to_place", False))
        self._cmd_z_lower = bool(plant_cmds.get("actuator.z_lower", False))
        self._cmd_grip_close = bool(plant_cmds.get("actuator.grip_close", False))
        self._tower_green = bool(plant_cmds.get("tower.green", False))
        self._tower_yellow = bool(plant_cmds.get("tower.yellow", False))
        self._tower_red = bool(plant_cmds.get("tower.red", False))
        self._tower_buzzer = bool(plant_cmds.get("tower.buzzer", False))

    def read_plant_signals(self) -> dict[str, Any]:
        target_px, _ = self._target_place_xy()
        pallet_full = all(self._pallet_slots)
        return {
            "panel.start_pb": self._start_pb_pulse_s > 0.0,
            "panel.stop_pb_pressed": self._stop_pb_pulse_s > 0.0,
            "panel.reset_pb": self._reset_pb_pulse_s > 0.0,
            "panel.estop_latched": self._estop_latched,
            "fault.servo_overload": self._faults.is_active("servo_overload"),
            "sensor.part_at_infeed": self._part_at_infeed and not self._faults.is_active("infeed_empty"),
            "sensor.x_at_pick_ls": abs(self._x_pos_mm - 0.0) <= 12.0,
            "sensor.x_at_place_ls": abs(self._x_pos_mm - target_px) <= 12.0,
            "sensor.z_up_ls": self._z_pos_mm <= 10.0,
            "sensor.z_down_ls": self._z_pos_mm >= 540.0,
            "sensor.grip_closed_ls": self._grip_stroke >= 0.92,
            "sensor.part_held": self._part_held,
            "sensor.pallet_full": pallet_full,
            "sensor.x_pos_mm": round(self._x_pos_mm, 1),
            "sensor.z_pos_mm": round(self._z_pos_mm, 1),
        }

    def handle_operator_action(self, action: str, payload: dict[str, Any] | None = None) -> None:
        data = payload or {}
        pulse_s = float(data.get("duration_s", 0.16))
        if action == "start_pulse":
            self._start_pb_pulse_s = max(self._start_pb_pulse_s, pulse_s)
        elif action == "stop_pulse":
            self._stop_pb_pulse_s = max(self._stop_pb_pulse_s, pulse_s)
        elif action == "reset_pulse":
            self._reset_pb_pulse_s = max(self._reset_pb_pulse_s, pulse_s)
        elif action == "estop_toggle":
            self._estop_latched = not self._estop_latched
        elif action == "estop_set":
            self._estop_latched = bool(data.get("latched", False))
        elif action == "spawn_item":
            self._faults.set_fault("infeed_empty", False)
            if not self._part_at_infeed:
                self._part_at_infeed = True
                self._spawned += 1
        elif action == "clear_pallet":
            self._pallet_slots = [False, False, False, False]
            self._pallet_full_timer_s = 0.0
        elif action == "toggle_auto_feed":
            self._auto_feed = not self._auto_feed
        elif action == "clear_jams":
            self._faults.clear_all()
        else:
            raise ValueError(f"Unsupported gantry operator action: {action}")

    def set_fault(self, fault_id: str, active: bool) -> None:
        self._faults.set_fault(fault_id, active)
        if fault_id == "infeed_empty" and active:
            self._part_at_infeed = False
        if fault_id == "gripper_drop" and active and self._part_held:
            self._part_held = False
            self._dropped_count += 1

    def step(self, dt_s: float) -> None:
        # Decay momentary pushbutton pulses
        self._start_pb_pulse_s = max(0.0, self._start_pb_pulse_s - dt_s)
        self._stop_pb_pulse_s = max(0.0, self._stop_pb_pulse_s - dt_s)
        self._reset_pb_pulse_s = max(0.0, self._reset_pb_pulse_s - dt_s)

        servo_ok = (not self._estop_latched) and (not self._faults.is_active("servo_overload"))
        z_jammed = self._faults.is_active("z_axis_jam")
        target_px, target_py = self._target_place_xy()

        # 1. X & Y Axis Servo Motion (interlocked when Z is up)
        if servo_ok and self._z_pos_mm <= 35.0:
            if self._cmd_move_pick and not self._cmd_move_place:
                step_x = self._x_speed_mm_s * dt_s
                self._x_pos_mm = max(0.0, self._x_pos_mm - step_x)
                # Center Y-axis onto Station A infeed (110 mm)
                dy = 110.0 - self._y_pos_mm
                step_y = min(abs(dy), 320.0 * dt_s)
                self._y_pos_mm += step_y if dy >= 0 else -step_y
            elif self._cmd_move_place and not self._cmd_move_pick:
                dx = target_px - self._x_pos_mm
                step_x = min(abs(dx), self._x_speed_mm_s * dt_s)
                self._x_pos_mm += step_x if dx >= 0 else -step_x
                # Align Y-axis onto target 2x2 pallet row
                dy = target_py - self._y_pos_mm
                step_y = min(abs(dy), 320.0 * dt_s)
                self._y_pos_mm += step_y if dy >= 0 else -step_y

        # 2. Z Axis Vertical Mast Motion
        if servo_ok and not z_jammed:
            if self._cmd_z_lower:
                self._z_pos_mm = min(550.0, self._z_pos_mm + self._z_speed_mm_s * dt_s)
            else:
                self._z_pos_mm = max(0.0, self._z_pos_mm - self._z_speed_mm_s * dt_s)

        # 3. Pneumatic 2-Finger Parallel Gripper Stroke
        grip_speed = 3.8  # ~0.26s full stroke
        if self._cmd_grip_close and not self._estop_latched:
            self._grip_stroke = min(1.0, self._grip_stroke + grip_speed * dt_s)
        else:
            self._grip_stroke = max(0.0, self._grip_stroke - grip_speed * dt_s)

        # 4. Physical Part Pickup / Drop / Pallet Placement Coupling
        if self._faults.is_active("gripper_drop") and self._part_held:
            self._part_held = False
            self._dropped_count += 1

        at_pick = abs(self._x_pos_mm - 0.0) <= 22.0 and self._z_pos_mm >= 525.0
        at_place = abs(self._x_pos_mm - target_px) <= 22.0 and self._z_pos_mm >= 525.0

        # Pick from Station A
        if at_pick and self._grip_stroke >= 0.85 and self._part_at_infeed and not self._part_held:
            if not self._faults.is_active("gripper_drop"):
                self._part_at_infeed = False
                self._part_held = True

        # Release onto Station B 2x2 Pallet
        if self._part_held and self._grip_stroke <= 0.25:
            self._part_held = False
            if at_place:
                slot_idx = self._next_pallet_slot_index()
                if not self._pallet_slots[slot_idx]:
                    self._pallet_slots[slot_idx] = True
                    self._placed_total += 1
            else:
                self._dropped_count += 1

        # 5. Auto-refill Infeed Station A after part picked
        if self._auto_feed and not self._part_at_infeed and not self._faults.is_active("infeed_empty"):
            # Refill once gripper leaves Station A
            if self._x_pos_mm > 220.0 or self._z_pos_mm < 150.0:
                self._refill_timer_s += dt_s
                if self._refill_timer_s >= 1.1:
                    self._refill_timer_s = 0.0
                    self._part_at_infeed = True
                    self._spawned += 1
        else:
            self._refill_timer_s = 0.0

        # 6. Auto-exchange full 2x2 pallet (AGV pallet swap simulation)
        if all(self._pallet_slots) and self._x_pos_mm < 500.0:
            self._pallet_full_timer_s += dt_s
            if self._pallet_full_timer_s >= self._auto_clear_pallet_s:
                self._pallet_full_timer_s = 0.0
                self._pallet_slots = [False, False, False, False]
        else:
            self._pallet_full_timer_s = 0.0

    def build_world_state(self) -> WorldState:
        pallet_count = sum(1 for s in self._pallet_slots if s)
        return WorldState(
            bounds=WorldBounds(min=(-0.4, -0.9, 0.0), max=(4.3, 1.3, 2.4)),
            conveyors=[],
            chutes=[],
            sensors=[],
            actuators=[],
            items=[],
            tanks=[],
            tower_light=TowerLightState(
                position=(-0.28, -0.72, 1.78),
                red=self._tower_red,
                yellow=self._tower_yellow,
                green=self._tower_green,
                buzzer=self._tower_buzzer,
            ),
            custom={
                "kind": "gantry_pick_place",
                "x_pos_mm": round(self._x_pos_mm, 1),
                "y_pos_mm": round(self._y_pos_mm, 1),
                "z_pos_mm": round(self._z_pos_mm, 1),
                "grip_stroke": round(self._grip_stroke, 3),
                "grip_closed": self._grip_stroke >= 0.85,
                "part_at_infeed": self._part_at_infeed and not self._faults.is_active("infeed_empty"),
                "part_held": self._part_held,
                "pallet_slots": list(self._pallet_slots),
                "pallet_count": pallet_count,
                "pallet_full": pallet_count >= 4,
                "x_at_pick": abs(self._x_pos_mm - 0.0) <= 12.0,
                "x_at_place": abs(self._x_pos_mm - self._target_place_xy()[0]) <= 12.0,
                "z_up": self._z_pos_mm <= 10.0,
                "z_down": self._z_pos_mm >= 540.0,
                "z_jammed": self._faults.is_active("z_axis_jam"),
                "servo_overload": self._faults.is_active("servo_overload"),
                "gripper_drop": self._faults.is_active("gripper_drop"),
                "cmd_move_pick": self._cmd_move_pick,
                "cmd_move_place": self._cmd_move_place,
                "cmd_z_lower": self._cmd_z_lower,
                "cmd_grip_close": self._cmd_grip_close,
            },
        )

    def build_panel_state(self) -> OperatorPanelState:
        return OperatorPanelState(
            start_pb=self._start_pb_pulse_s > 0.0,
            stop_pb_pressed=self._stop_pb_pulse_s > 0.0,
            reset_pb=self._reset_pb_pulse_s > 0.0,
            estop_latched=self._estop_latched,
            auto_feed=self._auto_feed,
            feed_interval_s=1.1,
            metal_ratio=1.0,
        )

    def build_fault_statuses(self) -> list[FaultStatus]:
        return self._faults.statuses()

    def build_metrics(self) -> SortingMetrics:
        return SortingMetrics(
            spawned=self._spawned,
            sorted_metal_ok=self._placed_total,
            sorted_pass_ok=sum(1 for s in self._pallet_slots if s),
            missorted=self._dropped_count,
            active_items=(1 if self._part_at_infeed else 0) + (1 if self._part_held else 0),
        )

    def describe_plc_telemetry(self, snapshot: dict[str, Any]) -> tuple[str, int, str]:
        raw_state = int(snapshot.get("state", 0) or 0)
        alarm_code = int(snapshot.get("AlarmCode", 0) or 0)
        state_label = GANTRY_STATE_LABEL.get(raw_state, f"STATE_{raw_state}")
        alarm_text = GANTRY_ALARM_TEXT.get(alarm_code, f"警報 #{alarm_code}")
        return state_label, alarm_code, alarm_text
