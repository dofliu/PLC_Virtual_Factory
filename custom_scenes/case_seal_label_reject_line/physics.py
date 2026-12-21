from __future__ import annotations
import math
from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene


class CustomPhysicsScene(DynamicCustomScene):
    # ---- 幾何常數 (輸送帶位置以 0.0~1.0 正規化) ----
    HOLD_POS = 0.20          # 進料保持線：前方有活動紙箱時，後續紙箱在此等候
    GATE_POS = 0.35          # 擋料氣缸位置
    REJECT_POS = 0.50        # 剔除氣缸位置 (緊接擋料氣缸之後)
    GOOD_PE_POS = 0.93       # 良品出料光電位置
    EXIT_POS = 1.00          # 輸送帶末端 (紙箱流出)
    SPACING = 0.15           # 紙箱最小間距
    CONV_SPEED = 0.55        # 輸送帶速度 (正規化/秒)
    CYL_SPEED = 2.5          # 氣缸速度 (行程/秒)
    LABEL_SPEED = 2.5        # 貼標機頭速度 (行程/秒)

    def reset_plant(self) -> None:
        self._boxes: list[dict[str, Any]] = []
        self._box_seq = 0
        self._gate_pos = 0.0        # 0=開啟, 1=關閉
        self._label_pos = 0.0       # 0=上升, 1=下降
        self._reject_pos = 0.0      # 0=回縮, 1=推出
        self._conv_run = False
        self._cmd_conv = False
        self._cmd_gate = False
        self._cmd_label_down = False
        self._cmd_label_apply = False
        self._cmd_reject = False
        self._completed_count = 0
        self._good_count = 0
        self._reject_count = 0
        self._rejected_bin = 0
        self._good_out_bin = 0
        self._good_out_pulse = 0.0
        self._conv_phase = 0.0
        self._applied_this_down = False
        # 初始放入第一箱，確保按下 START 後立即有料可循環
        self._spawn_box(pos=0.02)

    # ------------------------------------------------------------------
    def _spawn_box(self, pos: float = 0.0) -> None:
        self._box_seq += 1
        # 每 3 箱有 1 箱漏貼不良品
        will_miss = (self._box_seq % 3 == 0)
        self._boxes.append({
            "id": self._box_seq,
            "pos": pos,
            "labeled": False,
            "will_miss": will_miss,
            "state": "belt",
        })

    def _belt_boxes(self) -> list[dict[str, Any]]:
        return [b for b in self._boxes if b["state"] == "belt"]

    def _lead_box(self) -> dict[str, Any] | None:
        """目前活動中(已越過保持線)的最前方紙箱。"""
        lead = None
        for b in self._belt_boxes():
            if b["pos"] >= self.HOLD_POS:
                if lead is None or b["pos"] > lead["pos"]:
                    lead = b
        return lead

    # ------------------------------------------------------------------
    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        self._cmd_conv = bool(plant_cmds.get("actuator.conveyor_motor", False))
        self._cmd_gate = bool(plant_cmds.get("actuator.gate_cyl", False))
        self._cmd_label_down = bool(plant_cmds.get("actuator.labeler_down", False))
        self._cmd_label_apply = bool(plant_cmds.get("actuator.label_apply", False))
        self._cmd_reject = bool(plant_cmds.get("actuator.reject_push", False))

    # ------------------------------------------------------------------
    @staticmethod
    def _move_toward(cur: float, target: float, step: float) -> float:
        if cur < target:
            return min(target, cur + step)
        if cur > target:
            return max(target, cur - step)
        return cur

    # ------------------------------------------------------------------
    def step_plant(self, dt_s: float) -> None:
        # 急停：所有機構停止
        if self.estop_latched:
            self._conv_run = False
            return

        # ---- 輸送帶 ----
        conv_run = self._cmd_conv
        if self.is_fault("motor_overload"):
            conv_run = False
        self._conv_run = conv_run
        if conv_run:
            self._conv_phase = (self._conv_phase + dt_s * 2.0) % 1.0

        jammed = self.is_fault("box_jam")

        # ---- 擋料氣缸 ----
        if not jammed:
            target = 1.0 if self._cmd_gate else 0.0
            self._gate_pos = self._move_toward(self._gate_pos, target, self.CYL_SPEED * dt_s)

        # ---- 貼標機頭 ----
        if not self.is_fault("labeler_fault"):
            target = 1.0 if self._cmd_label_down else 0.0
            self._label_pos = self._move_toward(self._label_pos, target, self.LABEL_SPEED * dt_s)

        # ---- 剔除氣缸 ----
        if not self.is_fault("reject_cyl_stuck"):
            target = 1.0 if self._cmd_reject else 0.0
            self._reject_pos = self._move_toward(self._reject_pos, target, self.CYL_SPEED * dt_s)

        # ---- 貼標動作：機頭到達下降位時，為擋料位紙箱貼標 (漏貼品不貼) ----
        if self._label_pos >= 0.95 and not self._applied_this_down:
            self._applied_this_down = True
            for b in self._belt_boxes():
                if abs(b["pos"] - self.GATE_POS) < 0.10 and not b["labeled"]:
                    if not b["will_miss"]:
                        b["labeled"] = True
                    break
        if self._label_pos <= 0.05:
            self._applied_this_down = False

        # ---- 紙箱移動 ----
        belt = sorted(self._belt_boxes(), key=lambda b: -b["pos"])
        gate_blocking = self._gate_pos >= 0.5
        prev: dict[str, Any] | None = None
        for b in belt:
            if conv_run and not jammed:
                new_pos = b["pos"] + self.CONV_SPEED * dt_s
                # 擋料氣缸關閉時紙箱停在擋料位
                if gate_blocking and b["pos"] <= self.GATE_POS + 0.002 and new_pos > self.GATE_POS:
                    new_pos = self.GATE_POS
                # 保持線：前方已有活動紙箱時，後續紙箱等候
                if b["pos"] < self.HOLD_POS and new_pos >= self.HOLD_POS:
                    if any(o is not b and o["pos"] >= self.HOLD_POS for o in belt):
                        new_pos = min(new_pos, self.HOLD_POS - 0.001)
                # 與前方紙箱保持間距
                if prev is not None:
                    limit = prev["pos"] - self.SPACING
                    if new_pos > limit:
                        new_pos = max(b["pos"], limit)
                b["pos"] = new_pos
            prev = b

        # ---- 剔除氣缸推出：把剔除位附近的未貼標不良紙箱推入收集箱 ----
        if self._reject_pos >= 0.9:
            for b in self._belt_boxes():
                if (not b["labeled"] and b["pos"] >= self.HOLD_POS
                        and abs(b["pos"] - self.REJECT_POS) < 0.15):
                    b["state"] = "rejected"
                    self._reject_count += 1
                    self._rejected_bin += 1
                    self._completed_count += 1
                    break

        # ---- 良品流出 ----
        self._good_out_pulse = max(0.0, self._good_out_pulse - dt_s)
        for b in self._belt_boxes():
            if b["pos"] >= self.EXIT_POS:
                b["state"] = "out"
                if b["labeled"]:
                    self._good_count += 1
                    self._good_out_bin += 1
                    self._completed_count += 1
                    self._good_out_pulse = 0.12

        # ---- 清理已完成紙箱 ----
        self._boxes = [b for b in self._boxes if b["state"] == "belt"]

        # ---- 進料補充 (進料口前方有空位且數量未滿時補料) ----
        belt = self._belt_boxes()
        min_pos = min((b["pos"] for b in belt), default=1.0)
        if min_pos >= self.SPACING and len(belt) < 4:
            self._spawn_box(pos=0.0)

    # ------------------------------------------------------------------
    def read_plant_sensors(self) -> dict[str, Any]:
        belt = self._belt_boxes()
        lead = self._lead_box()

        box_at_gate = any(
            (self.GATE_POS - 0.035) <= b["pos"] <= (self.GATE_POS + 0.03) for b in belt)
        # 標籤檢驗光電：活動紙箱已貼標 -> TRUE；漏貼 -> FALSE
        label_ok = bool(lead is not None and lead["labeled"])
        good_out = self._good_out_pulse > 0.0 or any(
            b["pos"] >= self.GOOD_PE_POS and b["labeled"] for b in belt)

        return {
            "sensor.box_at_gate": box_at_gate,
            "sensor.gate_closed_ls": self._gate_pos >= 0.95,
            "sensor.gate_open_ls": self._gate_pos <= 0.05,
            "sensor.label_down_ls": self._label_pos >= 0.95,
            "sensor.label_up_ls": self._label_pos <= 0.05,
            "sensor.label_ok_pe": label_ok,
            "sensor.reject_fwd_ls": self._reject_pos >= 0.95,
            "sensor.reject_back_ls": self._reject_pos <= 0.05,
            "sensor.good_out_pe": good_out,
            # wiring_map 中 I_MotorOL 為 invert=True：plant 端 True=正常(未過載)，
            # 經反相後 PLC 端 I_MotorOL=FALSE (未過載)；故障時 plant 端為 False -> PLC 端 TRUE。
            "fault.motor_overload": not bool(self.is_fault("motor_overload")),
        }

    # ------------------------------------------------------------------
    def export_custom_state(self) -> dict[str, Any]:
        belt = self._belt_boxes()
        boxes_out = [
            {
                "id": int(b["id"]),
                "pos": round(float(b["pos"]), 3),
                "labeled": bool(b["labeled"]),
            }
            for b in belt
        ]
        return {
            "boxes": boxes_out,
            "box_count": len(belt),
            "conveyor_running": bool(self._conv_run),
            "conveyor_phase": round(self._conv_phase, 3),
            "gate_pos": round(self._gate_pos, 2),
            "gate_closed": bool(self._gate_pos >= 0.95),
            "label_head_pos": round(self._label_pos, 2),
            "labeler_down": bool(self._label_pos >= 0.95),
            "label_apply_active": bool(self._cmd_label_apply and self._label_pos >= 0.95),
            "reject_pos": round(self._reject_pos, 2),
            "reject_extended": bool(self._reject_pos >= 0.95),
            "good_count": int(self._good_count),
            "reject_count": int(self._reject_count),
            "rejected_bin_count": int(self._rejected_bin),
            "good_out_count": int(self._good_out_bin),
            "completed_count": int(self._completed_count),
            "fault_box_jam": bool(self.is_fault("box_jam")),
            "fault_reject_cyl_stuck": bool(self.is_fault("reject_cyl_stuck")),
            "fault_labeler": bool(self.is_fault("labeler_fault")),
            "fault_motor_overload": bool(self.is_fault("motor_overload")),
        }

    # ------------------------------------------------------------------
    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        if action == "feed_box":
            belt = self._belt_boxes()
            min_pos = min((b["pos"] for b in belt), default=1.0)
            if len(belt) < 4 and min_pos >= self.SPACING:
                self._spawn_box(pos=0.0)
        elif action == "clear_output":
            self._rejected_bin = 0
            self._good_out_bin = 0
            self._good_out_pulse = 0.0