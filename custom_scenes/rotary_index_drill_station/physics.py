from __future__ import annotations
import math
from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    """四工位旋轉分度盤自動鑽孔工作站物理模擬。

    工位定義 (分度盤每次旋轉 90 度)：
      1 號站 = 進料夾緊
      2 號站 = 垂直主軸鑽孔
      3 號站 = 吹氣檢知
      4 號站 = 氣缸頂出
    分度盤上固定有 4 個夾治具槽位 (slot 0..3)，每個槽位各自記錄工件狀態。
    """

    CLAMP_STROKE_S = 0.25
    SPINDLE_STROKE_S = 0.40
    EJECT_STROKE_S = 0.30
    INDEX_ROTATE_TIME_S = 0.65      # 旋轉 90 度所需時間 (< PLC 700ms 計時, < 1.5s 卡阻門檻)
    SPINDLE_ACCEL = 14000.0         # rpm/s
    SPINDLE_DECEL = 20000.0         # rpm/s
    SPINDLE_TARGET_RPM = 3200.0
    SPINDLE_JAM_RPM = 7200.0        # 過載故障時轉速
    BLOW_TIME_S = 0.20
    FEED_STOCK_MAX = 60

    # ------------------------------------------------------------------ reset
    def reset_plant(self) -> None:
        # 機構位置 (0.0 ~ 1.0)
        self._clamp_pos = 0.0        # 0 = 鬆開, 1 = 夾緊
        self._spindle_pos = 0.0      # 0 = 上限位, 1 = 下限位
        self._eject_pos = 0.0        # 0 = 縮回, 1 = 伸出
        self._spindle_rpm = 0.0

        # 分度盤
        self._index_angle = 0.0      # 目前累積角度 (deg)
        self._index_target = 0.0     # 目標角度 (deg)
        self._index_moving = False
        self._index_cmd_prev = False
        self._index_stuck_in_pos = True

        # 4 個槽位：None 表示空；dict 表示工件
        # part: {"drilled": bool, "blown": bool, "hole_ok": bool, "ejected": bool}
        self._slots: list[dict[str, Any] | None] = [None, None, None, None]
        self._feed_stock = 12        # 進料倉庫存
        self._station1_part = False  # 1 號站是否有料到位

        # 吹氣
        self._blow_timer = 0.0
        self._blow_ok = False

        # 統計
        self._completed_count = 0
        self._reject_count = 0
        self._output_bin = 0
        self._run_time = 0.0
        self._total_time = 0.0
        self._drill_depth = 0.0
        self._chip_level = 0.0

        # 上一拍 PLC 指令
        self._cmd = {
            "clamp_cyl": False,
            "index_motor": False,
            "spindle_run": False,
            "spindle_feed": False,
            "blow_valve": False,
            "eject_cyl": False,
        }
        self._eject_prev = False
        self._clamp_prev = False

        # 自動補料：確保一開始 1 號站就有工件，按下 START 後流程順暢
        self._load_station1()

    # ------------------------------------------------------------- helpers
    def _load_station1(self) -> None:
        """從進料倉取一件放到 1 號站 (slot 0 在 1 號站位置時)。"""
        slot_idx = self._station_slot(1)
        if self._slots[slot_idx] is None and self._feed_stock > 0:
            self._slots[slot_idx] = {
                "drilled": False,
                "blown": False,
                "hole_ok": False,
                "ejected": False,
            }
            self._feed_stock -= 1
        self._station1_part = self._slots[slot_idx] is not None

    def _station_slot(self, station: int) -> int:
        """回傳目前位於第 station 號站 (1..4) 的槽位索引。"""
        step = int(round(self._index_angle / 90.0)) % 4
        # slot s 位於站號 ((s + step) % 4) + 1，反推 s
        return (station - 1 - step) % 4

    def _in_position(self) -> bool:
        if self._index_moving:
            return False
        rem = (self._index_angle % 90.0)
        return rem < 0.5 or rem > 89.5

    # ---------------------------------------------------- apply plant commands
    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        for k in self._cmd:
            self._cmd[k] = bool(plant_cmds.get(f"actuator.{k}", False))

    # ------------------------------------------------------------- step plant
    def step_plant(self, dt_s: float) -> None:
        self._total_time += dt_s
        estop = bool(self.estop_latched)
        if estop:
            # 急停：所有運動凍結，主軸慣性滑行停止
            self._spindle_rpm = max(0.0, self._spindle_rpm - self.SPINDLE_DECEL * dt_s)
            return

        # ---------- 夾緊氣缸 ----------
        clamp_rate = dt_s / self.CLAMP_STROKE_S
        if self._cmd["clamp_cyl"]:
            self._clamp_pos = min(1.0, self._clamp_pos + clamp_rate)
        else:
            self._clamp_pos = max(0.0, self._clamp_pos - clamp_rate)

        # ---------- 1 號站進料 ----------
        # 夾緊氣缸尚未動作且 1 號站沒料時，自動補一件 (模擬料倉自動送料)
        if self._clamp_pos < 0.05 and not self._cmd["index_motor"]:
            if not self.is_fault("part_missing"):
                self._load_station1()
            else:
                # 缺件故障：移除 1 號站工件
                s1 = self._station_slot(1)
                if self._slots[s1] is not None and not self._slots[s1].get("drilled"):
                    self._slots[s1] = None
                self._station1_part = False

        # ---------- 分度盤旋轉 ----------
        jam = self.is_fault("index_jam")
        if self._cmd["index_motor"]:
            if not self._index_moving and self._in_position():
                # 新一次旋轉開始
                self._index_target = self._index_angle + 90.0
                self._index_moving = True
            if self._index_moving and not jam:
                speed = 90.0 / self.INDEX_ROTATE_TIME_S  # deg/s
                self._index_angle = min(self._index_target,
                                        self._index_angle + speed * dt_s)
                if self._index_angle >= self._index_target - 1e-6:
                    self._index_angle = self._index_target
                    self._index_moving = False
            # jam 時分度盤卡住不動 (保持 _index_moving = True，in_pos = False)
        else:
            # 馬達停止：若已到位則維持，否則(PLC 提前斷電)停在原地
            if self._index_moving and not jam:
                # 慣性繼續轉到定位點，避免永遠卡在半途
                speed = 90.0 / self.INDEX_ROTATE_TIME_S
                self._index_angle = min(self._index_target,
                                        self._index_angle + speed * dt_s)
                if self._index_angle >= self._index_target - 1e-6:
                    self._index_angle = self._index_target
                    self._index_moving = False

        # 防止角度無限增長造成浮點誤差：保持在 [0, 360*100)
        if self._index_angle > 36000.0:
            self._index_angle -= 36000.0
            self._index_target -= 36000.0

        # ---------- 主軸 ----------
        if self._cmd["spindle_run"]:
            target = self.SPINDLE_TARGET_RPM
            if self.is_fault("spindle_overload"):
                target = self.SPINDLE_JAM_RPM
            if self._spindle_rpm < target:
                self._spindle_rpm = min(target, self._spindle_rpm + self.SPINDLE_ACCEL * dt_s)
            else:
                self._spindle_rpm = max(target, self._spindle_rpm - self.SPINDLE_DECEL * dt_s)
        else:
            self._spindle_rpm = max(0.0, self._spindle_rpm - self.SPINDLE_DECEL * dt_s)

        # 主軸進給 (需轉速達 80% 才實際下鑽，避免空鑽)
        spindle_rate = dt_s / self.SPINDLE_STROKE_S
        if self._cmd["spindle_feed"]:
            self._spindle_pos = min(1.0, self._spindle_pos + spindle_rate)
        else:
            self._spindle_pos = max(0.0, self._spindle_pos - spindle_rate)

        # ---------- 鑽孔作用於 2 號站槽位 ----------
        s2 = self._station_slot(2)
        part2 = self._slots[s2]
        if part2 is not None and self._spindle_pos >= 0.95 and self._spindle_rpm > 1500.0:
            self._drill_depth = min(1.0, self._drill_depth + dt_s / 0.5)
            self._chip_level = min(1.0, self._chip_level + dt_s * 0.8)
            if self._drill_depth >= 0.99:
                part2["drilled"] = True
        elif self._spindle_pos < 0.2:
            self._drill_depth = 0.0

        # ---------- 吹氣檢知 (3 號站) ----------
        s3 = self._station_slot(3)
        part3 = self._slots[s3]
        if self._cmd["blow_valve"]:
            self._blow_timer += dt_s
            self._chip_level = max(0.0, self._chip_level - dt_s * 2.0)
            if part3 is not None and part3.get("drilled") and self._blow_timer >= self.BLOW_TIME_S:
                if self.is_fault("blow_check_fail"):
                    part3["hole_ok"] = False
                    self._blow_ok = False
                else:
                    part3["hole_ok"] = True
                    self._blow_ok = True
                part3["blown"] = True
            elif part3 is not None and not part3.get("drilled") and self._blow_timer >= self.BLOW_TIME_S:
                # 未鑽孔就吹氣：孔位檢知無法通過
                part3["blown"] = True
                part3["hole_ok"] = False
                self._blow_ok = False
        else:
            self._blow_timer = 0.0
            # 吹氣結束後 OK 訊號保留至下一次旋轉，便於 PLC 取樣
            if self._cmd["index_motor"] and self._index_moving:
                self._blow_ok = False

        # ---------- 頂出氣缸 (4 號站) ----------
        eject_rate = dt_s / self.EJECT_STROKE_S
        if self._cmd["eject_cyl"]:
            self._eject_pos = min(1.0, self._eject_pos + eject_rate)
        else:
            self._eject_pos = max(0.0, self._eject_pos - eject_rate)

        s4 = self._station_slot(4)
        part4 = self._slots[s4]
        if part4 is not None and self._eject_pos >= 0.9:
            # 頂出成品
            if part4.get("drilled") and part4.get("hole_ok"):
                self._completed_count += 1
                self._output_bin += 1
            else:
                self._reject_count += 1
            self._slots[s4] = None

        # ---------- 稼動率 ----------
        if self._cmd["spindle_run"] or self._cmd["index_motor"] or self._cmd["eject_cyl"] \
                or self._cmd["blow_valve"] or self._cmd["clamp_cyl"]:
            self._run_time += dt_s

    # ---------------------------------------------------------- read sensors
    def read_plant_sensors(self) -> dict[str, Any]:
        s1 = self._station_slot(1)
        part_present = self._slots[s1] is not None
        if self.is_fault("part_missing"):
            part_present = False

        in_pos = self._in_position()
        if self.is_fault("index_jam") and self._index_moving:
            in_pos = False

        # 主軸轉速回饋 (含微量雜訊)
        rpm = self._spindle_rpm
        if rpm > 1.0:
            rpm += 12.0 * math.sin(self._total_time * 37.0)
        rpm = max(0.0, rpm)

        return {
            "sensor.part_present": bool(part_present),
            "sensor.clamp_on": bool(self._clamp_pos >= 0.95),
            "sensor.index_in_pos": bool(in_pos),
            "sensor.spindle_down": bool(self._spindle_pos >= 0.95),
            "sensor.spindle_up": bool(self._spindle_pos <= 0.05),
            "sensor.blow_ok": bool(self._blow_ok),
            "sensor.eject_back": bool(self._eject_pos <= 0.05),
            "sensor.spindle_rpm": round(float(rpm), 2),
        }

    # ----------------------------------------------------- export custom state
    def export_custom_state(self) -> dict[str, Any]:
        oee = 0.0
        if self._total_time > 0.0:
            oee = 100.0 * self._run_time / self._total_time
        oee = max(0.0, min(100.0, oee))

        slot_states = []
        for s in range(4):
            p = self._slots[s]
            if p is None:
                slot_states.append({"present": False, "drilled": False,
                                    "blown": False, "hole_ok": False})
            else:
                slot_states.append({
                    "present": True,
                    "drilled": bool(p.get("drilled", False)),
                    "blown": bool(p.get("blown", False)),
                    "hole_ok": bool(p.get("hole_ok", False)),
                })

        return {
            # HUD 用
            "reject_count": int(self._reject_count),
            "oee_rate": round(oee, 1),
            "completed_count": int(self._completed_count),
            "output_bin_count": int(self._output_bin),
            "feed_stock": int(self._feed_stock),
            # 3D 動畫用
            "index_angle_deg": round(self._index_angle % 360.0, 2),
            "index_moving": bool(self._index_moving),
            "clamp_pos": round(self._clamp_pos, 3),
            "spindle_pos": round(self._spindle_pos, 3),
            "spindle_rpm": round(self._spindle_rpm, 1),
            "eject_pos": round(self._eject_pos, 3),
            "blow_active": bool(self._cmd["blow_valve"]),
            "drill_depth": round(self._drill_depth, 3),
            "chip_level": round(self._chip_level, 3),
            "slots": slot_states,
            "station_slot_map": [self._station_slot(i) for i in (1, 2, 3, 4)],
        }

    # ---------------------------------------------------------- custom actions
    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        if action == "feed_part":
            self._feed_stock = min(self.FEED_STOCK_MAX, self._feed_stock + 10)
            if not self.is_fault("part_missing"):
                self._load_station1()
        elif action == "clear_output":
            self._output_bin = 0