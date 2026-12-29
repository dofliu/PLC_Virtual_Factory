"""Closed-loop Simulation Runner coupling BaseScene, WiringMap, and BasePLCAdapter."""

from __future__ import annotations

import re
import threading
from typing import Any

from ..config import DEFAULT_PHYSICS_DT_MS, DEFAULT_SCAN_MS
from ..plc_adapter import BasePLCAdapter, CheckIssue, PLCAdapterError, create_adapter
from ..plc_adapter.hw_bridge import evaluate_analog_telemetry
from ..schema.scene_state import PLCTelemetry, RackModuleSpec, SceneState, SimulationClockState
from ..wiring.mapper import WiringMap
from .base_scene import BaseScene

_PROG_RE = re.compile(r"\bPROGRAM\s+(\w+)", re.IGNORECASE)


class SimulationRunner:
    """Thread-safe deterministic closed-loop runner.

    Tick lifecycle:
      1. Read plant signals -> WiringMap -> PLC inputs
      2. Execute N PLC scan cycles (so PLC scan_ms matches physics_dt_ms)
      3. Read PLC snapshot -> WiringMap -> apply plant actuator commands
      4. Advance scene physics by dt_s
      5. Produce standardized SceneState JSON
    """

    def __init__(
        self,
        scene: BaseScene,
        adapter: BasePLCAdapter | None = None,
        scan_ms: int = DEFAULT_SCAN_MS,
        physics_dt_ms: int = DEFAULT_PHYSICS_DT_MS,
        st_code: str | None = None,
        wiring_map: WiringMap | None = None,
    ) -> None:
        self._lock = threading.RLock()
        self.scene = scene
        self.adapter: BasePLCAdapter = adapter or create_adapter("direct")
        self.scan_ms = int(scan_ms)
        self.physics_dt_ms = int(physics_dt_ms)
        self.wiring_map: WiringMap = wiring_map or scene.default_wiring_map()
        self.rack_modules: list[RackModuleSpec] = scene.default_rack_modules()
        self.st_code: str = st_code or scene.default_st_code()
        self.running: bool = False
        self.speed_scale: float = 1.0
        self.sim_time_ms: int = 0
        self.plc_error: str | None = None
        self._program_name: str = self._extract_program_name(self.st_code)
        self._last_snapshot: dict[str, Any] = {}

        self.load_program(self.st_code, reset_scene=True)

    @staticmethod
    def _extract_program_name(code: str) -> str:
        m = _PROG_RE.search(code)
        return m.group(1) if m else "MainProgram"

    def check_program(self, code: str, profile: str = "iec") -> list[CheckIssue]:
        with self._lock:
            return self.adapter.check(code, profile=profile)

    def load_program(
        self,
        code: str,
        scan_ms: int | None = None,
        profile: str = "iec",
        reset_scene: bool = True,
    ) -> list[dict[str, Any]]:
        with self._lock:
            if scan_ms is not None:
                self.scan_ms = max(1, int(scan_ms))
            self.adapter.load(code, scan_ms=self.scan_ms, profile=profile)
            self.st_code = code
            self._program_name = self._extract_program_name(code)
            self.plc_error = None
            if reset_scene:
                self.scene.reset()
                self.sim_time_ms = 0
            # Sync initial inputs so initial snapshot reflects real NC contacts
            plant_signals = self.scene.read_plant_signals()
            plc_inputs = self.wiring_map.map_plant_to_plc(plant_signals)
            self.adapter.write_inputs(plc_inputs)
            self._last_snapshot = self.adapter.snapshot()
            return self.wiring_map.inspect_bindings(self.adapter.get_meta())

    def switch_adapter(self, mode: str, http_url: str | None = None, **kwargs: Any) -> None:
        with self._lock:
            new_adapter = create_adapter(
                mode=mode,
                http_url=http_url,
                wiring_map=self.wiring_map,
                scene_id=self.scene.scene_id,
                **kwargs,
            )
            try:
                new_adapter.load(self.st_code, scan_ms=self.scan_ms)
            except Exception:
                new_adapter.close()
                raise
            old = self.adapter
            self.adapter = new_adapter
            old.close()
            self.scene.reset()
            self.sim_time_ms = 0
            self.plc_error = None
            plant_signals = self.scene.read_plant_signals()
            self.adapter.write_inputs(self.wiring_map.map_plant_to_plc(plant_signals))
            self._last_snapshot = self.adapter.snapshot()

    def update_wiring(self, wiring_map: WiringMap) -> list[dict[str, Any]]:
        with self._lock:
            self.wiring_map = wiring_map
            if hasattr(self.adapter, "set_wiring_context"):
                self.adapter.set_wiring_context(self.wiring_map, self.scene.scene_id)
            return self.wiring_map.inspect_bindings(self.adapter.get_meta())

    def apply_layout_and_rack(
        self,
        layout: dict[str, Any] | None = None,
        rack_modules: list[RackModuleSpec] | None = None,
    ) -> SceneState:
        with self._lock:
            if layout:
                self.scene.apply_layout(layout)
            if rack_modules is not None and len(rack_modules) > 0:
                self.rack_modules = list(rack_modules)
            return self.get_state()

    def switch_scene(
        self,
        new_scene: BaseScene,
        layout: dict[str, Any] | None = None,
        rack_modules: list[RackModuleSpec] | None = None,
        wiring_map: WiringMap | None = None,
        st_code: str | None = None,
    ) -> SceneState:
        with self._lock:
            self.scene = new_scene
            if layout:
                self.scene.apply_layout(layout)
            self.wiring_map = wiring_map or self.scene.default_wiring_map()
            self.rack_modules = rack_modules if rack_modules else self.scene.default_rack_modules()
            if hasattr(self.adapter, "set_wiring_context"):
                self.adapter.set_wiring_context(self.wiring_map, self.scene.scene_id)
            code = st_code if (st_code and st_code.strip()) else self.scene.default_st_code()
            self.load_program(code, scan_ms=self.scan_ms, reset_scene=True)
            rec_scale = float((self.scene.custom_meta() or {}).get("recommended_time_scale") or 1.0)
            self.speed_scale = max(0.1, min(20.0, rec_scale)) if rec_scale > 1.0 else 1.0
            return self.get_state()

    def get_wiring_status(self) -> list[dict[str, Any]]:
        with self._lock:
            return self.wiring_map.inspect_bindings(self.adapter.get_meta())

    def start(self) -> None:
        with self._lock:
            self.running = True

    def pause(self) -> None:
        with self._lock:
            self.running = False

    def set_speed_scale(self, scale: float) -> None:
        with self._lock:
            self.speed_scale = max(0.1, min(20.0, float(scale)))

    def reset(self, warm: bool = False) -> SceneState:
        with self._lock:
            self.running = False
            self.scene.reset()
            self.sim_time_ms = 0
            self.plc_error = None
            res = self.adapter.reset(warm=warm)
            plant_signals = self.scene.read_plant_signals()
            self.adapter.write_inputs(self.wiring_map.map_plant_to_plc(plant_signals))
            self._last_snapshot = res.snapshot
            return self.get_state()

    def operator_action(self, action: str, payload: dict[str, Any] | None = None) -> SceneState:
        with self._lock:
            self.scene.handle_operator_action(action, payload or {})
            return self.get_state()

    def set_fault(self, fault_id: str, active: bool) -> SceneState:
        with self._lock:
            self.scene.set_fault(fault_id, active)
            return self.get_state()

    def tick(self, steps: int = 1) -> SceneState:
        """Advance the closed-loop simulation by `steps` fixed physics ticks."""
        with self._lock:
            scans_per_tick = max(1, round(self.physics_dt_ms / max(1, self.scan_ms)))
            dt_s = self.physics_dt_ms / 1000.0
            for _ in range(max(1, int(steps))):
                try:
                    plant_signals = self.scene.read_plant_signals()
                    plc_inputs = self.wiring_map.map_plant_to_plc(plant_signals)
                    self.adapter.write_inputs(plc_inputs)
                    step_res = self.adapter.step(scans_per_tick)
                    self._last_snapshot = step_res.snapshot
                    plant_cmds = self.wiring_map.map_plc_to_plant(self._last_snapshot)
                    self.scene.apply_actuators(plant_cmds)
                    self.scene.step(dt_s)
                    self.sim_time_ms += self.physics_dt_ms
                    self.plc_error = None
                except PLCAdapterError as exc:
                    self.plc_error = str(exc)
                    self.running = False
                    break
            return self.get_state()

    def get_state(self) -> SceneState:
        with self._lock:
            cycles, _ = self.adapter.get_cycles_and_time()
            meta_by_lower = {m.name.lower(): m for m in self.adapter.get_meta()}
            inputs: dict[str, Any] = {}
            outputs: dict[str, Any] = {}
            internals: dict[str, Any] = {}
            var_types: dict[str, str] = {}
            enum_labels: dict[str, str] = {}
            for k, v in self._last_snapshot.items():
                m = meta_by_lower.get(k.lower())
                sec = m.section if m else "local"
                if m:
                    var_types[k] = m.type
                elabel = self.adapter.get_enum_label(k, v)
                if elabel:
                    enum_labels[k] = elabel
                if sec == "input":
                    inputs[k] = v
                elif sec == "output":
                    outputs[k] = v
                else:
                    internals[k] = v

            state_label, alarm_code, alarm_text = self.scene.describe_plc_telemetry(
                self._last_snapshot
            )
            analog_telemetry = evaluate_analog_telemetry(
                self.scene.default_rack_config(),
                self.wiring_map,
                self._last_snapshot,
            )

            hil_status = (
                self.adapter.get_hil_status() if hasattr(self.adapter, "get_hil_status") else None
            )
            mode_val = (
                self.adapter.mode
                if self.adapter.mode in ("direct", "http", "modbus_hil", "opcua_hil")
                else "direct"
            )

            return SceneState(
                scene_id=self.scene.scene_id,
                scene_name=self.scene.scene_name,
                sim=SimulationClockState(
                    running=self.running,
                    sim_time_ms=self.sim_time_ms,
                    plc_cycles=cycles,
                    scan_ms=self.scan_ms,
                    physics_dt_ms=self.physics_dt_ms,
                    speed_scale=self.speed_scale,
                    adapter_mode=mode_val,  # type: ignore[arg-type]
                    plc_error=self.plc_error,
                    hil_status=hil_status,
                ),
                world=self.scene.build_world_state(),
                panel=self.scene.build_panel_state(),
                faults=self.scene.build_fault_statuses(),
                metrics=self.scene.build_metrics(),
                plc=PLCTelemetry(
                    program_name=self._program_name,
                    inputs=inputs,
                    outputs=outputs,
                    internals=internals,
                    var_types=var_types,
                    enum_labels=enum_labels,
                    timers=self.adapter.get_timers(),
                    analog_telemetry=analog_telemetry,
                    alarm_code=alarm_code,
                    alarm_text=alarm_text,
                    state_label=state_label,
                ),
                rack_modules=list(self.rack_modules),
                layout=self.scene.get_layout(),
                custom_plugin_url=self.scene.custom_plugin_url(),
                custom_meta=self.scene.custom_meta(),
            )

    def close(self) -> None:
        with self._lock:
            self.adapter.close()
