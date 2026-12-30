from __future__ import annotations
import math
from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    SOLAR_TRACK_START_THRESHOLD_WM2 = 150.0
    SOLAR_TRACK_STOP_THRESHOLD_WM2 = 80.0
    WIND_STOW_THRESHOLD_MS = 18.0
    WIND_RECOVERY_DELAY_S = 6.0
    PRECHECK_DELAY_S = 3.0
    STOW_TIMEOUT_S = 12.0
    SOLAR_START_HYST_WM2 = 30.0
    SOLAR_STOP_HYST_WM2 = 20.0
    WIND_HYST_MS = 3.0
    AZ_DEADBAND_DEG = 1.5
    EL_DEADBAND_DEG = 1.5

    STATE_IDLE = 0
    STATE_PRECHECK = 10
    STATE_TRACKING = 20
    STATE_WIND_STOW = 30
    STATE_NIGHT_PARK = 40
    STATE_ALARM = 90

    def reset_plant(self) -> None:
        self._cmd_az_fwd = False
        self._cmd_az_rev = False
        self._cmd_tilt_up = False
        self._cmd_tilt_down = False
        self._cmd_inverter_enable = False

        self._azimuth_deg = 0.0
        self._elevation_deg = 0.0

        self._solar_irradiance_wm2 = 60.0
        self._wind_speed_ms = 4.0

        self._sun_phase = 0.02
        self._sun_cycle_speed = 0.10
        self._sunrise_boost_s = 0.0
        self._manual_stow_request_hold_s = 0.0
        self._forced_wind_stow_hold_s = 0.0

        self._tracking_elapsed_s = 0.0
        self._precheck_seen_s = 0.0
        self._wind_stow_elapsed_s = 0.0
        self._night_elapsed_s = 0.0
        self._wind_below_threshold_s = 0.0

        self._last_known_state = self.STATE_IDLE
        self._cycle_count_latched_this_night = False

        self._estimated_power_kw = 0.0
        self._inverter_online = False

        self._question_tbd = [
            "TBD-1001: 請確認追日啟動日照閾值是否維持 150 W/m²？",
            "TBD-1002: 請確認追日停止日照閾值是否維持 80 W/m²？",
            "TBD-1003: 請確認防風收折觸發風速是否維持 18 m/s？",
            "TBD-1004: 請確認防風恢復延時是否維持 6 s？",
            "TBD-1005: 請確認預檢延時是否維持 3 s？",
            "TBD-1006: 請確認收折逾時時間是否維持 12 s？",
        ]

        self._completed_count = 0

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self._cmd_az_fwd = bool(plant_cmds.get("actuator.azimuth_fwd", False))
        self._cmd_az_rev = bool(plant_cmds.get("actuator.azimuth_rev", False))
        self._cmd_tilt_up = bool(plant_cmds.get("actuator.tilt_up", False))
        self._cmd_tilt_down = bool(plant_cmds.get("actuator.tilt_down", False))
        self._cmd_inverter_enable = bool(plant_cmds.get("actuator.inverter_enable", False))

        if self._cmd_az_fwd and self._cmd_az_rev:
            self._cmd_az_fwd = False
            self._cmd_az_rev = False

        if self._cmd_tilt_up and self._cmd_tilt_down:
            self._cmd_tilt_up = False
            self._cmd_tilt_down = False

    def step_plant(self, dt_s: float) -> None:
        dt_s = max(0.0, float(dt_s))

        if self._manual_stow_request_hold_s > 0.0:
            self._manual_stow_request_hold_s = max(0.0, self._manual_stow_request_hold_s - dt_s)
        if self._forced_wind_stow_hold_s > 0.0:
            self._forced_wind_stow_hold_s = max(0.0, self._forced_wind_stow_hold_s - dt_s)
        if self._sunrise_boost_s > 0.0:
            self._sunrise_boost_s = max(0.0, self._sunrise_boost_s - dt_s)

        self._advance_environment(dt_s)

        state = self._safe_get_plc_state()
        self._last_known_state = state

        if self._wind_speed_ms <= (self.WIND_STOW_THRESHOLD_MS - self.WIND_HYST_MS):
            self._wind_below_threshold_s += dt_s
        else:
            self._wind_below_threshold_s = 0.0

        if state == self.STATE_PRECHECK:
            self._precheck_seen_s += dt_s
        else:
            self._precheck_seen_s = 0.0

        if state == self.STATE_TRACKING:
            self._tracking_elapsed_s += dt_s
            self._cycle_count_latched_this_night = False
            self._night_elapsed_s = 0.0
        elif state == self.STATE_WIND_STOW:
            self._wind_stow_elapsed_s += dt_s
        elif state == self.STATE_NIGHT_PARK:
            self._night_elapsed_s += dt_s
            self._wind_stow_elapsed_s = 0.0
            if not self._cycle_count_latched_this_night:
                self._completed_count += 1
                self._cycle_count_latched_this_night = True
        else:
            self._wind_stow_elapsed_s = 0.0
            if state != self.STATE_NIGHT_PARK:
                self._night_elapsed_s = 0.0

        self._simulate_mechanics(dt_s, state)
        self._simulate_inverter_and_power(state)
        self._apply_internal_fault_behaviour(state)

    def read_plant_sensors(self) -> dict[str, Any]:
        stow_home_ls = self._elevation_deg <= self.EL_DEADBAND_DEG

        return {
            "panel.start_pb": False,
            "panel.stop_pb_pressed": False,
            "panel.reset_pb": False,
            "panel.estop_latched": bool(getattr(self, "estop_latched", False)),
            "panel.stow_req_pb": self._manual_stow_request_hold_s > 0.0,
            "sensor.stow_home_ls": stow_home_ls,
            "sensor.solar_irradiance_wm2": round(self._clamp(self._solar_irradiance_wm2, 0.0, 1200.0), 2),
            "sensor.wind_speed_ms": round(self._clamp(self._wind_speed_ms, 0.0, 35.0), 2),
            "sensor.azimuth_deg": round(self._clamp(self._azimuth_deg, -90.0, 90.0), 2),
            "sensor.elevation_deg": round(self._clamp(self._elevation_deg, 0.0, 85.0), 2),
        }

    def export_custom_state(self) -> dict[str, Any]:
        state = self._safe_get_plc_state()
        stow_home_ls = self._elevation_deg <= self.EL_DEADBAND_DEG
        target_az, target_el = self._compute_sun_targets(self._solar_irradiance_wm2)

        return {
            "estimated_power_kw": round(self._estimated_power_kw, 2),
            "state": int(state),
            "state_name": self._state_name(state),
            "azimuth_deg": round(self._azimuth_deg, 2),
            "elevation_deg": round(self._elevation_deg, 2),
            "target_azimuth_deg": round(target_az, 2),
            "target_elevation_deg": round(target_el, 2),
            "solar_irradiance_wm2": round(self._solar_irradiance_wm2, 2),
            "wind_speed_ms": round(self._wind_speed_ms, 2),
            "stow_home_ls": bool(stow_home_ls),
            "inverter_online": bool(self._inverter_online),
            "azimuth_drive_fwd": bool(self._cmd_az_fwd),
            "azimuth_drive_rev": bool(self._cmd_az_rev),
            "tilt_drive_up": bool(self._cmd_tilt_up),
            "tilt_drive_down": bool(self._cmd_tilt_down),
            "manual_stow_request": bool(self._manual_stow_request_hold_s > 0.0),
            "wind_recovered": bool(self._wind_below_threshold_s >= self.WIND_RECOVERY_DELAY_S),
            "tracking_elapsed_s": round(self._tracking_elapsed_s, 2),
            "wind_stow_elapsed_s": round(self._wind_stow_elapsed_s, 2),
            "night_elapsed_s": round(self._night_elapsed_s, 2),
            "sun_phase": round(self._sun_phase, 2),
            "tbd_questions": list(self._question_tbd),
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        if action == "simulate_sunrise":
            self._sun_phase = 0.22
            self._sunrise_boost_s = 8.0
            self._solar_irradiance_wm2 = max(self._solar_irradiance_wm2, 240.0)
            self._wind_speed_ms = min(self._wind_speed_ms, 8.0)
        elif action == "trigger_wind_stow":
            self._forced_wind_stow_hold_s = 8.0
            self._wind_speed_ms = max(self._wind_speed_ms, 22.0)
            self._manual_stow_request_hold_s = max(self._manual_stow_request_hold_s, 1.0)

    def _advance_environment(self, dt_s: float) -> None:
        self._sun_phase += self._sun_cycle_speed * dt_s
        if self._sun_phase >= 1.0:
            self._sun_phase -= math.floor(self._sun_phase)

        daylight = math.sin(math.pi * self._sun_phase)
        daylight = max(0.0, daylight)

        solar = 1200.0 * (daylight ** 1.2)

        if self._sunrise_boost_s > 0.0:
            solar = max(solar, 220.0 + 180.0 * min(1.0, self._sunrise_boost_s / 8.0))

        base_wind = 6.0 + 3.5 * math.sin(2.0 * math.pi * self._sun_phase + 0.8)
        gust = 1.2 * math.sin(9.0 * self._sun_phase + 1.7)
        wind = base_wind + gust

        if self._forced_wind_stow_hold_s > 0.0:
            wind = max(wind, 21.0)

        wind = self._clamp(wind, 0.0, 35.0)

        self._solar_irradiance_wm2 = round(self._clamp(solar, 0.0, 1200.0), 2)
        self._wind_speed_ms = round(wind, 2)

    def _simulate_mechanics(self, dt_s: float, state: int) -> None:
        east_limit_ok = not self.is_fault("east_limit_trip")
        west_limit_ok = not self.is_fault("west_limit_trip")
        tilt_limit_ok = not self.is_fault("tilt_max_limit_trip")

        motor_power_ok = (not getattr(self, "estop_latched", False))

        az_speed = 18.0
        tilt_speed = 22.0

        az_fwd = self._cmd_az_fwd and motor_power_ok and east_limit_ok and not self._cmd_az_rev
        az_rev = self._cmd_az_rev and motor_power_ok and west_limit_ok and not self._cmd_az_fwd
        tilt_up = self._cmd_tilt_up and motor_power_ok and tilt_limit_ok and not self._cmd_tilt_down
        tilt_down = self._cmd_tilt_down and motor_power_ok and not self._cmd_tilt_up

        if az_fwd:
            self._azimuth_deg += az_speed * dt_s
        elif az_rev:
            self._azimuth_deg -= az_speed * dt_s
        else:
            self._azimuth_deg += self._return_to_zero_bias(state, dt_s, axis="az")

        if tilt_up:
            self._elevation_deg += tilt_speed * dt_s
        elif tilt_down:
            self._elevation_deg -= tilt_speed * dt_s
        else:
            self._elevation_deg += self._return_to_zero_bias(state, dt_s, axis="el")

        self._azimuth_deg = round(self._clamp(self._azimuth_deg, -90.0, 90.0), 2)
        self._elevation_deg = round(self._clamp(self._elevation_deg, 0.0, 85.0), 2)

    def _simulate_inverter_and_power(self, state: int) -> None:
        inverter_fault_ok = not self.is_fault("inverter_fault")
        stop_ok = not getattr(self, "stop_latched", False) if hasattr(self, "stop_latched") else True
        estop_ok = not getattr(self, "estop_latched", False)

        should_run = (
            state == self.STATE_TRACKING
            and self._cmd_inverter_enable
            and inverter_fault_ok
            and stop_ok
            and estop_ok
            and self._wind_speed_ms < self.WIND_STOW_THRESHOLD_MS
        )
        self._inverter_online = bool(should_run)

        if not self._inverter_online:
            self._estimated_power_kw = 0.0
            return

        target_az, target_el = self._compute_sun_targets(self._solar_irradiance_wm2)
        az_err = abs(self._azimuth_deg - target_az)
        el_err = abs(self._elevation_deg - target_el)

        az_eff = max(0.0, 1.0 - az_err / 45.0)
        el_eff = max(0.0, 1.0 - el_err / 35.0)
        orient_eff = math.sqrt(az_eff * el_eff)
        irradiance_eff = self._solar_irradiance_wm2 / 1200.0

        rated_kw = 120.0
        power = rated_kw * irradiance_eff * orient_eff
        self._estimated_power_kw = round(self._clamp(power, 0.0, rated_kw), 2)

    def _apply_internal_fault_behaviour(self, state: int) -> None:
        if state == self.STATE_WIND_STOW and self._wind_stow_elapsed_s > self.STOW_TIMEOUT_S:
            pass

    def _compute_sun_targets(self, solar_wm2: float) -> tuple[float, float]:
        if solar_wm2 < self.SOLAR_TRACK_START_THRESHOLD_WM2:
            return 0.0, 0.0

        span = 1200.0 - self.SOLAR_TRACK_START_THRESHOLD_WM2
        az = ((solar_wm2 - self.SOLAR_TRACK_START_THRESHOLD_WM2) * 180.0 / span) - 90.0
        el = (solar_wm2 - self.SOLAR_TRACK_START_THRESHOLD_WM2) * 85.0 / span

        az = self._clamp(az, -90.0, 90.0)
        el = self._clamp(el, 0.0, 85.0)
        return az, el

    def _return_to_zero_bias(self, state: int, dt_s: float, axis: str) -> float:
        if state not in (self.STATE_WIND_STOW, self.STATE_NIGHT_PARK):
            return 0.0

        if axis == "az":
            if abs(self._azimuth_deg) <= 0.03:
                return 0.0
            speed = min(6.0 * dt_s, abs(self._azimuth_deg))
            return -speed if self._azimuth_deg > 0.0 else speed

        if axis == "el":
            if self._elevation_deg <= 0.03:
                return 0.0
            speed = min(8.0 * dt_s, self._elevation_deg)
            return -speed

        return 0.0

    def _safe_get_plc_state(self) -> int:
        for name in ("state", "State", "cell_state", "plc_state"):
            value = getattr(self, name, None)
            if isinstance(value, (int, float)):
                return int(value)

        ws = getattr(self, "world_state", None)
        if isinstance(ws, dict):
            for key in ("state", "State", "cell_state", "plc_state"):
                value = ws.get(key)
                if isinstance(value, (int, float)):
                    return int(value)

        return self._last_known_state if hasattr(self, "_last_known_state") else self.STATE_IDLE

    def _state_name(self, state: int) -> str:
        return {
            self.STATE_IDLE: "IDLE",
            self.STATE_PRECHECK: "PRECHECK",
            self.STATE_TRACKING: "TRACKING",
            self.STATE_WIND_STOW: "WIND_STOW",
            self.STATE_NIGHT_PARK: "NIGHT_PARK",
            self.STATE_ALARM: "ALARM",
        }.get(state, "UNKNOWN")

    def _clamp(self, value: float, low: float, high: float) -> float:
        return max(low, min(high, value))