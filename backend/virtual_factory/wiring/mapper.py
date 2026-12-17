"""Declarative I/O Wiring Mapper between Virtual Factory plant signals and PLC tags."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from ..plc_adapter.base import IOVariableMeta


class WiringEntry(BaseModel):
    plc_tag: str
    plant_signal: str
    direction: Literal["plant_to_plc", "plc_to_plant"]
    data_type: Literal["BOOL", "INT", "DINT", "REAL"] = "BOOL"
    address: str = ""
    contact: Literal["NO", "NC", "ACTIVE_HIGH", "ACTIVE_LOW", "ANALOG"] = "NO"
    invert: bool = False
    description: str = ""


class WiringMap(BaseModel):
    scene_id: str
    version: str = "1.0.0"
    entries: list[WiringEntry] = Field(default_factory=list)

    @classmethod
    def from_json_file(cls, path: Path) -> "WiringMap":
        data = json.loads(path.read_text(encoding="utf-8"))
        return cls.model_validate(data)

    def map_plant_to_plc(self, plant_signals: dict[str, Any]) -> dict[str, Any]:
        """Convert plant sensor/panel values into PLC input tag values (applying NC inversion)."""
        plc_inputs: dict[str, Any] = {}
        for entry in self.entries:
            if entry.direction != "plant_to_plc":
                continue
            if entry.plant_signal not in plant_signals:
                continue
            val = plant_signals[entry.plant_signal]
            if entry.data_type == "BOOL":
                val = bool(val)
                if entry.invert:
                    val = not val
            plc_inputs[entry.plc_tag] = val
        return plc_inputs

    def map_plc_to_plant(self, plc_snapshot: dict[str, Any]) -> dict[str, Any]:
        """Convert PLC output tag values into plant actuator commands."""
        lower_snap = {k.lower(): v for k, v in plc_snapshot.items()}
        plant_cmds: dict[str, Any] = {}
        for entry in self.entries:
            if entry.direction != "plc_to_plant":
                continue
            key = entry.plc_tag.lower()
            if key not in lower_snap:
                plant_cmds[entry.plant_signal] = False if entry.data_type == "BOOL" else 0
                continue
            val = lower_snap[key]
            if entry.data_type == "BOOL":
                val = bool(val)
                if entry.invert:
                    val = not val
            plant_cmds[entry.plant_signal] = val
        return plant_cmds

    def inspect_bindings(self, plc_meta: list[IOVariableMeta]) -> list[dict[str, Any]]:
        """Cross-check wiring entries against the loaded PLC program variables."""
        meta_map = {m.name.lower(): m for m in plc_meta}
        rows: list[dict[str, Any]] = []
        for entry in self.entries:
            m = meta_map.get(entry.plc_tag.lower())
            expected_section = "input" if entry.direction == "plant_to_plc" else "output"
            if m is None:
                status = "missing"
            elif m.section != expected_section and m.section != "inout":
                status = "section_mismatch"
            else:
                status = "ok"
            rows.append(
                {
                    **entry.model_dump(),
                    "bound_status": status,
                    "plc_section": m.section if m else None,
                    "plc_type": m.type if m else None,
                }
            )
        return rows
