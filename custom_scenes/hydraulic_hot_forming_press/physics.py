from __future__ import annotations

from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    def reset_plant(self) -> None:
        # 機構行程位置 (0.0 = 原點/上限, 1.0 = 到位/下壓底端)
        self.feed_pos: float = 0.0
        self.press_pos: float = 0.0
        self.eject_pos: float = 0.0

        # 製程類比物理量 (初始即處於 180°C 熱機待命狀態)
        self.mold_temp_c: float = 180.0
        self.hyd_pressure_bar: float = 0.0

        # PLC 致動器命令暫存
        self.cmd_hyd_pump: bool = False
        self.cmd_mold_heater: bool = False
        self.cmd_feed_fwd: bool = False
        self.cmd_feed_ret: bool = False
        self.cmd_press_down: bool = False
        self.cmd_press_up: bool = False
        self.cmd_eject_fwd: bool = False
        self.cmd_eject_ret: bool = False

        # 實際有效動力狀態
        self.pump_running: bool = False
        self.effective_heater_on: bool = False

        # 工件與料匣/滑槽追蹤狀態
        self.magazine_count: int = 8
        self.chute_count: int = 0
        self._completed_count: int = 0

        self.has_active_part: bool = False
        self.part_stage: str = "none"  # none | feeding | in_die_raw | forming | in_die_formed | ejecting
        self.part_x: float = 0.0
        self.part_z: float = 0.85
        self.part_formed_ratio: float = 0.0
        self.part_temp_c: float = 26.0

        # 保壓進度追蹤 (對應 1.5s 熱壓成型)
        self.hold_elapsed_s: float = 0.0
        self.hold_progress: float = 0.0

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self.cmd_hyd_pump = bool(plant_cmds.get("actuator.hyd_pump", False))
        self.cmd_mold_heater = bool(plant_cmds.get("actuator.mold_heater", False))
        self.cmd_feed_fwd = bool(plant_cmds.get("actuator.feed_fwd", False))
        self.cmd_feed_ret = bool(plant_cmds.get("actuator.feed_ret", False))
        self.cmd_press_down = bool(plant_cmds.get("actuator.press_down", False))
        self.cmd_press_up = bool(plant_cmds.get("actuator.press_up", False))
        self.cmd_eject_fwd = bool(plant_cmds.get("actuator.eject_fwd", False))
        self.cmd_eject_ret = bool(plant_cmds.get("actuator.eject_ret", False))

    def step_plant(self, dt_s: float) -> None:
        if dt_s <= 0.0:
            return

        estop = bool(self.estop_latched)
        pump_overload = self.is_fault("hyd_pump_overload")
        overtemp_fault = self.is_fault("mold_overtemp")
        overpressure_fault = self.is_fault("hyd_overpressure")
        press_jam_fault = self.is_fault("press_cylinder_jam")

        # 1. 動力與加熱有效狀態判定
        self.pump_running = self.cmd_hyd_pump and (not estop) and (not pump_overload)

        if estop:
            self.effective_heater_on = False
        elif overtemp_fault:
            # SSR 擊穿常通故障：無視 PLC 切斷命令持續升溫超過 220°C
            self.effective_heater_on = True
        else:
            self.effective_heater_on = self.cmd_mold_heater and (not pump_overload)

        # 2. 模具熱力學模擬 (178~182°C 恆溫與 >220°C 超溫故障)
        if overtemp_fault and (not estop):
            self.mold_temp_c += 35.0 * dt_s
        elif self.effective_heater_on:
            self.mold_temp_c += 3.6 * dt_s
        else:
            # 超溫故障排除後加快散熱以便能迅速降至 <=210°C 執行 Reset
            cool_rate = 28.0 if self.mold_temp_c > 190.0 else 1.8
            self.mold_temp_c -= cool_rate * dt_s

        self.mold_temp_c = max(25.0, min(255.0, self.mold_temp_c))

        # 3. 氣壓與液壓機構運動模擬
        pneumatic_speed = 2.8  # 約 0.35s 完成單趟行程
        press_speed = 2.2      # 約 0.45s 完成上模開合行程

        if not estop:
            # (a) 前方進料氣缸
            if self.cmd_feed_fwd and (not self.cmd_feed_ret):
                self.feed_pos = min(1.0, self.feed_pos + pneumatic_speed * dt_s)
            elif self.cmd_feed_ret and (not self.cmd_feed_fwd):
                self.feed_pos = max(0.0, self.feed_pos - pneumatic_speed * dt_s)

            # (b) 雙導柱液壓上模主缸 (需液壓泵運轉供油)
            if self.pump_running:
                if press_jam_fault:
                    # 導柱卡阻於中段行程 (0.48~0.52)，無法觸發上下極限開關
                    if self.cmd_press_down and (not self.cmd_press_up) and self.press_pos < 0.48:
                        self.press_pos = min(0.48, self.press_pos + press_speed * dt_s)
                    elif self.cmd_press_up and (not self.cmd_press_down) and self.press_pos > 0.52:
                        self.press_pos = max(0.52, self.press_pos - press_speed * dt_s)
                else:
                    if self.cmd_press_down and (not self.cmd_press_up):
                        self.press_pos = min(1.0, self.press_pos + press_speed * dt_s)
                    elif self.cmd_press_up and (not self.cmd_press_down):
                        self.press_pos = max(0.0, self.press_pos - press_speed * dt_s)

            # (c) 右側頂出排料氣缸
            if self.cmd_eject_fwd and (not self.cmd_eject_ret):
                self.eject_pos = min(1.0, self.eject_pos + pneumatic_speed * dt_s)
            elif self.cmd_eject_ret and (not self.cmd_eject_fwd):
                self.eject_pos = max(0.0, self.eject_pos - pneumatic_speed * dt_s)

        # 4. 液壓系統壓力模擬 (bar)
        if overpressure_fault and (not estop):
            # 溢流閥卡死導致系統壓力飆升超過 250 bar 安全上限
            target_pressure = 275.0 if self.pump_running else 262.0
            slew_rate = 240.0
        elif not self.pump_running:
            target_pressure = 0.0
            slew_rate = 220.0
        else:
            if self.cmd_press_down:
                if press_jam_fault:
                    target_pressure = 215.0
                elif self.press_pos >= 0.92:
                    target_pressure = 185.0  # 熱壓成型保壓工作壓力
                else:
                    target_pressure = 115.0  # 快降推進壓力
            elif self.cmd_press_up:
                target_pressure = 215.0 if press_jam_fault else 80.0
            else:
                target_pressure = 45.0  # 液壓泵待命循環背壓
            slew_rate = 260.0

        diff_p = target_pressure - self.hyd_pressure_bar
        max_dp = slew_rate * dt_s
        if abs(diff_p) <= max_dp:
            self.hyd_pressure_bar = target_pressure
        else:
            self.hyd_pressure_bar += max_dp if diff_p > 0.0 else -max_dp
        self.hyd_pressure_bar = max(0.0, min(300.0, self.hyd_pressure_bar))

        # 5. 金屬胚料傳遞、熱壓成型與排料狀態追蹤 (完全依據實體機構位置交接)
        # (a) 進料推桿由前方向下模中心推進 (Z: +0.85 -> 0.0)
        if self.feed_pos > 0.03 and (not self.has_active_part) and self.eject_pos < 0.1:
            if self.magazine_count <= 0:
                self.magazine_count = 6  # 自動補匣確保連續循環視覺不中斷
            self.magazine_count -= 1
            self.has_active_part = True
            self.part_stage = "feeding"
            self.part_x = 0.0
            self.part_z = 0.85
            self.part_formed_ratio = 0.0
            self.part_temp_c = 28.0

        if self.has_active_part and self.part_stage == "feeding":
            pusher_z = 0.85 * (1.0 - self.feed_pos)
            self.part_z = min(self.part_z, pusher_z)
            if self.feed_pos >= 0.95 or self.part_z <= 0.04:
                self.part_z = 0.0
                self.part_stage = "in_die_raw"

        # (b) 工件位於下模內受熱與上模沖壓保壓
        if self.has_active_part and self.part_z <= 0.05 and self.part_x <= 0.05:
            # 接觸熱傳導升溫
            contact_rate = 55.0 if self.press_pos >= 0.9 else 22.0
            if self.part_temp_c < self.mold_temp_c:
                self.part_temp_c = min(self.mold_temp_c, self.part_temp_c + contact_rate * dt_s)

            if self.press_pos >= 0.70:
                self.part_stage = "forming"
                stroke_ratio = max(0.0, min(1.0, (self.press_pos - 0.70) / 0.25))
                self.part_formed_ratio = max(self.part_formed_ratio, stroke_ratio * 0.7)

            if self.press_pos >= 0.95:
                self.hold_elapsed_s = min(1.5, self.hold_elapsed_s + dt_s)
                self.hold_progress = self.hold_elapsed_s / 1.5
                self.part_formed_ratio = max(
                    self.part_formed_ratio,
                    0.7 + 0.3 * self.hold_progress,
                )
            elif self.press_pos < 0.85:
                if self.part_stage == "forming":
                    self.part_stage = "in_die_formed"
                    self.part_formed_ratio = 1.0
                self.hold_elapsed_s = 0.0
                self.hold_progress = 0.0
        else:
            if self.press_pos < 0.85:
                self.hold_elapsed_s = 0.0
                self.hold_progress = 0.0

        # (c) 開模後由頂出氣缸將成品橫向推入右側成品滑槽 (X: 0.0 -> +0.75)
        if self.has_active_part and self.part_z <= 0.08 and self.eject_pos > 0.03:
            self.part_stage = "ejecting"
            eject_tip_x = 0.75 * self.eject_pos
            self.part_x = max(self.part_x, eject_tip_x)

            if self.eject_pos >= 0.95:
                self.has_active_part = False
                self.part_stage = "none"
                self.chute_count = min(50, self.chute_count + 1)
                self._completed_count += 1

    def read_plant_sensors(self) -> dict[str, Any]:
        return {
            "sensor.feed_home": self.feed_pos <= 0.05,
            "sensor.feed_end": self.feed_pos >= 0.95,
            "sensor.press_up_ls": self.press_pos <= 0.05,
            "sensor.press_down_ls": self.press_pos >= 0.95,
            "sensor.eject_home": self.eject_pos <= 0.05,
            "sensor.eject_end": self.eject_pos >= 0.95,
            "sensor.hyd_pressure_bar": round(self.hyd_pressure_bar, 2),
            "sensor.mold_temp_c": round(self.mold_temp_c, 2),
        }

    def export_custom_state(self) -> dict[str, Any]:
        return {
            "feed_pos": round(self.feed_pos, 2),
            "press_pos": round(self.press_pos, 2),
            "eject_pos": round(self.eject_pos, 2),
            "mold_temp_c": round(self.mold_temp_c, 2),
            "hyd_pressure_bar": round(self.hyd_pressure_bar, 2),
            "hyd_pump_on": self.pump_running,
            "mold_heater_on": self.effective_heater_on,
            "light_curtain_ok": not self.is_fault("light_curtain_breach"),
            "press_jammed": self.is_fault("press_cylinder_jam"),
            "magazine_count": self.magazine_count,
            "chute_count": self.chute_count,
            "completed_count": self._completed_count,
            "has_active_part": self.has_active_part,
            "part_stage": self.part_stage,
            "part_x": round(self.part_x, 2),
            "part_z": round(self.part_z, 2),
            "part_formed_ratio": round(self.part_formed_ratio, 2),
            "part_temp_c": round(self.part_temp_c, 2),
            "hold_progress": round(self.hold_progress, 2),
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        if action == "feed_part":
            self.magazine_count = min(24, self.magazine_count + 6)
        elif action == "clear_output":
            self.chute_count = 0