from __future__ import annotations

import math
from typing import Any

from virtual_factory.engine.dynamic_scene import DynamicCustomScene


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _move_towards(current: float, target: float, max_delta: float) -> float:
    if current < target:
        return min(target, current + max_delta)
    if current > target:
        return max(target, current - max_delta)
    return current


class CustomPhysicsScene(DynamicCustomScene):
    """閃蒸式地熱發電廠微縮數位孿生機組物理模型。"""

    def reset_plant(self) -> None:
        # PLC -> Plant 指令暫存
        self._cmd_cooling_fan_run: bool = False
        self._cmd_reinj_pump_run: bool = False
        self._cmd_steam_iso_open: bool = False
        self._cmd_grid_breaker_close: bool = False
        self._cmd_safety_relief: bool = False
        self._cmd_steam_valve_pct: float = 0.0
        self._cmd_reinj_flow_pct: float = 0.0

        # 機構位置與輔機狀態
        self._steam_iso_pos: float = 0.0          # 0.0=全關, 1.0=全開
        self._cooling_fan_rpm: float = 0.0        # 額定 180 RPM
        self._cooling_fan_angle_deg: float = 0.0
        self._reinj_pump_speed: float = 0.0       # 0.0..1.0
        self._breaker_pos: float = 0.0            # 0.0=分斷, 1.0=閉合

        # 熱力與發電核心物理量（初始待機值滿足啟動前檢查）
        self._well_pressure_bar: float = 10.8
        self._steam_temp_c: float = 172.0
        self._turbine_rpm: float = 0.0
        self._turbine_angle_deg: float = 0.0
        self._power_mw: float = 0.0

        # 衍生製程視覺狀態
        self._steam_flow_norm: float = 0.0
        self._separator_level_pct: float = 50.0
        self._safety_relief_plume: float = 0.0
        self._condenser_vacuum_kpa: float = 95.0
        self._reinj_flow_m3h: float = 0.0

        # 快捷測試按鈕狀態（支援點擊切換與自動逾時復歸）
        self._quick_load_boost: bool = False
        self._quick_load_boost_timer: float = 0.0
        self._quick_safety_relief: bool = False
        self._quick_safety_relief_timer: float = 0.0

        # 穩態平衡週期偵測
        self._in_balance_phase: bool = False
        self._steady_accum_s: float = 0.0

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self._cmd_cooling_fan_run = bool(plant_cmds.get("actuator.cooling_fan_run", False))
        self._cmd_reinj_pump_run = bool(plant_cmds.get("actuator.reinj_pump_run", False))
        self._cmd_steam_iso_open = bool(plant_cmds.get("actuator.steam_iso_valve_open", False))
        self._cmd_grid_breaker_close = bool(plant_cmds.get("actuator.grid_breaker_close", False))
        self._cmd_safety_relief = bool(plant_cmds.get("actuator.safety_relief_valve", False))
        self._cmd_steam_valve_pct = _clamp(
            float(plant_cmds.get("actuator.steam_valve_pct", 0.0) or 0.0), 0.0, 100.0
        )
        self._cmd_reinj_flow_pct = _clamp(
            float(plant_cmds.get("actuator.reinj_flow_pct", 0.0) or 0.0), 0.0, 100.0
        )

    def step_plant(self, dt_s: float) -> None:
        if dt_s <= 0.0:
            return

        estop = bool(self.estop_latched)
        fault_valve_stuck = self.is_fault("steam_valve_stuck")
        fault_fan_overload = self.is_fault("cooling_fan_overload")
        fault_overspeed = self.is_fault("turbine_overspeed")

        # 0. 快捷測試計時自動復歸（避免長時間鎖定）
        if self._quick_load_boost:
            self._quick_load_boost_timer -= dt_s
            if self._quick_load_boost_timer <= 0.0:
                self._quick_load_boost = False
                self._quick_load_boost_timer = 0.0

        if self._quick_safety_relief:
            self._quick_safety_relief_timer -= dt_s
            if self._quick_safety_relief_timer <= 0.0:
                self._quick_safety_relief = False
                self._quick_safety_relief_timer = 0.0

        # 1. 冷卻水塔風扇物理（約 0.18s 達運轉門檻）
        fan_energized = self._cmd_cooling_fan_run and (not estop) and (not fault_fan_overload)
        fan_target_rpm = 180.0 if fan_energized else 0.0
        fan_rate = 1100.0 if fan_energized else 650.0
        self._cooling_fan_rpm = _move_towards(self._cooling_fan_rpm, fan_target_rpm, fan_rate * dt_s)
        self._cooling_fan_angle_deg = (
            self._cooling_fan_angle_deg + (self._cooling_fan_rpm / 60.0) * 360.0 * dt_s
        ) % 360.0

        # 2. 熱水回注泵浦物理（約 0.16s 達運轉門檻）
        pump_energized = self._cmd_reinj_pump_run and (not estop)
        pump_target = 1.0 if pump_energized else 0.0
        self._reinj_pump_speed = _move_towards(self._reinj_pump_speed, pump_target, 6.5 * dt_s)
        effective_reinj_pct = self._cmd_reinj_flow_pct if not estop else 0.0
        self._reinj_flow_m3h = 160.0 * self._reinj_pump_speed * (effective_reinj_pct / 100.0)

        # 3. 井口主蒸氣電動隔離閥（約 0.35s 完成全開/全關，卡死故障時凍結位置）
        if not fault_valve_stuck:
            valve_target = 1.0 if (self._cmd_steam_iso_open and not estop) else 0.0
            self._steam_iso_pos = _move_towards(self._steam_iso_pos, valve_target, 2.9 * dt_s)

        # 4. 升壓變壓器併網斷路器（約 0.12s 投入/分斷）
        breaker_target = 1.0 if (self._cmd_grid_breaker_close and not estop) else 0.0
        self._breaker_pos = _move_towards(self._breaker_pos, breaker_target, 8.5 * dt_s)
        breaker_closed = self._breaker_pos >= 0.90

        # 5. 安全洩壓閥與地熱井口/分離器熱力狀態
        relief_open = bool(self._cmd_safety_relief and not estop)
        self._safety_relief_plume = _move_towards(
            self._safety_relief_plume, 1.0 if relief_open else 0.0, 4.5 * dt_s
        )

        reg_open_norm = (self._cmd_steam_valve_pct / 100.0) if not estop else 0.0
        self._steam_flow_norm = _clamp(self._steam_iso_pos * reg_open_norm, 0.0, 1.0)

        # 井口蒸氣壓力：關閥靜壓約 11.4 bar，帶載流動約 9.6~10.3 bar，洩壓開啟約 8.4 bar（恆高於下限 2.5 bar）
        target_pressure = 11.4 - 1.4 * self._steam_flow_norm - (1.6 if relief_open else 0.0)
        target_pressure = _clamp(target_pressure, 7.5, 13.0)
        self._well_pressure_bar = _move_towards(self._well_pressure_bar, target_pressure, 4.5 * dt_s)

        # 分離器出口蒸氣溫度：待機保溫 172°C，通氣閃蒸升溫至 ~188°C
        target_temp = 172.0 + 18.0 * self._steam_flow_norm - (4.0 if relief_open else 0.0)
        self._steam_temp_c = _move_towards(self._steam_temp_c, target_temp, 22.0 * dt_s)

        # 冷凝器真空度與分離器液位平衡
        fan_norm = _clamp(self._cooling_fan_rpm / 180.0, 0.0, 1.0)
        target_vacuum_kpa = 98.0 - 82.0 * fan_norm + 6.0 * self._steam_flow_norm
        self._condenser_vacuum_kpa = _move_towards(
            self._condenser_vacuum_kpa, _clamp(target_vacuum_kpa, 12.0, 101.3), 45.0 * dt_s
        )

        brine_inflow = 0.55 * self._steam_flow_norm
        brine_outflow = 0.65 * self._reinj_pump_speed * (effective_reinj_pct / 100.0)
        target_sep_level = _clamp(50.0 + (brine_inflow - brine_outflow) * 28.0, 32.0, 72.0)
        self._separator_level_pct = _move_towards(self._separator_level_pct, target_sep_level, 15.0 * dt_s)

        # 6. 蒸氣渦輪轉速與轉子角度動態
        if estop:
            self._turbine_rpm = _move_towards(self._turbine_rpm, 0.0, 4200.0 * dt_s)
        elif fault_overspeed:
            # 故障注入：超速失控衝過 3300 RPM 觸發 AlarmCode 103
            self._turbine_rpm = _move_towards(self._turbine_rpm, 3460.0, 3800.0 * dt_s)
        else:
            if breaker_closed and self._steam_flow_norm >= 0.25:
                # 併網後由電網頻率鎖定於同步轉速 3000 RPM
                target_rpm = 3000.0
                rpm_rate = 2400.0
            elif self._steam_iso_pos >= 0.5 and reg_open_norm > 0.02:
                # 未併網升速階段：35% 暖機約 1400 RPM，75% 升速受調速器穩定在 3000 RPM（約 0.75s 達同步區間）
                if reg_open_norm >= 0.65:
                    target_rpm = 3000.0
                else:
                    target_rpm = _clamp((reg_open_norm / 0.65) * 2700.0, 0.0, 2700.0)
                rpm_rate = 2600.0
            else:
                target_rpm = 0.0
                rpm_rate = 2800.0
            self._turbine_rpm = _move_towards(self._turbine_rpm, target_rpm, rpm_rate * dt_s)

        self._turbine_angle_deg = (
            self._turbine_angle_deg + (self._turbine_rpm / 60.0) * 360.0 * dt_s
        ) % 360.0

        # 7. 同步發電機輸出功率 (MW)：85% 蒸氣閥開度對應額定 4.50 MW，負載提升 98% 約 5.19 MW
        if breaker_closed and (not estop) and self._turbine_rpm >= 2850.0 and self._steam_iso_pos >= 0.8:
            steam_drive = self._steam_flow_norm * (0.92 if relief_open else 1.0)
            target_mw = _clamp((steam_drive / 0.85) * 4.50, 0.0, 5.50)
            self._power_mw = _move_towards(self._power_mw, target_mw, 26.0 * dt_s)
        else:
            self._power_mw = _move_towards(self._power_mw, 0.0, 35.0 * dt_s)

        # 8. 平衡發電週期完成計數（與 PLC SEPARATOR_BALANCE -> STEADY_GEN 閉環同步）
        if breaker_closed and self._power_mw >= 2.0 and not estop:
            # PLC 在 SEPARATOR_BALANCE 狀態會將 Q_ReinjFlowPct 較 STEADY_GEN 提高 3~5% 維持 600ms
            is_balance_cmd = effective_reinj_pct in (82.0, 65.0, 95.0)
            if is_balance_cmd:
                self._in_balance_phase = True
            elif self._in_balance_phase:
                self._in_balance_phase = False
                self._completed_count += 1
                self._steady_accum_s = 0.0
        else:
            self._in_balance_phase = False
            self._steady_accum_s = 0.0

    def read_plant_sensors(self) -> dict[str, Any]:
        # 壓力感測器異常故障注入時送出斷線超限值，解除後立即恢復真實物理壓力以利復歸
        if self.is_fault("press_sensor_fault"):
            reported_pressure = 32.5
        else:
            reported_pressure = round(self._well_pressure_bar, 2)

        return {
            "sensor.cooling_fan_running": self._cooling_fan_rpm >= 120.0,
            "sensor.reinj_pump_running": self._reinj_pump_speed >= 0.75,
            "sensor.steam_valve_open_ls": self._steam_iso_pos >= 0.95,
            "sensor.steam_valve_closed_ls": self._steam_iso_pos <= 0.05,
            "sensor.breaker_closed": self._breaker_pos >= 0.90,
            "sensor.quick_load_boost": self._quick_load_boost,
            "sensor.quick_safety_relief": self._quick_safety_relief,
            "sensor.well_pressure_bar": reported_pressure,
            "sensor.steam_temp_c": round(self._steam_temp_c, 2),
            "sensor.turbine_rpm": round(self._turbine_rpm, 2),
            "sensor.power_mw": round(self._power_mw, 2),
        }

    def export_custom_state(self) -> dict[str, Any]:
        fan_running = self._cooling_fan_rpm >= 120.0
        pump_running = self._reinj_pump_speed >= 0.75
        breaker_closed = self._breaker_pos >= 0.90
        return {
            "well_pressure_bar": round(self._well_pressure_bar, 2),
            "steam_temp_c": round(self._steam_temp_c, 2),
            "turbine_rpm": round(self._turbine_rpm, 2),
            "turbine_angle_deg": round(self._turbine_angle_deg, 2),
            "turbine_rotor_rad": round(math.radians(self._turbine_angle_deg), 2),
            "power_mw": round(self._power_mw, 2),
            "steam_iso_valve_pos": round(self._steam_iso_pos, 2),
            "steam_valve_pct": round(self._cmd_steam_valve_pct, 2),
            "steam_flow_norm": round(self._steam_flow_norm, 2),
            "safety_relief_open": bool(self._cmd_safety_relief and not self.estop_latched),
            "safety_relief_plume": round(self._safety_relief_plume, 2),
            "separator_level_pct": round(self._separator_level_pct, 2),
            "cooling_fan_running": fan_running,
            "cooling_fan_rpm": round(self._cooling_fan_rpm, 2),
            "cooling_fan_angle_deg": round(self._cooling_fan_angle_deg, 2),
            "cooling_tower_mist": round(_clamp(self._cooling_fan_rpm / 180.0, 0.0, 1.0), 2),
            "condenser_vacuum_kpa": round(self._condenser_vacuum_kpa, 2),
            "reinj_pump_running": pump_running,
            "reinj_flow_pct": round(self._cmd_reinj_flow_pct, 2),
            "reinj_flow_m3h": round(self._reinj_flow_m3h, 2),
            "breaker_closed": breaker_closed,
            "grid_synchronized": bool(breaker_closed and self._power_mw >= 0.5),
            "quick_load_boost": self._quick_load_boost,
            "quick_safety_relief": self._quick_safety_relief,
            "completed_cycles": int(self._completed_count),
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        if action == "load_boost":
            if "active" in payload:
                active = bool(payload["active"])
            else:
                active = not self._quick_load_boost
            self._quick_load_boost = active
            self._quick_load_boost_timer = 8.0 if active else 0.0
            if active:
                self._quick_safety_relief = False
                self._quick_safety_relief_timer = 0.0

        elif action == "safety_relief":
            if "active" in payload:
                active = bool(payload["active"])
            else:
                active = not self._quick_safety_relief
            self._quick_safety_relief = active
            self._quick_safety_relief_timer = 6.0 if active else 0.0
            if active:
                self._quick_load_boost = False
                self._quick_load_boost_timer = 0.0