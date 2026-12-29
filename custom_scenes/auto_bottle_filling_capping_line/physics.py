from __future__ import annotations

from typing import Any

from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    """全自動飲品灌裝旋蓋輸送線 (Auto Bottle Filling & Capping Line) 物理模擬引擎."""

    # 工位 X 座標 (與 manifest.device_bindings worldAnchor 對齊，單位: m)
    INFEED_SPAWN_X = -1.55
    INITIAL_BOTTLE_X = -1.15
    FILL_STATION_X = -0.65
    CAP_STATION_X = 0.55
    NEXT_SPAWN_TRIGGER_X = 1.15
    EXIT_SENSOR_X = 1.55
    BELT_END_X = 1.70

    # 感測器與機構交接門檻 (確保物理作用範圍涵蓋感測器觸發視窗)
    SENSOR_HALF_WINDOW = 0.045
    PROCESS_HALF_WINDOW = 0.065

    # 運動與製程速率參數 (單瓶完整循環約 5.66 秒)
    CONVEYOR_SPEED_MPS = 1.25
    CYLINDER_SPEED_PER_S = 4.0
    FILL_RATE_PER_S = 1.0 / 1.70
    NOMINAL_FLOW_LPM = 12.6

    def reset_plant(self) -> None:
        # PLC 輸出命令緩存
        self._cmd_conveyor_motor: bool = False
        self._cmd_fill_valve: bool = False
        self._cmd_cap_press_down: bool = False
        self._cmd_cap_spin_motor: bool = False
        self._cmd_panel_green: bool = False
        self._cmd_panel_yellow: bool = False
        self._cmd_panel_red: bool = False
        self._cmd_monitor_level_pct: float = 85.0
        self._cmd_monitor_flow_lpm: float = 0.0

        # 機構與製程物理狀態
        self._belt_offset: float = 0.0
        self._cap_cyl_pos: float = 0.0  # 0.0=上限位原點 (I_CapUpLS=True), 1.0=下限位壓蓋
        self._cap_spin_angle_deg: float = 0.0

        # 儲槽液位與流量類比工程量
        self._tank_level_pct: float = 85.0
        self._fill_flow_lpm: float = 0.0

        # 物料與產量統計
        self._next_bottle_id: int = 2
        self._infeed_stock: int = 24
        self._output_box_count: int = 0
        self._completed_count = 0

        # 初始預置第 1 支空瓶於進料段，按下 START 後 0.4s 即抵達灌裝位展開循環
        self._bottles: list[dict[str, Any]] = [
            {
                "id": 1,
                "x": self.INITIAL_BOTTLE_X,
                "fill_level": 0.0,
                "capped": False,
                "exited": False,
            }
        ]

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self._cmd_conveyor_motor = bool(plant_cmds.get("actuator.conveyor_motor", False))
        self._cmd_fill_valve = bool(plant_cmds.get("actuator.fill_valve", False))
        self._cmd_cap_press_down = bool(plant_cmds.get("actuator.cap_press_down", False))
        self._cmd_cap_spin_motor = bool(plant_cmds.get("actuator.cap_spin_motor", False))

        self._cmd_panel_green = bool(plant_cmds.get("actuator.panel_green_lamp", False))
        self._cmd_panel_yellow = bool(plant_cmds.get("actuator.panel_yellow_lamp", False))
        self._cmd_panel_red = bool(plant_cmds.get("actuator.panel_red_alarm", False))

        self._cmd_monitor_level_pct = float(plant_cmds.get("actuator.monitor_level_pct", 0.0))
        self._cmd_monitor_flow_lpm = float(plant_cmds.get("actuator.monitor_flow_lpm", 0.0))

    def _spawn_bottle(self, x_pos: float) -> None:
        self._bottles.append(
            {
                "id": self._next_bottle_id,
                "x": round(x_pos, 3),
                "fill_level": 0.0,
                "capped": False,
                "exited": False,
            }
        )
        self._next_bottle_id += 1
        if self._infeed_stock > 6:
            self._infeed_stock -= 1
        else:
            # 連續自動供瓶機制，確保長時間自動運轉不缺瓶斷料
            self._infeed_stock = 18

    def step_plant(self, dt_s: float) -> None:
        if dt_s <= 0.0:
            return

        estop = bool(self.estop_latched)
        jam_fault = self.is_fault("bottle_jam_conveyor")
        cyl_stuck_fault = self.is_fault("cap_cylinder_stuck")
        tank_low_fault = self.is_fault("tank_level_low")
        overflow_fault = self.is_fault("cap_overflow_fault")

        # 1. 輸送帶與瓶身移動模擬
        conveyor_moving = self._cmd_conveyor_motor and (not estop) and (not jam_fault)
        if conveyor_moving:
            dx = self.CONVEYOR_SPEED_MPS * dt_s
            self._belt_offset = (self._belt_offset + dx) % 1.0

            for b in self._bottles:
                old_x = float(b["x"])
                new_x = old_x + dx

                # 精準對位捕捉：確保高速或大步長下空瓶不跳過灌裝位、旋蓋位與出口光電
                if (b["fill_level"] < 0.5) and (old_x < self.FILL_STATION_X <= new_x):
                    new_x = self.FILL_STATION_X
                elif (not b["capped"]) and (old_x < self.CAP_STATION_X <= new_x):
                    new_x = self.CAP_STATION_X
                elif (not b["exited"]) and (old_x < self.EXIT_SENSOR_X <= new_x):
                    new_x = self.EXIT_SENSOR_X

                b["x"] = new_x

        # 檢查成品通過出口計數光電與下料收集
        remaining_bottles: list[dict[str, Any]] = []
        for b in self._bottles:
            if (not b["exited"]) and (b["x"] >= self.EXIT_SENSOR_X - self.SENSOR_HALF_WINDOW):
                b["exited"] = True
                self._completed_count += 1
                self._output_box_count += 1

            if b["x"] < self.BELT_END_X:
                remaining_bottles.append(b)
        self._bottles = remaining_bottles

        # 連續自動供瓶：當前瓶離開旋蓋位進入出口段 (>= 1.15m) 時，下一支空瓶自動由左側進入輸送帶
        if not any(float(b["x"]) < self.NEXT_SPAWN_TRIGGER_X for b in self._bottles):
            spawn_x = self.INITIAL_BOTTLE_X if len(self._bottles) == 0 else self.INFEED_SPAWN_X
            self._spawn_bottle(spawn_x)

        # 2. 定量灌裝閥、即時流量與儲槽液位模擬
        valve_open = self._cmd_fill_valve and (not estop)
        if valve_open and (not tank_low_fault):
            target_flow = self.NOMINAL_FLOW_LPM if not overflow_fault else 17.8
            alpha = min(1.0, dt_s / 0.06)
            self._fill_flow_lpm += (target_flow - self._fill_flow_lpm) * alpha

            # 儲槽液位隨注液微幅下降，自動補液維持不低於安全下限 (除非注入低液位故障)
            self._tank_level_pct = max(28.0, self._tank_level_pct - 0.28 * dt_s)
            if self._tank_level_pct <= 28.5:
                self._tank_level_pct = 85.0

            # 對位於灌裝頭下方的透明瓶注入飲品 (門檻 PROCESS_HALF_WINDOW >= SENSOR_HALF_WINDOW)
            for b in self._bottles:
                if abs(float(b["x"]) - self.FILL_STATION_X) <= self.PROCESS_HALF_WINDOW:
                    b["fill_level"] = min(1.0, float(b["fill_level"]) + self.FILL_RATE_PER_S * dt_s)
        else:
            alpha = min(1.0, dt_s / 0.05)
            self._fill_flow_lpm += (0.0 - self._fill_flow_lpm) * alpha
            if self._fill_flow_lpm < 0.05:
                self._fill_flow_lpm = 0.0

        # 3. 旋蓋壓頭氣缸與旋轉馬達模擬
        if not estop:
            if cyl_stuck_fault:
                # 模擬氣缸卡死於半行程，使上下限位皆不導通以觸發逾時警報 (AlarmCode=12/13)
                target_cyl = 0.50
            else:
                target_cyl = 1.0 if self._cmd_cap_press_down else 0.0

            max_step = self.CYLINDER_SPEED_PER_S * dt_s
            diff = target_cyl - self._cap_cyl_pos
            if abs(diff) <= max_step:
                self._cap_cyl_pos = target_cyl
            else:
                self._cap_cyl_pos += max_step if diff > 0.0 else -max_step
            self._cap_cyl_pos = max(0.0, min(1.0, self._cap_cyl_pos))

        cap_spinning = self._cmd_cap_spin_motor and (not estop)
        if cap_spinning:
            self._cap_spin_angle_deg = (self._cap_spin_angle_deg + 720.0 * dt_s) % 360.0
            # 當壓頭到位 (0.90 <= 下限位感測器門檻 0.95) 且馬達旋轉時完成鎖蓋
            if (self._cap_cyl_pos >= 0.90) and (not overflow_fault):
                for b in self._bottles:
                    if abs(float(b["x"]) - self.CAP_STATION_X) <= self.PROCESS_HALF_WINDOW:
                        b["capped"] = True

    def _effective_tank_level(self) -> float:
        if self.is_fault("tank_level_low"):
            return 8.5
        return round(max(0.0, min(100.0, self._tank_level_pct)), 2)

    def _check_station_sensor(self, station_x: float) -> bool:
        return any(
            abs(float(b["x"]) - station_x) <= self.SENSOR_HALF_WINDOW
            for b in self._bottles
        )

    def read_plant_sensors(self) -> dict[str, Any]:
        bottle_at_fill = self._check_station_sensor(self.FILL_STATION_X)
        bottle_at_cap = self._check_station_sensor(self.CAP_STATION_X)
        exit_sensor = self._check_station_sensor(self.EXIT_SENSOR_X)

        cap_up_ls = self._cap_cyl_pos <= 0.05
        cap_down_ls = self._cap_cyl_pos >= 0.95

        return {
            "sensor.bottle_at_fill": bottle_at_fill,
            "sensor.bottle_at_cap": bottle_at_cap,
            "sensor.exit_sensor": exit_sensor,
            "sensor.cap_up_ls": cap_up_ls,
            "sensor.cap_down_ls": cap_down_ls,
            "sensor.tank_level_pct": self._effective_tank_level(),
            "sensor.fill_flow_lpm": round(max(0.0, min(20.0, self._fill_flow_lpm)), 2),
        }

    def export_custom_state(self) -> dict[str, Any]:
        estop = bool(self.estop_latched)
        jam_fault = self.is_fault("bottle_jam_conveyor")
        tank_low_fault = self.is_fault("tank_level_low")
        overflow_fault = self.is_fault("cap_overflow_fault")
        cyl_stuck_fault = self.is_fault("cap_cylinder_stuck")

        conveyor_running = self._cmd_conveyor_motor and (not estop) and (not jam_fault)
        fill_stream_active = self._cmd_fill_valve and (not estop) and (not tank_low_fault)
        cap_spinning = self._cmd_cap_spin_motor and (not estop)

        serialized_bottles = [
            {
                "id": int(b["id"]),
                "x": round(float(b["x"]), 2),
                "fill_level": round(float(b["fill_level"]), 2),
                "capped": bool(b["capped"]),
            }
            for b in self._bottles
        ]

        primary_bottle = serialized_bottles[0] if serialized_bottles else {
            "id": 0,
            "x": round(self.INITIAL_BOTTLE_X, 2),
            "fill_level": 0.0,
            "capped": False,
        }

        return {
            "conveyor_running": conveyor_running,
            "conveyor_belt_offset": round(self._belt_offset, 2),
            "fill_valve_open": bool(self._cmd_fill_valve and not estop),
            "fill_stream_active": fill_stream_active,
            "fill_flow_lpm": round(max(0.0, min(20.0, self._fill_flow_lpm)), 2),
            "tank_level_pct": self._effective_tank_level(),
            "cap_head_pos": round(self._cap_cyl_pos, 2),
            "cap_spinning": cap_spinning,
            "cap_spin_angle_deg": round(self._cap_spin_angle_deg, 2),
            "sensor_fill_triggered": self._check_station_sensor(self.FILL_STATION_X),
            "sensor_cap_triggered": self._check_station_sensor(self.CAP_STATION_X),
            "sensor_exit_triggered": self._check_station_sensor(self.EXIT_SENSOR_X),
            "cap_up_ls": self._cap_cyl_pos <= 0.05,
            "cap_down_ls": self._cap_cyl_pos >= 0.95,
            "bottles": serialized_bottles,
            "active_bottle_x": primary_bottle["x"],
            "active_bottle_fill": primary_bottle["fill_level"],
            "active_bottle_capped": primary_bottle["capped"],
            "infeed_bottle_count": int(self._infeed_stock),
            "output_bottle_count": int(self._output_box_count),
            "completed_count": int(self._completed_count),
            "panel_green_lamp": self._cmd_panel_green,
            "panel_yellow_lamp": self._cmd_panel_yellow,
            "panel_red_alarm": self._cmd_panel_red,
            "monitor_level_pct": round(self._cmd_monitor_level_pct, 2),
            "monitor_flow_lpm": round(self._cmd_monitor_flow_lpm, 2),
            "fault_tank_low": tank_low_fault,
            "fault_cap_overflow": overflow_fault,
            "fault_bottle_jam": jam_fault,
            "fault_cap_cylinder_stuck": cyl_stuck_fault,
        }

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        _ = payload
        if action == "feed_part":
            self._infeed_stock = min(60, self._infeed_stock + 6)
            if not any(float(b["x"]) < self.NEXT_SPAWN_TRIGGER_X for b in self._bottles):
                self._spawn_bottle(self.INITIAL_BOTTLE_X)
        elif action == "refill_tank":
            self._tank_level_pct = 96.0
        elif action == "clear_output":
            self._output_box_count = 0