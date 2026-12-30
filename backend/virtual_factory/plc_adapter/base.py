"""Abstract interface for read-only PLC adapters (Direct VirtualPLC & HTTP API)."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any


class PLCAdapterError(RuntimeError):
    """Raised when loading, checking, or stepping the connected PLC fails."""


@dataclass
class CheckIssue:
    severity: str  # "error" | "warning" | "info"
    line: int
    msg: str
    feedback: bool = False


@dataclass
class IOVariableMeta:
    name: str
    type: str
    section: str  # "input" | "output" | "inout" | "local" | "temp"
    addr: str | None = None
    const: bool = False
    retain: bool = False
    is_global: bool = False


@dataclass
class PLCStepResult:
    cycles: int
    time_ms: int
    snapshot: dict[str, Any] = field(default_factory=dict)


class BasePLCAdapter(ABC):
    """Unified adapter contract isolating Virtual Factory from PLC_ST_Auto internals."""

    mode: str = "base"

    @abstractmethod
    def check(self, code: str, profile: str = "iec") -> list[CheckIssue]:
        """Run read-only static syntax/lint checks on ST source code."""

    @abstractmethod
    def load(self, code: str, scan_ms: int = 10, profile: str = "iec") -> list[IOVariableMeta]:
        """Compile/load ST code into the PLC runtime and return discovered variable metadata."""

    @abstractmethod
    def write_inputs(self, values: dict[str, Any]) -> None:
        """Stage or write plant input values prior to the next scan cycle."""

    @abstractmethod
    def step(self, cycles: int = 1) -> PLCStepResult:
        """Advance the PLC by `cycles` scan cycles and return updated state snapshot."""

    @abstractmethod
    def snapshot(self) -> dict[str, Any]:
        """Return the latest full PLC variable snapshot."""

    @abstractmethod
    def get_meta(self) -> list[IOVariableMeta]:
        """Return variable metadata from the loaded ST program."""

    @abstractmethod
    def get_cycles_and_time(self) -> tuple[int, int]:
        """Return (cycles, time_ms)."""

    @abstractmethod
    def reset(self, warm: bool = False) -> PLCStepResult:
        """Restart the loaded PLC (cold or warm) and return initial snapshot."""

    def get_timers(self) -> list[dict[str, Any]]:
        """Optional read-only inspection of TON/TOF/TP timer instances."""
        return []

    def get_enum_label(self, var_name: str, value: Any) -> str | None:
        """Optional read-only lookup of enum member name for an integer variable."""
        return None

    def close(self) -> None:
        """Release any external resources (e.g., HTTP simulation session)."""
