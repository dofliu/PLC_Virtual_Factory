from __future__ import annotations

import math
from typing import Any

from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    """龍門往復式全自動洗車烘乾線物理模型。

    龍門位置正規化：0.0 = 原點、1.0 = 後端。
    水壓與液位依 wiring_map / program.st 宣告為 REAL，直接輸出工程值。

    時序：單趟 0.75 s、緩速回程 0.95 s，均低於 PLC 的 1.5 s 行程逾時。
    PLC 另有三次 1.5 s 換向停頓，啟動到放行約 7.8 s。
    依 program.st，每台車都需要重新按一次啟動。
    """

    TRAVEL_TIME_S = 0.75
    SLOW_TRAVEL_TIME_S = 0.95
    MAINT_DELAY_S = 4.0          # 必須大於換向停頓 1.5 s
    MAINT_TRAVEL_TIME_S = 2.0
    VEHICLE_MOVE_TIME_S = 1.0

    HOME_THRESHOLD = 0.02
    REAR_THRESHOLD = 0.98

    PRESSURE_IDLE_BAR = 4.2      # 供水側靜壓，須高於 2.8 bar
    PRESSURE_PUMP_BAR = 6.5
    PRESSURE_FAULT_BAR = 1.4
    DETERGENT_FAULT_PCT = 12.0

    def reset_plant(self) -> None:
        # 龍門
        self.gantry_pos = 0.0
        self.gantry_dir = 0
        self.maint_timer = 0.0
        self.maint_return = False

        # 致動器指令
        self.cmd_fwd = False
        self.cmd_rev = False
        self.cmd_slow = False
        self.cmd_pump = False
        self.cmd_foam = False
        self.cmd_rinse = False
        self.cmd_wax = False
        self.cmd_brush_left = False
        self.cmd_brush_right = False
        self.cmd_brush_top = False
        self.cmd_fan = False
        self.cmd_release = False

        # 供水與洗劑
        self.water_pressure = self.PRESSURE_IDLE_BAR
        self.detergent_level = 85.0

        # 車輛：初始已停妥定位，按 START 即可開始
        self.vehicle_state = "parked"    # entering / parked / leaving / absent
        self.vehicle_offset = 0.0        # -1 入口側、0 定位、+1 出口側
        self.feed_pending = False
        self._new_vehicle_surface()

        # 旋轉角度 (度)
        self.brush_angle = 0.0
        self.fan_angle = 0.0
        self.pump_angle = 0.0

        self._completed_count = 0

    def _new_vehicle_surface(self) -> None:
        self.dirt_level = 1.0
        self.foam_coverage = 0.0
        self.wetness = 0.0
        self.wax_coverage = 0.0
        self.vehicle_washed = False

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        def on(name: str) -> bool:
            return bool(plant_cmds.get(name, False))

        self.cmd_fwd = on("actuator.gantry_fwd")
        self.cmd_rev = on("actuator.gantry_rev")
        self.cmd_slow = on("actuator.gantry_slow")
        self.cmd_pump = on("actuator.pump_high_pressure")
        self.cmd_foam = on("actuator.valve_foam")
        self.cmd_rinse = on("actuator.valve_rinse")
        self.cmd_wax = on("actuator.valve_wax")
        self.cmd_brush_left = on("actuator.brush_left")
        self.cmd_brush_right = on("actuator.brush_right")
        self.cmd_brush_top = on("actuator.brush_top")
        self.cmd_fan = on("actuator.fan_dryer")
        self.cmd_release = on("actuator.release_lamp")

    def _power_cut(self) -> bool:
        return bool(self.estop_latched) or self.is_fault("fault_estop")

    def _water_fault(self) -> bool:
        return (self.is_fault("fault_pressure_buildup")
                or self.is_fault("fault_low_water_pressure"))

    def step_plant(self, dt_s: float) -> None:
        dt = max(0.0, min(float(dt_s), 0.1))
        powered = not self._power_cut()

        self._step_water(dt, powered)
        self._step_vehicle(dt)
        self._step_gantry(dt, powered)

        if powered:
            self._step_surface(dt)
            self._step_rotation(dt)

    def _step_water(self, dt: float, powered: bool) -> None:
        if self._water_fault():
            self.water_pressure = self.PRESSURE_FAULT_BAR
            return

        pumping = powered and self.cmd_pump
        target = self.PRESSURE_PUMP_BAR if pumping else self.PRESSURE_IDLE_BAR
        # 供水恢復時先回到靜壓，再做一階響應
        if self.water_pressure < self.PRESSURE_IDLE_BAR:
            self.water_pressure = self.PRESSURE_IDLE_BAR
        alpha = 1.0 - math.exp(-dt / 0.15)
        self.water_pressure += (target - self.water_pressure) * alpha

        if powered and self.cmd_foam:
            self.detergent_level = max(0.0, self.detergent_level - 0.8 * dt)

    def _step_vehicle(self, dt: float) -> None:
        step = dt / self.VEHICLE_MOVE_TIME_S

        if self.vehicle_state == "entering":
            self.vehicle_offset = min(0.0, self.vehicle_offset + step)
            if self.vehicle_offset >= -0.001:
                self.vehicle_offset = 0.0
                self.vehicle_state = "parked"
        elif self.vehicle_state == "leaving":
            self.vehicle_offset = min(1.0, self.vehicle_offset + step)
            if self.vehicle_offset >= 0.999:
                self.vehicle_state = "absent"

        if self.vehicle_state == "absent" and self.feed_pending:
            self._start_entry()

    def _start_entry(self) -> None:
        self.feed_pending = False
        self.vehicle_state = "entering"
        self.vehicle_offset = -1.0
        self._new_vehicle_surface()

    def _step_gantry(self, dt: float, powered: bool) -> None:
        previous = self.gantry_pos
        self.gantry_dir = 0
        jammed = self.is_fault("fault_gantry_jam")

        self._update_maintenance(dt, powered, jammed)

        if not powered or jammed:
            return

        travel = self.SLOW_TRAVEL_TIME_S if self.cmd_slow else self.TRAVEL_TIME_S

        if self.cmd_fwd and not self.cmd_rev:
            self.gantry_pos += dt / travel
            self.gantry_dir = 1
        elif self.cmd_rev and not self.cmd_fwd:
            self.gantry_pos -= dt / travel
            self.gantry_dir = -1
        elif self.maint_return:
            self.gantry_pos -= dt / self.MAINT_TRAVEL_TIME_S
            self.gantry_dir = -1

        if self.gantry_pos >= 0.999:
            self.gantry_pos = 1.0
        elif self.gantry_pos <= 0.001:
            self.gantry_pos = 0.0

        # Pass 4 緩速回程抵達原點 = 完成一台車
        arrived_home = previous > self.HOME_THRESHOLD >= self.gantry_pos
        if (arrived_home and self.cmd_rev and self.cmd_slow
                and self.vehicle_state == "parked" and not self.vehicle_washed):
            self.vehicle_washed = True
            self._completed_count += 1

    def _update_maintenance(self, dt: float, powered: bool, jammed: bool) -> None:
        """模擬維修移回原點 (program.st A6)。

        故障排除後，龍門停在中途且長時間無任何指令時，低速移回原點，
        之後才能按復歸。
        """
        idle = not (self.cmd_fwd or self.cmd_rev or self.cmd_pump or self.cmd_fan)
        stranded = self.gantry_pos > 0.0
        blocked = jammed or self.is_fault("fault_limit_switch") or not powered

        if idle and stranded and not blocked:
            self.maint_timer += dt
        else:
            self.maint_timer = 0.0

        self.maint_return = self.maint_timer >= self.MAINT_DELAY_S

    def _step_surface(self, dt: float) -> None:
        if self.vehicle_state != "parked":
            return

        pos = self.gantry_pos

        if self.cmd_foam:
            # 同一台車重新洗時，重置表面狀態
            if self.vehicle_washed:
                self._new_vehicle_surface()
            self.foam_coverage = max(self.foam_coverage, pos)
            self.wetness = max(self.wetness, pos)

        if self.cmd_brush_left or self.cmd_brush_right or self.cmd_brush_top:
            self.dirt_level = min(self.dirt_level, pos)

        if self.cmd_rinse:
            self.foam_coverage = min(self.foam_coverage, 1.0 - pos)
            self.wetness = max(self.wetness, pos)

        if self.cmd_wax:
            self.wax_coverage = max(self.wax_coverage, pos)

        if self.cmd_fan:
            self.wetness = min(self.wetness, pos)

    def _step_rotation(self, dt: float) -> None:
        if self.cmd_brush_left or self.cmd_brush_right or self.cmd_brush_top:
            self.brush_angle = (self.brush_angle + 540.0 * dt) % 360.0
        if self.cmd_fan:
            self.fan_angle = (self.fan_angle + 1440.0 * dt) % 360.0
        if self.cmd_pump:
            self.pump_angle = (self.pump_angle + 1080.0 * dt) % 360.0

    def _ls_home(self) -> bool:
        return self.gantry_pos <= self.HOME_THRESHOLD

    def _ls_rear(self) -> bool:
        # 極限失效模擬後端開關無訊號 (原點保留，才能啟動循環)
        if self.is_fault("fault_limit_switch"):
            return False
        return self.gantry_pos >= self.REAR_THRESHOLD

    def _detergent_reading(self) -> float:
        if self.is_fault("fault_detergent_low"):
            return self.DETERGENT_FAULT_PCT
        return round(max(0.0, min(100.0, self.detergent_level)), 2)

    def _pressure_reading(self) -> float:
        if self._water_fault():
            return self.PRESSURE_FAULT_BAR
        return round(max(0.0, min(10.0, self.water_pressure)), 2)

    def read_plant_sensors(self) -> dict[str, Any]:
        return {
            "sensor.vehicle_pos": self.vehicle_state == "parked",
            "sensor.ls_home": self._ls_home(),
            "sensor.ls_rear_end": self._ls_rear(),
            "sensor.water_pressure": self._pressure_reading(),
            "sensor.detergent_level": self._detergent_reading(),
        }

    def export_custom_state(self) -> dict[str, Any]:
        powered = not self._power_cut()
        return {
            "gantry_pos": round(self.gantry_pos, 2),
            "gantry_dir": int(self.gantry_dir),
            "gantry_slow": bool(powered and self.cmd_slow),
            "gantry_jammed": bool(self.is_fault("fault_gantry_jam")),
            "maintenance_return": bool(self.maint_return),
            "ls_home": self._ls_home(),
            "ls_rear_end": self._ls_rear(),
            "vehicle_present": self.vehicle_state == "parked",
            "vehicle_visible": self.vehicle_state != "absent",
            "vehicle_state": self.vehicle_state,
            "vehicle_offset": round(self.vehicle_offset, 2),
            "vehicle_washed": bool(self.vehicle_washed),
            "dirt_level": round(self.dirt_level, 2),
            "foam_coverage": round(self.foam_coverage, 2),
            "wetness": round(self.wetness, 2),
            "wax_coverage": round(self.wax_coverage, 2),
            "pump_on": bool(powered and self.cmd_pump),
            "foam_on": bool(powered and self.cmd_foam),
            "rinse_on": bool(powered and self.cmd_rinse),
            "wax_on": bool(powered and self.cmd_wax),
            "brush_left_on": bool(powered and self.cmd_brush_left),
            "brush_right_on": bool(powered and self.cmd_brush_right),
            "brush_top_on": bool(powered and self.cmd_brush_top),
            "fan_on": bool(powered and self.cmd_fan),
            "release_lamp": bool(powered and self.cmd_release),
            "brush_angle": round(self.brush_angle, 2),
            "fan_angle": round(self.fan_angle, 2),
            "pump_angle": round(self.pump_angle, 2),
            "water_pressure": self._pressure_reading(),
            "detergent_level": self._detergent_reading(),
            "completed_count": int(self._completed_count),
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        if action == "feed_part":
            if self.vehicle_state == "absent":
                self._start_entry()
            elif self.vehicle_state == "leaving":
                self.feed_pending = True

        elif action == "clear_output":
            # 僅在龍門停於原點且未作業時允許車輛駛離
            busy = (self.cmd_fwd or self.cmd_rev or self.cmd_pump
                    or self.cmd_fan or not self._ls_home())
            if self.vehicle_state == "parked" and not busy:
                self.vehicle_state = "leaving"