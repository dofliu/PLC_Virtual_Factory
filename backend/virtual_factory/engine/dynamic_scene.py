"""Boilerplate-free BaseScene foundation for AI-generated custom production lines.

Handles FaultManager, OP-01 momentary pushbuttons, E-Stop, Tower Light,
S7-1200 Rack Specs, WiringMap, ST loading, and declarative UI metadata so
generated `physics.py` files stay concise (~70 lines) and strictly reliable.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from ..plc_adapter.hw_bridge import ParsedRackInfo, parse_plc_st_auto_rack
from ..schema.scene_state import (
    FaultStatus,
    OperatorPanelState,
    RackModuleSpec,
    SortingMetrics,
    TowerLightState,
    WorldBounds,
    WorldState,
)
from ..wiring.mapper import WiringMap
from .base_scene import BaseScene
from .fault_manager import FaultDefinition, FaultManager


class DynamicCustomScene(BaseScene):
    """Base class inherited by dynamically generated `custom_scenes/<id>/physics.py`."""

    def __init__(self, scene_dir: Path) -> None:
        self.scene_dir = Path(scene_dir).resolve()
        self.manifest: dict[str, Any] = json.loads(
            (self.scene_dir / "manifest.json").read_text(encoding="utf-8")
        )
        self.scene_id: str = str(self.manifest["scene_id"])
        self.scene_name: str = str(self.manifest.get("scene_name") or self.scene_id)

        fault_defs: list[FaultDefinition] = []
        for f in self.manifest.get("faults", []):
            cat = str(f.get("category", "mechanical"))
            if cat not in ("mechanical", "electrical", "sensor", "material"):
                cat = "mechanical"
            fault_defs.append(
                FaultDefinition(
                    id=str(f["id"]),
                    label=str(f.get("label") or f["id"]),
                    description=str(f.get("description") or ""),
                    category=cat,  # type: ignore[arg-type]
                )
            )
        self._faults = FaultManager(fault_defs)

        self._state_labels: dict[int, str] = {
            int(k): str(v) for k, v in (self.manifest.get("state_labels") or {}).items()
        }
        self._alarm_texts: dict[int, str] = {
            int(k): str(v) for k, v in (self.manifest.get("alarm_texts") or {}).items()
        }
        self._alarm_texts.setdefault(0, "正常")

        # Optional PLC_ST_Auto rack.json (enables real S7-1200 raw <-> mA/V <-> eng scaling)
        rack_file = self.scene_dir / "rack.json"
        if rack_file.is_file():
            self._rack_config: dict[str, Any] | None = json.loads(rack_file.read_text(encoding="utf-8"))
        else:
            rc = self.manifest.get("rack_config")
            self._rack_config = rc if isinstance(rc, dict) else None
        self._parsed_rack: ParsedRackInfo | None = None
        if self._rack_config:
            try:
                self._parsed_rack = parse_plc_st_auto_rack(self._rack_config)
            except Exception:
                self._parsed_rack = None

        self._init_common_state()
        self.reset()

    def _init_common_state(self) -> None:
        self._start_pb_pulse_s: float = 0.0
        self._stop_pb_pulse_s: float = 0.0
        self._reset_pb_pulse_s: float = 0.0
        self._estop_latched: bool = False
        self._tower_green: bool = False
        self._tower_yellow: bool = False
        self._tower_red: bool = False
        self._tower_buzzer: bool = False
        self._plant_cmds: dict[str, Any] = {}
        self._spawned_count: int = 0
        self._completed_count: int = 0
        self._error_count: int = 0

    # ---- BaseScene metadata hooks ----
    def custom_plugin_url(self) -> str | None:
        plugin_file = self.scene_dir / "cell_3d_plugin.js"
        if plugin_file.is_file():
            return f"/api/custom_cell/{self.scene_id}/plugin.js"
        return None

    def custom_meta(self) -> dict[str, Any]:
        return {
            "is_custom_generated": True,
            "description": self.manifest.get("description", ""),
            "hud_metrics": self.manifest.get("hud_metrics", []),
            "quick_actions": self.manifest.get("quick_actions", []),
            "device_bindings": self.manifest.get("device_bindings", []),
            "recommended_time_scale": float(self.manifest.get("recommended_time_scale") or 1.0),
            "estimated_cycle_s": float(self.manifest.get("estimated_cycle_s") or 0.0),
            "scale_mode": "plant" if str(self.manifest.get("scale_mode") or "").lower() == "plant" else "cell",
        }

    def default_rack_config(self) -> dict[str, Any] | None:
        return self._rack_config

    def eng_to_raw(
        self,
        addr_or_channel: str,
        *,
        eng: float | None = None,
        signal: float | None = None,
        special: str | None = None,
        eng_min: float = 0.0,
        eng_max: float = 100.0,
    ) -> int:
        """Convert engineering value / mA / V / fault ('overflow'|'underflow'|'wire_break') to S7-1200 INT raw."""
        if special == "overflow":
            return 32767
        if special in ("underflow", "wire_break"):
            return -32768
        if self._parsed_rack:
            ch = self._parsed_rack.get_channel(addr_or_channel)
            if ch is not None:
                if eng is not None and not getattr(ch, "scale", None):
                    span = max(1e-6, float(eng_max) - float(eng_min))
                    ratio = (float(eng) - float(eng_min)) / span
                    return max(0, min(27648, int(round(ratio * 27648.0))))
                try:
                    return int(ch.raw_of(signal=signal, eng=eng, special=special))
                except Exception:
                    if eng is not None:
                        span = max(1e-6, float(eng_max) - float(eng_min))
                        ratio = (float(eng) - float(eng_min)) / span
                        return max(0, min(27648, int(round(ratio * 27648.0))))
        val = 0.0 if eng is None else float(eng)
        return max(-32768, min(32767, int(round(val))))

    def raw_to_eng(
        self,
        addr_or_channel: str,
        raw: int | float,
        default: float = 0.0,
        eng_min: float = 0.0,
        eng_max: float = 100.0,
    ) -> float:
        """Convert S7-1200 INT raw value (0..27648) back to engineering units via plc_st.analog."""
        raw_int = int(round(float(raw)))
        if self._parsed_rack:
            ch = self._parsed_rack.get_channel(addr_or_channel)
            if ch is not None:
                if getattr(ch, "scale", None):
                    try:
                        val = ch.eng_of_raw(raw_int)
                        if val is not None:
                            return float(val)
                    except Exception:
                        pass
                span = float(eng_max) - float(eng_min)
                return float(eng_min) + (max(0, min(27648, raw_int)) / 27648.0) * span
        return default

    def default_rack_modules(self) -> list[RackModuleSpec]:
        if self._parsed_rack and self._parsed_rack.rack_modules:
            return list(self._parsed_rack.rack_modules)
        raw = self.manifest.get("rack_modules") or []
        if not raw:
            return super().default_rack_modules()
        out: list[RackModuleSpec] = []
        for idx, item in enumerate(raw, start=1):
            role = str(item.get("role", "cpu" if idx == 1 else "di"))
            if role not in ("cpu", "sb", "di", "dq", "di_dq", "ai", "aq", "ai_aq"):
                role = "di"
            out.append(
                RackModuleSpec(
                    slot=int(item.get("slot", idx)),
                    model=str(item.get("model", "CPU 1214C DC/DC/DC")),
                    role=role,  # type: ignore[arg-type]
                    label=str(item.get("label") or item.get("model") or f"Slot {idx}"),
                )
            )
        return out

    def default_st_code(self) -> str:
        return (self.scene_dir / "program.st").read_text(encoding="utf-8")

    def default_wiring_map(self) -> WiringMap:
        return WiringMap.from_json_file(self.scene_dir / "wiring_map.json")

    # ---- Fault helpers for subclass ----
    def is_fault(self, fault_id: str) -> bool:
        return self._faults.is_active(fault_id)

    def clear_fault(self, fault_id: str) -> None:
        try:
            self._faults.set_fault(fault_id, False)
        except KeyError:
            pass

    @property
    def estop_latched(self) -> bool:
        return self._estop_latched

    # ---- Lifecycle & I/O plumbing ----
    def reset(self) -> None:
        self._faults.clear_all()
        self._init_common_state()
        self.reset_plant()

    def apply_actuators(self, plant_cmds: dict[str, Any]) -> None:
        self._plant_cmds = dict(plant_cmds)
        self._tower_green = bool(plant_cmds.get("tower.green", False))
        self._tower_yellow = bool(plant_cmds.get("tower.yellow", False))
        self._tower_red = bool(plant_cmds.get("tower.red", False))
        self._tower_buzzer = bool(plant_cmds.get("tower.buzzer", False))
        self.apply_plant_commands(plant_cmds)

    def step(self, dt_s: float) -> None:
        self._start_pb_pulse_s = max(0.0, self._start_pb_pulse_s - dt_s)
        self._stop_pb_pulse_s = max(0.0, self._stop_pb_pulse_s - dt_s)
        self._reset_pb_pulse_s = max(0.0, self._reset_pb_pulse_s - dt_s)
        self.step_plant(dt_s)

    def read_plant_signals(self) -> dict[str, Any]:
        signals: dict[str, Any] = {
            "panel.start_pb": self._start_pb_pulse_s > 0.0,
            "panel.stop_pb_pressed": self._stop_pb_pulse_s > 0.0,
            "panel.reset_pb": self._reset_pb_pulse_s > 0.0,
            "panel.estop_latched": self._estop_latched,
        }
        for fs in self._faults.statuses():
            signals[f"fault.{fs.id}"] = fs.active
        extra = self.read_plant_sensors() or {}
        for k, v in extra.items():
            # OP-01 panel.* and FaultManager fault.* are authoritative on DynamicCustomScene
            if k.startswith("panel.") or (k.startswith("fault.") and k in signals):
                continue
            signals[k] = v
        return signals

    def handle_operator_action(self, action: str, payload: dict[str, Any] | None = None) -> None:
        data = payload or {}
        pulse_s = float(data.get("duration_s", 0.18))
        if action == "start_pulse":
            self._start_pb_pulse_s = max(self._start_pb_pulse_s, pulse_s)
        elif action == "stop_pulse":
            self._stop_pb_pulse_s = max(self._stop_pb_pulse_s, pulse_s)
        elif action == "reset_pulse":
            self._reset_pb_pulse_s = max(self._reset_pb_pulse_s, pulse_s)
        elif action == "estop_toggle":
            self._estop_latched = not self._estop_latched
        elif action == "estop_set":
            self._estop_latched = bool(data.get("latched", False))
        elif action in ("clear_all_faults", "clear_jams"):
            self._faults.clear_all()
            self.handle_custom_action(action, data)
        else:
            self.handle_custom_action(action, data)

    def set_fault(self, fault_id: str, active: bool) -> None:
        self._faults.set_fault(fault_id, active)
        self.on_fault_changed(fault_id, active)

    def build_world_state(self) -> WorldState:
        custom = self.export_custom_state() or {}
        custom.setdefault("kind", self.scene_id)
        return WorldState(
            bounds=WorldBounds(min=(-0.4, -0.9, 0.0), max=(4.3, 1.3, 2.4)),
            conveyors=[],
            chutes=[],
            sensors=[],
            actuators=[],
            items=[],
            tanks=[],
            tower_light=TowerLightState(
                position=(-0.28, -0.72, 1.78),
                red=self._tower_red,
                yellow=self._tower_yellow,
                green=self._tower_green,
                buzzer=self._tower_buzzer,
            ),
            custom=custom,
        )

    def build_panel_state(self) -> OperatorPanelState:
        return OperatorPanelState(
            start_pb=self._start_pb_pulse_s > 0.0,
            stop_pb_pressed=self._stop_pb_pulse_s > 0.0,
            reset_pb=self._reset_pb_pulse_s > 0.0,
            estop_latched=self._estop_latched,
            auto_feed=True,
            feed_interval_s=2.0,
            metal_ratio=0.5,
        )

    def build_fault_statuses(self) -> list[FaultStatus]:
        return self._faults.statuses()

    def build_metrics(self) -> SortingMetrics:
        return SortingMetrics(
            spawned=int(self._spawned_count),
            sorted_metal_ok=int(self._completed_count),
            sorted_pass_ok=0,
            missorted=int(self._error_count),
            active_items=0,
        )

    def describe_plc_telemetry(self, snapshot: dict[str, Any]) -> tuple[str, int, str]:
        lower = {str(k).lower(): v for k, v in snapshot.items()}
        state_val: Any = None
        for key in ("state", "step_no", "step", "fsm_state", "seq_step"):
            if key in lower:
                state_val = lower[key]
                break

        raw_alarm = lower.get("alarmcode", lower.get("alarm_code", 0))
        try:
            alarm_int = int(raw_alarm or 0)
        except (TypeError, ValueError):
            alarm_int = 0

        if state_val is not None:
            try:
                state_int = int(state_val or 0)
            except (TypeError, ValueError):
                state_int = 0
            state_lbl = self._state_labels.get(state_int, f"STATE_{state_int}")
            alarm_txt = self._alarm_texts.get(alarm_int, f"警報 #{alarm_int}" if alarm_int else "正常")
            return state_lbl, alarm_int, alarm_txt

        # Fallback for PLC_ST_Auto programs using boolean flags or custom output names
        alarm_flag = bool(
            snapshot.get("Q_AlarmLamp")
            or snapshot.get("Q_TowerRed")
            or snapshot.get("trip")
            or snapshot.get("ai_fault")
            or snapshot.get("alarmActive")
            or alarm_int != 0
        )
        if alarm_flag:
            if snapshot.get("ai_fault"):
                return "ALARM (類比故障)", max(1, alarm_int), "類比模組上溢/下溢/斷線"
            if snapshot.get("trip"):
                return "ALARM (保護跳脫)", max(1, alarm_int), "保護跳脫 / 過溫警報"
            return "ALARM (異常警報)", max(1, alarm_int), "設備異常警報"
        if snapshot.get("Q_Heater") or snapshot.get("heat_req"):
            return "HEATING (運轉加熱中)", 0, "正常"
        if snapshot.get("run") or snapshot.get("Q_Agitator") or snapshot.get("Q_TowerGreen"):
            return "RUNNING (自動運轉中)", 0, "正常"
        for k, v in snapshot.items():
            kl = str(k).lower()
            if not (kl.startswith("q_") or kl in self._plant_cmds):
                continue
            if any(tok in kl for tok in ("red", "yellow", "buzzer", "alarm", "fault")):
                continue
            if isinstance(v, bool) and v:
                return "RUNNING (自動運轉中)", 0, "正常"
        return "IDLE (待機)", 0, "正常"

    # ---- Subclass hooks (implemented by generated physics.py) ----
    def reset_plant(self) -> None:
        pass

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        pass

    def step_plant(self, dt_s: float) -> None:
        pass

    def read_plant_sensors(self) -> dict[str, Any]:
        return {}

    def export_custom_state(self) -> dict[str, Any]:
        return {}

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        pass

    def on_fault_changed(self, fault_id: str, active: bool) -> None:
        pass
