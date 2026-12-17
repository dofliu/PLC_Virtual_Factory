"""Physics model for Scene #2: Industrial Tank Level Control (Multi-Module S7-1200 + Analog I/O)."""

from __future__ import annotations

import math
from typing import Any

from ...config import EXAMPLES_DIR
from ...engine.base_scene import BaseScene
from ...engine.fault_manager import FaultDefinition, FaultManager
from ...schema.scene_state import (
    FaultStatus,
    OperatorPanelState,
    RackModuleSpec,
    SensorState,
    SortingMetrics,
    TankState,
    TowerLightState,
    WorldBounds,
    WorldState,
)
from ...wiring.mapper import WiringMap

TANK_ALARM_TEXT = {
    0: "正常",
    1: "急停觸發 (E-Stop)",
    2: "進水幫浦馬達過載 (Overload)",
    3: "補水超時 / 幫浦空轉阻塞 (>12s)",
    4: "排水超時 / 管路堵塞 (>12s)",
    5: "高高液位溢流保護 (>=96%)",
}

TANK_STATE_LABEL = {
    0: "IDLE (待機)",
    10: "FILLING (自動補水中)",
    20: "MIXING (攪拌製程中)",
    30: "DRAINING (比例排水中)",
    90: "ALARM (異常警報)",
}


class TankLevelScene(BaseScene):
    scene_id = "tank_level"
    scene_name = "工業製程液位槽 (Tank Level + SM AI/AQ)"

    def __init__(self) -> None:
        self._example_dir = EXAMPLES_DIR / "tank_level"
        self._faults = FaultManager(
            [
                FaultDefinition(
                    id="pump_cavitation",
                    label="進水幫浦空轉 / 管路堵塞",
                    description="幫浦馬達運轉但進水流量降為 0，觸發 12s 補水超時警報 (ALM-03)",
                    category="mechanical",
                ),
                FaultDefinition(
                    id="drain_stuck_open",
                    label="排水閥卡開漏水",
                    description="底部排水閥機械卡開 100%，導致槽內液位持續洩漏下降",
                    category="mechanical",
                ),
                FaultDefinition(
                    id="motor_overload",
                    label="幫浦馬達過載跳脫",
                    description="熱動過載電驛跳脫 (I_MotorOlOk = FALSE) 並切斷幫浦電源",
                    category="electrical",
                ),
                FaultDefinition(
                    id="level_sensor_stuck",
                    label="類比液位計 LT-01 數值卡死",
                    description="SM 1231 AI4 讀取的液位數值凍結於當前值不再變化",
                    category="sensor",
                ),
            ]
        )
        # Mode B parametric layout
        self._high_setpoint_pct: float = 80.0
        self._low_setpoint_pct: float = 25.0
        self._inlet_rate_pct_s: float = 12.0
        self._drain_rate_pct_s: float = 14.0
        self.reset()

    def default_rack_modules(self) -> list[RackModuleSpec]:
        return [
            RackModuleSpec(slot=1, model="CPU 1214C DC/DC/DC", role="cpu", label="CPU 1214C (14DI / 10DQ)"),
            RackModuleSpec(slot=2, model="SM 1231 AI4", role="ai", label="SM 1231 AI4 (類比液位)"),
            RackModuleSpec(slot=3, model="SM 1232 AQ2", role="aq", label="SM 1232 AQ2 (比例閥)"),
        ]

    def default_st_code(self) -> str:
        return (self._example_dir / "tank_level.st").read_text(encoding="utf-8")

    def default_wiring_map(self) -> WiringMap:
        return WiringMap.from_json_file(self._example_dir / "wiring_map.json")

    def get_layout(self) -> dict[str, Any]:
        return {
            "high_setpoint_pct": round(self._high_setpoint_pct, 1),
            "low_setpoint_pct": round(self._low_setpoint_pct, 1),
            "inlet_rate_pct_s": round(self._inlet_rate_pct_s, 1),
            "drain_rate_pct_s": round(self._drain_rate_pct_s, 1),
        }

    def apply_layout(self, layout: dict[str, Any]) -> dict[str, Any]:
        if "high_setpoint_pct" in layout:
            self._high_setpoint_pct = max(55.0, min(95.0, float(layout["high_setpoint_pct"])))
        if "low_setpoint_pct" in layout:
            self._low_setpoint_pct = max(10.0, min(self._high_setpoint_pct - 15.0, float(layout["low_setpoint_pct"])))
        if "inlet_rate_pct_s" in layout:
            self._inlet_rate_pct_s = max(4.0, min(28.0, float(layout["inlet_rate_pct_s"])))
        if "drain_rate_pct_s" in layout:
            self._drain_rate_pct_s = max(4.0, min(28.0, float(layout["drain_rate_pct_s"])))
        return self.get_layout()

    def reset(self) -> None:
        self._faults.clear_all()
        self._level_pct: float = 34.0
        self._frozen_level_pct: float = 34.0
        self._temp_c: float = 26.5

        self._inlet_cmd: bool = False
        self._mixer_cmd: bool = False
        self._drain_cmd: bool = False
        self._drain_pct_cmd: float = 0.0
        self._actual_drain_pct: float = 0.0
        self._mixer_angle: float = 0.0

        self._tower_green: bool = False
        self._tower_yellow: bool = False
        self._tower_red: bool = False
        self._tower_buzzer: bool = False

        self._start_pb_pulse_s: float = 0.0
        self._stop_pb_pulse_s: float = 0.0
        self._reset_pb_pulse_s: float = 0.0
        self._estop_latched: bool = False
        self._batches_completed: int = 0
        self._was_draining: bool = False

    def apply_actuators(self, plant_cmds: dict[str, Any]) -> None:
        self._inlet_cmd = bool(plant_cmds.get("actuator.inlet_pump_cmd", False))
        self._mixer_cmd = bool(plant_cmds.get("actuator.mixer_cmd", False))
        self._drain_cmd = bool(plant_cmds.get("actuator.drain_valve_cmd", False))
        raw_pct = plant_cmds.get("actuator.drain_valve_pct", 0.0)
        self._drain_pct_cmd = max(0.0, min(100.0, float(raw_pct or 0.0)))
        self._tower_green = bool(plant_cmds.get("tower.green", False))
        self._tower_yellow = bool(plant_cmds.get("tower.yellow", False))
        self._tower_red = bool(plant_cmds.get("tower.red", False))
        self._tower_buzzer = bool(plant_cmds.get("tower.buzzer", False))

    def read_plant_signals(self) -> dict[str, Any]:
        sensed_level = (
            self._frozen_level_pct
            if self._faults.is_active("level_sensor_stuck")
            else self._level_pct
        )
        return {
            "panel.start_pb": self._start_pb_pulse_s > 0.0,
            "panel.stop_pb_pressed": self._stop_pb_pulse_s > 0.0,
            "panel.reset_pb": self._reset_pb_pulse_s > 0.0,
            "panel.estop_latched": self._estop_latched,
            "fault.motor_overload": self._faults.is_active("motor_overload"),
            "sensor.high_float": sensed_level >= self._high_setpoint_pct,
            "sensor.low_float": sensed_level <= self._low_setpoint_pct,
            "sensor.level_pct": round(sensed_level, 2),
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
            # Reuse the two quick-action buttons on OP-01 as manual +15% fill / -15% drain
            kind = data.get("kind")
            if kind == "metal":
                self._level_pct = min(98.0, self._level_pct + 15.0)
            else:
                self._level_pct = max(2.0, self._level_pct - 15.0)
        elif action in ("set_auto_feed", "set_feed_interval", "set_metal_ratio", "toggle_item_jam"):
            pass
        elif action == "clear_all_faults":
            self._faults.clear_all()
        else:
            raise ValueError(f"Unknown operator action: {action}")

    def set_fault(self, fault_id: str, active: bool) -> None:
        if fault_id == "level_sensor_stuck" and active:
            self._frozen_level_pct = self._level_pct
        self._faults.set_fault(fault_id, active)

    def step(self, dt_s: float) -> None:
        if self._start_pb_pulse_s > 0.0:
            self._start_pb_pulse_s = max(0.0, self._start_pb_pulse_s - dt_s)
        if self._stop_pb_pulse_s > 0.0:
            self._stop_pb_pulse_s = max(0.0, self._stop_pb_pulse_s - dt_s)
        if self._reset_pb_pulse_s > 0.0:
            self._reset_pb_pulse_s = max(0.0, self._reset_pb_pulse_s - dt_s)

        pump_running = (
            self._inlet_cmd
            and not self._estop_latched
            and not self._faults.is_active("motor_overload")
        )
        inflow = 0.0
        if pump_running and not self._faults.is_active("pump_cavitation"):
            inflow = self._inlet_rate_pct_s

        # Proportional valve opening smoothly tracks AQ command (or stuck open 100% on fault)
        if self._faults.is_active("drain_stuck_open"):
            target_open = 100.0
        elif self._drain_cmd and not self._estop_latched:
            target_open = self._drain_pct_cmd if self._drain_pct_cmd > 1.0 else 85.0
        else:
            target_open = 0.0
        self._actual_drain_pct += (target_open - self._actual_drain_pct) * min(1.0, dt_s * 6.0)
        outflow = (self._actual_drain_pct / 100.0) * self._drain_rate_pct_s * (0.5 + 0.5 * (self._level_pct / 100.0))

        self._level_pct = max(0.0, min(100.0, self._level_pct + (inflow - outflow) * dt_s))

        if self._mixer_cmd and not self._estop_latched:
            self._mixer_angle = (self._mixer_angle + dt_s * 6.5) % (math.pi * 2)
            self._temp_c = min(42.0, self._temp_c + 0.8 * dt_s)
        else:
            self._temp_c = max(25.0, self._temp_c - 0.25 * dt_s)

        # Ground-truth batch completion counter
        if self._was_draining and not self._drain_cmd and self._level_pct <= self._low_setpoint_pct + 2.0:
            self._batches_completed += 1
        self._was_draining = self._drain_cmd

    def build_world_state(self) -> WorldState:
        sensed = self._frozen_level_pct if self._faults.is_active("level_sensor_stuck") else self._level_pct
        return WorldState(
            bounds=WorldBounds(min=(-0.8, -1.35, 0.0), max=(4.5, 1.35, 2.2)),
            tanks=[
                TankState(
                    id="main_tank",
                    label="製程反應液位槽 TK-01",
                    position=(2.15, 0.10, 0.0),
                    radius_m=0.62,
                    height_m=1.55,
                    level_pct=round(self._level_pct, 2),
                    high_setpoint_pct=self._high_setpoint_pct,
                    low_setpoint_pct=self._low_setpoint_pct,
                    high_float=sensed >= self._high_setpoint_pct,
                    low_float=sensed <= self._low_setpoint_pct,
                    inlet_active=self._inlet_cmd and not self._estop_latched and not self._faults.is_active("motor_overload"),
                    drain_active=self._actual_drain_pct > 5.0,
                    drain_opening_pct=round(self._actual_drain_pct, 1),
                    mixer_active=self._mixer_cmd and not self._estop_latched,
                    mixer_angle_rad=round(self._mixer_angle, 3),
                    temp_c=round(self._temp_c, 1),
                    pump_overloaded=self._faults.is_active("motor_overload"),
                    cavitation=self._faults.is_active("pump_cavitation"),
                )
            ],
            sensors=[
                SensorState(
                    id="high_float",
                    label="高液位浮球 LS-H",
                    kind="limit_switch",
                    position=(2.78, 0.10, 1.55),
                    active=sensed >= self._high_setpoint_pct,
                    plc_tag="I_HighFloat",
                ),
                SensorState(
                    id="low_float",
                    label="低液位浮球 LS-L",
                    kind="limit_switch",
                    position=(2.78, 0.10, 0.65),
                    active=sensed <= self._low_setpoint_pct,
                    plc_tag="I_LowFloat",
                ),
                SensorState(
                    id="level_tx",
                    label="超音波液位計 LT-01 (AI)",
                    kind="capacitive",
                    position=(2.15, 0.10, 1.98),
                    active=True,
                    plc_tag="I_LevelPct",
                    fault="frozen" if self._faults.is_active("level_sensor_stuck") else None,
                ),
            ],
            tower_light=TowerLightState(
                position=(-0.28, -0.72, 1.48),
                red=self._tower_red,
                yellow=self._tower_yellow,
                green=self._tower_green,
                buzzer=self._tower_buzzer,
            ),
        )

    def build_panel_state(self) -> OperatorPanelState:
        return OperatorPanelState(
            start_pb=self._start_pb_pulse_s > 0.0,
            stop_pb_pressed=self._stop_pb_pulse_s > 0.0,
            reset_pb=self._reset_pb_pulse_s > 0.0,
            estop_latched=self._estop_latched,
            auto_feed=False,
            feed_interval_s=2.8,
            metal_ratio=0.5,
        )

    def build_fault_statuses(self) -> list[FaultStatus]:
        return self._faults.statuses()

    def build_metrics(self) -> SortingMetrics:
        return SortingMetrics(
            spawned=int(round(self._level_pct)),
            sorted_metal_ok=self._batches_completed,
            sorted_pass_ok=int(round(self._actual_drain_pct)),
            missorted=0,
            active_items=0,
        )

    def describe_plc_telemetry(self, snapshot: dict[str, Any]) -> tuple[str, int, str]:
        lower = {k.lower(): v for k, v in snapshot.items()}
        state_val = int(lower.get("state", 0) or 0)
        alarm_code = int(lower.get("alarmcode", 0) or 0)
        return (
            TANK_STATE_LABEL.get(state_val, f"STATE({state_val})"),
            alarm_code,
            TANK_ALARM_TEXT.get(alarm_code, f"自訂警報 ({alarm_code})"),
        )
