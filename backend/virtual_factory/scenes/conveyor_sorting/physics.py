"""Physics model for Scene #1: Conveyor Sorting Line.

All coordinates are right-handed 3D metric coordinates (meters):
  x: 0.0 -> 4.0 m along conveyor belt travel
  y: -0.25 -> +0.25 m across belt width (-y pusher side, +y metal reject chute)
  z: 0.0 m floor, 0.85 m belt surface, 0.91 m workpiece center
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Any, Literal

from ...config import EXAMPLES_DIR
from ...engine.base_scene import BaseScene
from ...engine.fault_manager import FaultDefinition, FaultManager
from ...schema.scene_state import (
    ActuatorState,
    ChuteState,
    ConveyorState,
    FaultStatus,
    OperatorPanelState,
    SensorState,
    SortingMetrics,
    TowerLightState,
    WorkpieceState,
    WorldBounds,
    WorldState,
)
from ...wiring.mapper import WiringMap

BELT_LENGTH_M = 4.0
BELT_WIDTH_M = 0.50
BELT_HEIGHT_Z = 0.85
BELT_THICKNESS_Z = 0.12
BELT_TARGET_SPEED_MPS = 0.65
BELT_ACCEL_MPS2 = 2.8
BELT_DECEL_MPS2 = 3.8

ITEM_SIZE = (0.16, 0.16, 0.12)
ITEM_HALF_X = ITEM_SIZE[0] / 2.0
ITEM_HALF_Y = ITEM_SIZE[1] / 2.0
ITEM_CENTER_Z = BELT_HEIGHT_Z + ITEM_SIZE[2] / 2.0

SPAWN_X = 0.22
ENTRY_PE_X = 0.45
METAL_SENS_X = 1.75
SORT_PE_X = 2.00
EXIT_PE_X = 3.55

PUSHER_X = 2.00
PUSHER_BASE_Y = -0.62
PUSHER_RETRACTED_FACE_Y = -0.28
PUSHER_MAX_STROKE_M = 0.56
PUSHER_EXTEND_RATE = 2.4  # stroke/s (~0.42s full extend)
PUSHER_RETRACT_RATE = 2.8  # stroke/s (~0.36s full retract)
PUSHER_PLATE_HALF_X = 0.14

BIN_METAL_POS = (2.00, 0.76, 0.70)
BIN_PASS_POS = (4.38, 0.00, 0.70)

ALARM_TEXT_MAP = {
    0: "正常",
    1: "急停觸發 (E-Stop)",
    2: "輸送帶馬達過載 (Overload)",
    3: "輸送帶堵料 / 光電持續遮斷超時",
    4: "氣缸伸出卡死超時 (未達前極限)",
    5: "氣缸縮回卡死超時 (未達後極限)",
}

STATE_LABEL_MAP = {
    0: "IDLE (待機)",
    10: "RUNNING (運轉分揀中)",
    20: "PUSHING (氣缸推料中)",
    30: "RETRACTING (氣缸復歸中)",
    90: "ALARM (異常警報)",
}


@dataclass
class _Workpiece:
    id: str
    kind: Literal["metal", "plastic"]
    x: float
    y: float
    z: float
    vx: float = 0.0
    vy: float = 0.0
    vz: float = 0.0
    state: Literal["on_belt", "being_pushed", "in_chute_metal", "in_chute_pass", "jammed"] = "on_belt"
    jammed: bool = False
    counted: bool = False
    despawn_timer: float = 0.0


class ConveyorSortingScene(BaseScene):
    scene_id = "conveyor_sorting"
    scene_name = "輸送帶分揀線 (Conveyor Sorting Line)"

    def __init__(self, seed: int | None = 42) -> None:
        self._rng = random.Random(seed)
        self._initial_seed = seed
        self._faults = FaultManager(
            [
                FaultDefinition(
                    id="item_jam",
                    label="輸送帶卡料（堵料）",
                    description="鎖住工件停滯於出料/分揀光電處，阻擋後續工件並觸發堵料警報",
                    category="material",
                ),
                FaultDefinition(
                    id="cylinder_stuck",
                    label="氣缸推桿卡死",
                    description="氣缸機械卡死於目前行程位置，極限開關無法切換，觸發逾時警報",
                    category="mechanical",
                ),
                FaultDefinition(
                    id="motor_overload",
                    label="主馬達過載跳脫",
                    description="熱動過載電驛跳脫 (I_MotorOlOk = FALSE) 並切斷輸送帶動力",
                    category="electrical",
                ),
                FaultDefinition(
                    id="sort_pe_dirty",
                    label="分揀光電誤觸發 (髒污常亮)",
                    description="分揀區光電感測器持續輸出 TRUE，模擬鏡頭遮蔽或異物卡住",
                    category="sensor",
                ),
            ]
        )
        self._example_dir = EXAMPLES_DIR / "conveyor_sorting"
        # Mode B parametric layout state
        self._belt_length_m: float = BELT_LENGTH_M
        self._belt_target_speed_mps: float = BELT_TARGET_SPEED_MPS
        self._entry_pe_x: float = ENTRY_PE_X
        self._metal_sens_x: float = METAL_SENS_X
        self._sort_pe_x: float = SORT_PE_X
        self._exit_pe_x: float = EXIT_PE_X
        self._pusher_x: float = PUSHER_X
        self._configured_feed_interval_s: float = 2.8
        self.reset()

    def get_layout(self) -> dict[str, Any]:
        return {
            "belt_length_m": round(self._belt_length_m, 2),
            "belt_speed_mps": round(self._belt_target_speed_mps, 2),
            "entry_pe_x": round(self._entry_pe_x, 2),
            "metal_sens_x": round(self._metal_sens_x, 2),
            "sort_pe_x": round(self._sort_pe_x, 2),
            "exit_pe_x": round(self._exit_pe_x, 2),
            "pusher_x": round(self._pusher_x, 2),
            "feed_interval_s": round(self._feed_interval_s, 2),
        }

    def apply_layout(self, layout: dict[str, Any]) -> dict[str, Any]:
        if "belt_length_m" in layout:
            self._belt_length_m = max(3.0, min(5.5, float(layout["belt_length_m"])))
        if "belt_speed_mps" in layout:
            self._belt_target_speed_mps = max(0.3, min(1.2, float(layout["belt_speed_mps"])))
        if "entry_pe_x" in layout:
            self._entry_pe_x = max(0.3, min(1.2, float(layout["entry_pe_x"])))
        if "pusher_x" in layout:
            px = max(1.2, min(self._belt_length_m - 0.9, float(layout["pusher_x"])))
            self._pusher_x = px
            self._sort_pe_x = float(layout.get("sort_pe_x", px))
            self._metal_sens_x = float(layout.get("metal_sens_x", max(0.7, px - 0.25)))
        else:
            if "sort_pe_x" in layout:
                self._sort_pe_x = max(1.0, min(self._belt_length_m - 0.8, float(layout["sort_pe_x"])))
            if "metal_sens_x" in layout:
                self._metal_sens_x = max(0.6, min(self._sort_pe_x - 0.1, float(layout["metal_sens_x"])))
        if "exit_pe_x" in layout:
            self._exit_pe_x = max(self._sort_pe_x + 0.5, min(self._belt_length_m - 0.25, float(layout["exit_pe_x"])))
        else:
            self._exit_pe_x = min(self._exit_pe_x, self._belt_length_m - 0.35)
        if "feed_interval_s" in layout:
            val = max(1.0, min(8.0, float(layout["feed_interval_s"])))
            self._configured_feed_interval_s = val
            self._feed_interval_s = val
        # If conveyor is already moving, immediately track new target speed
        if self._belt_vel > 0.01 and self._belt_cmd:
            self._belt_vel = self._belt_target_speed_mps
        self._update_sensors()
        return self.get_layout()

    def default_st_code(self) -> str:
        return (self._example_dir / "conveyor_sorting.st").read_text(encoding="utf-8")

    def default_wiring_map(self) -> WiringMap:
        return WiringMap.from_json_file(self._example_dir / "wiring_map.json")

    def reset(self) -> None:
        if self._initial_seed is not None:
            self._rng = random.Random(self._initial_seed)
        self._faults.clear_all()

        # Conveyor physical state
        self._belt_cmd: bool = False
        self._belt_vel: float = 0.0
        self._belt_offset: float = 0.0

        # Pneumatic pusher state
        self._pusher_cmd: bool = False
        self._pusher_stroke: float = 0.0  # 0.0 retracted .. 1.0 extended

        # Tower light state
        self._tower_red: bool = False
        self._tower_yellow: bool = False
        self._tower_green: bool = False
        self._tower_buzzer: bool = False

        # Operator panel physical state (supports hold or timed momentary pulse)
        self._start_pb_hold: bool = False
        self._stop_pb_hold: bool = False
        self._reset_pb_hold: bool = False
        self._start_pb_pulse_s: float = 0.0
        self._stop_pb_pulse_s: float = 0.0
        self._reset_pb_pulse_s: float = 0.0
        self._estop_latched: bool = False

        # Feeder state (preserve configured Mode B/C interval across resets)
        self._auto_feed: bool = True
        self._feed_interval_s: float = self._configured_feed_interval_s
        self._metal_ratio: float = 0.5
        self._feed_timer_s: float = max(0.0, self._feed_interval_s - 0.5)

        # Workpieces & counters
        self._items: list[_Workpiece] = []
        self._item_seq: int = 0
        self._spawned: int = 0
        self._bin_metal_count: int = 0
        self._bin_metal_miscount: int = 0
        self._bin_pass_count: int = 0
        self._bin_pass_miscount: int = 0

        # Cached sensor readings
        self._sensors: dict[str, bool] = {
            "entry_pe": False,
            "metal_sensor": False,
            "sort_pe": False,
            "exit_pe": False,
        }
        self._update_sensors()

    def _next_item_kind(self) -> Literal["metal", "plastic"]:
        # Balanced deterministic mix around metal_ratio
        if self._metal_ratio <= 0.0:
            return "plastic"
        if self._metal_ratio >= 1.0:
            return "metal"
        return "metal" if self._rng.random() < self._metal_ratio else "plastic"

    def spawn_item(self, kind: Literal["metal", "plastic"] | None = None, x: float = SPAWN_X) -> bool:
        """Spawn a workpiece on the infeed if space is clear."""
        for it in self._items:
            if it.state in ("on_belt", "being_pushed", "jammed") and abs(it.x - x) < 0.34 and abs(it.y) < 0.22:
                return False
        self._item_seq += 1
        actual_kind = kind if kind in ("metal", "plastic") else self._next_item_kind()
        self._items.append(
            _Workpiece(
                id=f"WP-{self._item_seq:04d}",
                kind=actual_kind,
                x=x,
                y=0.0,
                z=ITEM_CENTER_Z,
            )
        )
        self._spawned += 1
        self._update_sensors()
        return True

    def apply_actuators(self, plant_cmds: dict[str, Any]) -> None:
        self._belt_cmd = bool(plant_cmds.get("actuator.belt_motor_cmd", False))
        self._pusher_cmd = bool(plant_cmds.get("actuator.pusher_extend_cmd", False))
        self._tower_green = bool(plant_cmds.get("tower.green", False))
        self._tower_yellow = bool(plant_cmds.get("tower.yellow", False))
        self._tower_red = bool(plant_cmds.get("tower.red", False))
        self._tower_buzzer = bool(plant_cmds.get("tower.buzzer", False))

    def _is_start_active(self) -> bool:
        return self._start_pb_hold or self._start_pb_pulse_s > 0.0

    def _is_stop_pressed(self) -> bool:
        return self._stop_pb_hold or self._stop_pb_pulse_s > 0.0

    def _is_reset_active(self) -> bool:
        return self._reset_pb_hold or self._reset_pb_pulse_s > 0.0

    def read_plant_signals(self) -> dict[str, Any]:
        return {
            "panel.start_pb": self._is_start_active(),
            "panel.stop_pb_pressed": self._is_stop_pressed(),
            "panel.reset_pb": self._is_reset_active(),
            "panel.estop_latched": self._estop_latched,
            "fault.motor_overload": self._faults.is_active("motor_overload"),
            "sensor.entry_pe": self._sensors["entry_pe"],
            "sensor.sort_pe": self._sensors["sort_pe"],
            "sensor.metal_sensor": self._sensors["metal_sensor"],
            "sensor.exit_pe": self._sensors["exit_pe"],
            "actuator.pusher_retracted_ls": self._pusher_stroke <= 0.02,
            "actuator.pusher_extended_ls": self._pusher_stroke >= 0.98,
        }

    def handle_operator_action(self, action: str, payload: dict[str, Any] | None = None) -> None:
        data = payload or {}
        pulse_s = float(data.get("duration_s", 0.16))

        if action == "start_pulse":
            self._start_pb_pulse_s = max(self._start_pb_pulse_s, pulse_s)
        elif action == "start_hold":
            self._start_pb_hold = bool(data.get("pressed", False))
        elif action == "stop_pulse":
            self._stop_pb_pulse_s = max(self._stop_pb_pulse_s, pulse_s)
        elif action == "stop_hold":
            self._stop_pb_hold = bool(data.get("pressed", False))
        elif action == "reset_pulse":
            self._reset_pb_pulse_s = max(self._reset_pb_pulse_s, pulse_s)
        elif action == "reset_hold":
            self._reset_pb_hold = bool(data.get("pressed", False))
        elif action == "estop_toggle":
            self._estop_latched = not self._estop_latched
        elif action == "estop_set":
            self._estop_latched = bool(data.get("latched", False))
        elif action == "spawn_item":
            raw_kind = data.get("kind")
            kind: Literal["metal", "plastic"] | None = raw_kind if raw_kind in ("metal", "plastic") else None
            self.spawn_item(kind=kind)
        elif action == "set_auto_feed":
            self._auto_feed = bool(data.get("enabled", True))
        elif action == "set_feed_interval":
            self._feed_interval_s = max(0.8, min(10.0, float(data.get("interval_s", 2.8))))
        elif action == "set_metal_ratio":
            self._metal_ratio = max(0.0, min(1.0, float(data.get("ratio", 0.5))))
        elif action == "clear_jam":
            self.set_fault("item_jam", False)
        elif action == "toggle_item_jam":
            item_id = data.get("item_id")
            for it in self._items:
                if it.id == item_id:
                    if it.jammed:
                        self._items.remove(it)
                        if not any(x.jammed for x in self._items):
                            self._faults.set_fault("item_jam", False)
                    else:
                        it.jammed = True
                        it.state = "jammed"
                        it.vx = 0.0
                        self._faults.set_fault("item_jam", True)
                    break
            self._update_sensors()
        elif action == "remove_item":
            item_id = data.get("item_id")
            self._items = [it for it in self._items if it.id != item_id]
            if not any(x.jammed for x in self._items):
                self._faults.set_fault("item_jam", False)
            self._update_sensors()
        elif action == "clear_all_faults":
            self._faults.clear_all()
            self._items = [it for it in self._items if not it.jammed]
            self._update_sensors()
        else:
            raise ValueError(f"Unknown operator action: {action}")

    def set_fault(self, fault_id: str, active: bool) -> None:
        self._faults.set_fault(fault_id, active)
        if fault_id == "item_jam":
            if active:
                self._inject_item_jam()
            else:
                # Removing jam clears jammed workpieces from the belt
                self._items = [it for it in self._items if not it.jammed]
        self._update_sensors()

    def _inject_item_jam(self) -> None:
        if any(it.jammed for it in self._items):
            return
        # Prefer jamming an on-belt item near exit_pe or sort_pe; otherwise place a jammed item at exit_pe
        candidates = [
            it for it in self._items if it.state == "on_belt" and abs(it.y) < 0.15
        ]
        if candidates:
            target = min(candidates, key=lambda it: abs(it.x - EXIT_PE_X))
            if abs(target.x - EXIT_PE_X) < 0.65:
                target.x = EXIT_PE_X
                target.jammed = True
                target.state = "jammed"
                target.vx = 0.0
                return
        # Spawn a jammed box right on Exit PE so it blocks I_ExitPE continuously
        self._item_seq += 1
        self._items.append(
            _Workpiece(
                id=f"WP-{self._item_seq:04d}",
                kind="plastic",
                x=EXIT_PE_X,
                y=0.0,
                z=ITEM_CENTER_Z,
                state="jammed",
                jammed=True,
            )
        )
        self._spawned += 1

    def step(self, dt_s: float) -> None:
        # 1. Decay momentary pushbutton pulses
        if self._start_pb_pulse_s > 0.0:
            self._start_pb_pulse_s = max(0.0, self._start_pb_pulse_s - dt_s)
        if self._stop_pb_pulse_s > 0.0:
            self._stop_pb_pulse_s = max(0.0, self._stop_pb_pulse_s - dt_s)
        if self._reset_pb_pulse_s > 0.0:
            self._reset_pb_pulse_s = max(0.0, self._reset_pb_pulse_s - dt_s)

        # 2. Update conveyor belt speed (hardware E-Stop or overload cuts motor power)
        motor_powered = (
            self._belt_cmd
            and not self._estop_latched
            and not self._faults.is_active("motor_overload")
        )
        if motor_powered:
            self._belt_vel = min(self._belt_target_speed_mps, self._belt_vel + BELT_ACCEL_MPS2 * dt_s)
        else:
            decel = BELT_DECEL_MPS2 * (2.5 if self._estop_latched else 1.0)
            self._belt_vel = max(0.0, self._belt_vel - decel * dt_s)
        self._belt_offset = (self._belt_offset + self._belt_vel * dt_s) % 10.0

        # 3. Update pneumatic pusher cylinder stroke (unless jammed)
        if not self._faults.is_active("cylinder_stuck"):
            if self._pusher_cmd and not self._estop_latched:
                self._pusher_stroke = min(1.0, self._pusher_stroke + PUSHER_EXTEND_RATE * dt_s)
            else:
                self._pusher_stroke = max(0.0, self._pusher_stroke - PUSHER_RETRACT_RATE * dt_s)

        pusher_face_y = PUSHER_RETRACTED_FACE_Y + self._pusher_stroke * PUSHER_MAX_STROKE_M

        # 4. Auto-feeder spawns items when conveyor is running
        if self._auto_feed and self._belt_vel > 0.15:
            self._feed_timer_s += dt_s
            if self._feed_timer_s >= self._feed_interval_s:
                if self.spawn_item():
                    self._feed_timer_s = 0.0

        # 5. Advance workpieces (sorted from downstream to upstream for clean queuing collision)
        belt_items = [it for it in self._items if it.state in ("on_belt", "being_pushed", "jammed")]
        belt_items.sort(key=lambda it: it.x, reverse=True)

        min_gap_x = ITEM_SIZE[0] + 0.03
        for idx, it in enumerate(belt_items):
            if it.jammed:
                it.vx = 0.0
                it.vy = 0.0
                continue

            # Check pusher contact in sorting zone
            in_pusher_x = abs(it.x - self._pusher_x) <= (PUSHER_PLATE_HALF_X + ITEM_HALF_X * 0.65)
            if in_pusher_x and pusher_face_y > (it.y - ITEM_HALF_Y):
                it.state = "being_pushed"
                new_y = pusher_face_y + ITEM_HALF_Y
                it.vy = (new_y - it.y) / max(dt_s, 1e-4)
                it.y = new_y
                it.vx = self._belt_vel * 0.25  # friction slows forward drift while pushed
                it.x += it.vx * dt_s
                if it.y >= (BELT_WIDTH_M / 2.0 + 0.04):
                    it.state = "in_chute_metal"
                    it.vx = 0.0
                    it.vy = 1.1
                continue

            if it.state == "being_pushed" and it.y >= (BELT_WIDTH_M / 2.0 + 0.02):
                it.state = "in_chute_metal"
                it.vx = 0.0
                it.vy = 1.1
                continue

            # Normal belt transport with collision queuing against downstream blocked items
            proposed_x = it.x + self._belt_vel * dt_s
            blocked = False
            for other in belt_items[:idx]:
                if abs(other.y - it.y) < ITEM_SIZE[1] * 0.9:
                    max_allowed_x = other.x - min_gap_x
                    if proposed_x > max_allowed_x:
                        proposed_x = max(it.x, max_allowed_x)
                        blocked = True
            it.vx = 0.0 if blocked else self._belt_vel
            it.x = proposed_x
            it.vy = 0.0

            # Check exit into Pass Bin B
            if it.x >= self._belt_length_m - 0.06:
                it.state = "in_chute_pass"
                it.vx = 0.9
                it.vy = 0.0

        # 6. Animate chute slide & collect ground-truth metrics
        remaining: list[_Workpiece] = []
        bin_pass_x = self._belt_length_m + 0.38
        for it in self._items:
            if it.state == "in_chute_metal":
                target_y = BIN_METAL_POS[1]
                if it.y < target_y:
                    it.y = min(target_y, it.y + 1.15 * dt_s)
                    it.z = max(BIN_METAL_POS[2] + 0.08, it.z - 0.35 * dt_s)
                else:
                    if not it.counted:
                        it.counted = True
                        self._bin_metal_count += 1
                        if it.kind != "metal":
                            self._bin_metal_miscount += 1
                    it.despawn_timer += dt_s
                if it.despawn_timer < 0.75:
                    remaining.append(it)
            elif it.state == "in_chute_pass":
                target_x = bin_pass_x
                if it.x < target_x:
                    it.x = min(target_x, it.x + 1.05 * dt_s)
                    it.z = max(BIN_PASS_POS[2] + 0.08, it.z - 0.35 * dt_s)
                else:
                    if not it.counted:
                        it.counted = True
                        self._bin_pass_count += 1
                        if it.kind != "plastic":
                            self._bin_pass_miscount += 1
                    it.despawn_timer += dt_s
                if it.despawn_timer < 0.75:
                    remaining.append(it)
            else:
                remaining.append(it)
        self._items = remaining

        # 7. Refresh sensor states
        self._update_sensors()

    def _update_sensors(self) -> None:
        entry_pe = False
        metal_sens = False
        sort_pe = False
        exit_pe = False

        for it in self._items:
            if it.state not in ("on_belt", "being_pushed", "jammed"):
                continue
            if abs(it.y) > 0.21:
                continue
            if abs(it.x - self._entry_pe_x) <= (ITEM_HALF_X + 0.025):
                entry_pe = True
            if it.kind == "metal" and abs(it.x - self._metal_sens_x) <= (ITEM_HALF_X + 0.06):
                metal_sens = True
            if abs(it.x - self._sort_pe_x) <= (ITEM_HALF_X + 0.025):
                sort_pe = True
            if abs(it.x - self._exit_pe_x) <= (ITEM_HALF_X + 0.025):
                exit_pe = True

        if self._faults.is_active("sort_pe_dirty"):
            sort_pe = True

        self._sensors["entry_pe"] = entry_pe
        self._sensors["metal_sensor"] = metal_sens
        self._sensors["sort_pe"] = sort_pe
        self._sensors["exit_pe"] = exit_pe

    def build_world_state(self) -> WorldState:
        bin_pass_pos = (round(self._belt_length_m + 0.38, 3), 0.0, 0.70)
        bin_metal_pos = (round(self._pusher_x, 3), 0.76, 0.70)
        return WorldState(
            bounds=WorldBounds(min=(-0.68, -1.22, 0.0), max=(round(self._belt_length_m + 0.86, 2), 1.32, 1.85)),
            conveyors=[
                ConveyorState(
                    id="main_belt",
                    label="主輸送帶 CV-01",
                    position=(round(self._belt_length_m / 2.0, 3), 0.0, BELT_HEIGHT_Z),
                    size=(round(self._belt_length_m, 3), BELT_WIDTH_M, BELT_THICKNESS_Z),
                    running=self._belt_vel > 0.01,
                    velocity_mps=round(self._belt_vel, 3),
                    target_velocity_mps=round(self._belt_target_speed_mps, 3),
                    belt_offset_m=round(self._belt_offset, 4),
                    overloaded=self._faults.is_active("motor_overload"),
                )
            ],
            chutes=[
                ChuteState(
                    id="bin_metal",
                    label="Bin A 金屬剔除箱",
                    kind="reject_metal",
                    position=bin_metal_pos,
                    size=(0.56, 0.56, 0.45),
                    count=self._bin_metal_count,
                    miscount=self._bin_metal_miscount,
                ),
                ChuteState(
                    id="bin_pass",
                    label="Bin B 塑膠良品箱",
                    kind="pass_plastic",
                    position=bin_pass_pos,
                    size=(0.56, 0.56, 0.45),
                    count=self._bin_pass_count,
                    miscount=self._bin_pass_miscount,
                ),
            ],
            sensors=[
                SensorState(
                    id="entry_pe",
                    label="進料光電 PE1",
                    kind="photoelectric",
                    position=(round(self._entry_pe_x, 3), 0.0, ITEM_CENTER_Z),
                    beam_axis=(0.0, 1.0, 0.0),
                    active=self._sensors["entry_pe"],
                    plc_tag="I_EntryPE",
                ),
                SensorState(
                    id="metal_sensor",
                    label="金屬電感感測 M1",
                    kind="inductive",
                    position=(round(self._metal_sens_x, 3), 0.0, ITEM_CENTER_Z),
                    beam_axis=(0.0, 0.0, 1.0),
                    active=self._sensors["metal_sensor"],
                    plc_tag="I_MetalSens",
                ),
                SensorState(
                    id="sort_pe",
                    label="分揀光電 PE2",
                    kind="photoelectric",
                    position=(round(self._sort_pe_x, 3), 0.0, ITEM_CENTER_Z),
                    beam_axis=(0.0, 1.0, 0.0),
                    active=self._sensors["sort_pe"],
                    plc_tag="I_SortPE",
                    fault="dirty_stuck_on" if self._faults.is_active("sort_pe_dirty") else None,
                ),
                SensorState(
                    id="exit_pe",
                    label="出料光電 PE3",
                    kind="photoelectric",
                    position=(round(self._exit_pe_x, 3), 0.0, ITEM_CENTER_Z),
                    beam_axis=(0.0, 1.0, 0.0),
                    active=self._sensors["exit_pe"],
                    plc_tag="I_ExitPE",
                ),
            ],
            actuators=[
                ActuatorState(
                    id="pusher_cyl",
                    label="分揀氣缸 CYL-01",
                    kind="pneumatic_cylinder",
                    base_position=(round(self._pusher_x, 3), PUSHER_BASE_Y, ITEM_CENTER_Z),
                    axis=(0.0, 1.0, 0.0),
                    max_stroke_m=PUSHER_MAX_STROKE_M,
                    stroke=round(self._pusher_stroke, 4),
                    cmd_extend=self._pusher_cmd,
                    retracted_ls=self._pusher_stroke <= 0.02,
                    extended_ls=self._pusher_stroke >= 0.98,
                    jammed=self._faults.is_active("cylinder_stuck"),
                )
            ],
            items=[
                WorkpieceState(
                    id=it.id,
                    kind=it.kind,
                    position=(round(it.x, 4), round(it.y, 4), round(it.z, 4)),
                    size=ITEM_SIZE,
                    rotation=(0.0, 0.0, 0.0),
                    velocity=(round(it.vx, 3), round(it.vy, 3), round(it.vz, 3)),
                    state=it.state,
                    jammed=it.jammed,
                )
                for it in self._items
            ],
            tower_light=TowerLightState(
                position=(-0.28, -0.72, 1.48),
                red=self._tower_red,
                yellow=self._tower_yellow,
                green=self._tower_green,
                buzzer=self._tower_buzzer,
            ),
        )

    def build_panel_state(self) -> OperatorPanelState:
        return OperatorPanelState(
            start_pb=self._is_start_active(),
            stop_pb_pressed=self._is_stop_pressed(),
            reset_pb=self._is_reset_active(),
            estop_latched=self._estop_latched,
            auto_feed=self._auto_feed,
            feed_interval_s=self._feed_interval_s,
            metal_ratio=self._metal_ratio,
        )

    def build_fault_statuses(self) -> list[FaultStatus]:
        return self._faults.statuses()

    def build_metrics(self) -> SortingMetrics:
        return SortingMetrics(
            spawned=self._spawned,
            sorted_metal_ok=self._bin_metal_count - self._bin_metal_miscount,
            sorted_pass_ok=self._bin_pass_count - self._bin_pass_miscount,
            missorted=self._bin_metal_miscount + self._bin_pass_miscount,
            active_items=len(self._items),
        )

    def describe_plc_telemetry(self, snapshot: dict[str, Any]) -> tuple[str, int, str]:
        lower = {k.lower(): v for k, v in snapshot.items()}
        state_val = int(lower.get("state", 0) or 0)
        alarm_code = int(lower.get("alarmcode", 0) or 0)
        state_label = STATE_LABEL_MAP.get(state_val, f"STATE({state_val})")
        alarm_text = ALARM_TEXT_MAP.get(alarm_code, f"自訂警報 ({alarm_code})")
        return state_label, alarm_code, alarm_text
