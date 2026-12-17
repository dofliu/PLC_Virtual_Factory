"""Generic Fault Manager for Virtual Factory scenes."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from ..schema.scene_state import FaultStatus


@dataclass
class FaultDefinition:
    id: str
    label: str
    description: str
    category: Literal["mechanical", "electrical", "sensor", "material"] = "mechanical"


class FaultManager:
    def __init__(self, definitions: list[FaultDefinition]) -> None:
        self._defs: dict[str, FaultDefinition] = {d.id: d for d in definitions}
        self._active: dict[str, bool] = {d.id: False for d in definitions}

    def set_fault(self, fault_id: str, active: bool) -> bool:
        if fault_id not in self._defs:
            raise KeyError(f"Unknown fault id: {fault_id}")
        self._active[fault_id] = bool(active)
        return self._active[fault_id]

    def toggle_fault(self, fault_id: str) -> bool:
        if fault_id not in self._defs:
            raise KeyError(f"Unknown fault id: {fault_id}")
        self._active[fault_id] = not self._active[fault_id]
        return self._active[fault_id]

    def is_active(self, fault_id: str) -> bool:
        return bool(self._active.get(fault_id, False))

    def clear_all(self) -> None:
        for k in self._active:
            self._active[k] = False

    def statuses(self) -> list[FaultStatus]:
        return [
            FaultStatus(
                id=d.id,
                label=d.label,
                description=d.description,
                active=self._active[d.id],
                category=d.category,
            )
            for d in self._defs.values()
        ]
