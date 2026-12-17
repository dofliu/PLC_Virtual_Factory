from __future__ import annotations
import math
from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    AMBIENT_C = 25.0
    HEAT_RATE_C_PER_S = 2.0      # 加熱器全開時的升溫速率 (°C/s)，加速以利模擬
    COOL_RATE_C_PER_S = 0.15     # 自然散熱速率 (°C/s)
    FLOW_MAX = 20.0
    FLOW_NOMINAL = 12.0
    AGIT_MAX_RPM = 1500.0

    def reset_plant(self) -> None:
        self._lid_closed = True
        self._temp_c = self.AMBIENT_C
        self._flow_m3h = 0.0
        self._agit_rpm = 0.0
        self._agit_angle = 0.0
        self._contactor_cmd = False
        self._heater_on = False
        self._agit_speed_cmd_rpm = 0.0
        self._fb_delay_s = 0.0
        self._contactor_fb = False
        self._completed_count = 0
        self._time_s = 0.0

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self._contactor_cmd = bool(plant_cmds.get("actuator.agitator_contactor", False))
        self._heater_on = bool(plant_cmds.get("actuator.heater_ssr", False))
        raw_speed = plant_cmds.get("actuator.agitator_speed", 0)
        try:
            raw_speed = int(raw_speed)
        except (TypeError, ValueError):
            raw_speed = 0
        try:
            self._agit_speed_cmd_rpm = float(self.raw_to_eng("%QW64", raw_speed))
        except Exception:
            self._agit_speed_cmd_rpm = max(0.0, min(1.0, raw_speed / 27648.0)) * self.AGIT_MAX_RPM
        self._agit_speed_cmd_rpm = max(0.0, min(self.AGIT_MAX_RPM, self._agit_speed_cmd_rpm))

    def step_plant(self, dt_s: float) -> None:
        self._time_s += dt_s

        # 槽蓋：故障注入強制開啟；否則由快捷動作控制
        if self.is_fault("lid_open"):
            self._lid_closed = False

        # 攪拌接觸器回授
        if self.is_fault("agitator_no_feedback"):
            self._contactor_fb = False
            self._fb_delay_s = 0.0
        else:
            if self._contactor_cmd:
                self._fb_delay_s += dt_s
                self._contactor_fb = self._fb_delay_s >= 0.1
            else:
                self._fb_delay_s = 0.0
                self._contactor_fb = False

        # 攪拌馬達：接觸器吸合（有回授）才轉動，轉速向命令值一階逼近
        if self.estop_latched or not self._contactor_cmd or not self._contactor_fb:
            target_rpm = 0.0
        else:
            target_rpm = self._agit_speed_cmd_rpm
        tau = 0.6
        self._agit_rpm += (target_rpm - self._agit_rpm) * min(1.0, dt_s / tau)
        if abs(self._agit_rpm) < 0.5:
            self._agit_rpm = 0.0
        self._agit_angle = (self._agit_angle + self._agit_rpm / 60.0 * 2.0 * math.pi * dt_s) % (2.0 * math.pi)

        # 循環泵：運轉（接觸器指令）時帶動循環流量，隨攪拌啟停 (簡化：流量跟隨攪拌回授)
        if self.estop_latched or not (self._contactor_cmd and self._contactor_fb):
            flow_target = 0.0
        else:
            flow_target = self.FLOW_NOMINAL * (0.75 + 0.25 * min(1.0, self._agit_rpm / 900.0))
        self._flow_m3h += (flow_target - self._flow_m3h) * min(1.0, dt_s / 0.5)
        if self._flow_m3h < 0.01:
            self._flow_m3h = 0.0

        # 槽溫：加熱 / 散熱
        if self._heater_on and not self.estop_latched:
            self._temp_c += self.HEAT_RATE_C_PER_S * dt_s
        loss = self.COOL_RATE_C_PER_S * (self._temp_c - self.AMBIENT_C) / 40.0 * 6.0
        self._temp_c -= max(0.0, loss) * dt_s
        # 攪拌可略微提升均溫散熱
        if self._agit_rpm > 100.0:
            self._temp_c -= 0.01 * dt_s
        self._temp_c = max(self.AMBIENT_C - 5.0, min(150.0, self._temp_c))

        # 當槽溫達設定值並保溫時視為完成一個批次的處理（計數用，不影響控制）
        if self._temp_c >= 60.0 and self._contactor_fb and not getattr(self, "_batch_counted", False):
            self._completed_count += 1
            self._batch_counted = True
        if self._temp_c < 55.0:
            self._batch_counted = False

    def read_plant_sensors(self) -> dict[str, Any]:
        # 槽溫類比
        if self.is_fault("temp_ai_overflow"):
            temp_raw = self.eng_to_raw("%IW64", special="overflow")
        else:
            temp_raw = self.eng_to_raw("%IW64", eng=self._temp_c)

        # 流量類比
        if self.is_fault("flow_ai_underflow"):
            flow_raw = self.eng_to_raw("%IW80", special="underflow")
        else:
            flow_raw = self.eng_to_raw("%IW80", eng=self._flow_m3h)

        return {
            "sensor.agitator_contactor_fb": bool(self._contactor_fb),
            "sensor.lid_closed": bool(self._lid_closed),
            "sensor.tank_temp": int(temp_raw),
            "sensor.circ_flow": int(flow_raw),
        }

    def export_custom_state(self) -> dict[str, Any]:
        return {
            "temp_c": round(self._temp_c, 2),
            "flow_m3h": round(self._flow_m3h, 2),
            "agitator_rpm": round(self._agit_rpm, 1),
            "agitator_angle": round(self._agit_angle, 3),
            "agitator_cmd_rpm": round(self._agit_speed_cmd_rpm, 1),
            "agitator_contactor": bool(self._contactor_cmd),
            "agitator_contactor_fb": bool(self._contactor_fb),
            "heater_on": bool(self._heater_on),
            "lid_closed": bool(self._lid_closed),
            "lid_open_angle": 0.0 if self._lid_closed else 100.0,
            "completed_count": int(self._completed_count),
            "fb_timer_s": round(self._fb_delay_s, 2),
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        if action == "open_lid":
            self._lid_closed = False
        elif action == "close_lid":
            if not self.is_fault("lid_open"):
                self._lid_closed = True