"""Abstract BaseScene interface for extensible Virtual Factory scenarios."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from ..schema.scene_state import (
    FaultStatus,
    OperatorPanelState,
    RackModuleSpec,
    SortingMetrics,
    WorldState,
)
from ..wiring.mapper import WiringMap


class BaseScene(ABC):
    scene_id: str
    scene_name: str

    def default_rack_modules(self) -> list[RackModuleSpec]:
        """Default Siemens S7-1200 rack modules for this scene."""
        return [
            RackModuleSpec(
                slot=1,
                model="CPU 1214C DC/DC/DC",
                role="cpu",
                label="CPU 1214C (14DI / 10DQ)",
            )
        ]

    def default_rack_config(self) -> dict[str, Any] | None:
        """Optional full PLC_ST_Auto rack.json config (for S7-1200 analog scaling & Signal Board)."""
        return None

    def get_layout(self) -> dict[str, Any]:
        """Return current declarative Mode B layout parameters."""
        return {}

    def apply_layout(self, layout: dict[str, Any]) -> dict[str, Any]:
        """Apply declarative Mode B layout parameter updates."""
        return self.get_layout()

    def custom_plugin_url(self) -> str | None:
        """Optional URL to a hot-loaded Three.js 3D cell plugin (e.g. /api/custom_cell/<id>/plugin.js)."""
        return None

    def custom_meta(self) -> dict[str, Any]:
        """Optional declarative UI metadata (hud_metrics, quick_actions, device_bindings) for custom scenes."""
        return {}

    @abstractmethod
    def default_st_code(self) -> str:
        """Return default runnable IEC 61131-3 ST program for this scene."""

    @abstractmethod
    def default_wiring_map(self) -> WiringMap:
        """Return default I/O wiring map linking plant signals to PLC tags."""

    @abstractmethod
    def reset(self) -> None:
        """Reset all physical entities, counters, and faults to initial state."""

    @abstractmethod
    def apply_actuators(self, plant_cmds: dict[str, Any]) -> None:
        """Apply mapped PLC output commands to plant actuators."""

    @abstractmethod
    def step(self, dt_s: float) -> None:
        """Advance physical simulation by `dt_s` seconds."""

    @abstractmethod
    def read_plant_signals(self) -> dict[str, Any]:
        """Return raw plant sensor and operator panel signals prior to wiring mapping."""

    @abstractmethod
    def handle_operator_action(self, action: str, payload: dict[str, Any] | None = None) -> None:
        """Handle physical HMI / field actions (buttons, manual spawn, jam clear, etc.)."""

    @abstractmethod
    def set_fault(self, fault_id: str, active: bool) -> None:
        """Inject or clear a named fault."""

    @abstractmethod
    def build_world_state(self) -> WorldState:
        """Export renderer-agnostic 3D metric world geometry & entity states."""

    @abstractmethod
    def build_panel_state(self) -> OperatorPanelState:
        """Export operator panel physical state."""

    @abstractmethod
    def build_fault_statuses(self) -> list[FaultStatus]:
        """Export active/inactive fault catalog."""

    @abstractmethod
    def build_metrics(self) -> SortingMetrics:
        """Export plant ground-truth performance metrics."""

    def describe_plc_telemetry(self, snapshot: dict[str, Any]) -> tuple[str, int, str]:
        """Optional scene-specific decoder: (state_label, alarm_code, alarm_text)."""
        return ("RUNNING", 0, "正常")
