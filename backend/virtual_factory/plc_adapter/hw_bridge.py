"""Strictly read-only bridge to PLC_ST_Auto's E11 S7-1200 Rack & Analog Scaling engine.

Imports `plc_st.rack` and `plc_st.analog` without ever modifying any file inside PLC_ST_Auto.
Provides:
  - `parse_plc_st_auto_rack(rack_config)`: validates rack.json (CPU, Signal Board, SM slots)
    and extracts RackModuleSpec[] + per-channel analog scaling metadata.
  - `evaluate_analog_telemetry(rack_config, wiring_map, snapshot)`: converts live INT raw
    values (0..27648 / 32767 / -32768) to mA/V signal, engineering units, and fault status.
  - `crosscheck_st_with_rack(st_code, rack_config)`: runs PLC_ST_Auto's own checker + rack check.
  - `list_plc_st_auto_rack_examples()`: read-only discovery of official PLC_ST_Auto rack bundles.
"""

from __future__ import annotations

import json
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..config import get_plc_st_auto_path
from ..schema.scene_state import RackModuleSpec
from ..wiring.mapper import WiringMap


def _ensure_plc_st_importable() -> Path:
    root = get_plc_st_auto_path()
    root_str = str(root)
    if root_str not in sys.path:
        sys.path.insert(0, root_str)
    return root


@dataclass
class ParsedRackInfo:
    name: str
    rack_modules: list[RackModuleSpec]
    analog_by_addr: dict[str, dict[str, Any]] = field(default_factory=dict)
    channels_by_addr: dict[str, dict[str, Any]] = field(default_factory=dict)
    issues: list[str] = field(default_factory=list)
    _achan: dict[str, Any] = field(default_factory=dict, repr=False)
    _addr_to_cid: dict[str, str] = field(default_factory=dict, repr=False)

    def get_channel(self, key: str) -> Any | None:
        """Lookup a `plc_st.analog.Channel` by channel_id ('cpu:AI.0') or address ('%IW64')."""
        k = (key or "").strip()
        if k in self._achan:
            return self._achan[k]
        cid = self._addr_to_cid.get(k.upper())
        return self._achan.get(cid) if cid else None


def _infer_role(place_entry: dict[str, Any]) -> str:
    ptype = str(place_entry.get("type") or "")
    if ptype == "cpu":
        return "cpu"
    if ptype == "sb":
        return "sb"
    kinds = {str(r.get("kind") or "") for r in (place_entry.get("rows") or [])}
    has_di = "DI" in kinds
    has_dq = "DQ" in kinds
    has_ai = "AI" in kinds
    has_aq = "AQ" in kinds
    if has_ai and has_aq:
        return "ai_aq"
    if has_ai:
        return "ai"
    if has_aq:
        return "aq"
    if has_di and has_dq:
        return "di_dq"
    if has_dq:
        return "dq"
    return "di"


_RACK_ALLOWED_KEYS = {"catalog", "name", "note", "cpu", "sb", "slots"}


def sanitize_rack_config(rack_config: dict[str, Any]) -> dict[str, Any]:
    """Strip UI-only helper metadata (e.g. io_summary) before calling plc_st.rack.build."""
    return {k: v for k, v in rack_config.items() if k in _RACK_ALLOWED_KEYS}


def parse_plc_st_auto_rack(rack_config: dict[str, Any]) -> ParsedRackInfo:
    """Validate and parse a PLC_ST_Auto `rack.json` dict using `plc_st.rack.build`."""
    _ensure_plc_st_importable()
    import plc_st.rack as rack_mod

    rk = rack_mod.build(sanitize_rack_config(rack_config))
    modules: list[RackModuleSpec] = []
    for p in rk.places:
        place_val = p.get("place")
        if place_val == "cpu":
            slot_num = 1
        elif place_val == "sb":
            slot_num = 0  # Signal board mounted on CPU
        else:
            try:
                slot_num = int(place_val)
            except (TypeError, ValueError):
                slot_num = len(modules) + 1
        role = _infer_role(p)
        modules.append(
            RackModuleSpec(
                slot=slot_num,
                model=str(p.get("module") or p.get("name") or "CPU 1214C DC/DC/DC"),
                role=role,  # type: ignore[arg-type]
                label=f"{p.get('label', '')} · {p.get('module', '')}".strip(" ·"),
            )
        )
    # Sort: CPU (slot 1), SB (slot 0 -> right after CPU for visual clarity), then SM slots 2..N
    modules.sort(key=lambda m: (0 if m.role == "cpu" else 1 if m.role == "sb" else m.slot + 1))

    analog_by_addr: dict[str, dict[str, Any]] = {}
    channels_by_addr: dict[str, dict[str, Any]] = {}
    addr_to_cid: dict[str, str] = {}

    for ch in rk.channels:
        addr = str(ch.get("address") or "").upper()
        if not addr:
            continue
        channels_by_addr[addr] = ch
        if ch.get("analog"):
            cid = str(ch.get("id") or "")
            addr_to_cid[addr] = cid
            analog_by_addr[addr] = {
                "channel_id": cid,
                "address": addr,
                "place": ch.get("place"),
                "module": ch.get("module"),
                "kind": ch.get("kind"),
                "index": ch.get("index"),
                **ch["analog"],
            }

    issues = [str(i.get("msg") if isinstance(i, dict) else i) for i in (rk.issues or [])]
    return ParsedRackInfo(
        name=str(rk.name or rack_config.get("name") or "S7-1200 Rack"),
        rack_modules=modules,
        analog_by_addr=analog_by_addr,
        channels_by_addr=channels_by_addr,
        issues=issues,
        _achan=dict(rk.achan),
        _addr_to_cid=addr_to_cid,
    )


def evaluate_analog_telemetry(
    rack_config: dict[str, Any] | None,
    wiring_map: WiringMap,
    snapshot: dict[str, Any],
) -> dict[str, dict[str, Any]]:
    """Compute live S7-1200 raw <-> mA/V <-> engineering & fault telemetry for all analog tags."""
    if not rack_config:
        return {}
    try:
        parsed = parse_plc_st_auto_rack(rack_config)
    except Exception:
        return {}

    _ensure_plc_st_importable()
    import plc_st.analog as analog_mod

    out: dict[str, dict[str, Any]] = {}
    for entry in wiring_map.entries:
        addr = (entry.address or "").strip().upper()
        if not addr:
            continue
        ch = parsed.get_channel(addr)
        if ch is None:
            continue
        raw_val = snapshot.get(entry.plc_tag)
        if raw_val is None or isinstance(raw_val, bool):
            continue
        is_real_eng = (entry.data_type or "").upper() in ("REAL", "LREAL")
        try:
            if is_real_eng:
                if not getattr(ch, "scale", None):
                    # Unscaled REAL tags already hold engineering values without a rack scale mapping
                    continue
                raw_int = int(ch.raw_of(eng=float(raw_val)))
            else:
                raw_int = int(round(float(raw_val)))
            raw_int = max(-32768, min(32767, raw_int))
            info = ch.read(raw_int)
        except Exception:
            continue
        meta = parsed.analog_by_addr.get(addr, {})
        state_code = str(info.get("state") or "rated")
        scale_bounds = getattr(ch, "scale", None)
        eng_min_v = float(scale_bounds[0]) if isinstance(scale_bounds, (list, tuple)) and len(scale_bounds) == 2 else None
        eng_max_v = float(scale_bounds[1]) if isinstance(scale_bounds, (list, tuple)) and len(scale_bounds) == 2 else None
        eng_val = info.get("eng")
        pct_val: float | None = None
        if eng_min_v is not None and eng_max_v is not None and eng_max_v > eng_min_v and isinstance(eng_val, (int, float)):
            pct_val = round(max(0.0, min(100.0, (float(eng_val) - eng_min_v) / (eng_max_v - eng_min_v) * 100.0)), 1)
        elif not is_real_eng and not (state_code in analog_mod.FAULT):
            pct_val = round(max(0.0, min(100.0, raw_int / 27648.0 * 100.0)), 1)
        out[entry.plc_tag] = {
            "plc_tag": entry.plc_tag,
            "address": addr,
            "data_type": (entry.data_type or "INT").upper(),
            "channel_id": meta.get("channel_id", ""),
            "module": meta.get("module", ""),
            "kind": meta.get("kind", ""),
            "index": meta.get("index", 0),
            "range": ch.range,
            "raw": raw_int,
            "state": state_code,
            "state_text": analog_mod.STATE_TEXT.get(state_code, state_code),
            "is_fault": state_code in analog_mod.FAULT,
            "signal": info.get("signal"),
            "signal_unit": ch.rng.get("unit", ""),
            "eng": eng_val,
            "eng_unit": ch.unit or "",
            "eng_min": eng_min_v,
            "eng_max": eng_max_v,
            "pct": pct_val,
            "text": info.get("text", ""),
        }
    return out


def crosscheck_st_with_rack(st_code: str, rack_config: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Run PLC_ST_Auto's static checker WITH optional S7-1200 rack cross-check."""
    _ensure_plc_st_importable()
    from plc_st import checker
    import plc_st.rack as rack_mod

    rk = rack_mod.build(sanitize_rack_config(rack_config)) if rack_config else None
    try:
        raw_issues = checker.check(st_code, profile="iec", rack=rk)
    except TypeError:
        raw_issues = checker.check(st_code, profile="iec")
    return [
        {
            "severity": str(getattr(i, "severity", "error")),
            "line": int(getattr(i, "line", 0) or 0),
            "msg": str(getattr(i, "msg", i)),
        }
        for i in raw_issues
    ]


def list_plc_st_auto_rack_examples() -> list[dict[str, Any]]:
    """Read-only scan of `PLC_ST_Auto/examples/rack/*` bundles containing rack.json + .st."""
    root = get_plc_st_auto_path()
    rack_dir = root / "examples" / "rack"
    if not rack_dir.is_dir():
        return []
    out: list[dict[str, Any]] = []
    for child in sorted(rack_dir.iterdir()):
        if not child.is_dir():
            continue
        rfile = child / "rack.json"
        st_files = sorted(child.glob("*.st"))
        if not rfile.is_file() or not st_files:
            continue
        try:
            rj = json.loads(rfile.read_text(encoding="utf-8"))
            parsed = parse_plc_st_auto_rack(rj)
        except Exception:
            continue
        csv_files = [f for f in sorted(child.glob("*.csv")) if "mistake" not in f.name.lower()]
        out.append(
            {
                "id": child.name,
                "name": parsed.name,
                "note": str(rj.get("note") or ""),
                "rack_modules": [m.model_dump() for m in parsed.rack_modules],
                "analog_channels": list(parsed.analog_by_addr.values()),
                "st_filename": st_files[0].name,
                "csv_filename": csv_files[0].name if csv_files else None,
            }
        )
    return out


def load_plc_st_auto_rack_example(example_id: str) -> dict[str, Any]:
    """Read-only load of a specific `PLC_ST_Auto/examples/rack/<example_id>` bundle."""
    root = get_plc_st_auto_path()
    rack_dir = (root / "examples" / "rack").resolve()
    target = (rack_dir / example_id).resolve()
    if not str(target).startswith(str(rack_dir)) or not target.is_dir():
        raise FileNotFoundError(f"PLC_ST_Auto rack example not found: {example_id}")
    rfile = target / "rack.json"
    st_files = sorted(target.glob("*.st"))
    if not rfile.is_file() or not st_files:
        raise FileNotFoundError(f"Incomplete rack bundle: {example_id}")
    rack_config = json.loads(rfile.read_text(encoding="utf-8"))
    st_code = st_files[0].read_text(encoding="utf-8")
    csv_files = [f for f in sorted(target.glob("*.csv")) if "mistake" not in f.name.lower()]
    tags_csv = csv_files[0].read_text(encoding="utf-8") if csv_files else ""
    parsed = parse_plc_st_auto_rack(rack_config)
    return {
        "id": example_id,
        "name": parsed.name,
        "note": str(rack_config.get("note") or ""),
        "rack_config": rack_config,
        "rack_modules": [m.model_dump() for m in parsed.rack_modules],
        "analog_channels": list(parsed.analog_by_addr.values()),
        "st_code": st_code,
        "tags_csv": tags_csv,
    }
