from __future__ import annotations
import math
from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    def reset_plant(self) -> None:
        self._cmd_infeed_run = False
        self._cmd_arm_extend = False
        self._cmd_gripper_close = False
        self._cmd_door_open = False
        self._cmd_chuck_clamp = False
        self._cmd_cnc_cycle = False
        self._cmd_outfeed_run = False

        self.arm_extend_ratio = 0.0
        self.door_open_ratio = 0.0
        self.gripper_closed_ratio = 0.0
        self.chuck_clamped_ratio = 0.0

        self.spindle_run = False
        self.spindle_current_a = 0.0
        self.air_pressure_bar = 6.0
        self._spindle_stop_delay_s = 0.0
        self._machining_elapsed_s = 0.0

        self._door_motion_elapsed_s = 0.0
        self._chuck_cmd_elapsed_s = 0.0

        self.infeed_stock = 6
        self.outfeed_count = 0

        self.infeed_part_progress = 0.0
        self.infeed_ready_part = True
        self.arm_has_raw = False
        self.arm_has_finished = False
        self.chuck_has_raw = False
        self.chuck_has_finished = False
        self.outfeed_part_progress = 0.0

        self._completed_count = 0

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self._cmd_infeed_run = bool(plant_cmds.get("actuator.infeed_conveyor_run", False))
        self._cmd_arm_extend = bool(plant_cmds.get("actuator.arm_extend", False))
        self._cmd_gripper_close = bool(plant_cmds.get("actuator.gripper_close", False))
        self._cmd_door_open = bool(plant_cmds.get("actuator.door_open", False))
        self._cmd_chuck_clamp = bool(plant_cmds.get("actuator.chuck_clamp", False))
        self._cmd_cnc_cycle = bool(plant_cmds.get("actuator.cnc_cycle_start", False))
        self._cmd_outfeed_run = bool(plant_cmds.get("actuator.outfeed_conveyor_run", False))

    def step_plant(self, dt_s: float) -> None:
        dt_s = max(0.0, min(0.2, float(dt_s)))

        estop_fault = self.estop_latched or self.is_fault("estop_pressed")
        light_curtain_fault = self.is_fault("light_curtain_blocked")
        low_air_fault = self.is_fault("low_air_pressure")
        spindle_oc_fault = self.is_fault("spindle_overcurrent")
        door_jam_fault = self.is_fault("door_jam")
        chuck_fault = self.is_fault("chuck_unclamped_fault")

        self.air_pressure_bar = 3.6 if low_air_fault else 6.0

        motion_blocked = estop_fault or light_curtain_fault
        pneumatic_blocked = motion_blocked or low_air_fault

        arm_speed = 0.95
        door_speed = 1.0
        grip_speed = 6.0

        if not motion_blocked:
            target_arm = 1.0 if self._cmd_arm_extend else 0.0
            self.arm_extend_ratio = self._move_towards(self.arm_extend_ratio, target_arm, arm_speed * dt_s)

        if not door_jam_fault and not pneumatic_blocked:
            target_door = 1.0 if self._cmd_door_open else 0.0
            prev_door = self.door_open_ratio
            self.door_open_ratio = self._move_towards(self.door_open_ratio, target_door, door_speed * dt_s)
            if abs(self.door_open_ratio - prev_door) > 1e-9:
                self._door_motion_elapsed_s = 0.0
            else:
                self._door_motion_elapsed_s += dt_s
        else:
            self._door_motion_elapsed_s += dt_s

        if not pneumatic_blocked:
            target_grip = 1.0 if self._cmd_gripper_close else 0.0
            self.gripper_closed_ratio = self._move_towards(self.gripper_closed_ratio, target_grip, grip_speed * dt_s)

        if self._cmd_chuck_clamp and not chuck_fault and not pneumatic_blocked:
            self._chuck_cmd_elapsed_s += dt_s
            if self._chuck_cmd_elapsed_s >= 0.25:
                self.chuck_clamped_ratio = self._move_towards(self.chuck_clamped_ratio, 1.0, 10.0 * dt_s)
        else:
            self._chuck_cmd_elapsed_s = 0.0
            if not motion_blocked:
                self.chuck_clamped_ratio = self._move_towards(self.chuck_clamped_ratio, 0.0, 10.0 * dt_s)

        if self._cmd_cnc_cycle and self.chuck_clamped_ratio >= 0.95 and not motion_blocked:
            self.spindle_run = True

        if self.spindle_run and not self._cmd_cnc_cycle:
            if self._spindle_stop_delay_s <= 0.0:
                self._spindle_stop_delay_s = 0.2
        elif self.spindle_run and self._cmd_cnc_cycle:
            self._spindle_stop_delay_s = 0.0

        if self._spindle_stop_delay_s > 0.0:
            self._spindle_stop_delay_s -= dt_s
            if self._spindle_stop_delay_s <= 0.0:
                self.spindle_run = False
                self._spindle_stop_delay_s = 0.0

        if motion_blocked:
            self.spindle_run = False
            self._spindle_stop_delay_s = 0.0

        if self.spindle_run:
            base_current = 20.0 + 2.0 * math.sin(self._machining_elapsed_s * 4.0)
            if spindle_oc_fault:
                target_current = 42.5
            else:
                target_current = base_current
            self._machining_elapsed_s += dt_s
            self.spindle_current_a = self._move_towards(self.spindle_current_a, target_current, 40.0 * dt_s)
        else:
            self._machining_elapsed_s = 0.0
            self.spindle_current_a = self._move_towards(self.spindle_current_a, 0.0, 80.0 * dt_s)

        self._transfer_logic()
        self._conveyor_logic(dt_s, motion_blocked)

        self.arm_extend_ratio = round(self._clamp(self.arm_extend_ratio, 0.0, 1.0), 2)
        self.door_open_ratio = round(self._clamp(self.door_open_ratio, 0.0, 1.0), 2)
        self.gripper_closed_ratio = round(self._clamp(self.gripper_closed_ratio, 0.0, 1.0), 2)
        self.chuck_clamped_ratio = round(self._clamp(self.chuck_clamped_ratio, 0.0, 1.0), 2)
        self.spindle_current_a = round(self._clamp(self.spindle_current_a, 0.0, 60.0), 2)
        self.air_pressure_bar = round(self._clamp(self.air_pressure_bar, 0.0, 10.0), 2)
        self.infeed_part_progress = round(self._clamp(self.infeed_part_progress, 0.0, 1.0), 2)
        self.outfeed_part_progress = round(self._clamp(self.outfeed_part_progress, 0.0, 1.0), 2)

    def read_plant_sensors(self) -> dict[str, Any]:
        spindle_zero = self.spindle_current_a <= 0.01 and not self.spindle_run and self._spindle_stop_delay_s <= 0.0

        return {
            "sensor.door_open_ls": self.door_open_ratio >= 0.95,
            "sensor.door_closed_ls": self.door_open_ratio <= 0.05,
            "sensor.chuck_clamped": self.chuck_clamped_ratio >= 0.95,
            "sensor.spindle_zero_speed": spindle_zero,
            "sensor.arm_home": self.arm_extend_ratio <= 0.05,
            "sensor.arm_in_pos": self.arm_extend_ratio >= 0.95,
            "sensor.spindle_current": round(self.spindle_current_a, 2),
            "sensor.air_pressure": round(self.air_pressure_bar, 2),
        }

    def export_custom_state(self) -> dict[str, Any]:
        if self.arm_has_raw:
            arm_payload = "raw"
        elif self.arm_has_finished:
            arm_payload = "finished"
        else:
            arm_payload = "none"

        if self.chuck_has_raw:
            chuck_payload = "raw"
        elif self.chuck_has_finished:
            chuck_payload = "finished"
        else:
            chuck_payload = "none"

        return {
            "door_open_ratio": round(self.door_open_ratio, 2),
            "arm_extend_ratio": round(self.arm_extend_ratio, 2),
            "gripper_closed_ratio": round(self.gripper_closed_ratio, 2),
            "chuck_clamped_ratio": round(self.chuck_clamped_ratio, 2),
            "spindle_running": bool(self.spindle_run),
            "coolant_on": bool(self.spindle_run),
            "sparks_on": bool(self.spindle_run and self.spindle_current_a >= 18.0),
            "air_pressure_bar": round(self.air_pressure_bar, 2),
            "spindle_current_a": round(self.spindle_current_a, 2),
            "infeed_stock": int(self.infeed_stock),
            "outfeed_count": int(self.outfeed_count),
            "completed_count": int(self._completed_count),
            "infeed_ready_part": bool(self.infeed_ready_part),
            "infeed_part_progress": round(self.infeed_part_progress, 2),
            "outfeed_part_progress": round(self.outfeed_part_progress, 2),
            "arm_payload": arm_payload,
            "chuck_payload": chuck_payload,
            "door_jammed": bool(self.is_fault("door_jam")),
            "low_air_fault_active": bool(self.is_fault("low_air_pressure")),
            "spindle_overcurrent_active": bool(self.is_fault("spindle_overcurrent")),
            "light_curtain_ok": not bool(self.is_fault("light_curtain_blocked")),
            "estop_ok": not bool(self.estop_latched or self.is_fault("estop_pressed")),
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        if action == "feed_part":
            add_qty = int(payload.get("count", 1)) if isinstance(payload, dict) else 1
            add_qty = max(1, min(20, add_qty))
            self.infeed_stock += add_qty
            if not self.infeed_ready_part and self.infeed_stock > 0 and self.infeed_part_progress <= 0.0:
                self.infeed_part_progress = 0.0
        elif action == "clear_output":
            self.outfeed_count = 0
            self.outfeed_part_progress = 0.0

    def _transfer_logic(self) -> None:
        arm_in_pos = self.arm_extend_ratio >= 0.95
        arm_home = self.arm_extend_ratio <= 0.05
        door_open = self.door_open_ratio >= 0.95
        chuck_clamped = self.chuck_clamped_ratio >= 0.95
        gripper_closed = self.gripper_closed_ratio >= 0.8

        if arm_in_pos and door_open and gripper_closed and not self.arm_has_raw and not self.arm_has_finished:
            if self.infeed_ready_part:
                self.infeed_ready_part = False
                self.infeed_part_progress = 0.0
                self.arm_has_raw = True
            elif self.chuck_has_finished:
                self.chuck_has_finished = False
                self.arm_has_finished = True

        if arm_in_pos and door_open and self.arm_has_raw and chuck_clamped:
            self.arm_has_raw = False

        if arm_in_pos and door_open and self.arm_has_finished and self._cmd_outfeed_run:
            self.arm_has_finished = False
            self.outfeed_part_progress = max(0.2, self.outfeed_part_progress)

        if arm_home and chuck_clamped and self.arm_has_raw and not self.chuck_has_raw and not self.chuck_has_finished:
            self.arm_has_raw = False
            self.chuck_has_raw = True

        if self.spindle_run and self.chuck_has_raw:
            self.chuck_has_raw = False
            self.chuck_has_finished = True

    def _conveyor_logic(self, dt_s: float, motion_blocked: bool) -> None:
        if not motion_blocked and self._cmd_infeed_run and not self.infeed_ready_part and self.infeed_stock > 0:
            self.infeed_part_progress += 1.0 * dt_s
            if self.infeed_part_progress >= 0.95:
                self.infeed_part_progress = 1.0
                self.infeed_ready_part = True
                self.infeed_stock = max(0, self.infeed_stock - 1)
        elif not self.infeed_ready_part and self.infeed_part_progress > 0.0:
            self.infeed_part_progress = self.infeed_part_progress

        if not motion_blocked and self._cmd_outfeed_run and self.outfeed_part_progress > 0.0:
            self.outfeed_part_progress += 1.2 * dt_s
            if self.outfeed_part_progress >= 0.95:
                self.outfeed_part_progress = 0.0
                self.outfeed_count += 1
                self._completed_count += 1

    @staticmethod
    def _clamp(v: float, lo: float, hi: float) -> float:
        return max(lo, min(hi, v))

    @staticmethod
    def _move_towards(cur: float, target: float, step: float) -> float:
        if cur < target:
            return min(cur + step, target)
        return max(cur - step, target)