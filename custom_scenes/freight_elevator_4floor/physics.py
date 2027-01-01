from __future__ import annotations

import math
from typing import Any

from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    """四層貨梯：曳引機、機械煞車、轎門與門鎖、荷重與貨棧板模型。

    TBD (待業主確認)：開門停留、關門到位與單趟逾時由 PLC 程式決定。
    本模型的門行程 0.9 s，需小於 PLC 的關門逾時 1.2 s。
    注意：ST 在兩層之間且無原目標時，以低速返回 F1。本模型低速為 0.32 m/s，
    高度超過約 4.8 m 時會超過 15 s 看門狗，試車前需檢討該復歸邏輯。
    """

    FLOORS = (0.0, 3.0, 6.0, 9.0)
    MAX_SPEED_MPS = 1.6          # VFD 100 % 對應轎廂速度
    ACCEL_MPS2 = 2.0
    LEVEL_SPEED_MPS = 0.3        # 煞車停妥過程的平層微調速度
    LEVEL_CAPTURE_M = 0.3
    LEVEL_ERROR_M = 0.18         # 平層故障時的偏差量
    DOOR_TRAVEL_S = 0.9
    DOOR_LOCK_POS = 0.02
    DOOR_JAM_POS = 0.5
    PALLET_WEIGHTS = (800.0, 1200.0, 650.0, 1500.0)
    ADD_PALLET_KG = 500.0
    MAX_LOAD_KG = 2500.0
    OVERLOAD_KG = 2000.0

    def reset_plant(self) -> None:
        # 轎廂停在 F1、門關妥上鎖，按下 START 即可直接出車
        self._height = 0.0
        self._velocity = 0.0
        self._door_pos = 0.0          # 0 = 全關, 1 = 全開
        self._motor_angle = 0.0

        self._motor_up = False
        self._motor_down = False
        self._brake_release = False
        self._door_close = False
        self._door_open = False
        self._overload_buzzer = False
        self._speed_pct = 0.0

        self._pallets: list[float] = [self.PALLET_WEIGHTS[0]]
        self._weight_index = 0

        self._need_level = False
        self._trip_pending = False
        self._lock_tripped = False
        self._completed_count = 0

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self._motor_up = bool(plant_cmds.get("actuator.motor_up", False))
        self._motor_down = bool(plant_cmds.get("actuator.motor_down", False))
        self._brake_release = bool(plant_cmds.get("actuator.brake_release", False))
        self._door_close = bool(plant_cmds.get("actuator.door_close", False))
        self._door_open = bool(plant_cmds.get("actuator.door_open", False))
        self._overload_buzzer = bool(plant_cmds.get("actuator.overload_buzzer", False))

        speed = float(plant_cmds.get("actuator.drive_speed_pct", 0.0) or 0.0)
        if not math.isfinite(speed):
            speed = 0.0
        self._speed_pct = max(0.0, min(100.0, speed))

    def step_plant(self, dt_s: float) -> None:
        dt = max(0.0, float(dt_s))
        power_cut = bool(self.estop_latched) or self.is_fault("fault_overtravel")

        self._step_hoist(dt, power_cut)
        if not power_cut:
            self._step_door(dt)

        # 行走中門鎖失效：一旦在移動中觸發，維持開路直到故障解除
        if not self.is_fault("fault_door_lock_open"):
            self._lock_tripped = False
        elif abs(self._velocity) > 0.0:
            self._lock_tripped = True

        self._step_arrival()

    def _step_hoist(self, dt: float, power_cut: bool) -> None:
        direction = int(self._motor_up) - int(self._motor_down)
        driving = (
            not power_cut
            and self._brake_release
            and direction != 0
            and self._speed_pct > 0.0
        )

        if driving:
            if self.is_fault("fault_travel_stall"):
                self._velocity = 0.0
                return
            target = direction * self._speed_pct / 100.0 * self.MAX_SPEED_MPS
            self._velocity = self._approach(self._velocity, target, self.ACCEL_MPS2 * dt)
            previous = self._height
            self._height = max(0.0, min(12.0, self._height + self._velocity * dt))
            moved = self._height - previous
            self._motor_angle = (self._motor_angle + moved * 360.0) % 360.0
            if moved != 0.0:
                self._need_level = True
                self._trip_pending = True
            else:
                self._velocity = 0.0
            return

        # 無驅動：煞車立即鎖固
        self._velocity = 0.0
        if power_cut or self._brake_release or not self._need_level:
            return

        # 停層平層微調 (平層故障時滑移至超出容許誤差處)
        floor = self._nearest_floor()
        if abs(self._height - floor) > self.LEVEL_CAPTURE_M:
            return
        faulted = self.is_fault("fault_leveling_error")
        goal = floor + self.LEVEL_ERROR_M if faulted else floor
        self._height = self._approach(self._height, goal, self.LEVEL_SPEED_MPS * dt)
        if not faulted and self._height == floor:
            self._need_level = False

    def _step_door(self, dt: float) -> None:
        delta = dt / self.DOOR_TRAVEL_S
        if self._door_open and not self._door_close:
            self._door_pos = min(1.0, self._door_pos + delta)
        elif self._door_close and not self._door_open:
            new_pos = max(0.0, self._door_pos - delta)
            if self.is_fault("fault_door_close_jam") and new_pos < self.DOOR_JAM_POS:
                # 卡在半開位置；若故障注入時門已關妥則不受影響
                new_pos = min(self._door_pos, self.DOOR_JAM_POS)
            self._door_pos = new_pos

    def _step_arrival(self) -> None:
        # 以實體狀態完成交接：行駛過後、停在樓層且門全開
        if not self._trip_pending or self._door_pos < 0.999:
            return
        if self._velocity != 0.0 or self._current_floor() == 0:
            return
        self._trip_pending = False
        self._completed_count += 1

        # 單一棧板時自動換貨；使用者堆疊多板時保留，以便測試超載
        if len(self._pallets) <= 1:
            self._weight_index = (self._weight_index + 1) % len(self.PALLET_WEIGHTS)
            self._pallets = [self.PALLET_WEIGHTS[self._weight_index]]

    def read_plant_sensors(self) -> dict[str, Any]:
        return {
            "sensor.door_lock_open": self._is_lock_open(),
            "sensor.call_f1_pb": False,
            "sensor.call_f2_pb": False,
            "sensor.call_f3_pb": False,
            "sensor.call_f4_pb": False,
            "sensor.car_load_kg": self._sensed_load(),
            "sensor.car_height_m": round(self._height, 2),
        }

    def export_custom_state(self) -> dict[str, Any]:
        load = self._sensed_load()
        height = round(self._height, 2)
        return {
            "car_height_m": height,
            "car_load_kg": load,
            "AI_CarHeightM": height,
            "AI_CarLoadKg": load,
            "AQ_DriveSpeedPct": round(self._speed_pct, 2),
            "drive_speed_pct": round(self._speed_pct, 2),
            "car_velocity_mps": round(self._velocity, 2),
            "motor_angle_deg": round(self._motor_angle, 2),
            "motor_up": self._motor_up,
            "motor_down": self._motor_down,
            "brake_released": self._brake_release,
            "door_open_pos": round(self._door_pos, 2),
            "door_open_pct": round(self._door_pos * 100.0, 2),
            "door_locked": not self._is_lock_open(),
            "door_close_cmd": self._door_close,
            "door_open_cmd": self._door_open,
            "current_floor": self._current_floor(),
            "overload": load >= self.OVERLOAD_KG,
            "overload_buzzer": self._overload_buzzer,
            "pallet_count": len(self._pallets),
            "pallet_weights_kg": [round(w, 2) for w in self._pallets],
            "completed_count": int(self._completed_count),
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        # 轎廂移動中不可裝卸貨
        if abs(self._velocity) > 0.0:
            return
        if action == "feed_part":
            room = self.MAX_LOAD_KG - sum(self._pallets)
            if room > 0.0:
                self._pallets.append(min(self.ADD_PALLET_KG, room))
        elif action == "clear_output":
            if self._pallets:
                self._pallets.pop()

    def _sensed_load(self) -> float:
        if self.is_fault("fault_sensor_range"):
            return 2750.0
        return round(max(0.0, min(self.MAX_LOAD_KG, sum(self._pallets))), 2)

    def _is_lock_open(self) -> bool:
        return self._door_pos > self.DOOR_LOCK_POS or self._lock_tripped

    def _nearest_floor(self) -> float:
        return min(self.FLOORS, key=lambda floor: abs(floor - self._height))

    def _current_floor(self) -> int:
        floor = self._nearest_floor()
        if abs(self._height - floor) <= 0.08:
            return self.FLOORS.index(floor) + 1
        return 0

    @staticmethod
    def _approach(value: float, target: float, step: float) -> float:
        if value < target:
            return min(target, value + step)
        return max(target, value - step)