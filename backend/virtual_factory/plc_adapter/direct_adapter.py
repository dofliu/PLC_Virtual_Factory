"""Read-only Direct PLC Adapter importing plc_st.VirtualPLC in-process.

Guarantees zero writes or mutations to the PLC_ST_Auto directory.
"""

from __future__ import annotations

import importlib
import sys
from pathlib import Path
from typing import Any

from ..config import get_plc_st_auto_path
from .base import BasePLCAdapter, CheckIssue, IOVariableMeta, PLCAdapterError, PLCStepResult


def _import_plc_st(plc_st_auto_path: Path | None = None):
    """Import plc_st read-only from PLC_ST_Auto without touching any files."""
    target = (plc_st_auto_path or get_plc_st_auto_path()).resolve()
    if not (target / "plc_st" / "__init__.py").is_file():
        raise PLCAdapterError(
            f"PLC_ST_Auto not found at {target}. Set PLC_ST_AUTO_PATH to its root directory."
        )
    target_str = str(target)
    if target_str not in sys.path:
        sys.path.insert(0, target_str)
    plc_st = importlib.import_module("plc_st")
    checker = importlib.import_module("plc_st.checker")
    return plc_st, checker


class DirectPLCAdapter(BasePLCAdapter):
    """In-process read-only adapter wrapping plc_st.VirtualPLC."""

    mode = "direct"

    def __init__(self, plc_st_auto_path: Path | None = None) -> None:
        self._plc_st_auto_path = plc_st_auto_path
        self._plc_st, self._checker = _import_plc_st(plc_st_auto_path)
        self._plc: Any = None
        self._code: str = ""
        self._scan_ms: int = 10
        self._profile: str = "iec"
        self._meta: list[IOVariableMeta] = []
        self._known_writable: set[str] = set()

    def check(self, code: str, profile: str = "iec") -> list[CheckIssue]:
        try:
            issues = self._checker.check(code, profile)
        except Exception as exc:
            raise PLCAdapterError(f"Static check failed: {exc}") from exc
        return [
            CheckIssue(
                severity=str(getattr(item, "severity", "error")),
                line=int(getattr(item, "line", 0) or 0),
                msg=str(getattr(item, "msg", "")),
                feedback=bool(getattr(item, "feedback", False)),
            )
            for item in issues
        ]

    def load(self, code: str, scan_ms: int = 10, profile: str = "iec") -> list[IOVariableMeta]:
        try:
            plc = self._plc_st.VirtualPLC(code, scan_ms=int(scan_ms), profile=profile)
        except Exception as exc:
            raise PLCAdapterError(f"Failed to load ST program into VirtualPLC: {exc}") from exc
        self._plc = plc
        self._code = code
        self._scan_ms = int(scan_ms)
        self._profile = profile
        self._meta = self._extract_meta(plc)
        self._known_writable = {
            m.name.lower() for m in self._meta if m.section != "output" and not m.const
        }
        return list(self._meta)

    def _extract_meta(self, plc: Any) -> list[IOVariableMeta]:
        snap = plc.snapshot()
        out: list[IOVariableMeta] = []
        for col in snap.keys():
            key = col.lower()
            meta_dict = plc.meta.get(key.split(".")[0]) or {}
            ed = plc.enum_of(key)
            fbm = plc.member_info(col) if key not in plc.types else None
            typ = ed["name"] if ed else (fbm[0] if fbm else plc.types.get(key, ""))
            section = fbm[1] if fbm else plc.section.get(key, "local")
            out.append(
                IOVariableMeta(
                    name=col,
                    type=str(typ),
                    section=str(section),
                    addr=meta_dict.get("addr"),
                    const=bool(meta_dict.get("const")),
                    retain=bool(meta_dict.get("retain")),
                    is_global=bool(meta_dict.get("glob")),
                )
            )
        return out

    def _require_plc(self) -> Any:
        if self._plc is None:
            raise PLCAdapterError("No ST program loaded in DirectPLCAdapter.")
        return self._plc

    def write_inputs(self, values: dict[str, Any]) -> None:
        plc = self._require_plc()
        for name, val in values.items():
            if name.lower() not in self._known_writable:
                # Ignore unmapped tags gracefully if user loaded a custom ST program
                # missing some optional sensors; explicit diagnostics are shown in wiring status.
                continue
            try:
                plc.set_input(name, val)
            except Exception as exc:
                raise PLCAdapterError(f"Failed writing PLC input '{name}': {exc}") from exc

    def step(self, cycles: int = 1) -> PLCStepResult:
        plc = self._require_plc()
        try:
            plc.scan(int(cycles))
        except Exception as exc:
            raise PLCAdapterError(f"PLC scan cycle failed: {exc}") from exc
        return PLCStepResult(
            cycles=int(plc.cycles),
            time_ms=int(plc.time_ms),
            snapshot=plc.snapshot(),
        )

    def snapshot(self) -> dict[str, Any]:
        plc = self._require_plc()
        return plc.snapshot()

    def get_meta(self) -> list[IOVariableMeta]:
        return list(self._meta)

    def get_cycles_and_time(self) -> tuple[int, int]:
        plc = self._require_plc()
        return int(plc.cycles), int(plc.time_ms)

    def reset(self, warm: bool = False) -> PLCStepResult:
        plc = self._require_plc()
        if not warm and self._code:
            # Cold reset recreates VirtualPLC cleanly so cycle/time counters return to 0.
            self.load(self._code, scan_ms=self._scan_ms, profile=self._profile)
            plc = self._require_plc()
        else:
            plc.restart(warm=warm)
        return PLCStepResult(
            cycles=int(plc.cycles),
            time_ms=int(plc.time_ms),
            snapshot=plc.snapshot(),
        )

    def get_timers(self) -> list[dict[str, Any]]:
        if self._plc is None:
            return []
        out: list[dict[str, Any]] = []
        fbs = getattr(self._plc, "fbs", {}) or {}
        names = getattr(self._plc, "names", {}) or {}
        for key, fb in fbs.items():
            fb_type = type(fb).__name__
            if fb_type in ("TON", "TOF", "TP", "LTON", "LTOF", "LTP"):
                v = getattr(fb, "v", {}) or {}
                out.append(
                    {
                        "name": names.get(key, key),
                        "fb_type": fb_type,
                        "in_sig": bool(v.get("IN", False)),
                        "pt_ms": int(v.get("PT", 0) or 0),
                        "et_ms": int(v.get("ET", 0) or 0),
                        "q": bool(v.get("Q", False)),
                    }
                )
        return out

    def get_enum_label(self, var_name: str, value: Any) -> str | None:
        if self._plc is None or not isinstance(value, int) or isinstance(value, bool):
            return None
        ed = self._plc.enum_of(var_name)
        if not ed:
            return None
        for member_name, member_val in ed.get("values", []):
            if member_val == value:
                return f"{ed['name']}#{member_name}"
        return None

    def close(self) -> None:
        self._plc = None
