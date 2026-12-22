from __future__ import annotations
import math
from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    # 機構行程 (0.0 = 後極限, 1.0 = 前極限)
    SCRAPER_SPEED = 0.25      # 每秒行程比例 (約 4 秒走完全程，PLC 逾時 8s 內安全)
    INLET_FLOW_PCT = 70.0     # %/s 進水速率 (0.6s 內可達 >= 60%)
    TANK_VOLUME_M3 = 5.0      # 快混槽滿槽體積 (用於累計放流水量)
    TURB_RAW = 80.0           # 原水初始濁度 (NTU)

    def reset_plant(self) -> None:
        self._raw_level_pct = 5.0          # 快混槽液位 %
        self._sed_level_pct = 20.0         # 沉澱池液位 %
        self._turbidity = self.TURB_RAW    # 濁度 NTU
        self._scraper_pos = 0.0            # 刮泥桁車位置 0..1
        self._fast_angle = 0.0             # 快混葉片角度
        self._slow_angle = 0.0             # 慢混槳葉角度
        self._pump_angle = 0.0             # 進水泵葉輪角度
        self._sludge_open = 0.0            # 排泥閥開度
        self._discharge_open = 0.0         # 放流閥開度
        self._sludge_level_pct = 0.0       # 池底污泥量 %
        self._discharged_volume = 0.0
        self._completed_count = 0
        self._dosed_pac = 0.0
        self._dosed_pam = 0.0
        self._cmd = {
            "inlet_pump": False, "fast_mixer": False, "pac_pump": False,
            "pam_pump": False, "slow_mixer": False, "scraper_fwd": False,
            "scraper_rev": False, "sludge_valve": False, "discharge_valve": False,
        }

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        for key in self._cmd:
            self._cmd[key] = bool(plant_cmds.get(f"actuator.{key}", False))

    def step_plant(self, dt_s: float) -> None:
        stopped = bool(self.estop_latched)
        cmd = self._cmd

        # 故障影響
        if self.is_fault("pump_overload") or stopped:
            inlet = False
        else:
            inlet = cmd["inlet_pump"]
        pac = cmd["pac_pump"] and not self.is_fault("chem_low_level") and not stopped
        pam = cmd["pam_pump"] and not self.is_fault("chem_low_level") and not stopped
        fast = cmd["fast_mixer"] and not stopped
        slow = cmd["slow_mixer"] and not stopped
        fwd = cmd["scraper_fwd"] and not stopped
        rev = cmd["scraper_rev"] and not stopped
        sludge_cmd = cmd["sludge_valve"] and not stopped
        disch_cmd = cmd["discharge_valve"] and not stopped

        # 進水：快混槽液位上升
        if inlet:
            self._raw_level_pct = min(100.0, self._raw_level_pct + self.INLET_FLOW_PCT * dt_s)
            self._pump_angle = (self._pump_angle + 18.0 * dt_s) % (2 * math.pi)
            # 進水同時帶入新的原水 -> 濁度回升至原水水平
            self._turbidity += (self.TURB_RAW - self._turbidity) * min(1.0, 3.0 * dt_s)

        # 快混加藥：濁度小幅下降
        if fast:
            self._fast_angle = (self._fast_angle + 14.0 * dt_s) % (2 * math.pi)
        if pac:
            self._dosed_pac += dt_s
        if pam:
            self._dosed_pam += dt_s
        if fast and pac and pam:
            self._turbidity = max(2.0, self._turbidity - 22.0 * dt_s)
        elif fast:
            self._turbidity = max(2.0, self._turbidity - 4.0 * dt_s)

        # 慢混絮凝：濁度明顯下降
        if slow:
            self._slow_angle = (self._slow_angle + 3.5 * dt_s) % (2 * math.pi)
            self._turbidity = max(1.5, self._turbidity - 30.0 * dt_s)

        # 刮泥桁車運動（卡阻故障時無法移動）
        jam = self.is_fault("scraper_jam")
        if not jam:
            if fwd and not rev:
                self._scraper_pos = min(1.0, self._scraper_pos + self.SCRAPER_SPEED * dt_s)
            elif rev and not fwd:
                self._scraper_pos = max(0.0, self._scraper_pos - self.SCRAPER_SPEED * dt_s)

        # 刮泥時池底污泥累積/清除
        if fwd:
            self._sludge_level_pct = min(100.0, self._sludge_level_pct + 25.0 * dt_s)

        # 排泥閥：開度動畫 + 排除污泥
        target_s = 1.0 if sludge_cmd else 0.0
        self._sludge_open += (target_s - self._sludge_open) * min(1.0, 8.0 * dt_s)
        if sludge_cmd:
            self._sludge_level_pct = max(0.0, self._sludge_level_pct - 80.0 * dt_s)

        # 放流閥：開度動畫 + 累計放流水量
        target_d = 1.0 if disch_cmd else 0.0
        self._discharge_open += (target_d - self._discharge_open) * min(1.0, 8.0 * dt_s)
        if disch_cmd:
            drain_pct = 55.0 * dt_s
            drained = min(self._raw_level_pct, drain_pct)
            self._raw_level_pct -= drained
            self._discharged_volume += drained / 100.0 * self.TANK_VOLUME_M3
        else:
            # 閒置時槽內水位僅有微量緩降
            pass

        # 沉澱池液位：隨進水緩動；超高液位故障時直接頂高
        if self.is_fault("sed_high_level"):
            self._sed_level_pct = min(100.0, self._sed_level_pct + 40.0 * dt_s)
        else:
            sed_target = 20.0 + 0.5 * self._raw_level_pct
            self._sed_level_pct += (sed_target - self._sed_level_pct) * min(1.0, 2.0 * dt_s)

        # 循環完成：放流完成（放流閥已關閉且槽內水被排空）時累計
        self._completed_count = self._completed_count  # 由 PLC C_CycleCount 提供，這裡僅保留顯示值

    def read_plant_sensors(self) -> dict[str, Any]:
        fwd_lim = self._scraper_pos >= 0.95
        rev_lim = self._scraper_pos <= 0.05
        return {
            "sensor.raw_level_pct": round(self._raw_level_pct, 2),
            "sensor.turbidity_ntu": round(max(0.0, min(100.0, self._turbidity)), 2),
            "sensor.scraper_fwd_lim": bool(fwd_lim),
            "sensor.scraper_rev_lim": bool(rev_lim),
        }

    def export_custom_state(self) -> dict[str, Any]:
        # 水色隨濁度變化：濁度高 -> 褐黃，濁度低 -> 清澈偏藍
        turb_ratio = max(0.0, min(1.0, self._turbidity / 100.0))
        return {
            "raw_level_pct": round(self._raw_level_pct, 2),
            "sed_level_pct": round(self._sed_level_pct, 2),
            "turbidity_ntu": round(self._turbidity, 2),
            "water_turbidity_ratio": round(turb_ratio, 3),
            "scraper_pos": round(self._scraper_pos, 3),
            "fast_mixer_angle": round(self._fast_angle, 3),
            "slow_mixer_angle": round(self._slow_angle, 3),
            "pump_angle": round(self._pump_angle, 3),
            "sludge_valve_open": round(self._sludge_open, 2),
            "discharge_valve_open": round(self._discharge_open, 2),
            "sludge_level_pct": round(self._sludge_level_pct, 2),
            "inlet_pump_on": bool(self._cmd["inlet_pump"]),
            "fast_mixer_on": bool(self._cmd["fast_mixer"]),
            "pac_pump_on": bool(self._cmd["pac_pump"]),
            "pam_pump_on": bool(self._cmd["pam_pump"]),
            "slow_mixer_on": bool(self._cmd["slow_mixer"]),
            "scraper_fwd_on": bool(self._cmd["scraper_fwd"]),
            "scraper_rev_on": bool(self._cmd["scraper_rev"]),
            "sludge_valve_on": bool(self._cmd["sludge_valve"]),
            "discharge_valve_on": bool(self._cmd["discharge_valve"]),
            "discharged_volume": round(self._discharged_volume, 2),
            "completed_count": int(self._completed_count),
            "dosed_pac_s": round(self._dosed_pac, 2),
            "dosed_pam_s": round(self._dosed_pam, 2),
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        if action == "feed_part":
            # 補充原水：快混槽液位補滿並回復原水濁度
            self._raw_level_pct = min(100.0, self._raw_level_pct + 40.0)
            self._turbidity = max(self._turbidity, self.TURB_RAW * 0.8)
        elif action == "clear_output":
            self._discharged_volume = 0.0
            self._completed_count = 0