from __future__ import annotations

import math
from typing import Any

from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    """全自動 AS/RS 立體倉儲堆垛機工作站物理模型。"""

    # ------------------------------------------------------------
    # 機械尺寸與運動參數，位置單位 mm，速度單位 mm/s。
    # ------------------------------------------------------------

    HOME_X = 0.0
    HOME_Z = 100.0

    X_MIN = 0.0
    X_MAX = 1200.0
    Z_MIN = 100.0
    Z_MAX = 560.0

    LIFT_OFFSET = 60.0
    POSITION_TOLERANCE = 3.0

    FORK_STROKE = 350.0
    FORK_SPEED = 1400.0

    X_SPEED = 2400.0
    Z_SPEED = 1250.0
    TRANSFER_Z_SPEED = 260.0

    CONVEYOR_LENGTH = 600.0
    CONVEYOR_SPEED = 2400.0

    CLEAR_BUTTON_DURATION = 0.20
    AUTO_FEED_BATCH = 6
    MAX_FEED_QUEUE = 999

    # 索引 0 為入出庫輸送台，索引 1~6 為實體儲位。
    STATIONS = (
        (0.0, 100.0),
        (400.0, 100.0),
        (800.0, 100.0),
        (1200.0, 100.0),
        (400.0, 500.0),
        (800.0, 500.0),
        (1200.0, 500.0),
    )

    TRAVEL_STATES = frozenset((5, 30, 50, 70, 80))
    EXTEND_STATES = frozenset((15, 35))
    RETRACT_STATES = frozenset((25, 45))
    TRANSFER_STATES = frozenset((20, 40))

    # ------------------------------------------------------------
    # 通用數值工具
    # ------------------------------------------------------------

    @staticmethod
    def _clamp(value: float, lower: float, upper: float) -> float:
        return max(lower, min(upper, value))

    @staticmethod
    def _number(value: Any, default: float = 0.0) -> float:
        try:
            result = float(value)
        except (TypeError, ValueError, OverflowError):
            return default

        return result if math.isfinite(result) else default

    @classmethod
    def _bounded_number(
        cls,
        value: Any,
        lower: float,
        upper: float,
        default: float,
    ) -> float:
        return round(
            cls._clamp(cls._number(value, default), lower, upper),
            2,
        )

    @classmethod
    def _integer(
        cls,
        value: Any,
        lower: int,
        upper: int,
        default: int = 0,
    ) -> int:
        number = int(cls._number(value, float(default)))
        return max(lower, min(upper, number))

    @staticmethod
    def _boolean(value: Any) -> bool:
        if isinstance(value, str):
            return value.strip().lower() in (
                "1",
                "true",
                "on",
                "yes",
                "enabled",
            )
        return bool(value)

    @classmethod
    def _approach(
        cls,
        current: float,
        target: float,
        speed: float,
        dt_s: float,
        tolerance: float = 0.0,
    ) -> float:
        """等速逼近目標，避免超越及 PLC 定位容差造成的殘餘偏差。"""
        distance = target - current
        max_step = max(0.0, speed * dt_s)

        if abs(distance) <= max_step + tolerance:
            return round(target, 2)

        return round(
            current + math.copysign(max_step, distance),
            2,
        )

    @classmethod
    def _near(cls, actual: float, expected: float) -> bool:
        return abs(actual - expected) <= cls.POSITION_TOLERANCE

    # ------------------------------------------------------------
    # 初始化
    # ------------------------------------------------------------

    def reset_plant(self) -> None:
        # 雙軸位於入庫台原點，貨叉縮回、空載。
        self._x_mm = self.HOME_X
        self._z_mm = self.HOME_Z
        self._fork_mm = 0.0

        self._x_velocity = 0.0
        self._z_velocity = 0.0
        self._fork_velocity = 0.0
        self._conveyor_velocity = 0.0

        self._axis_standstill = True
        self._brake_released = False

        # 每一料箱具有獨立識別碼。
        # 0 表示該位置無料箱。
        self._next_box_id = 2
        self._slot_boxes = [0] * 6
        self._fork_box_id = 0

        # 首箱預先到位，使啟動後可直接確認取料。
        self._conveyor_box_id = 1
        self._conveyor_position_mm = self.CONVEYOR_LENGTH
        self._conveyor_mode = "ready"

        # 上游預備另外五箱，足以連續完成第一批六格入庫。
        self._feed_queue = self.AUTO_FEED_BATCH - 1
        self._auto_feed_enabled = True

        # 實體交接與統計，不依賴單掃描 PLC 脈衝。
        self._pending_home_completion = False
        self._completed_count = 0
        self._physical_clear_count = 0
        self._physical_pick_count = 0
        self._physical_place_count = 0
        self._last_transferred_slot = 0
        self._last_discharged_box_id = 0
        self._last_completed_box_id = 0
        self._pending_completed_box_id = 0

        # 自訂面板按鈕，維持足夠時間供 PLC 擷取上升沿。
        self._clear_button_remaining = 0.0

        # 執行器命令。
        self._cmd_infeed = False
        self._cmd_outfeed = False
        self._cmd_servo = False
        self._cmd_x_move = False
        self._cmd_z_move = False
        self._cmd_x_target = self.HOME_X
        self._cmd_z_target = self.HOME_Z
        self._cmd_fork_extend = False
        self._cmd_fork_retract = False
        self._cmd_brake_release = False

        # PLC 狀態鏡像僅用於互鎖、顯示及動作區域判斷。
        # 不使用 PLC 儲位鏡像覆寫實體庫存。
        self._plc_auto_running = False
        self._plc_rack_full = False
        self._plc_rack_empty = True
        self._plc_clear_active = False
        self._plc_alarm_active = False
        self._plc_alarm_code = 0
        self._plc_target_slot = 1
        self._plc_stored_count = 0
        self._plc_cycle_count = 0
        self._plc_clear_count = 0
        self._plc_state_no = 0
        self._plc_slot_occupied = [False] * 6

        self._elapsed_s = 0.0

    # ------------------------------------------------------------
    # PLC 輸出命令接收
    # ------------------------------------------------------------

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        get = plant_cmds.get

        self._cmd_infeed = self._boolean(
            get("actuator.infeed_conveyor", False)
        )
        self._cmd_outfeed = self._boolean(
            get("actuator.outfeed_conveyor", False)
        )
        self._cmd_servo = self._boolean(
            get("actuator.servo_enable", False)
        )
        self._cmd_x_move = self._boolean(
            get("actuator.x_move_enable", False)
        )
        self._cmd_z_move = self._boolean(
            get("actuator.z_move_enable", False)
        )

        self._cmd_x_target = self._bounded_number(
            get("actuator.x_target_mm", self._x_mm),
            self.X_MIN,
            self.X_MAX,
            self._x_mm,
        )
        self._cmd_z_target = self._bounded_number(
            get("actuator.z_target_mm", self._z_mm),
            self.Z_MIN,
            self.Z_MAX,
            self._z_mm,
        )

        self._cmd_fork_extend = self._boolean(
            get("actuator.fork_extend", False)
        )
        self._cmd_fork_retract = self._boolean(
            get("actuator.fork_retract", False)
        )
        self._cmd_brake_release = self._boolean(
            get("actuator.lift_brake_release", False)
        )

        self._plc_auto_running = self._boolean(
            get("status.auto_running", False)
        )
        self._plc_rack_full = self._boolean(
            get("status.rack_full", False)
        )
        self._plc_rack_empty = self._boolean(
            get("status.rack_empty", False)
        )
        self._plc_clear_active = self._boolean(
            get("status.clear_active", False)
        )
        self._plc_alarm_active = self._boolean(
            get("status.alarm_active", False)
        )

        self._plc_alarm_code = self._integer(
            get("status.alarm_code", 0),
            0,
            32767,
        )
        self._plc_target_slot = self._integer(
            get("status.target_slot", self._plc_target_slot),
            0,
            6,
            self._plc_target_slot,
        )
        self._plc_stored_count = self._integer(
            get("status.stored_count", self._plc_stored_count),
            0,
            6,
            self._plc_stored_count,
        )
        self._plc_cycle_count = self._integer(
            get("status.cycle_count", self._plc_cycle_count),
            0,
            2147483647,
            self._plc_cycle_count,
        )
        self._plc_clear_count = self._integer(
            get("status.clear_count", self._plc_clear_count),
            0,
            2147483647,
            self._plc_clear_count,
        )
        self._plc_state_no = self._integer(
            get("status.state_no", self._plc_state_no),
            0,
            999,
            self._plc_state_no,
        )

        for index in range(6):
            self._plc_slot_occupied[index] = self._boolean(
                get(
                    f"status.slot_{index + 1}_occupied",
                    self._plc_slot_occupied[index],
                )
            )

    # ------------------------------------------------------------
    # 實體機構與感測器判斷
    # ------------------------------------------------------------

    def _physical_fork_home(self) -> bool:
        return self._fork_mm <= 0.01

    def _physical_fork_end(self) -> bool:
        return self._fork_mm >= self.FORK_STROKE - 0.01

    def _fork_home_signal(self) -> bool:
        if self.is_fault("fork_limit_conflict"):
            return True

        return (
            self._physical_fork_home()
            and not self.is_fault("fork_not_retracted")
        )

    def _fork_end_signal(self) -> bool:
        if self.is_fault("fork_limit_conflict"):
            return True

        return self._physical_fork_end()

    def _fork_retracted(self) -> bool:
        return (
            self._physical_fork_home()
            and self._fork_home_signal()
            and not self._fork_end_signal()
        )

    def _fork_extended(self) -> bool:
        return (
            self._physical_fork_end()
            and self._fork_end_signal()
            and not self._fork_home_signal()
        )

    def _fork_loaded(self) -> bool:
        return self._fork_box_id != 0

    def _infeed_pe(self) -> bool:
        # 反轉排料期間維持光電有效，直到料箱完全離開輸送台。
        # 避免 PLC 在料箱尚未離開時過早撤銷反轉命令。
        return (
            self._conveyor_box_id != 0
            and self._conveyor_mode in ("ready", "outbound")
        )

    def _at_home(self) -> bool:
        return (
            self._near(self._x_mm, self.HOME_X)
            and self._near(self._z_mm, self.HOME_Z)
        )

    def _occupied_count(self) -> int:
        return sum(box_id != 0 for box_id in self._slot_boxes)

    def _inventory_valid(self) -> bool:
        found_empty = False

        for box_id in self._slot_boxes:
            if box_id == 0:
                found_empty = True
            elif found_empty:
                return False

        return True

    def _safety_ready(self) -> bool:
        return not self.estop_latched

    def _servo_ready(self) -> bool:
        # 驅動器待命就緒與使能命令分離，避免啟動時互相等待。
        return (
            self._safety_ready()
            and not self.is_fault("servo_overload")
            and not self.is_fault("x_encoder_fault")
            and not self.is_fault("z_encoder_fault")
        )

    def _lift_brake_ready(self) -> bool:
        # 就緒表示煞車系統可接受釋放命令，非已釋放訊號。
        return (
            self._servo_ready()
            and not self.is_fault("lift_jam")
        )

    def _motion_safe(self) -> bool:
        return (
            self._servo_ready()
            and self._lift_brake_ready()
            and not self.is_fault("fork_limit_conflict")
            and not self._plc_alarm_active
            and self._plc_state_no not in (0, 60, 90, 999)
        )

    def _station_at_position(self, high: bool) -> int:
        """依據實際座標尋找對準的取放站，-1 表示未對準。"""
        offset = self.LIFT_OFFSET if high else 0.0

        for station, (station_x, station_z) in enumerate(self.STATIONS):
            if (
                self._near(self._x_mm, station_x)
                and self._near(self._z_mm, station_z + offset)
            ):
                return station

        return -1

    def _transfer_station(self) -> int:
        """貨叉完全伸出時，尋找允許執行受限升降的實體站點。"""
        for station, (station_x, station_z) in enumerate(self.STATIONS):
            if not self._near(self._x_mm, station_x):
                continue

            lower = station_z - self.POSITION_TOLERANCE
            upper = (
                station_z
                + self.LIFT_OFFSET
                + self.POSITION_TOLERANCE
            )

            if lower <= self._z_mm <= upper:
                return station

        return -1

    def _source_station(self) -> int:
        if self._plc_clear_active:
            if 1 <= self._plc_target_slot <= 6:
                return self._plc_target_slot
            return -1

        return 0

    def _destination_station(self) -> int:
        if self._plc_clear_active:
            return 0

        if 1 <= self._plc_target_slot <= 6:
            return self._plc_target_slot

        return -1

    def _station_has_box(self, station: int) -> bool:
        if station == 0:
            return (
                self._conveyor_box_id != 0
                and self._conveyor_mode == "ready"
                and self._infeed_pe()
            )

        if 1 <= station <= 6:
            return self._slot_boxes[station - 1] != 0

        return False

    def _station_empty(self, station: int) -> bool:
        if station == 0:
            return (
                self._conveyor_box_id == 0
                and self._conveyor_mode == "empty"
            )

        if 1 <= station <= 6:
            return self._slot_boxes[station - 1] == 0

        return False

    # ------------------------------------------------------------
    # 料箱實體交接
    # ------------------------------------------------------------

    def _take_box(self, station: int) -> None:
        """抬升至高位後，將來源料箱原子性移交至貨叉。"""
        if self._fork_loaded() or not self._fork_extended():
            return

        if station != self._source_station():
            return

        if self._station_at_position(high=True) != station:
            return

        if not self._station_has_box(station):
            return

        if station == 0:
            self._fork_box_id = self._conveyor_box_id

            self._conveyor_box_id = 0
            self._conveyor_position_mm = 0.0
            self._conveyor_mode = "empty"

        else:
            slot_index = station - 1

            # 逆序出庫只允許取出最高編號的已占用儲位。
            if (
                not self._inventory_valid()
                or station != self._occupied_count()
            ):
                return

            self._fork_box_id = self._slot_boxes[slot_index]
            self._slot_boxes[slot_index] = 0
            self._last_transferred_slot = station

        self._physical_pick_count += 1

    def _place_box(self, station: int) -> None:
        """下降至低位後，將貨叉上的料箱卸至實體目的地。"""
        if not self._fork_loaded() or not self._fork_extended():
            return

        if station != self._destination_station():
            return

        if self._station_at_position(high=False) != station:
            return

        if not self._station_empty(station):
            return

        box_id = self._fork_box_id

        if station == 0:
            self._conveyor_box_id = box_id
            self._conveyor_position_mm = self.CONVEYOR_LENGTH
            self._conveyor_mode = "ready"

        else:
            # 實體入庫須維持 1→6 連續占用，禁止跳格或覆蓋。
            if (
                not self._inventory_valid()
                or station != self._occupied_count() + 1
            ):
                return

            self._slot_boxes[station - 1] = box_id
            self._last_transferred_slot = station

            self._pending_home_completion = True
            self._pending_completed_box_id = box_id

        self._fork_box_id = 0
        self._physical_place_count += 1

    def _finish_home_cycle(self) -> None:
        """實體入庫完成、空叉縮回並返回原點後，僅計數一次。"""
        if not self._pending_home_completion:
            return

        if (
            self._at_home()
            and self._axis_standstill
            and self._fork_retracted()
            and not self._fork_loaded()
            and self._pending_completed_box_id in self._slot_boxes
        ):
            self._completed_count += 1
            self._last_completed_box_id = self._pending_completed_box_id

            self._pending_completed_box_id = 0
            self._pending_home_completion = False

    # ------------------------------------------------------------
    # 雙向輸送台
    # ------------------------------------------------------------

    def _allocate_box_id(self) -> int:
        box_id = self._next_box_id
        self._next_box_id += 1
        return box_id

    def _advance_conveyor(self, dt_s: float) -> None:
        if self._cmd_infeed == self._cmd_outfeed:
            return

        if (
            not self._fork_retracted()
            or self._fork_loaded()
            or not self._at_home()
            or not self._axis_standstill
            or self._cmd_x_move
            or self._cmd_z_move
            or self._cmd_fork_extend
            or self._cmd_fork_retract
        ):
            return

        if self._cmd_infeed:
            if (
                self._plc_clear_active
                or self._plc_state_no != 10
                or self._occupied_count() >= 6
                or self._infeed_pe()
            ):
                return

            if self._conveyor_box_id == 0:
                # 上游自動供料只在 PLC 明確要求正轉時補充。
                # 滿架及清空期間絕不提前放入新箱。
                if self._feed_queue <= 0 and self._auto_feed_enabled:
                    self._feed_queue = self.AUTO_FEED_BATCH

                if self._feed_queue <= 0:
                    return

                self._feed_queue -= 1
                self._conveyor_box_id = self._allocate_box_id()
                self._conveyor_position_mm = 0.0
                self._conveyor_mode = "inbound"

            if self._conveyor_mode != "inbound":
                return

            old_position = self._conveyor_position_mm

            self._conveyor_position_mm = self._approach(
                self._conveyor_position_mm,
                self.CONVEYOR_LENGTH,
                self.CONVEYOR_SPEED,
                dt_s,
            )

            self._conveyor_velocity = round(
                (self._conveyor_position_mm - old_position) / dt_s,
                2,
            )

            if self._conveyor_position_mm >= self.CONVEYOR_LENGTH:
                self._conveyor_position_mm = self.CONVEYOR_LENGTH
                self._conveyor_mode = "ready"
                self._conveyor_velocity = 0.0

        elif self._cmd_outfeed:
            if (
                not self._plc_clear_active
                or self._plc_state_no != 75
                or self._conveyor_box_id == 0
                or self._conveyor_mode not in ("ready", "outbound")
            ):
                return

            self._conveyor_mode = "outbound"
            old_position = self._conveyor_position_mm

            self._conveyor_position_mm = self._approach(
                self._conveyor_position_mm,
                0.0,
                self.CONVEYOR_SPEED,
                dt_s,
            )

            self._conveyor_velocity = round(
                (self._conveyor_position_mm - old_position) / dt_s,
                2,
            )

            if self._conveyor_position_mm <= 0.0:
                self._last_discharged_box_id = self._conveyor_box_id
                self._physical_clear_count += 1

                self._conveyor_box_id = 0
                self._conveyor_position_mm = 0.0
                self._conveyor_mode = "empty"
                self._conveyor_velocity = 0.0

    # ------------------------------------------------------------
    # 貨叉伸縮
    # ------------------------------------------------------------

    def _fork_extension_allowed(self) -> bool:
        if self._plc_state_no == 15:
            station = self._station_at_position(high=False)

            return (
                station >= 0
                and station == self._source_station()
                and not self._fork_loaded()
                and self._station_has_box(station)
            )

        if self._plc_state_no == 35:
            station = self._station_at_position(high=True)

            return (
                station >= 0
                and station == self._destination_station()
                and self._fork_loaded()
                and self._station_empty(station)
            )

        return False

    def _fork_retraction_allowed(self) -> bool:
        if self._plc_state_no == 25:
            station = self._station_at_position(high=True)

            return (
                station >= 0
                and station == self._source_station()
                and self._fork_loaded()
                and self._station_empty(station)
            )

        if self._plc_state_no == 45:
            station = self._station_at_position(high=False)

            return (
                station >= 0
                and station == self._destination_station()
                and not self._fork_loaded()
                and self._station_has_box(station)
            )

        return False

    def _advance_fork(self, dt_s: float) -> None:
        if self._cmd_fork_extend == self._cmd_fork_retract:
            return

        if (
            self._cmd_x_move
            or self._cmd_z_move
            or not self._axis_standstill
        ):
            return

        old_position = self._fork_mm

        if self._cmd_fork_extend:
            if not self._fork_extension_allowed():
                return

            self._fork_mm = self._approach(
                self._fork_mm,
                self.FORK_STROKE,
                self.FORK_SPEED,
                dt_s,
            )

        elif self._cmd_fork_retract:
            if not self._fork_retraction_allowed():
                return

            # 故障時保留縮回餘量，使原點極限無法成立。
            # 故障解除後，可由原步驟繼續縮回。
            if self.is_fault("fork_not_retracted"):
                retract_target = min(self._fork_mm, 20.0)
            else:
                retract_target = 0.0

            self._fork_mm = self._approach(
                self._fork_mm,
                retract_target,
                self.FORK_SPEED,
                dt_s,
            )

        self._fork_mm = round(
            self._clamp(
                self._fork_mm,
                0.0,
                self.FORK_STROKE,
            ),
            2,
        )

        self._fork_velocity = round(
            (self._fork_mm - old_position) / dt_s,
            2,
        )

        if self._physical_fork_home() or self._physical_fork_end():
            self._fork_velocity = 0.0

    # ------------------------------------------------------------
    # 一般雙軸移載
    # ------------------------------------------------------------

    def _advance_travel_axes(self, dt_s: float) -> None:
        if self._plc_state_no not in self.TRAVEL_STATES:
            return

        if not self._fork_retracted():
            return

        if self._cmd_fork_extend or self._cmd_fork_retract:
            return

        # 帶料移載及空載移載的負載條件必須正確。
        if self._plc_state_no == 30:
            if not self._fork_loaded():
                return
        elif self._fork_loaded():
            return

        old_x = self._x_mm
        old_z = self._z_mm

        if self._cmd_x_move:
            self._x_mm = self._approach(
                self._x_mm,
                self._cmd_x_target,
                self.X_SPEED,
                dt_s,
                self.POSITION_TOLERANCE,
            )

        self._brake_released = (
            self._cmd_brake_release
            and self._lift_brake_ready()
        )

        if self._cmd_z_move and self._brake_released:
            self._z_mm = self._approach(
                self._z_mm,
                self._cmd_z_target,
                self.Z_SPEED,
                dt_s,
                self.POSITION_TOLERANCE,
            )

        self._x_mm = round(
            self._clamp(self._x_mm, self.X_MIN, self.X_MAX),
            2,
        )
        self._z_mm = round(
            self._clamp(self._z_mm, self.Z_MIN, self.Z_MAX),
            2,
        )

        x_moving = (
            self._cmd_x_move
            and self._x_mm != old_x
            and not self._near(self._x_mm, self._cmd_x_target)
        )

        z_moving = (
            self._cmd_z_move
            and self._brake_released
            and self._z_mm != old_z
            and not self._near(self._z_mm, self._cmd_z_target)
        )

        if x_moving:
            self._x_velocity = round(
                (self._x_mm - old_x) / dt_s,
                2,
            )

        if z_moving:
            self._z_velocity = round(
                (self._z_mm - old_z) / dt_s,
                2,
            )

        self._axis_standstill = not (x_moving or z_moving)

        if not z_moving:
            self._brake_released = False

    # ------------------------------------------------------------
    # 貨叉完全伸出時的受限取放升降
    # ------------------------------------------------------------

    def _advance_transfer_axis(self, dt_s: float) -> None:
        if self._plc_state_no not in self.TRANSFER_STATES:
            return

        if (
            not self._fork_extended()
            or self._cmd_x_move
            or self._cmd_fork_extend
            or self._cmd_fork_retract
        ):
            return

        station = self._transfer_station()

        if station < 0:
            return

        station_x, station_z = self.STATIONS[station]

        if not self._near(self._x_mm, station_x):
            return

        picking = self._plc_state_no == 20

        if picking:
            if station != self._source_station():
                return

            target_z = station_z + self.LIFT_OFFSET

            if (
                not self._fork_loaded()
                and not self._station_has_box(station)
            ):
                return

        else:
            if station != self._destination_station():
                return

            target_z = station_z

            if (
                self._fork_loaded()
                and not self._station_empty(station)
            ):
                return

        old_z = self._z_mm

        # 只接受指定站點內、方向正確的 60 mm 取放命令。
        target_matches = self._near(self._cmd_z_target, target_z)

        if (
            self._cmd_z_move
            and self._cmd_brake_release
            and self._lift_brake_ready()
            and target_matches
        ):
            self._brake_released = True

            self._z_mm = self._approach(
                self._z_mm,
                target_z,
                self.TRANSFER_Z_SPEED,
                dt_s,
                self.POSITION_TOLERANCE,
            )

            self._z_mm = round(
                self._clamp(
                    self._z_mm,
                    station_z,
                    station_z + self.LIFT_OFFSET,
                ),
                2,
            )

        at_target = self._near(self._z_mm, target_z)
        moving = self._z_mm != old_z and not at_target

        self._axis_standstill = not moving

        if moving:
            self._z_velocity = round(
                (self._z_mm - old_z) / dt_s,
                2,
            )
        else:
            self._brake_released = False

        # 交接依據實體機構到位及負載狀態執行。
        # 即使 PLC 到位後立即撤銷升降命令，也不會遺漏交接。
        if at_target and self._axis_standstill:
            if picking:
                self._take_box(station)
            else:
                self._place_box(station)

    # ------------------------------------------------------------
    # 主物理迴圈
    # ------------------------------------------------------------

    def _stop_motion(self) -> None:
        self._x_velocity = 0.0
        self._z_velocity = 0.0
        self._fork_velocity = 0.0
        self._conveyor_velocity = 0.0
        self._axis_standstill = True
        self._brake_released = False

    def _advance_physics(self, dt_s: float) -> None:
        self._stop_motion()

        # 急停、過載、卡阻、編碼器失效、極限衝突或 PLC 警報時，
        # 保留所有實體位置與料箱，僅撤銷運動。
        if not self._motion_safe():
            return

        if not self._cmd_servo:
            return

        # 正反轉或伸縮同時成立時不執行互相衝突的機構命令。
        if self._cmd_fork_extend and self._cmd_fork_retract:
            return

        if self._plc_state_no in self.TRAVEL_STATES:
            self._advance_travel_axes(dt_s)

        elif self._plc_state_no in self.TRANSFER_STATES:
            self._advance_transfer_axis(dt_s)

        elif (
            self._plc_state_no in self.EXTEND_STATES
            or self._plc_state_no in self.RETRACT_STATES
        ):
            self._advance_fork(dt_s)

        elif self._plc_state_no in (10, 75):
            self._advance_conveyor(dt_s)

        self._finish_home_cycle()

    def step_plant(self, dt_s: float) -> None:
        dt_s = self._number(dt_s, 0.0)

        if dt_s <= 0.0:
            return

        # 限制異常過大的時間跳躍；正常主迴圈為 20 ms。
        dt_s = min(dt_s, 1.0)

        self._elapsed_s = round(self._elapsed_s + dt_s, 6)

        if self._clear_button_remaining > 0.0:
            self._clear_button_remaining = round(
                max(0.0, self._clear_button_remaining - dt_s),
                6,
            )

        # 將較大時間步切分，確保貨叉及輸送台不會跨越交接點。
        substeps = max(1, math.ceil(dt_s / 0.02))
        sub_dt = dt_s / substeps

        for _ in range(substeps):
            self._advance_physics(sub_dt)

    # ------------------------------------------------------------
    # PLC 感測器輸入
    # ------------------------------------------------------------

    def read_plant_sensors(self) -> dict[str, Any]:
        sensors: dict[str, Any] = {
            # 自訂清空按鈕；標準 START、STOP、RESET、E-STOP
            # 及 fault.* 訊號由 DynamicCustomScene 統一處理。
            "panel.clear_rack_pb": self._clear_button_remaining > 0.0,

            # CPU 數位輸入。
            "sensor.infeed_pe": self._infeed_pe(),
            "sensor.fork_home": self._fork_home_signal(),
            "sensor.fork_end": self._fork_end_signal(),
            "sensor.fork_load": self._fork_loaded(),
            "sensor.servo_ready": self._servo_ready(),
            "sensor.outfeed_ready": True,
            "sensor.axis_standstill": self._axis_standstill,

            # SM 1221 DI8 安全與煞車回饋。
            "sensor.safety_ready": self._safety_ready(),
            "sensor.lift_brake_ready": self._lift_brake_ready(),

            # SM 1231 AI4 工程單位編碼器位置。
            "sensor.x_position_mm": round(
                self._clamp(self._x_mm, self.X_MIN, self.X_MAX),
                2,
            ),
            "sensor.z_height_mm": round(
                self._clamp(self._z_mm, self.Z_MIN, self.Z_MAX),
                2,
            ),

            # 編碼器故障時保留最後的物理位置，
            # 以獨立診斷旗標通知 PLC，避免額外觸發範圍警報。
            "sensor.x_encoder_valid": not self.is_fault(
                "x_encoder_fault"
            ),
            "sensor.z_encoder_valid": not self.is_fault(
                "z_encoder_fault"
            ),
        }

        for index, box_id in enumerate(self._slot_boxes, start=1):
            sensors[f"sensor.slot_{index}_occupied"] = box_id != 0

        return sensors

    # ------------------------------------------------------------
    # Three.js 與 HUD 自訂世界狀態
    # ------------------------------------------------------------

    def export_custom_state(self) -> dict[str, Any]:
        occupied = [box_id != 0 for box_id in self._slot_boxes]
        occupied_count = sum(occupied)

        utilization = round(occupied_count * 100.0 / 6.0, 2)

        fork_ratio = round(
            self._clamp(
                self._fork_mm / self.FORK_STROKE,
                0.0,
                1.0,
            ),
            2,
        )

        conveyor_ratio = round(
            self._clamp(
                self._conveyor_position_mm / self.CONVEYOR_LENGTH,
                0.0,
                1.0,
            ),
            2,
        )

        if self._conveyor_velocity > 0.0:
            conveyor_direction = 1
        elif self._conveyor_velocity < 0.0:
            conveyor_direction = -1
        else:
            conveyor_direction = 0

        if self._fork_velocity > 0.0:
            fork_motion = "extending"
        elif self._fork_velocity < 0.0:
            fork_motion = "retracting"
        elif self._physical_fork_home():
            fork_motion = "home"
        elif self._physical_fork_end():
            fork_motion = "extended"
        else:
            fork_motion = "stopped"

        source_station = self._source_station()
        destination_station = self._destination_station()

        target_slot = self._plc_target_slot

        if 1 <= target_slot <= 6:
            target_rack_x, target_rack_z = self.STATIONS[target_slot]
        else:
            target_rack_x, target_rack_z = self.STATIONS[0]

        state: dict[str, Any] = {
            # manifest.hud_metrics 自訂指標。
            "rack_utilization": utilization,

            # 料架庫存與各儲位。
            "rack_capacity": 6,
            "rack_occupied_count": occupied_count,
            "rack_free_count": 6 - occupied_count,
            "rack_full": occupied_count == 6,
            "rack_empty": occupied_count == 0,
            "rack_inventory_valid": self._inventory_valid(),
            "slot_occupied": occupied,
            "rack_slots": occupied.copy(),
            "slot_box_ids": self._slot_boxes.copy(),
            "slot_x_mm": [
                round(station[0], 2)
                for station in self.STATIONS[1:]
            ],
            "slot_z_mm": [
                round(station[1], 2)
                for station in self.STATIONS[1:]
            ],

            # 堆垛機雙軸位置與速度。
            "x_position_mm": round(self._x_mm, 2),
            "z_height_mm": round(self._z_mm, 2),
            "x_mm": round(self._x_mm, 2),
            "z_mm": round(self._z_mm, 2),
            "x_target_mm": round(self._cmd_x_target, 2),
            "z_target_mm": round(self._cmd_z_target, 2),
            "x_velocity_mm_s": round(self._x_velocity, 2),
            "z_velocity_mm_s": round(self._z_velocity, 2),
            "x_moving": abs(self._x_velocity) > 0.0,
            "z_moving": abs(self._z_velocity) > 0.0,
            "axis_standstill": self._axis_standstill,
            "at_home": self._at_home() and self._axis_standstill,
            "servo_enabled": (
                self._cmd_servo and self._motion_safe()
            ),
            "servo_ready": self._servo_ready(),
            "lift_brake_ready": self._lift_brake_ready(),
            "lift_brake_released": self._brake_released,
            "safety_ready": self._safety_ready(),
            "x_encoder_valid": not self.is_fault("x_encoder_fault"),
            "z_encoder_valid": not self.is_fault("z_encoder_fault"),

            # 貨叉行程與負載。
            "fork_extension_mm": round(self._fork_mm, 2),
            "fork_position_mm": round(self._fork_mm, 2),
            "fork_stroke_mm": round(self.FORK_STROKE, 2),
            "fork_extension": fork_ratio,
            "fork_extension_ratio": fork_ratio,
            "fork_extension_pct": round(
                self._clamp(
                    self._fork_mm * 100.0 / self.FORK_STROKE,
                    0.0,
                    100.0,
                ),
                2,
            ),
            "fork_velocity_mm_s": round(self._fork_velocity, 2),
            "fork_motion": fork_motion,
            "fork_home": self._fork_home_signal(),
            "fork_end": self._fork_end_signal(),
            "fork_physical_home": self._physical_fork_home(),
            "fork_physical_end": self._physical_fork_end(),
            "fork_loaded": self._fork_loaded(),
            "fork_load": self._fork_loaded(),
            "fork_box_id": self._fork_box_id,
            "fork_moving": abs(self._fork_velocity) > 0.0,

            # 入出庫輸送台與上游料箱。
            "infeed_pe": self._infeed_pe(),
            "outfeed_ready": True,
            "infeed_box_present": self._conveyor_box_id != 0,
            "conveyor_box_present": self._conveyor_box_id != 0,
            "conveyor_box_id": self._conveyor_box_id,
            "conveyor_box_position_mm": round(
                self._conveyor_position_mm,
                2,
            ),
            "conveyor_box_x_mm": round(
                self._conveyor_position_mm - self.CONVEYOR_LENGTH,
                2,
            ),
            "conveyor_box_progress": conveyor_ratio,
            "conveyor_length_mm": round(self.CONVEYOR_LENGTH, 2),
            "conveyor_mode": self._conveyor_mode,
            "conveyor_direction": conveyor_direction,
            "conveyor_velocity_mm_s": round(
                self._conveyor_velocity,
                2,
            ),
            "conveyor_running": conveyor_direction != 0,
            "infeed_running": conveyor_direction == 1,
            "outfeed_running": conveyor_direction == -1,
            "feed_queue": self._feed_queue,
            "auto_feed_enabled": self._auto_feed_enabled,

            # 實體取放位置與計數。
            "source_station": source_station,
            "destination_station": destination_station,
            "aligned_station": self._transfer_station(),
            "target_slot": target_slot,
            "target_rack_x_mm": round(target_rack_x, 2),
            "target_rack_z_mm": round(target_rack_z, 2),
            "last_transferred_slot": self._last_transferred_slot,
            "pending_home_completion": self._pending_home_completion,
            "completed_count": self._completed_count,
            "physical_cycle_count": self._completed_count,
            "physical_clear_count": self._physical_clear_count,
            "physical_pick_count": self._physical_pick_count,
            "physical_place_count": self._physical_place_count,
            "last_completed_box_id": self._last_completed_box_id,
            "last_discharged_box_id": self._last_discharged_box_id,

            # PLC 狀態鏡像。
            "state_no": self._plc_state_no,
            "auto_running": self._plc_auto_running,
            "clear_active": self._plc_clear_active,
            "alarm_active": self._plc_alarm_active,
            "alarm_code": self._plc_alarm_code,
            "stored_count": self._plc_stored_count,
            "cycle_count": self._plc_cycle_count,
            "clear_count": self._plc_clear_count,
            "plc_rack_full": self._plc_rack_full,
            "plc_rack_empty": self._plc_rack_empty,
            "plc_slot_occupied": self._plc_slot_occupied.copy(),
            "clear_rack_pb": self._clear_button_remaining > 0.0,

            # 執行器請求，供設備綁定與除錯顯示。
            "cmd_infeed": self._cmd_infeed,
            "cmd_outfeed": self._cmd_outfeed,
            "cmd_servo_enable": self._cmd_servo,
            "cmd_x_move": self._cmd_x_move,
            "cmd_z_move": self._cmd_z_move,
            "cmd_fork_extend": self._cmd_fork_extend,
            "cmd_fork_retract": self._cmd_fork_retract,
            "cmd_brake_release": self._cmd_brake_release,

            # 故障狀態。
            "estop_latched": bool(self.estop_latched),
            "servo_overload": bool(self.is_fault("servo_overload")),
            "lift_jam": bool(self.is_fault("lift_jam")),
            "fork_not_retracted": bool(
                self.is_fault("fork_not_retracted")
            ),
            "fork_limit_conflict": bool(
                self.is_fault("fork_limit_conflict")
            ),
            "x_encoder_fault": bool(self.is_fault("x_encoder_fault")),
            "z_encoder_fault": bool(self.is_fault("z_encoder_fault")),
            "elapsed_s": round(self._elapsed_s, 2),
        }

        for index, box_id in enumerate(self._slot_boxes, start=1):
            state[f"slot_{index}_occupied"] = box_id != 0
            state[f"slot_{index}_box_id"] = box_id

        return state

    # ------------------------------------------------------------
    # 快捷操作
    # ------------------------------------------------------------

    def handle_custom_action(
        self,
        action: str,
        payload: dict[str, Any],
    ) -> None:
        if not isinstance(payload, dict):
            payload = {}

        if action == "feed_part":
            quantity = self._integer(
                payload.get(
                    "count",
                    payload.get("quantity", 1),
                ),
                1,
                self.MAX_FEED_QUEUE,
                1,
            )

            # 補料只增加上游等待數量，實際進料必須由 PLC 正轉驅動。
            self._feed_queue = min(
                self.MAX_FEED_QUEUE,
                self._feed_queue + quantity,
            )

        elif action == "clear_rack":
            # 一鍵清空只模擬面板上升沿。
            # 不直接清除儲位、不修改 PLC 計數、不搬移料箱。
            # 由 PLC 執行完整 6→1 逆序取料及反轉出庫程序。
            if (
                self._plc_state_no == 60
                and self._occupied_count() == 6
                and self._inventory_valid()
                and self._fork_retracted()
                and not self._fork_loaded()
                and not self._infeed_pe()
                and self._at_home()
                and self._axis_standstill
                and not self._plc_alarm_active
                and not self._plc_clear_active
                and self._servo_ready()
                and self._lift_brake_ready()
                and not self.is_fault("fork_limit_conflict")
            ):
                self._clear_button_remaining = (
                    self.CLEAR_BUTTON_DURATION
                )