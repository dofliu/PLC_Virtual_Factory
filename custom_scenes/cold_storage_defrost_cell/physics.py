from __future__ import annotations
import math
from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    STATE_IDLE = 0
    STATE_COOLING = 10
    STATE_PUMP_DOWN = 20
    STATE_DEFROST = 30
    STATE_DRIP = 40
    STATE_RECOOL = 50
    STATE_ALARM = 90

    ROOM_TEMP_SP = -18.0
    ROOM_TEMP_HYST = 2.0
    DEFROST_END_COIL_TEMP = 15.0
    FAN_RESTART_COIL_TEMP = -2.0

    COOLING_STAGE_TIME_S = 12.0
    PUMP_DOWN_TIME_S = 4.0
    DRIP_DELAY_TIME_S = 4.0
    MAX_DEFROST_TIME_S = 25.0
    LOW_SUCTION_PRESS_TRIP = 0.2
    LOW_PRESS_TRIP_DELAY_S = 2.0

    ROOM_MIN = -30.0
    ROOM_MAX = 30.0
    COIL_MIN = -30.0
    COIL_MAX = 30.0
    PRESS_MIN = 0.0
    PRESS_MAX = 10.0

    START_PULSE_S = 0.08
    RESET_PULSE_S = 0.08
    STOP_PULSE_S = 0.08

    def reset_plant(self) -> None:
        self._cmd_liquid_solenoid = False
        self._cmd_compressor_run = False
        self._cmd_defrost_heater = False
        self._cmd_evap_fan = False
        self._cmd_air_curtain_fan = False

        self._start_pb_s = 0.0
        self._reset_pb_s = 0.0
        self._stop_pb_s = 0.0

        self._door_target_open = False
        self.door_pos = 0.0
        self._door_speed_per_s = 2.0

        self.room_temp_c = -15.5
        self.coil_temp_c = -12.0
        self.suction_press_bar = 2.0

        self.frost_level = 0.28
        self.water_level = 0.0

        self._manual_klixon_trip = False
        self._manual_compressor_trip = False

        self._state_est = self.STATE_IDLE
        self._state_elapsed_s = 0.0
        self._low_press_elapsed_s = 0.0
        self._defrost_elapsed_s = 0.0
        self._cooling_elapsed_s = 0.0
        self._pump_elapsed_s = 0.0
        self._drip_elapsed_s = 0.0
        self._recool_elapsed_s = 0.0

        self._sensor_fault_active = False
        self._completed_count = 0
        self._cycle_latched = False
        self._sim_time_s = 0.0

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self._cmd_liquid_solenoid = bool(plant_cmds.get("actuator.liquid_solenoid", False))
        self._cmd_compressor_run = bool(plant_cmds.get("actuator.compressor_run", False))
        self._cmd_defrost_heater = bool(plant_cmds.get("actuator.defrost_heater", False))
        self._cmd_evap_fan = bool(plant_cmds.get("actuator.evap_fan", False))
        self._cmd_air_curtain_fan = bool(plant_cmds.get("actuator.air_curtain_fan", False))

    def step_plant(self, dt_s: float) -> None:
        dt_s = max(0.0, float(dt_s))
        if dt_s <= 0.0:
            return

        self._sim_time_s += dt_s
        self._tick_buttons(dt_s)
        self._move_door(dt_s)

        estop_trip = bool(self.estop_latched or self.is_fault("estop_trip"))
        klixon_trip = bool(self.is_fault("klixon_overtemp_trip") or self._manual_klixon_trip)
        compressor_trip = bool(self.is_fault("compressor_overload_trip") or self._manual_compressor_trip)

        door_closed = self.door_pos <= 0.05
        door_open = not door_closed

        liquid_cmd = self._cmd_liquid_solenoid and not estop_trip
        compressor_cmd = self._cmd_compressor_run and not estop_trip and not compressor_trip
        heater_cmd = self._cmd_defrost_heater and not estop_trip and not klixon_trip
        evap_fan_cmd = self._cmd_evap_fan and not estop_trip and door_closed
        air_curtain_cmd = self._cmd_air_curtain_fan and not estop_trip and door_open

        if self.suction_press_bar < self.LOW_SUCTION_PRESS_TRIP and not heater_cmd and not (compressor_cmd and not liquid_cmd):
            self._low_press_elapsed_s += dt_s
        else:
            self._low_press_elapsed_s = 0.0

        self._update_state_estimate(
            dt_s=dt_s,
            estop_trip=estop_trip,
            klixon_trip=klixon_trip,
            compressor_trip=compressor_trip,
            liquid_cmd=liquid_cmd,
            compressor_cmd=compressor_cmd,
            heater_cmd=heater_cmd,
        )

        outside_temp_c = 22.0
        room_target = self.room_temp_c
        coil_target = self.coil_temp_c
        press_target = self.suction_press_bar

        if heater_cmd:
            coil_target = 18.0 + 2.0 * self.frost_level
            room_target = -7.0 + 4.0 * self.water_level
            press_target = 0.8
            self.frost_level = max(0.0, self.frost_level - 0.18 * dt_s)
            self.water_level = min(1.0, self.water_level + 0.22 * dt_s)

        elif compressor_cmd and liquid_cmd:
            if self._state_est == self.STATE_RECOOL:
                coil_target = -12.0
                room_target = -16.0 if door_closed else -10.0
                press_target = 1.7
                self.frost_level = min(1.0, self.frost_level + 0.008 * dt_s)
            else:
                coil_target = -24.0 + 6.0 * self.frost_level
                room_target = self.ROOM_TEMP_SP if evap_fan_cmd else -14.0
                press_target = 1.6 + 0.8 * (1.0 - self.frost_level)
                self.frost_level = min(1.0, self.frost_level + (0.03 if evap_fan_cmd else 0.01) * dt_s)
            self.water_level = max(0.0, self.water_level - 0.10 * dt_s)

        elif compressor_cmd and not liquid_cmd:
            coil_target = max(-28.0, self.coil_temp_c - 8.0)
            room_target = self.room_temp_c + (0.10 if door_closed else 0.30) * dt_s
            press_target = 0.12
            self.frost_level = min(1.0, self.frost_level + 0.004 * dt_s)
            self.water_level = max(0.0, self.water_level - 0.06 * dt_s)

        else:
            if door_open:
                room_target = min(outside_temp_c, max(-2.0, self.room_temp_c + 2.5))
                coil_target = min(6.0, max(-1.0, self.coil_temp_c + 2.0))
            else:
                room_target = -10.0
                coil_target = -6.0
            press_target = 1.0
            if self.room_temp_c < -8.0:
                self.frost_level = min(1.0, self.frost_level + 0.006 * dt_s)
            self.water_level = max(0.0, self.water_level - 0.12 * dt_s)

        if self._state_est == self.STATE_DRIP:
            coil_target = max(coil_target, 8.0)
            room_target = max(room_target, -8.0)
            press_target = 0.7
            self.water_level = max(0.0, self.water_level - 0.18 * dt_s)

        if door_open:
            room_target = max(room_target, -4.0)
            if not heater_cmd:
                coil_target = max(coil_target, -2.0)

        coil_rate = self._coil_rate_per_s(heater_cmd, compressor_cmd, liquid_cmd)
        room_rate = 0.32 if door_open else 0.16
        press_rate = 1.6 if (compressor_cmd and not liquid_cmd) else 1.2

        self.coil_temp_c = self._approach(self.coil_temp_c, coil_target, coil_rate, dt_s)
        self.room_temp_c = self._approach(self.room_temp_c, room_target, room_rate, dt_s)
        self.suction_press_bar = self._approach(self.suction_press_bar, press_target, press_rate, dt_s)

        if heater_cmd and self.coil_temp_c >= 24.0:
            self._manual_klixon_trip = True

        self._sensor_fault_active = (
            self.room_temp_c < -45.0
            or self.room_temp_c > 60.0
            or self.coil_temp_c < -45.0
            or self.coil_temp_c > 60.0
            or self.suction_press_bar < -0.1
            or self.suction_press_bar > 20.0
        )

        if self._state_est == self.STATE_RECOOL and self.coil_temp_c <= self.FAN_RESTART_COIL_TEMP and not self._cycle_latched:
            self._completed_count += 1
            self._cycle_latched = True

        if self._state_est != self.STATE_RECOOL:
            self._cycle_latched = False

        self.room_temp_c = round(self._clamp(self.room_temp_c, self.ROOM_MIN, self.ROOM_MAX), 2)
        self.coil_temp_c = round(self._clamp(self.coil_temp_c, self.COIL_MIN, self.COIL_MAX), 2)
        self.suction_press_bar = round(self._clamp(self.suction_press_bar, self.PRESS_MIN, self.PRESS_MAX), 2)
        self.frost_level = round(self._clamp(self.frost_level, 0.0, 1.0), 2)
        self.water_level = round(self._clamp(self.water_level, 0.0, 1.0), 2)
        self.door_pos = round(self._clamp(self.door_pos, 0.0, 1.0), 2)

    def read_plant_sensors(self) -> dict[str, Any]:
        return {
            "panel.start_pb": self._start_pb_s > 0.0,
            "panel.stop_pb_pressed": self._stop_pb_s > 0.0,
            "panel.reset_pb": self._reset_pb_s > 0.0,
            "panel.estop_latched": bool(self.estop_latched or self.is_fault("estop_trip")),
            "sensor.door_closed_ls": bool(self.door_pos <= 0.05),
            "sensor.room_temp_c": float(round(self.room_temp_c, 2)),
            "sensor.coil_temp_c": float(round(self.coil_temp_c, 2)),
            "sensor.suction_press_bar": float(round(self.suction_press_bar, 2)),
        }

    def export_custom_state(self) -> dict[str, Any]:
        estop_trip = bool(self.estop_latched or self.is_fault("estop_trip"))
        klixon_trip = bool(self.is_fault("klixon_overtemp_trip") or self._manual_klixon_trip)
        compressor_trip = bool(self.is_fault("compressor_overload_trip") or self._manual_compressor_trip)
        door_closed = self.door_pos <= 0.05
        door_open = not door_closed

        return {
            "scene_id": "cold_storage_defrost_cell",
            "state": int(self._state_est),
            "AI_RoomTempC": float(round(self.room_temp_c, 2)),
            "AI_CoilTempC": float(round(self.coil_temp_c, 2)),
            "AI_SuctionPressBar": float(round(self.suction_press_bar, 2)),
            "C_CycleCount": int(self._completed_count),
            "door_open": bool(door_open),
            "door_closed": bool(door_closed),
            "door_pos": float(round(self.door_pos, 2)),
            "frost_level": float(round(self.frost_level, 2)),
            "water_level": float(round(self.water_level, 2)),
            "compressor_on": bool(self._cmd_compressor_run and not estop_trip and not compressor_trip),
            "liquid_solenoid_on": bool(self._cmd_liquid_solenoid and not estop_trip),
            "defrost_heater_on": bool(self._cmd_defrost_heater and not estop_trip and not klixon_trip),
            "evap_fan_on": bool(self._cmd_evap_fan and not estop_trip and door_closed),
            "air_curtain_on": bool(self._cmd_air_curtain_fan and not estop_trip and door_open),
            "klixon_tripped": bool(klixon_trip),
            "compressor_ol_tripped": bool(compressor_trip),
            "analog_sensor_fault": bool(self._sensor_fault_active),
            "low_press_elapsed_s": float(round(self._low_press_elapsed_s, 2)),
            "state_elapsed_s": float(round(self._state_elapsed_s, 2)),
            "cooling_elapsed_s": float(round(self._cooling_elapsed_s, 2)),
            "pump_elapsed_s": float(round(self._pump_elapsed_s, 2)),
            "defrost_elapsed_s": float(round(self._defrost_elapsed_s, 2)),
            "drip_elapsed_s": float(round(self._drip_elapsed_s, 2)),
            "recool_elapsed_s": float(round(self._recool_elapsed_s, 2)),
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        if action == "toggle_door":
            self._door_target_open = not self._door_target_open
            return

        if action == "inject_frost":
            amount = payload.get("amount", 0.2)
            try:
                amount = float(amount)
            except Exception:
                amount = 0.2
            amount = self._clamp(amount, 0.05, 0.6)
            self.frost_level = round(self._clamp(self.frost_level + amount, 0.0, 1.0), 2)
            self.coil_temp_c = round(self._clamp(self.coil_temp_c - 3.0 * amount, self.COIL_MIN, self.COIL_MAX), 2)
            return

    def _pulse_start(self) -> None:
        self._start_pb_s = max(self._start_pb_s, self.START_PULSE_S)

    def _tick_buttons(self, dt_s: float) -> None:
        if self._start_pb_s > 0.0:
            self._start_pb_s = max(0.0, self._start_pb_s - dt_s)
        if self._reset_pb_s > 0.0:
            self._reset_pb_s = max(0.0, self._reset_pb_s - dt_s)
        if self._stop_pb_s > 0.0:
            self._stop_pb_s = max(0.0, self._stop_pb_s - dt_s)

    def _move_door(self, dt_s: float) -> None:
        target = 1.0 if self._door_target_open else 0.0
        if self.door_pos < target:
            self.door_pos = min(target, self.door_pos + self._door_speed_per_s * dt_s)
        elif self.door_pos > target:
            self.door_pos = max(target, self.door_pos - self._door_speed_per_s * dt_s)

    def _update_state_estimate(
        self,
        dt_s: float,
        estop_trip: bool,
        klixon_trip: bool,
        compressor_trip: bool,
        liquid_cmd: bool,
        compressor_cmd: bool,
        heater_cmd: bool,
    ) -> None:
        prev_state = self._state_est

        if estop_trip:
            self._state_est = self.STATE_ALARM
        elif klixon_trip:
            self._state_est = self.STATE_ALARM
        elif compressor_trip:
            self._state_est = self.STATE_ALARM
        elif self._sensor_fault_active:
            self._state_est = self.STATE_ALARM
        elif self._low_press_elapsed_s >= self.LOW_PRESS_TRIP_DELAY_S:
            self._state_est = self.STATE_ALARM
        else:
            if heater_cmd:
                self._state_est = self.STATE_DEFROST
            elif compressor_cmd and not liquid_cmd:
                self._state_est = self.STATE_PUMP_DOWN
            elif compressor_cmd and liquid_cmd:
                if prev_state in (self.STATE_DRIP, self.STATE_RECOOL):
                    self._state_est = self.STATE_RECOOL
                else:
                    self._state_est = self.STATE_COOLING
            else:
                if prev_state == self.STATE_DEFROST:
                    self._state_est = self.STATE_DRIP
                elif prev_state == self.STATE_DRIP and self._drip_elapsed_s < (self.DRIP_DELAY_TIME_S + 0.5):
                    self._state_est = self.STATE_DRIP
                else:
                    self._state_est = self.STATE_IDLE

        if self._state_est != prev_state:
            self._state_elapsed_s = 0.0
        else:
            self._state_elapsed_s += dt_s

        if self._state_est == self.STATE_COOLING:
            self._cooling_elapsed_s += dt_s
        else:
            self._cooling_elapsed_s = 0.0

        if self._state_est == self.STATE_PUMP_DOWN:
            self._pump_elapsed_s += dt_s
        else:
            self._pump_elapsed_s = 0.0

        if self._state_est == self.STATE_DEFROST:
            self._defrost_elapsed_s += dt_s
        else:
            self._defrost_elapsed_s = 0.0

        if self._state_est == self.STATE_DRIP:
            self._drip_elapsed_s += dt_s
        else:
            self._drip_elapsed_s = 0.0

        if self._state_est == self.STATE_RECOOL:
            self._recool_elapsed_s += dt_s
        else:
            self._recool_elapsed_s = 0.0

    def _coil_rate_per_s(self, heater: bool, compressor: bool, liquid: bool) -> float:
        if heater:
            return 0.85
        if compressor and liquid:
            if self._state_est == self.STATE_RECOOL:
                return 0.65
            return 0.30
        if compressor and not liquid:
            return 0.42
        if self._state_est == self.STATE_DRIP:
            return 0.20
        return 0.12

    @staticmethod
    def _approach(current: float, target: float, rate_per_s: float, dt_s: float) -> float:
        if rate_per_s <= 0.0 or dt_s <= 0.0:
            return current
        alpha = 1.0 - math.exp(-rate_per_s * dt_s)
        return current + (target - current) * alpha

    @staticmethod
    def _clamp(value: float, low: float, high: float) -> float:
        return max(low, min(high, value))