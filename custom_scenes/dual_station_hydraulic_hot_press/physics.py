from __future__ import annotations

import math
from typing import Any

from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    """雙工位液壓熱壓成型沖床數位孿生物理模型。"""

    # ---------------------------------------------------------
    # 機構參數：位置採 0.0～1.0 正規化行程
    # ---------------------------------------------------------
    FEED_EXTEND_TIME = 0.26
    FEED_RETRACT_TIME = 0.22
    PRESS_DOWN_TIME = 0.38
    PRESS_UP_TIME = 0.32
    EJECT_EXTEND_TIME = 0.24
    EJECT_RETRACT_TIME = 0.20

    FEED_STROKE_MM = 650.0
    PRESS_STROKE_MM = 350.0
    EJECT_STROKE_MM = 480.0

    # 液壓系統
    PUMP_START_TIME = 0.12
    PUMP_RATED_RPM = 1450.0
    PRESSURE_TARGET = 102.0
    PRESSURE_BUILD_RATE = 420.0
    PRESSURE_RELEASE_RATE = 600.0
    PRESSURE_PASSIVE_RELEASE_RATE = 85.0
    PRESSURE_APPROACH = 3.0
    PRESSURE_RETURN = 2.0
    PRESSURE_MAX = 250.0
    PRESSURE_RELEASE_LIMIT = 5.0

    # 熱力系統
    AMBIENT_TEMP = 25.0
    INITIAL_TEMP = 180.0
    HEATER_RATE = 2.80
    THERMAL_LOSS_COEFF = 0.00075
    CONTACT_COOLING_RATE = 0.08
    TEMP_MAX = 300.0
    TEMP_TRIP = 195.0

    # 成型條件
    FORMING_TIME = 1.50
    FORMING_PRESSURE_MIN = 95.0
    FORMING_PRESSURE_MAX = 110.0
    FORMING_TEMP_MIN = 175.0
    FORMING_TEMP_MAX = 185.0

    # 物料與成品容量
    INITIAL_BLANKS_PER_STATION = 12
    MAX_BLANKS_PER_STATION = 100
    CHUTE_CAPACITY = 40
    CHUTE_TRANSFER_TIME = 0.42

    # 數值積分與端點判定
    MAX_SUBSTEP = 0.02
    POSITION_EPSILON = 1.0e-8

    _ACTUATOR_KEYS = (
        "feed_extend",
        "feed_retract",
        "hydraulic_pump",
        "press_down",
        "press_up",
        "press_hold",
        "press_release",
        "mold_heater",
        "eject_extend",
        "eject_retract",
    )

    _HMI_BOOL_KEYS = (
        "auto_running",
        "heating",
        "temperature_ready",
        "pressure_ready",
        "cycle_complete",
        "alarm_active",
    )

    _HMI_INT_KEYS = (
        "alarm_code",
        "cycle_count",
        "product_count",
    )

    _FAULT_IDS = (
        "light_curtain_blocked",
        "safety_not_ready",
        "pump_overload",
        "heater_overtemp",
        "hydraulic_safety_fault",
        "analog_signal_fault",
    )

    # ---------------------------------------------------------
    # 數值工具
    # ---------------------------------------------------------
    @staticmethod
    def _clamp(value: float, lower: float, upper: float) -> float:
        return max(lower, min(upper, value))

    @classmethod
    def _rounded(
        cls,
        value: float,
        lower: float,
        upper: float,
    ) -> float:
        return round(cls._clamp(value, lower, upper), 2)

    @staticmethod
    def _approach(
        value: float,
        target: float,
        max_delta: float,
    ) -> float:
        if value < target:
            return min(target, value + max_delta)
        if value > target:
            return max(target, value - max_delta)
        return target

    @classmethod
    def _move_axis(
        cls,
        position: float,
        target: float,
        travel_time: float,
        dt_s: float,
    ) -> float:
        position = cls._approach(
            position,
            target,
            dt_s / max(0.001, travel_time),
        )

        if position <= cls.POSITION_EPSILON:
            return 0.0

        if position >= 1.0 - cls.POSITION_EPSILON:
            return 1.0

        return cls._clamp(position, 0.0, 1.0)

    @staticmethod
    def _as_bool(value: Any) -> bool:
        if isinstance(value, str):
            return value.strip().lower() in (
                "1",
                "true",
                "yes",
                "on",
            )

        return bool(value)

    @staticmethod
    def _as_int(value: Any, default: int = 0) -> int:
        try:
            return int(value)
        except (TypeError, ValueError, OverflowError):
            return default

    # ---------------------------------------------------------
    # 初始化
    # ---------------------------------------------------------
    def reset_plant(self) -> None:
        # 機構全部位於安全原點。
        # 進料、頂出：0=縮回，1=伸出。
        # 液壓上模：0=上死點，1=下死點。
        self._feed_pos = 0.0
        self._press_pos = 0.0
        self._eject_pos = 0.0

        self._feed_velocity = 0.0
        self._press_velocity = 0.0
        self._eject_velocity = 0.0

        # 液壓系統初始卸壓，泵浦停止。
        self._pressure_bar = 0.0
        self._pump_speed = 0.0
        self._pump_running = False
        self._pump_angle_deg = 0.0

        # 採已預熱的生產待機條件，避免啟動後長時間等待。
        self._temperature_c = self.INITIAL_TEMP
        self._heater_active = False

        # 雙工位獨立庫存。
        self._blanks_a = self.INITIAL_BLANKS_PER_STATION
        self._blanks_b = self.INITIAL_BLANKS_PER_STATION

        # 進料中的胚料及下模工件。
        self._feeding_a = False
        self._feeding_b = False
        self._seated_a = False
        self._seated_b = False
        self._formed_a = False
        self._formed_b = False

        # 同一批工件的生命週期。
        self._batch_active = False
        self._batch_id = 0
        self._batch_ejected = False
        self._batch_counted = False

        # 實際有效保壓與成型進度。
        self._forming_elapsed = 0.0
        self._forming_progress = 0.0
        self._effective_hold = False
        self._forming_complete = False

        # 成品滑槽及累計統計。
        self._output_count = 0
        self._total_ejected = 0
        self._total_cleared = 0
        self._completed_count = 0

        self._chute_transfer_active = False
        self._chute_progress = 0.0
        self._chute_transfer_count = 0

        # 運轉時間及循環節拍。
        self._simulation_time = 0.0
        self._cycle_elapsed = 0.0
        self._last_cycle_time = 0.0
        self._cycle_timing_active = False

        # 獨立安全停止模型。
        # 異常時保持所有軸的位置，不以自動回原點掩蓋異常。
        self._safety_stop_latched = False
        self._restart_inhibit = False
        self._safety_stop_reason = ""

        # PLC 製程請求與 HMI 回饋。
        self._actuator_cmds: dict[str, bool] = {
            key: False for key in self._ACTUATOR_KEYS
        }

        self._hmi_bool: dict[str, bool] = {
            key: False for key in self._HMI_BOOL_KEYS
        }

        self._hmi_int: dict[str, int] = {
            key: 0 for key in self._HMI_INT_KEYS
        }

        self._actual_actuators: dict[str, bool] = {
            key: False for key in self._ACTUATOR_KEYS
        }

        self._previous_cycle_pulse = False
        self._motion_permitted = False
        self._command_conflict = False

    # ---------------------------------------------------------
    # PLC 輸出映射
    # ---------------------------------------------------------
    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        for key in self._ACTUATOR_KEYS:
            self._actuator_cmds[key] = self._as_bool(
                plant_cmds.get(f"actuator.{key}", False)
            )

        for key in self._HMI_BOOL_KEYS:
            self._hmi_bool[key] = self._as_bool(
                plant_cmds.get(f"hmi.{key}", False)
            )

        for key in self._HMI_INT_KEYS:
            value = self._as_int(
                plant_cmds.get(f"hmi.{key}", 0)
            )

            if key == "alarm_code":
                self._hmi_int[key] = max(0, min(32767, value))
            else:
                self._hmi_int[key] = max(0, min(2147483647, value))

        # PLC 循環完成脈衝可能僅維持 10ms (1 scan) 而被 20ms 物理週期略過，
        # 因此同步監測 cycle_complete 脈衝、cycle_count 遞增或頂出後歸位交接。
        cycle_pulse = self._hmi_bool["cycle_complete"]
        cycle_inc = self._hmi_int["cycle_count"] > self._completed_count

        if (cycle_pulse and not self._previous_cycle_pulse) or cycle_inc:
            self._finish_cycle()

        self._previous_cycle_pulse = cycle_pulse

    # ---------------------------------------------------------
    # 感測器與安全條件
    # ---------------------------------------------------------
    def _feed_home(self) -> bool:
        return self._feed_pos <= self.POSITION_EPSILON

    def _feed_extended(self) -> bool:
        return self._feed_pos >= 1.0 - self.POSITION_EPSILON

    def _press_top(self) -> bool:
        return self._press_pos <= self.POSITION_EPSILON

    def _press_bottom(self) -> bool:
        return self._press_pos >= 1.0 - self.POSITION_EPSILON

    def _eject_home(self) -> bool:
        return self._eject_pos <= self.POSITION_EPSILON

    def _eject_extended(self) -> bool:
        return self._eject_pos >= 1.0 - self.POSITION_EPSILON

    def _pressure_released(self) -> bool:
        return round(self._pressure_bar, 2) <= self.PRESSURE_RELEASE_LIMIT

    def _home_ready(self) -> bool:
        return (
            self._feed_home()
            and self._press_top()
            and self._eject_home()
            and self._pressure_released()
        )

    def _chute_clear(self) -> bool:
        # 一次必須能容納完整的雙工位兩件成品。
        return self._output_count + 2 <= self.CHUTE_CAPACITY

    def _blanks_ready(self) -> bool:
        return self._blanks_a > 0 and self._blanks_b > 0

    def _blanks_seated(self) -> bool:
        return self._seated_a and self._seated_b

    def _temperature_in_process_range(self) -> bool:
        return (
            self.FORMING_TEMP_MIN
            <= self._temperature_c
            <= self.FORMING_TEMP_MAX
        )

    def _active_stop_reason(self) -> str:
        if self.estop_latched:
            return "estop"

        for fault_id in self._FAULT_IDS:
            if self.is_fault(fault_id):
                return fault_id

        if self._temperature_c >= self.TEMP_TRIP:
            return "mold_overtemperature"

        if self._pressure_bar >= 130.0:
            return "hydraulic_overpressure"

        return ""

    def _has_command_conflict(self) -> bool:
        cmd = self._actuator_cmds

        movement_count = sum(
            (
                cmd["feed_extend"],
                cmd["feed_retract"],
                cmd["press_down"],
                cmd["press_up"],
                cmd["press_hold"],
                cmd["press_release"],
                cmd["eject_extend"],
                cmd["eject_retract"],
            )
        )

        return movement_count > 1

    def _update_safety(self) -> None:
        reason = self._active_stop_reason()
        alarm_active = self._hmi_bool["alarm_active"]

        if reason:
            self._safety_stop_latched = True
            self._restart_inhibit = True
            self._safety_stop_reason = reason

        elif alarm_active:
            self._restart_inhibit = True

            if not self._safety_stop_reason:
                self._safety_stop_reason = "plc_alarm"

        else:
            # 故障解除後必須先觀察到無動作請求的待機狀態。
            # 不允許沿用遮斷前仍保持為 TRUE 的運轉命令。
            idle_commands = not any(self._actuator_cmds.values())

            if (
                self._restart_inhibit
                and idle_commands
                and not self._hmi_bool["auto_running"]
                and self._home_ready()
            ):
                self._restart_inhibit = False
                self._safety_stop_latched = False
                self._safety_stop_reason = ""

        self._command_conflict = self._has_command_conflict()

        self._motion_permitted = (
            not reason
            and not alarm_active
            and not self._safety_stop_latched
            and not self._restart_inhibit
            and not self._command_conflict
        )

    # ---------------------------------------------------------
    # 工件生命週期
    # ---------------------------------------------------------
    def _begin_batch(self) -> None:
        if self._batch_active:
            return

        if not self._blanks_ready():
            return

        if self._seated_a or self._seated_b:
            return

        self._blanks_a -= 1
        self._blanks_b -= 1

        self._feeding_a = True
        self._feeding_b = True

        self._formed_a = False
        self._formed_b = False

        self._batch_active = True
        self._batch_ejected = False
        self._batch_counted = False
        self._batch_id += 1

        self._forming_elapsed = 0.0
        self._forming_progress = 0.0
        self._forming_complete = False
        self._effective_hold = False

        self._cycle_elapsed = 0.0
        self._cycle_timing_active = True

    def _seat_batch(self) -> None:
        if not self._batch_active:
            return

        if self._feeding_a:
            self._feeding_a = False
            self._seated_a = True

        if self._feeding_b:
            self._feeding_b = False
            self._seated_b = True

    def _eject_batch(self) -> None:
        if not self._batch_active or self._batch_ejected:
            return

        if not self._blanks_seated():
            return

        if not self._forming_complete:
            return

        if not self._chute_clear():
            return

        self._seated_a = False
        self._seated_b = False
        self._formed_a = False
        self._formed_b = False

        self._batch_ejected = True

        self._output_count += 2
        self._total_ejected += 2

        self._chute_transfer_active = True
        self._chute_transfer_count = 2
        self._chute_progress = 0.0

    def _finish_cycle(self) -> None:
        if not self._batch_active:
            return

        if not self._batch_ejected or self._batch_counted:
            return

        if not self._home_ready():
            return

        if self._seated_a or self._seated_b:
            return

        self._batch_counted = True
        self._batch_active = False

        self._completed_count += 1

        if self._cycle_timing_active:
            self._last_cycle_time = self._cycle_elapsed

        self._cycle_timing_active = False
        self._effective_hold = False

    # ---------------------------------------------------------
    # 液壓泵浦
    # ---------------------------------------------------------
    def _step_pump(self, dt_s: float) -> None:
        pump_request = (
            self._motion_permitted
            and self._actuator_cmds["hydraulic_pump"]
            and not self.is_fault("pump_overload")
            and not self.is_fault("hydraulic_safety_fault")
        )

        self._actual_actuators["hydraulic_pump"] = pump_request

        if pump_request:
            self._pump_speed = self._approach(
                self._pump_speed,
                1.0,
                dt_s / self.PUMP_START_TIME,
            )
        else:
            self._pump_speed = self._approach(
                self._pump_speed,
                0.0,
                dt_s / 0.10,
            )

        self._pump_speed = self._clamp(self._pump_speed, 0.0, 1.0)

        self._pump_running = (
            pump_request and self._pump_speed >= 0.95
        )

        rpm = self._pump_speed * self.PUMP_RATED_RPM

        self._pump_angle_deg = (
            self._pump_angle_deg + rpm * 6.0 * dt_s
        ) % 360.0

    # ---------------------------------------------------------
    # 模具熱力模型
    # ---------------------------------------------------------
    def _step_temperature(self, dt_s: float) -> None:
        self._heater_active = (
            self._motion_permitted
            and self._actuator_cmds["mold_heater"]
            and not self.is_fault("heater_overtemp")
            and self._temperature_c < self.TEMP_TRIP
        )

        self._actual_actuators["mold_heater"] = self._heater_active

        heating_rate = self.HEATER_RATE if self._heater_active else 0.0

        heat_loss = (
            max(0.0, self._temperature_c - self.AMBIENT_TEMP)
            * self.THERMAL_LOSS_COEFF
        )

        contact_loss = 0.0

        if (
            self._press_bottom()
            and self._blanks_seated()
            and self._pressure_bar >= 30.0
        ):
            contact_loss = self.CONTACT_COOLING_RATE

        self._temperature_c += (
            heating_rate - heat_loss - contact_loss
        ) * dt_s

        self._temperature_c = self._clamp(
            self._temperature_c,
            self.AMBIENT_TEMP,
            self.TEMP_MAX,
        )

    # ---------------------------------------------------------
    # 進料氣缸
    # ---------------------------------------------------------
    def _step_feed(self, dt_s: float) -> None:
        if not self._motion_permitted:
            return

        feed_interlock = (
            self._press_top()
            and self._eject_home()
            and self._pressure_released()
            and self._chute_clear()
        )

        if not feed_interlock:
            return

        cmd = self._actuator_cmds

        if cmd["feed_extend"] and not self._feed_extended():
            if self._feed_home() and not self._batch_active:
                self._begin_batch()

            if not (
                self._batch_active
                and self._feeding_a
                and self._feeding_b
            ):
                return

            self._actual_actuators["feed_extend"] = True

            self._feed_pos = self._move_axis(
                self._feed_pos,
                1.0,
                self.FEED_EXTEND_TIME,
                dt_s,
            )

            if self._feed_extended():
                self._seat_batch()

        elif cmd["feed_retract"] and not self._feed_home():
            self._actual_actuators["feed_retract"] = True

            self._feed_pos = self._move_axis(
                self._feed_pos,
                0.0,
                self.FEED_RETRACT_TIME,
                dt_s,
            )

    # ---------------------------------------------------------
    # 液壓上模及壓力模型
    # ---------------------------------------------------------
    def _step_press(self, dt_s: float) -> None:
        cmd = self._actuator_cmds

        hydraulic_permit = (
            self._motion_permitted
            and self._pump_running
            and self._feed_home()
            and self._eject_home()
        )

        pressure_target = 0.0
        pressure_rate = self.PRESSURE_PASSIVE_RELEASE_RATE

        if hydraulic_permit:
            if (
                cmd["press_down"]
                and self._blanks_seated()
                and self._temperature_in_process_range()
                and not self._press_bottom()
            ):
                self._actual_actuators["press_down"] = True

                self._press_pos = self._move_axis(
                    self._press_pos,
                    1.0,
                    self.PRESS_DOWN_TIME,
                    dt_s,
                )

                # 快速接近時維持低壓，接觸後等待建壓請求。
                pressure_target = self.PRESSURE_APPROACH
                pressure_rate = 80.0

            elif (
                cmd["press_hold"]
                and self._press_bottom()
                and self._blanks_seated()
                and self._temperature_in_process_range()
            ):
                self._actual_actuators["press_hold"] = True

                # 調壓閥目標略高於 PLC 100 bar 就緒門檻，
                # 避免浮點誤差造成壓力穩定計時無法成立。
                pressure_target = self.PRESSURE_TARGET
                pressure_rate = self.PRESSURE_BUILD_RATE

            elif cmd["press_release"]:
                self._actual_actuators["press_release"] = True
                pressure_target = 0.0
                pressure_rate = self.PRESSURE_RELEASE_RATE

            elif (
                cmd["press_up"]
                and self._pressure_released()
                and not self._press_top()
            ):
                self._actual_actuators["press_up"] = True

                self._press_pos = self._move_axis(
                    self._press_pos,
                    0.0,
                    self.PRESS_UP_TIME,
                    dt_s,
                )

                # 回升期間主成型腔壓力不得超過 5 bar。
                pressure_target = self.PRESSURE_RETURN
                pressure_rate = 120.0

        # 停止或失去安全許可時，上模保持原位置。
        # 壓力則依模擬卸壓特性逐步衰減，不產生自動回升。
        self._pressure_bar = self._approach(
            self._pressure_bar,
            pressure_target,
            pressure_rate * dt_s,
        )

        self._pressure_bar = self._clamp(
            self._pressure_bar,
            0.0,
            self.PRESSURE_MAX,
        )

        if self._pressure_bar < 0.005:
            self._pressure_bar = 0.0

    # ---------------------------------------------------------
    # 實際成型與連續有效保壓
    # ---------------------------------------------------------
    def _step_forming(self, dt_s: float) -> None:
        self._effective_hold = (
            self._motion_permitted
            and self._actual_actuators["press_hold"]
            and self._pump_running
            and self._press_bottom()
            and self._feed_home()
            and self._eject_home()
            and self._blanks_seated()
            and self.FORMING_PRESSURE_MIN
            <= self._pressure_bar
            <= self.FORMING_PRESSURE_MAX
            and self._temperature_in_process_range()
        )

        if self._forming_complete:
            self._forming_progress = 1.0
            return

        if not self._batch_active:
            return

        if self._effective_hold:
            self._forming_elapsed = min(
                self.FORMING_TIME,
                self._forming_elapsed + dt_s,
            )

            self._forming_progress = self._clamp(
                self._forming_elapsed / self.FORMING_TIME,
                0.0,
                1.0,
            )

            if self._forming_elapsed >= self.FORMING_TIME - 1.0e-8:
                self._forming_elapsed = self.FORMING_TIME
                self._forming_progress = 1.0
                self._forming_complete = True
                self._formed_a = self._seated_a
                self._formed_b = self._seated_b

        else:
            # 未完成的保壓必須連續，不累加中斷前的時間。
            self._forming_elapsed = 0.0
            self._forming_progress = 0.0

    # ---------------------------------------------------------
    # 頂出氣缸與右側成品滑槽
    # ---------------------------------------------------------
    def _step_eject(self, dt_s: float) -> None:
        if not self._motion_permitted:
            return

        eject_interlock = (
            self._press_top()
            and self._feed_home()
            and self._pressure_released()
        )

        if not eject_interlock:
            return

        cmd = self._actuator_cmds

        if cmd["eject_extend"] and not self._eject_extended():
            if not (
                self._forming_complete
                and self._blanks_seated()
                and self._chute_clear()
            ):
                return

            self._actual_actuators["eject_extend"] = True

            self._eject_pos = self._move_axis(
                self._eject_pos,
                1.0,
                self.EJECT_EXTEND_TIME,
                dt_s,
            )

            if self._eject_extended():
                self._eject_batch()

        elif cmd["eject_retract"] and not self._eject_home():
            self._actual_actuators["eject_retract"] = True

            self._eject_pos = self._move_axis(
                self._eject_pos,
                0.0,
                self.EJECT_RETRACT_TIME,
                dt_s,
            )

    def _step_chute(self, dt_s: float) -> None:
        if not self._chute_transfer_active:
            return

        # 已離開頂出機構的成品沿滑槽靠重力移動。
        self._chute_progress = self._approach(
            self._chute_progress,
            1.0,
            dt_s / self.CHUTE_TRANSFER_TIME,
        )

        if self._chute_progress >= 1.0 - self.POSITION_EPSILON:
            self._chute_progress = 1.0
            self._chute_transfer_active = False
            self._chute_transfer_count = 0

    # ---------------------------------------------------------
    # 物理時間推進
    # ---------------------------------------------------------
    def _step_physics_substep(self, dt_s: float) -> None:
        self._simulation_time += dt_s

        previous_feed = self._feed_pos
        previous_press = self._press_pos
        previous_eject = self._eject_pos

        for key in self._ACTUATOR_KEYS:
            self._actual_actuators[key] = False

        self._update_safety()
        self._step_pump(dt_s)
        self._step_temperature(dt_s)

        # 熱力積分後立即檢查超溫，避免繼續產生動作。
        if self._temperature_c >= self.TEMP_TRIP:
            self._update_safety()
            self._heater_active = False
            self._pump_running = False
            self._actual_actuators["mold_heater"] = False
            self._actual_actuators["hydraulic_pump"] = False

        self._step_chute(dt_s)
        self._step_feed(dt_s)
        self._step_press(dt_s)
        self._step_forming(dt_s)
        self._step_eject(dt_s)

        self._feed_velocity = (
            self._feed_pos - previous_feed
        ) / dt_s

        self._press_velocity = (
            self._press_pos - previous_press
        ) / dt_s

        self._eject_velocity = (
            self._eject_pos - previous_eject
        ) / dt_s

        if self._cycle_timing_active:
            self._cycle_elapsed += dt_s

    def step_plant(self, dt_s: float) -> None:
        try:
            dt = float(dt_s)
        except (TypeError, ValueError, OverflowError):
            return

        if not math.isfinite(dt) or dt <= 0.0:
            return

        # 將較大的時間間隔切成小步積分，避免機構穿越端點、
        # 壓力越界或跳過工件交接事件。
        substeps = max(1, math.ceil(dt / self.MAX_SUBSTEP))
        sub_dt = dt / substeps

        for _ in range(substeps):
            self._step_physics_substep(sub_dt)

    # ---------------------------------------------------------
    # PLC 輸入：完整對應 wiring_map.json
    # panel.* 與 fault.* 由 DynamicCustomScene 自動處理。
    # ---------------------------------------------------------
    def read_plant_sensors(self) -> dict[str, Any]:
        light_curtain_ok = not self.is_fault(
            "light_curtain_blocked"
        )

        safety_ready = (
            not self.estop_latched
            and light_curtain_ok
            and not self.is_fault("safety_not_ready")
        )

        hydraulic_safe = not self.is_fault(
            "hydraulic_safety_fault"
        )

        analog_healthy = (
            not self.is_fault("analog_signal_fault")
            and math.isfinite(self._pressure_bar)
            and math.isfinite(self._temperature_c)
            and 0.0 <= self._pressure_bar <= self.PRESSURE_MAX
            and -20.0 <= self._temperature_c <= self.TEMP_MAX
        )

        pump_running = (
            self._pump_running
            and not self.estop_latched
            and light_curtain_ok
            and safety_ready
            and hydraulic_safe
            and not self.is_fault("pump_overload")
            and not self.is_fault("heater_overtemp")
            and analog_healthy
        )

        return {
            # CPU 本體 DI
            "sensor.light_curtain_ok": light_curtain_ok,
            "sensor.safety_ready": safety_ready,
            "sensor.feed_home": self._feed_home(),
            "sensor.feed_extended": self._feed_extended(),
            "sensor.press_top": self._press_top(),
            "sensor.press_bottom": self._press_bottom(),
            "sensor.eject_home": self._eject_home(),
            "sensor.eject_extended": self._eject_extended(),

            # SM 1221 DI8
            "sensor.blank_ready_a": self._blanks_a > 0,
            "sensor.blank_ready_b": self._blanks_b > 0,
            "sensor.blank_seated_a": self._seated_a,
            "sensor.blank_seated_b": self._seated_b,
            "sensor.chute_clear": self._chute_clear(),
            "sensor.pump_running": pump_running,
            "sensor.hydraulic_safe": hydraulic_safe,
            "sensor.analog_healthy": analog_healthy,

            # SM 1231 AI4：工程單位回饋
            "sensor.hydraulic_pressure": self._rounded(
                self._pressure_bar,
                0.0,
                self.PRESSURE_MAX,
            ),
            "sensor.mold_temperature": self._rounded(
                self._temperature_c,
                -20.0,
                self.TEMP_MAX,
            ),
        }

    # ---------------------------------------------------------
    # Three.js / HUD 顯示輔助
    # ---------------------------------------------------------
    def _workpiece_state(self, station: str) -> str:
        if station == "a":
            feeding = self._feeding_a
            seated = self._seated_a
            formed = self._formed_a
            stock = self._blanks_a
        else:
            feeding = self._feeding_b
            seated = self._seated_b
            formed = self._formed_b
            stock = self._blanks_b

        if feeding:
            return "feeding"

        if seated:
            if self._eject_pos > self.POSITION_EPSILON:
                return "ejecting"

            if formed:
                return "formed"

            if self._effective_hold:
                return "forming"

            if self._press_bottom():
                return "pressed"

            return "seated"

        if self._batch_ejected and self._chute_transfer_active:
            return "in_chute"

        if stock > 0:
            return "ready"

        return "empty"

    def _machine_phase(self) -> str:
        if self.estop_latched:
            return "ESTOP"

        if self._hmi_bool["alarm_active"]:
            return "ALARM"

        if self._active_stop_reason():
            return "SAFETY_STOP"

        if self._restart_inhibit:
            return "RESTART_INHIBITED"

        if self._command_conflict:
            return "COMMAND_CONFLICT"

        if self._hmi_bool["cycle_complete"]:
            return "CYCLE_COMPLETE"

        actual = self._actual_actuators

        if actual["feed_extend"]:
            return "FEED_EXTEND"

        if actual["feed_retract"]:
            return "FEED_RETRACT"

        if actual["press_down"]:
            return "PRESS_DOWN"

        if actual["press_hold"]:
            if self._pressure_bar >= 100.0:
                return "PRESS_HOLD"
            return "PRESS_BUILD"

        if actual["press_release"]:
            return "PRESS_RELEASE"

        if actual["press_up"]:
            return "PRESS_UP"

        if actual["eject_extend"]:
            return "EJECT_EXTEND"

        if actual["eject_retract"]:
            return "EJECT_RETRACT"

        if self._hmi_bool["auto_running"]:
            if self._batch_ejected:
                return "CYCLE_COMPLETE"

            if self._blanks_seated() and self._press_top():
                return "SAFETY_CHECK"

            if not self._chute_clear():
                return "WAIT_CHUTE"

            if not self._blanks_ready() and not self._batch_active:
                return "WAIT_BLANKS"

            return "PREHEAT"

        return "IDLE"

    def export_custom_state(self) -> dict[str, Any]:
        sensors = self.read_plant_sensors()

        feed_pos = self._rounded(self._feed_pos, 0.0, 1.0)
        press_pos = self._rounded(self._press_pos, 0.0, 1.0)
        eject_pos = self._rounded(self._eject_pos, 0.0, 1.0)

        pressure = sensors["sensor.hydraulic_pressure"]
        temperature = sensors["sensor.mold_temperature"]

        pump_rpm = self._rounded(
            self._pump_speed * self.PUMP_RATED_RPM,
            0.0,
            self.PUMP_RATED_RPM,
        )

        forming_progress = self._rounded(
            self._forming_progress,
            0.0,
            1.0,
        )

        chute_progress = self._rounded(
            self._chute_progress,
            0.0,
            1.0,
        )

        active_faults = [
            fault_id
            for fault_id in self._FAULT_IDS
            if self.is_fault(fault_id)
        ]

        state: dict[str, Any] = {
            # 機台總體狀態
            "machine_phase": self._machine_phase(),
            "simulation_time_s": round(self._simulation_time, 2),
            "home_ready": self._home_ready(),
            "motion_permitted": (
                self._motion_permitted
                and not self._active_stop_reason()
            ),
            "command_conflict": self._command_conflict,
            "auto_running": self._hmi_bool["auto_running"],
            "alarm_active": self._hmi_bool["alarm_active"],
            "alarm_code": self._hmi_int["alarm_code"],
            "cycle_complete": self._hmi_bool["cycle_complete"],

            # 正規化機構行程
            "feed_pos": feed_pos,
            "press_pos": press_pos,
            "eject_pos": eject_pos,
            "feed_position": feed_pos,
            "press_position": press_pos,
            "eject_position": eject_pos,
            "upper_mold_pos": press_pos,
            "mold_open_ratio": round(1.0 - press_pos, 2),

            # 實際行程（mm）
            "feed_stroke_mm": self._rounded(
                self._feed_pos * self.FEED_STROKE_MM,
                0.0,
                self.FEED_STROKE_MM,
            ),
            "press_stroke_mm": self._rounded(
                self._press_pos * self.PRESS_STROKE_MM,
                0.0,
                self.PRESS_STROKE_MM,
            ),
            "eject_stroke_mm": self._rounded(
                self._eject_pos * self.EJECT_STROKE_MM,
                0.0,
                self.EJECT_STROKE_MM,
            ),

            # 正規化速度（行程 / 秒）
            "feed_velocity": self._rounded(
                self._feed_velocity,
                -10.0,
                10.0,
            ),
            "press_velocity": self._rounded(
                self._press_velocity,
                -10.0,
                10.0,
            ),
            "eject_velocity": self._rounded(
                self._eject_velocity,
                -10.0,
                10.0,
            ),

            # 機構到位感測器
            "feed_home": sensors["sensor.feed_home"],
            "feed_extended": sensors["sensor.feed_extended"],
            "press_top": sensors["sensor.press_top"],
            "press_bottom": sensors["sensor.press_bottom"],
            "eject_home": sensors["sensor.eject_home"],
            "eject_extended": sensors["sensor.eject_extended"],

            # 液壓狀態
            "hydraulic_pressure": pressure,
            "pressure_bar": pressure,
            "pressure_target_bar": self.PRESSURE_TARGET,
            "pressure_released": self._pressure_released(),
            "pressure_ready": self._hmi_bool["pressure_ready"],
            "pressure_ratio": self._rounded(
                self._pressure_bar / self.PRESSURE_TARGET,
                0.0,
                1.0,
            ),
            "pump_running": sensors["sensor.pump_running"],
            "pump_speed": self._rounded(
                self._pump_speed,
                0.0,
                1.0,
            ),
            "pump_rpm": pump_rpm,
            "pump_angle_deg": round(
                self._pump_angle_deg % 360.0,
                2,
            ) % 360.0,
            "pump_overload": self.is_fault("pump_overload"),
            "hydraulic_safe": sensors["sensor.hydraulic_safe"],

            # 加熱狀態
            "mold_temperature": temperature,
            "temperature_c": temperature,
            "temperature_target_c": 180.0,
            "temperature_ready": self._hmi_bool["temperature_ready"],
            "temperature_in_range": (
                self._temperature_in_process_range()
            ),
            "heater_active": self._heater_active,
            "heating": self._heater_active,
            "heater_request": self._hmi_bool["heating"],
            "heater_overtemp": self.is_fault("heater_overtemp"),
            "temperature_ratio": self._rounded(
                (self._temperature_c - self.AMBIENT_TEMP)
                / (180.0 - self.AMBIENT_TEMP),
                0.0,
                1.0,
            ),

            # 雙工位胚料庫存
            "blank_count_a": self._blanks_a,
            "blank_count_b": self._blanks_b,
            "blank_count": self._blanks_a + self._blanks_b,
            "blank_pairs_available": min(
                self._blanks_a,
                self._blanks_b,
            ),
            "blank_capacity_per_station": (
                self.MAX_BLANKS_PER_STATION
            ),
            "blank_ready_a": sensors["sensor.blank_ready_a"],
            "blank_ready_b": sensors["sensor.blank_ready_b"],
            "blanks_ready": self._blanks_ready(),

            # 工件位置及加工狀態
            "blank_feeding_a": self._feeding_a,
            "blank_feeding_b": self._feeding_b,
            "blank_seated_a": self._seated_a,
            "blank_seated_b": self._seated_b,
            "blanks_seated": self._blanks_seated(),
            "formed_a": self._formed_a,
            "formed_b": self._formed_b,
            "workpiece_state_a": self._workpiece_state("a"),
            "workpiece_state_b": self._workpiece_state("b"),
            "workpiece_states": [
                self._workpiece_state("a"),
                self._workpiece_state("b"),
            ],
            "station_blank_counts": [
                self._blanks_a,
                self._blanks_b,
            ],
            "station_seated": [
                self._seated_a,
                self._seated_b,
            ],
            "station_formed": [
                self._formed_a,
                self._formed_b,
            ],
            "batch_id": self._batch_id,
            "batch_active": self._batch_active,
            "batch_ejected": self._batch_ejected,
            "batch_counted": self._batch_counted,

            # 保壓與成型進度
            "effective_hold": self._effective_hold,
            "hold_elapsed_s": self._rounded(
                self._forming_elapsed,
                0.0,
                self.FORMING_TIME,
            ),
            "hold_target_s": self.FORMING_TIME,
            "hold_progress": forming_progress,
            "forming_progress": forming_progress,
            "forming_complete": self._forming_complete,

            # 成品滑槽
            "chute_clear": sensors["sensor.chute_clear"],
            "chute_count": self._output_count,
            "chute_capacity": self.CHUTE_CAPACITY,
            "chute_fill_ratio": self._rounded(
                self._output_count / self.CHUTE_CAPACITY,
                0.0,
                1.0,
            ),
            "chute_transfer_active": self._chute_transfer_active,
            "chute_transfer_count": self._chute_transfer_count,
            "chute_progress": chute_progress,
            "output_count": self._output_count,
            "total_ejected": self._total_ejected,
            "total_cleared": self._total_cleared,

            # 生產統計
            "completed_count": self._completed_count,
            "completed_product_count": self._completed_count * 2,
            "cycle_count": self._hmi_int["cycle_count"],
            "product_count": self._hmi_int["product_count"],
            "cycle_elapsed_s": round(self._cycle_elapsed, 2),
            "last_cycle_time_s": round(self._last_cycle_time, 2),

            # 安全狀態與故障診斷
            "estop_latched": bool(self.estop_latched),
            "light_curtain_ok": sensors["sensor.light_curtain_ok"],
            "light_curtain_blocked": self.is_fault(
                "light_curtain_blocked"
            ),
            "safety_ready": sensors["sensor.safety_ready"],
            "analog_healthy": sensors["sensor.analog_healthy"],
            "safety_stop_latched": self._safety_stop_latched,
            "restart_inhibit": self._restart_inhibit,
            "safety_stop_reason": self._safety_stop_reason,
            "active_faults": active_faults,

            # 與 PLC HUD 同名的工程值，便於 3D 外掛直接讀取。
            "I_MoldTemperature": temperature,
            "I_HydraulicPressure": pressure,
            "I_LightCurtainOk": sensors["sensor.light_curtain_ok"],
            "I_SafetyReady": sensors["sensor.safety_ready"],
            "I_PumpRunning": sensors["sensor.pump_running"],
            "Q_AutoRunning": self._hmi_bool["auto_running"],
            "Q_Heating": self._hmi_bool["heating"],
            "Q_TemperatureReady": self._hmi_bool[
                "temperature_ready"
            ],
            "Q_PressureReady": self._hmi_bool["pressure_ready"],
            "Q_CycleComplete": self._hmi_bool["cycle_complete"],
            "Q_AlarmActive": self._hmi_bool["alarm_active"],
            "Q_AlarmCode": self._hmi_int["alarm_code"],
            "Q_CycleCount": self._hmi_int["cycle_count"],
            "Q_ProductCount": self._hmi_int["product_count"],
        }

        # 同時匯出 PLC 請求與經物理互鎖後的實際致動狀態。
        for key in self._ACTUATOR_KEYS:
            state[f"cmd_{key}"] = self._actuator_cmds[key]
            state[f"actual_{key}"] = self._actual_actuators[key]

        return state

    # ---------------------------------------------------------
    # 快捷操作
    # ---------------------------------------------------------
    def handle_custom_action(
        self,
        action: str,
        payload: dict[str, Any],
    ) -> None:
        if action == "feed_part":
            # 每次預設同步補充 A、B 工位各一件金屬胚料。
            # 可選用 count 或 quantity 指定補充的胚料組數。
            data = payload if isinstance(payload, dict) else {}

            requested = self._as_int(
                data.get("count", data.get("quantity", 1)),
                1,
            )

            requested = max(
                0,
                min(self.MAX_BLANKS_PER_STATION, requested),
            )

            available_a = (
                self.MAX_BLANKS_PER_STATION - self._blanks_a
            )
            available_b = (
                self.MAX_BLANKS_PER_STATION - self._blanks_b
            )

            added_pairs = min(
                requested,
                available_a,
                available_b,
            )

            self._blanks_a += added_pairs
            self._blanks_b += added_pairs

        elif action == "clear_output":
            # 清空滑槽不修改 PLC 累計產量，也不移除下模工件。
            self._total_cleared += self._output_count
            self._output_count = 0

            self._chute_transfer_active = False
            self._chute_transfer_count = 0
            self._chute_progress = 0.0