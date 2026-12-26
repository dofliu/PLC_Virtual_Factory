from __future__ import annotations

import math
from typing import Any

from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    """CIP 原位清洗撬裝工作站物理模型。

    類比訊號說明：program.st 與 wiring_map 將 AI_ConductivityMS / AI_SupplyTempC
    宣告為 REAL，且直接以工程值比較 (0..100)，因此這裡輸出工程值，
    而非 0..27648 原始整數 (否則 PLC 會判定訊號超範圍)。
    """

    AMBIENT_TEMP = 22.0
    WATER_TEMP = 25.0
    ACID_TEMP = 35.0
    CAUSTIC_STANDBY_TEMP = 65.0

    WATER_COND = 0.5
    CAUSTIC_COND = 65.0
    ACID_COND = 40.0

    # PLC 吹掃時間為 8 s，物理完成門檻需低於該值
    PURGE_DONE_S = 7.5
    # 超過此閒置時間後再開清水閥，視為新批次 (階段切換僅 2 s)
    NEW_BATCH_IDLE_S = 3.0

    OUTPUT_SIGNALS = (
        "actuator.water_valve",
        "actuator.caustic_valve",
        "actuator.acid_valve",
        "actuator.drain_valve",
        "actuator.air_purge_valve",
        "actuator.supply_pump",
        "actuator.return_pump",
        "actuator.heat_valve",
    )

    def reset_plant(self) -> None:
        self.cmd: dict[str, bool] = {name: False for name in self.OUTPUT_SIGNALS}

        # 氣動閥開度 0..1
        self.valve_pos: dict[str, float] = {
            "water": 0.0,
            "caustic": 0.0,
            "acid": 0.0,
            "drain": 0.0,
            "air": 0.0,
            "heat": 0.0,
        }

        # 泵與流量
        self.supply_speed = 0.0
        self.return_speed = 0.0
        self.supply_angle = 0.0
        self.return_angle = 0.0
        self.spray_angle = 0.0
        self.flow = 0.0
        self.flow_run_s = 0.0

        # 製程量
        self.conductivity = self.WATER_COND
        self.supply_temp = self.WATER_TEMP
        self.caustic_temp = self.CAUSTIC_STANDBY_TEMP

        # 液位 (%)
        self.water_level = 85.0
        self.caustic_level = 80.0
        self.acid_level = 80.0
        self.reactor_level = 0.0
        self.line_liquid = 0.0
        self.soil_pct = 100.0

        # 批次追蹤
        self.cycle_active = False
        self.purge_s = 0.0
        self.idle_s = 100.0
        self.media = "none"

        self._completed_count = 0

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        for name in self.OUTPUT_SIGNALS:
            if name in plant_cmds:
                self.cmd[name] = bool(plant_cmds[name])

    @staticmethod
    def _clamp(value: float, low: float, high: float) -> float:
        return max(low, min(high, value))

    @staticmethod
    def _lag(value: float, target: float, dt_s: float, tau_s: float) -> float:
        return value + (target - value) * (1.0 - math.exp(-dt_s / tau_s))

    @staticmethod
    def _move(value: float, target: float, max_step: float) -> float:
        if value < target:
            return min(target, value + max_step)
        return max(target, value - max_step)

    def step_plant(self, dt_s: float) -> None:
        if dt_s <= 0.0:
            return

        powered = not self.estop_latched
        cmd = {name: powered and on for name, on in self.cmd.items()}
        low_level = self.is_fault("fault_tank_low_level")

        # 氣動閥行程 (約 0.3 s)，失電時彈簧復歸關閉
        for key in self.valve_pos:
            target = 1.0 if cmd[f"actuator.{key if key != 'air' else 'air_purge'}_valve"] else 0.0
            self.valve_pos[key] = self._move(self.valve_pos[key], target, dt_s / 0.3)

        # 離心泵加減速
        self.supply_speed = self._move(
            self.supply_speed, 1.0 if cmd["actuator.supply_pump"] else 0.0, dt_s / 0.4
        )
        self.return_speed = self._move(
            self.return_speed, 1.0 if cmd["actuator.return_pump"] else 0.0, dt_s / 0.4
        )
        self.supply_angle = (self.supply_angle + 900.0 * self.supply_speed * dt_s) % 360.0
        self.return_angle = (self.return_angle + 900.0 * self.return_speed * dt_s) % 360.0

        # 目前介質
        liquid = "none"
        for key in ("water", "caustic", "acid"):
            if self.valve_pos[key] > 0.5:
                liquid = key
                break
        if liquid != "none":
            self.media = liquid
        elif self.valve_pos["air"] > 0.5:
            self.media = "air"
        else:
            self.media = "none"

        # 供液流量
        flow_target = self.supply_speed if liquid != "none" and not low_level else 0.0
        if flow_target > 0.5:
            self.flow_run_s += dt_s
        else:
            self.flow_run_s = 0.0

        if self.is_fault("fault_no_flow"):
            flow_target = 0.0
            self.flow = 0.0
        elif self.is_fault("fault_flow_loss") and self.flow_run_s > 1.5:
            # 先建立流量再中斷，對應警報碼 7
            flow_target = 0.0
        self.flow = self._clamp(self._lag(self.flow, flow_target, dt_s, 0.25), 0.0, 1.0)
        flowing = self.flow > 0.4

        self.spray_angle = (self.spray_angle + 360.0 * self.flow * dt_s) % 360.0

        self._step_temperature(dt_s, liquid, flowing)
        self._step_conductivity(dt_s, liquid, flowing)
        self._step_levels(dt_s, liquid, low_level)
        self._step_batch(dt_s, liquid, flowing, powered)

    def _step_temperature(self, dt_s: float, liquid: str, flowing: bool) -> None:
        # 鹼液槽：蒸氣加熱，或緩慢回到保溫溫度
        if self.valve_pos["heat"] > 0.5:
            self.caustic_temp += 1.5 * dt_s
        elif self.caustic_temp > self.CAUSTIC_STANDBY_TEMP:
            self.caustic_temp -= 0.15 * dt_s
        else:
            self.caustic_temp = self._lag(
                self.caustic_temp, self.CAUSTIC_STANDBY_TEMP, dt_s, 30.0
            )
        self.caustic_temp = self._clamp(self.caustic_temp, self.AMBIENT_TEMP, 82.0)

        # 供液管溫度
        if self.is_fault("fault_over_temp"):
            self.supply_temp = self._lag(self.supply_temp, 95.0, dt_s, 0.3)
        elif flowing:
            source = {
                "water": self.WATER_TEMP,
                "caustic": self.caustic_temp,
                "acid": self.ACID_TEMP,
            }.get(liquid, self.AMBIENT_TEMP)
            self.supply_temp = self._lag(self.supply_temp, source, dt_s, 1.0)
        else:
            self.supply_temp = self._lag(self.supply_temp, self.AMBIENT_TEMP, dt_s, 40.0)
        self.supply_temp = self._clamp(self.supply_temp, 0.0, 100.0)

    def _step_conductivity(self, dt_s: float, liquid: str, flowing: bool) -> None:
        if flowing and liquid == "water":
            self.conductivity = self._lag(self.conductivity, self.WATER_COND, dt_s, 1.5)
        elif flowing and liquid == "caustic":
            self.conductivity = self._lag(self.conductivity, self.CAUSTIC_COND, dt_s, 1.6)
        elif flowing and liquid == "acid":
            self.conductivity = self._lag(self.conductivity, self.ACID_COND, dt_s, 1.4)
        elif self.valve_pos["air"] > 0.5:
            self.conductivity = self._lag(self.conductivity, 0.2, dt_s, 2.0)
        self.conductivity = self._clamp(self.conductivity, 0.0, 100.0)

    def _step_levels(self, dt_s: float, liquid: str, low_level: bool) -> None:
        inflow = 16.0 * self.flow
        outflow_coeff = 0.6 * self.return_speed + 0.25 * self.valve_pos["drain"]
        if self.valve_pos["air"] > 0.5:
            outflow_coeff += 0.5
        self.reactor_level = self._clamp(
            self.reactor_level + (inflow - outflow_coeff * self.reactor_level) * dt_s,
            0.0,
            100.0,
        )

        # 管路殘液：供液時充滿，空氣吹掃時排空
        if self.flow > 0.4:
            self.line_liquid = self._lag(self.line_liquid, 100.0, dt_s, 0.6)
        elif self.valve_pos["air"] > 0.5:
            self.line_liquid = self._lag(self.line_liquid, 0.0, dt_s, 1.8)

        # 儲槽液位：清水自動補水，酸鹼液回收回槽
        used = 1.2 * self.flow * dt_s
        if liquid == "water":
            self.water_level -= used
        elif liquid == "caustic":
            self.caustic_level -= 0.3 * used
        elif liquid == "acid":
            self.acid_level -= 0.3 * used
        self.water_level = self._clamp(
            self._lag(self.water_level, 85.0, dt_s, 25.0), 30.0, 95.0
        )
        self.caustic_level = self._clamp(
            self._lag(self.caustic_level, 80.0, dt_s, 40.0), 30.0, 95.0
        )
        self.acid_level = self._clamp(
            self._lag(self.acid_level, 80.0, dt_s, 40.0), 30.0, 95.0
        )

    def _step_batch(self, dt_s: float, liquid: str, flowing: bool, powered: bool) -> None:
        air_open = self.valve_pos["air"] > 0.5

        if liquid == "water" and (not self.cycle_active or self.idle_s > self.NEW_BATCH_IDLE_S):
            self.cycle_active = True
            self.soil_pct = 100.0
            self.purge_s = 0.0

        if liquid == "none" and not air_open:
            self.idle_s += dt_s
        else:
            self.idle_s = 0.0

        # 污垢去除
        if flowing:
            rate = {"water": 1.2, "caustic": 2.8, "acid": 1.6}.get(liquid, 0.0)
            self.soil_pct = self._clamp(self.soil_pct - rate * self.flow * dt_s, 0.0, 100.0)

        # 吹掃閥開滿足夠時間後關閉，代表一批完成
        if air_open:
            self.purge_s += dt_s
        elif self.purge_s > 0.0:
            if powered and self.cycle_active and self.purge_s >= self.PURGE_DONE_S:
                self._completed_count += 1
                self.cycle_active = False
            self.purge_s = 0.0

    def read_plant_sensors(self) -> dict[str, Any]:
        conductivity = self.conductivity
        supply_temp = self.supply_temp
        if self.is_fault("fault_cond_signal"):
            conductivity = 120.0
        if self.is_fault("fault_temp_signal"):
            supply_temp = 120.0

        return {
            "sensor.tank_level_ok": not self.is_fault("fault_tank_low_level"),
            "sensor.supply_flow_ok": self.flow > 0.4,
            "sensor.conductivity_ms": round(conductivity, 2),
            "sensor.supply_temp_c": round(supply_temp, 2),
        }

    def export_custom_state(self) -> dict[str, Any]:
        sensors = self.read_plant_sensors()
        low_level = self.is_fault("fault_tank_low_level")

        return {
            "conductivity_ms": sensors["sensor.conductivity_ms"],
            "supply_temp_c": sensors["sensor.supply_temp_c"],
            "tank_level_ok": sensors["sensor.tank_level_ok"],
            "supply_flow_ok": sensors["sensor.supply_flow_ok"],
            "caustic_tank_temp_c": round(self.caustic_temp, 2),
            "flow_pct": round(self.flow * 100.0, 2),
            "active_media": self.media,
            "water_level_pct": round(8.0 if low_level else self.water_level, 2),
            "caustic_level_pct": round(8.0 if low_level else self.caustic_level, 2),
            "acid_level_pct": round(8.0 if low_level else self.acid_level, 2),
            "reactor_level_pct": round(self.reactor_level, 2),
            "line_liquid_pct": round(self.line_liquid, 2),
            "soil_pct": round(self.soil_pct, 2),
            "cleanliness_pct": round(100.0 - self.soil_pct, 2),
            "water_valve_pos": round(self.valve_pos["water"], 2),
            "caustic_valve_pos": round(self.valve_pos["caustic"], 2),
            "acid_valve_pos": round(self.valve_pos["acid"], 2),
            "drain_valve_pos": round(self.valve_pos["drain"], 2),
            "air_purge_valve_pos": round(self.valve_pos["air"], 2),
            "heat_valve_pos": round(self.valve_pos["heat"], 2),
            "supply_pump_on": self.supply_speed > 0.05,
            "return_pump_on": self.return_speed > 0.05,
            "supply_pump_speed": round(self.supply_speed, 2),
            "return_pump_speed": round(self.return_speed, 2),
            "supply_pump_angle": round(self.supply_angle, 2),
            "return_pump_angle": round(self.return_angle, 2),
            "spray_ball_angle": round(self.spray_angle, 2),
            "purge_time_s": round(self.purge_s, 2),
            "cycle_active": self.cycle_active,
            "completed_count": int(self._completed_count),
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        # manifest.quick_actions 目前為空；保留補液動作供 HUD 擴充使用
        if action == "refill_tanks":
            self.water_level = 85.0
            self.caustic_level = 80.0
            self.acid_level = 80.0