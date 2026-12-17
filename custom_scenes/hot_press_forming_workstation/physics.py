from __future__ import annotations
import math
from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    def reset_plant(self) -> None:
        # 機構位置 (0.0 ~ 1.0)
        self._feed_pos = 0.0      # 0=後限, 1=前限
        self._press_pos = 0.0     # 0=上限, 1=下限(沖壓到底)
        self._eject_pos = 0.0     # 0=後限, 1=前限

        # 氣缸/油缸速度 (每秒行程比例)
        self._feed_speed = 1.2
        self._press_speed_down = 1.0
        self._press_speed_up = 1.5
        self._eject_speed = 1.2

        # 控制命令鎖存
        self._cmd_feed_fwd = False
        self._cmd_press_down = False
        self._cmd_press_up = False
        self._cmd_eject_fwd = False
        self._cmd_heater = False
        self._cmd_pump = False

        # 製程類比量
        self._oil_pressure = 0.0
        self._die_temp = 178.0   # 初始即在 170~190 範圍內，按 START 立即可進入循環

        # 工件狀態機：
        # 0 = 無工件, 1 = 胚料在進料位(進料缸前方), 2 = 胚料在下模(未成型), 3 = 成品在下模
        self._part_stage = 0
        self._blank_queue = 5          # 待進料胚料庫存
        self._feed_carry = False       # 進料缸正在推送胚料
        self._eject_carry = False      # 頂出缸正在推出成品
        self._press_formed_flag = False

        self._bin_count = 0
        self._completed_count = 0

        # 若進料位尚有庫存，立即備好胚料
        if self._blank_queue > 0:
            self._part_stage = 1

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self._cmd_feed_fwd = bool(plant_cmds.get("actuator.feed_fwd", False))
        self._cmd_press_down = bool(plant_cmds.get("actuator.press_down", False))
        self._cmd_press_up = bool(plant_cmds.get("actuator.press_up", False))
        self._cmd_eject_fwd = bool(plant_cmds.get("actuator.eject_fwd", False))
        self._cmd_heater = bool(plant_cmds.get("actuator.heater", False))
        self._cmd_pump = bool(plant_cmds.get("actuator.pump_run", False))

    def step_plant(self, dt_s: float) -> None:
        estop = self.estop_latched

        # ---------- 進料缸 ----------
        if not estop:
            if self._cmd_feed_fwd:
                self._feed_pos = min(1.0, self._feed_pos + self._feed_speed * dt_s)
            else:
                self._feed_pos = max(0.0, self._feed_pos - self._feed_speed * dt_s)

        # 進料缸前進到位時，將胚料推入下模
        if self._feed_pos >= 0.98 and self._part_stage == 1:
            self._part_stage = 2
            self._blank_queue = max(0, self._blank_queue - 1)
            self._press_formed_flag = False

        # 進料缸退回後，若庫存足夠則補上下一顆胚料到進料位
        if self._feed_pos <= 0.02 and self._part_stage == 0 and self._blank_queue > 0:
            self._part_stage = 1

        # ---------- 液壓泵/油壓 ----------
        pump_ok = self._cmd_pump and (not estop) and (not self.is_fault("pump_overload"))
        if self.is_fault("oil_overpressure"):
            target_p = 270.0
        elif pump_ok:
            if self._cmd_press_down and self._press_pos < 0.98:
                target_p = 120.0
            elif self._cmd_press_down and self._press_pos >= 0.98:
                target_p = 180.0   # 保壓高壓
            elif self._cmd_press_up:
                target_p = 90.0
            else:
                target_p = 60.0    # 待機系統壓力
        else:
            target_p = 0.0

        # 一階近似逼近目標壓力
        self._oil_pressure += (target_p - self._oil_pressure) * min(1.0, 4.0 * dt_s)
        if self._oil_pressure < 0.05:
            self._oil_pressure = 0.0

        # ---------- 上模（液壓） ----------
        # 需有泵運轉且壓力足夠才能動作
        hydraulic_ready = pump_ok and self._oil_pressure >= 40.0 or self.is_fault("oil_overpressure")
        if not estop:
            if self._cmd_press_down and hydraulic_ready:
                self._press_pos = min(1.0, self._press_pos + self._press_speed_down * dt_s)
            elif self._cmd_press_up and hydraulic_ready:
                self._press_pos = max(0.0, self._press_pos - self._press_speed_up * dt_s)
            # 其餘情況：上模保持不動 (液壓鎖位)

        # 下壓到底：胚料成型
        if self._press_pos >= 0.98 and self._part_stage == 2:
            self._part_stage = 3
            self._press_formed_flag = True

        # ---------- 頂出缸 ----------
        if not estop:
            if self._cmd_eject_fwd:
                self._eject_pos = min(1.0, self._eject_pos + self._eject_speed * dt_s)
            else:
                self._eject_pos = max(0.0, self._eject_pos - self._eject_speed * dt_s)

        # 頂出缸前進到位：成品被推入滑槽
        if self._eject_pos >= 0.98 and self._part_stage == 3:
            self._part_stage = 0
            self._bin_count += 1
            self._completed_count += 1
            self._press_formed_flag = False
            # 下一顆胚料備料（若有庫存）
            if self._blank_queue > 0:
                self._part_stage = 1

        # ---------- 模具溫度 ----------
        if self.is_fault("die_overtemp"):
            # 模擬失控加熱，強制升溫到 >200
            self._die_temp += 25.0 * dt_s
        elif self._cmd_heater and not estop:
            # 加熱：約 +6 °C/s
            self._die_temp += 6.0 * dt_s
        else:
            # 自然散熱，隨溫差衰減 (環境 25°C)
            self._die_temp -= (self._die_temp - 25.0) * 0.003 * dt_s * 10.0
        # 下壓成型時模具略微吸熱
        if self._press_pos >= 0.98 and self._part_stage == 3 and not self.is_fault("die_overtemp"):
            self._die_temp -= 0.3 * dt_s
        self._die_temp = max(20.0, min(320.0, self._die_temp))

    def read_plant_sensors(self) -> dict[str, Any]:
        return {
            "sensor.feed_home": self._feed_pos <= 0.02,
            "sensor.feed_end": self._feed_pos >= 0.98,
            "sensor.press_up_ls": self._press_pos <= 0.02,
            "sensor.press_down_ls": self._press_pos >= 0.98,
            "sensor.eject_home": self._eject_pos <= 0.02,
            "sensor.eject_end": self._eject_pos >= 0.98,
            "sensor.oil_pressure": round(self._oil_pressure, 2),
            "sensor.die_temp": round(self._die_temp, 2),
        }

    def export_custom_state(self) -> dict[str, Any]:
        return {
            "feedPos": round(self._feed_pos, 3),
            "pressPos": round(self._press_pos, 3),
            "ejectPos": round(self._eject_pos, 3),
            "oilPressure": round(self._oil_pressure, 2),
            "dieTemp": round(self._die_temp, 2),
            "heaterOn": bool(self._cmd_heater),
            "pumpOn": bool(self._cmd_pump),
            "partStage": int(self._part_stage),
            "blankQueue": int(self._blank_queue),
            "formed": bool(self._press_formed_flag),
            "binCount": int(self._bin_count),
            "completedCount": int(self._completed_count),
            "lightCurtainBroken": bool(self.is_fault("light_curtain_break")),
            "pumpOverload": bool(self.is_fault("pump_overload")),
            "overTemp": bool(self._die_temp > 200.0),
            "overPressure": bool(self._oil_pressure > 250.0),
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        if action == "feed_part":
            self._blank_queue += 3
            if self._part_stage == 0 and self._feed_pos <= 0.02:
                self._part_stage = 1
        elif action == "clear_output":
            self._bin_count = 0