"""Deterministic Control Specification service built on PLC_ST_Auto E13 (`plc_st.spec`).

Implements E13 wrappers plus E14 deterministic derivations:
  - Spec completeness & sign-off hash verification (`validate_spec`, `sign_spec`)
  - ST ↔ Spec consistency, polarity & hardwired checks (`check_st_against_spec`)
  - Spec → Tag CSV with polarity columns (`spec_to_tags_csv`)
  - Spec → Authoritative LLM prompt block (`spec_to_prompt_block`)
  - Spec → Scenario skeleton + cycle-by-cycle invariants (`spec_to_scenario_skeleton`)
  - Spec → Pre-filled safety & polarity checklist (`spec_to_safety_assumptions`)
  - Spec → Recommended S7-1200 rack configuration (`recommend_rack_from_spec`)
  - Multi-format industrial export (`export_st_bundle`: st/scl/plcopen/l5x/gx/sysmac)
"""

from __future__ import annotations

import datetime as _dt
import json
import math
import re
import sys
from pathlib import Path
from typing import Any

from ..config import CUSTOM_SCENES_DIR, get_plc_st_auto_path


def _ensure_plc_st_importable() -> Path:
    root = get_plc_st_auto_path()
    root_str = str(root)
    if root_str not in sys.path:
        sys.path.insert(0, root_str)
    return root


def _spec_mod():
    _ensure_plc_st_importable()
    import plc_st.spec as spec_mod

    return spec_mod


def _spec_assets_mod():
    _ensure_plc_st_importable()
    import plc_st.spec_assets as assets_mod

    return assets_mod


def _spec_draft_mod():
    _ensure_plc_st_importable()
    import plc_st.spec_draft as draft_mod

    return draft_mod


def _spec_edit_mod():
    _ensure_plc_st_importable()
    import plc_st.spec_edit as edit_mod

    return edit_mod


def _select_unit(spec: dict[str, Any], unit_name: str | None = None) -> dict[str, Any]:
    units = spec.get("units") or []
    if not units:
        raise ValueError("規格中沒有定義任何單元 (units)")
    if unit_name:
        target = unit_name.strip().lower()
        for u in units:
            if str(u.get("name") or "").lower() == target or str(u.get("pou") or "").lower() == target:
                return u
    return units[0]


def list_spec_examples() -> list[dict[str, Any]]:
    """List built-in control specification examples from integrated PLC_ST_Auto."""
    root = _ensure_plc_st_importable()
    items: list[dict[str, Any]] = []
    spec_dir = root / "examples" / "spec"
    if spec_dir.is_dir():
        for spec_file in sorted(spec_dir.glob("*.spec.json")):
            stem = spec_file.name[: -len(".spec.json")]
            st_file = spec_dir / f"{stem}.st"
            try:
                data = json.loads(spec_file.read_text(encoding="utf-8-sig"))
                items.append(
                    {
                        "id": stem,
                        "source": "plc_st_auto",
                        "project": str(data.get("project") or stem),
                        "unit_count": len(data.get("units") or []),
                        "has_st": st_file.is_file(),
                    }
                )
            except Exception:
                continue

    # Also surface any custom scenes that have saved spec.json
    if CUSTOM_SCENES_DIR.is_dir():
        for d in sorted(CUSTOM_SCENES_DIR.iterdir()):
            sf = d / "spec.json"
            if d.is_dir() and sf.is_file():
                try:
                    data = json.loads(sf.read_text(encoding="utf-8-sig"))
                    items.append(
                        {
                            "id": f"custom:{d.name}",
                            "source": "custom_scene",
                            "project": str(data.get("project") or d.name),
                            "unit_count": len(data.get("units") or []),
                            "has_st": (d / "program.st").is_file(),
                        }
                    )
                except Exception:
                    continue
    return items


def load_spec_example(example_id: str) -> dict[str, Any]:
    """Load a spec example bundle (spec dict + optional st_code + recommended rack)."""
    root = _ensure_plc_st_auto_path() if False else _ensure_plc_st_importable()
    sp = _spec_mod()
    if example_id.startswith("custom:"):
        scene_id = example_id.split(":", 1)[1]
        d = CUSTOM_SCENES_DIR / scene_id
        spec_path = d / "spec.json"
        if not spec_path.is_file():
            raise FileNotFoundError(f"找不到自訂場景規格: {scene_id}")
        spec = sp.load_spec(str(spec_path))
        st_path = d / "program.st"
        st_code = st_path.read_text(encoding="utf-8") if st_path.is_file() else ""
        rack_path = d / "rack.json"
        rack_cfg = json.loads(rack_path.read_text(encoding="utf-8")) if rack_path.is_file() else recommend_rack_from_spec(spec)
        return {"id": example_id, "spec": spec, "st_code": st_code, "rack_config": rack_cfg}

    spec_dir = root / "examples" / "spec"
    spec_path = spec_dir / f"{example_id}.spec.json"
    if not spec_path.is_file():
        raise FileNotFoundError(f"找不到規格範例: {example_id}")
    spec = sp.load_spec(str(spec_path))
    st_path = spec_dir / f"{example_id}.st"
    st_code = st_path.read_text(encoding="utf-8") if st_path.is_file() else ""
    return {
        "id": example_id,
        "spec": spec,
        "st_code": st_code,
        "rack_config": recommend_rack_from_spec(spec),
    }


def check_st_non_stub(st_code: str) -> str | None:
    """Detect no-op placeholder ST stubs where BOOL outputs are hardcoded FALSE without control logic."""
    if not st_code or "PROGRAM" not in st_code.upper():
        return None
    stripped = re.sub(r"\(\*[\s\S]*?\*\)", "", st_code)
    stripped = re.sub(r"//[^\n]*", "", stripped)
    m_prog = re.search(r"\bPROGRAM\b[\s\S]*?\bEND_PROGRAM\b", stripped, re.IGNORECASE)
    if not m_prog:
        return None
    prog = m_prog.group(0)
    bool_outs: list[str] = []
    for m_vo in re.finditer(r"\bVAR_OUTPUT\b([\s\S]*?)\bEND_VAR\b", prog, re.IGNORECASE):
        for m_decl in re.finditer(
            r"(?:^|;)\s*([A-Za-z_]\w*)(?:\s+AT\s+%[A-Z0-9.]+)?\s*:\s*BOOL\b",
            m_vo.group(1),
            re.MULTILINE | re.IGNORECASE,
        ):
            bool_outs.append(m_decl.group(1))
    if len(bool_outs) < 2:
        return None
    last_ev = list(re.finditer(r"\bEND_VAR\b", prog, re.IGNORECASE))
    body = prog[last_ev[-1].end() :] if last_ev else prog
    body = re.sub(r"\bEND_PROGRAM\b", "", body, flags=re.IGNORECASE).strip()
    has_branch = bool(re.search(r"\b(?:IF|CASE|ELSIF)\b", body, re.IGNORECASE))
    out_set = {o.lower() for o in bool_outs}
    has_active_assign = False
    for m_asg in re.finditer(r"\b([A-Za-z_]\w*)\s*:=\s*([^;]+);", body):
        lhs = m_asg.group(1).lower()
        rhs = m_asg.group(2).strip().upper()
        if lhs in out_set and rhs != "FALSE":
            has_active_assign = True
            break
    if not has_branch or not has_active_assign:
        return (
            "偵測到空佔位 ST 程式（無 IF/CASE 狀態機控制或所有 BOOL 輸出皆固定為 FALSE）。"
            "請依控制規格實作完整 CASE State OF 狀態機、TON 計時與致動器驅動邏輯。"
        )
    return None


def _count_io(spec: dict[str, Any]) -> dict[str, int]:
    counts = {"DI": 0, "DQ": 0, "AI": 0, "AQ": 0}
    for u in spec.get("units") or []:
        for row in u.get("io") or []:
            direction = str(row.get("direction") or "").upper()
            dtype = str(row.get("type") or "BOOL").upper()
            addr = str(row.get("address") or "").upper()
            is_analog = dtype in ("INT", "UINT", "DINT", "REAL", "LREAL", "WORD") or "%IW" in addr or "%QW" in addr
            if direction in ("IN", "INPUT") or addr.startswith("%I"):
                counts["AI" if is_analog else "DI"] += 1
            elif direction in ("OUT", "OUTPUT") or addr.startswith("%Q"):
                counts["AQ" if is_analog else "DQ"] += 1
    return counts


def _extract_analog_scale(text: str) -> tuple[list[float], str] | None:
    """Parse engineering range & unit from comments like '-30..30 °C', '0-100 mS/cm', '0..1200 W/m²'."""
    if not text:
        return None
    pattern = re.compile(
        r"(-?\d+(?:\.\d+)?)\s*(?:\.\.|…|–|—|~|～|-|to)\s*\+?(-?\d+(?:\.\d+)?)\s*"
        r"(mS/cm|µS/cm|uS/cm|W/m²|W/m2|m³/h|L/min|m/s|°C|degC|deg|°|bar|mbar|kPa|MPa|psi|rpm|RPM|lux|MW|kW|W|Hz|mA|mV|ppm|pH|kg|kN|Nm|%|mm|cm|m|A|V|K|N|t|g)?(?![A-Za-z0-9_/])",
        re.IGNORECASE,
    )
    for m in pattern.finditer(text):
        lo, hi = float(m.group(1)), float(m.group(2))
        if hi <= lo:
            continue
        unit = (m.group(3) or "").strip()
        if unit.lower() == "degc":
            unit = "°C"
        elif unit.lower() == "w/m2":
            unit = "W/m²"
        # Skip electrical signal-level ranges (e.g. 4-20 mA, 0-20 mA, 0-10 V) in favor of engineering scale
        if unit.lower() in ("ma", "v") and lo in (0.0, 4.0, -10.0) and hi in (10.0, 20.0, 5.0):
            continue
        lo_out: int | float = int(lo) if lo.is_integer() else lo
        hi_out: int | float = int(hi) if hi.is_integer() else hi
        return [lo_out, hi_out], unit
    return None


def _extract_scale_from_requirement(spec: dict[str, Any], tag_name: str) -> tuple[list[float], str] | None:
    """Fallback: scan spec.requirement near `tag_name` for engineering range/unit without bleeding into sibling tags."""
    req = str(spec.get("requirement") or "")
    if not req or not tag_name:
        return None
    low_tag = tag_name.lower()
    for line in req.splitlines():
        low_line = line.lower()
        idx = low_line.find(low_tag)
        if idx < 0:
            continue
        # Search locally after tag_name (up to next delimiter or sibling analog tag) first
        after = line[idx + len(tag_name) :]
        seg_after = re.split(r"[、；;。\n]|\b(?:AI|AQ)_[A-Za-z0-9_]+\b", after, maxsplit=1)[0]
        parsed = _extract_analog_scale(seg_after)
        if parsed:
            return parsed
        # Fallback: local segment immediately before tag_name
        before = line[:idx]
        seg_before = re.split(r"[、；;。\n]", before)[-1]
        parsed = _extract_analog_scale(seg_before)
        if parsed:
            return parsed
    return None


def _enrich_rack_analog_scales(cfg: dict[str, Any], spec: dict[str, Any]) -> dict[str, Any]:
    """Propagate engineering scale/unit from spec analog I/O comments (or requirement) onto CPU & SM slots."""
    slots = cfg.get("slots")
    if not isinstance(slots, dict):
        slots = {}
        cfg["slots"] = slots
    ai_points: list[dict[str, Any]] = []
    aq_points: list[dict[str, Any]] = []
    seen: set[str] = set()
    for u in spec.get("units") or []:
        for r in u.get("io") or []:
            nm = str(r.get("name") or "").strip()
            if not nm or nm.lower() in seen:
                continue
            dtype = str(r.get("type") or "").upper()
            addr = str(r.get("address") or "").upper()
            kind = str(r.get("kind") or "").upper()
            is_analog = dtype in ("INT", "UINT", "DINT", "REAL", "LREAL", "WORD") or kind in ("AI", "AQ") or "%IW" in addr or "%QW" in addr
            if not is_analog:
                continue
            seen.add(nm.lower())
            direction = str(r.get("direction") or "").upper()
            if kind == "AQ" or direction in ("OUT", "OUTPUT") or "%QW" in addr:
                aq_points.append(r)
            else:
                ai_points.append(r)

    def _point_scale(pt: dict[str, Any]) -> tuple[list[float], str] | None:
        return _extract_analog_scale(str(pt.get("comment") or "")) or _extract_scale_from_requirement(
            spec, str(pt.get("name") or "")
        )

    def _apply_list(points: list[dict[str, Any]], kind: str) -> None:
        if not points:
            return
        pt_idx = 0
        # 1. Assign to expansion SM analog modules first (matching S7-1200 %IW112+ / %QW112+ convention)
        for slot_k in sorted(slots.keys(), key=lambda x: int(x) if str(x).isdigit() else 99):
            slot_val = slots[slot_k]
            model_name = str(slot_val.get("model") if isinstance(slot_val, dict) else slot_val)
            if (kind == "AI" and ("1231" in model_name or "1234" in model_name)) or (
                kind == "AQ" and ("1232" in model_name or "1234" in model_name)
            ):
                if isinstance(slot_val, str):
                    slot_val = {"model": slot_val, "analog": {}}
                    slots[slot_k] = slot_val
                analog_map = slot_val.setdefault("analog", {})
                cap = 8 if "AI8" in model_name else 4 if ("AI4" in model_name or "AQ4" in model_name) else 2
                for ch_i in range(cap):
                    if pt_idx >= len(points):
                        break
                    pt = points[pt_idx]
                    pt_idx += 1
                    parsed = _point_scale(pt)
                    ch_key = f"{kind}.{ch_i}"
                    entry = dict(analog_map.get(ch_key) or {"range": "4-20mA"})
                    entry.setdefault("range", "4-20mA")
                    if parsed:
                        entry["scale"], unit_s = parsed
                        if unit_s:
                            entry["unit"] = unit_s
                    if pt.get("comment"):
                        entry["note"] = str(pt["comment"])
                    analog_map[ch_key] = entry

        # 2. If remaining points (or no expansion SM analog card), bind onto CPU onboard AI (0-10V) / 1215C AQ (0-20mA)
        if pt_idx < len(points):
            cpu_val = cfg.get("cpu")
            cpu_model = str(cpu_val.get("model") if isinstance(cpu_val, dict) else cpu_val or "")
            has_cpu_ai = kind == "AI" and ("1211" in cpu_model or "1212" in cpu_model or "1214" in cpu_model or "1215" in cpu_model or "1217" in cpu_model)
            has_cpu_aq = kind == "AQ" and ("1215" in cpu_model or "1217" in cpu_model)
            if has_cpu_ai or has_cpu_aq:
                existing_analog = dict(cpu_val.get("analog") or {}) if isinstance(cpu_val, dict) else {}
                default_rng = "0-10V" if kind == "AI" else "0-20mA"
                new_entries: dict[str, Any] = {}
                has_parsed_scale = isinstance(cpu_val, dict) and bool(existing_analog)
                for ch_i in range(2):
                    if pt_idx >= len(points):
                        break
                    pt = points[pt_idx]
                    pt_idx += 1
                    parsed = _point_scale(pt)
                    ch_key = f"{kind}.{ch_i}"
                    entry = dict(existing_analog.get(ch_key) or {"range": default_rng})
                    entry.setdefault("range", default_rng)
                    if parsed:
                        entry["scale"], unit_s = parsed
                        if unit_s:
                            entry["unit"] = unit_s
                        has_parsed_scale = True
                    if pt.get("comment"):
                        entry["note"] = str(pt["comment"])
                    new_entries[ch_key] = entry
                # Preserve cpu as string unless an engineering scale or explicit dict already exists
                if has_parsed_scale:
                    if isinstance(cpu_val, str):
                        cpu_val = {"model": cpu_val, "analog": {}}
                        cfg["cpu"] = cpu_val
                    if isinstance(cpu_val, dict):
                        analog_map = cpu_val.setdefault("analog", {})
                        analog_map.update(new_entries)

    _apply_list(ai_points, "AI")
    _apply_list(aq_points, "AQ")
    return cfg


def check_spec_timing_conflicts(spec: dict[str, Any]) -> list[dict[str, str]]:
    """Deterministically detect contradictory duration/timeout constants inside each unit."""
    warnings: list[dict[str, str]] = []
    for u in spec.get("units") or []:
        un = str(u.get("name") or "")
        by_name: dict[str, float] = {}
        for t in u.get("timeouts") or []:
            nm = str(t.get("name") or "").strip().upper()
            sec = t.get("seconds")
            if nm and not isinstance(sec, bool) and isinstance(sec, (int, float)) and float(sec) > 0:
                by_name[nm] = float(sec)
        for nm, val in by_name.items():
            if nm.endswith("_TIME"):
                prefix = nm[: -len("_TIME")]
                to_key = f"{prefix}_TIMEOUT"
                if to_key in by_name and val > by_name[to_key]:
                    warnings.append(
                        {
                            "severity": "warning",
                            "unit": un,
                            "item": f"timeout {to_key}",
                            "msg": f"時序矛盾：{nm} ({val:g}s) 大於 {to_key} ({by_name[to_key]:g}s)，正常運轉必觸發逾時警報",
                        }
                    )
                # Detect heat-up + contact duration exceeding phase timeout (e.g. CAUSTIC_WASH_TIME + HEAT_UP_TIMEOUT > CAUSTIC_WASH_TIMEOUT)
                if to_key in by_name:
                    heat_val = by_name.get("HEAT_UP_TIMEOUT") or by_name.get(f"{prefix}_HEAT_TIMEOUT")
                    if heat_val and ("WASH" in prefix or "HEAT" in prefix or "COOK" in prefix or "MIX" in prefix):
                        if (val + heat_val) > by_name[to_key]:
                            warnings.append(
                                {
                                    "severity": "warning",
                                    "unit": un,
                                    "item": f"timeout {to_key}",
                                    "msg": f"時序風險：升溫逾時 ({heat_val:g}s) + {nm} ({val:g}s) = {val + heat_val:g}s 超過 {to_key} ({by_name[to_key]:g}s)，請確認起算點",
                                }
                            )
    return warnings


def recommend_rack_from_spec(spec: dict[str, Any]) -> dict[str, Any]:
    """Deterministically recommend an S7-1200 rack configuration from spec I/O counts.

    If `spec['plan']['rack']` was already planned by upstream E15 (`plc_st.spec_draft.plan_rack`),
    normalize it for UI/hw_bridge compatibility while preserving plan metadata.
    """
    io_counts = _count_io(spec)
    plan = spec.get("plan") if isinstance(spec.get("plan"), dict) else None
    planned_rack = plan.get("rack") if isinstance(plan, dict) and isinstance(plan.get("rack"), dict) else None
    if planned_rack and planned_rack.get("cpu"):
        flat_slots: dict[str, Any] = {}
        for slot_k, mod_v in (planned_rack.get("slots") or {}).items():
            if isinstance(mod_v, dict):
                flat_slots[str(slot_k)] = dict(mod_v)
            else:
                flat_slots[str(slot_k)] = str(mod_v)
        cfg: dict[str, Any] = {
            "name": str(planned_rack.get("name") or spec.get("project") or "Spec Recommended Rack"),
            "cpu": str(planned_rack.get("cpu")),
            "slots": flat_slots,
            "io_summary": io_counts,
        }
        _enrich_rack_analog_scales(cfg, spec)
        if plan.get("rack_notes"):
            cfg["rack_notes"] = list(plan["rack_notes"])
        if plan.get("io_with_spare"):
            cfg["io_with_spare"] = dict(plan["io_with_spare"])
        return cfg

    di, dq, ai, aq = io_counts["DI"], io_counts["DQ"], io_counts["AI"], io_counts["AQ"]

    # Choose CPU 1214C DC/DC/DC (14 DI, 10 DQ, 2 AI) or 1215C DC/DC/DC (14 DI, 10 DQ, 2 AI, 2 AQ)
    if aq > 0 and ai <= 2 and di <= 14 and dq <= 10:
        cpu = "CPU 1215C DC/DC/DC"
        rem_ai, rem_aq = max(0, ai - 2), max(0, aq - 2)
    else:
        cpu = "CPU 1214C DC/DC/DC"
        rem_ai, rem_aq = max(0, ai - 2), aq

    rem_di = max(0, di - 14)
    rem_dq = max(0, dq - 10)
    slots: dict[str, str] = {}
    slot_idx = 2

    while (rem_di > 0 or rem_dq > 0) and slot_idx <= 9:
        if rem_di > 0 and rem_dq > 0:
            if rem_di <= 8 and rem_dq <= 8:
                slots[str(slot_idx)] = "SM 1223 DI8/DQ8"
                rem_di = max(0, rem_di - 8)
                rem_dq = max(0, rem_dq - 8)
            else:
                slots[str(slot_idx)] = "SM 1223 DI16/DQ16"
                rem_di = max(0, rem_di - 16)
                rem_dq = max(0, rem_dq - 16)
        elif rem_di > 0:
            if rem_di <= 8:
                slots[str(slot_idx)] = "SM 1221 DI8"
                rem_di = max(0, rem_di - 8)
            else:
                slots[str(slot_idx)] = "SM 1221 DI16"
                rem_di = max(0, rem_di - 16)
        else:
            if rem_dq <= 8:
                slots[str(slot_idx)] = "SM 1222 DQ8"
                rem_dq = max(0, rem_dq - 8)
            else:
                slots[str(slot_idx)] = "SM 1222 DQ16"
                rem_dq = max(0, rem_dq - 16)
        slot_idx += 1

    while (rem_ai > 0 or rem_aq > 0) and slot_idx <= 9:
        if rem_ai > 0 and rem_aq > 0:
            slots[str(slot_idx)] = "SM 1234 AI4/AQ2"
            rem_ai = max(0, rem_ai - 4)
            rem_aq = max(0, rem_aq - 2)
        elif rem_ai > 0:
            if rem_ai <= 4:
                slots[str(slot_idx)] = "SM 1231 AI4"
                rem_ai = max(0, rem_ai - 4)
            else:
                slots[str(slot_idx)] = "SM 1231 AI8"
                rem_ai = max(0, rem_ai - 8)
        else:
            if rem_aq <= 2:
                slots[str(slot_idx)] = "SM 1232 AQ2"
                rem_aq = max(0, rem_aq - 2)
            else:
                slots[str(slot_idx)] = "SM 1232 AQ4"
                rem_aq = max(0, rem_aq - 4)
        slot_idx += 1

    cfg: dict[str, Any] = {
        "name": str(spec.get("project") or "Spec Recommended Rack"),
        "cpu": cpu,
        "slots": slots,
        "io_summary": io_counts,
    }
    _enrich_rack_analog_scales(cfg, spec)
    return cfg


def compute_spec_time_scale(
    control_spec: dict[str, Any] | None,
    st_code: str = "",
    target_window_s: float = 7.0,
) -> dict[str, Any]:
    """Deterministically estimate cycle duration from control_spec / ST timers and compute
    a reversible simulation time scale (`1.0 .. 20.0`) so long-cycle industrial specs
    pass Stage 2 closed-loop verification without altering signed ST constants.
    """
    dwell_sum_s = 0.0
    setpoint_dwell_s = 0.0
    fallback_timeout_s = 0.0
    watchdog_tokens = ("timeout", "watchdog", "wd", "alarm", "err", "fault", "trip", "overtime")
    aux_timer_tokens = watchdog_tokens + ("blink", "flash", "heartbeat", "debounce")

    if control_spec:
        for u in control_spec.get("units") or []:
            for t in u.get("timeouts") or []:
                raw_sec = t.get("seconds")
                if isinstance(raw_sec, bool) or not isinstance(raw_sec, (int, float)):
                    continue
                sec = float(raw_sec)
                if sec <= 0.0:
                    continue
                label = f"{t.get('name', '')} {t.get('comment', '')}".lower()
                if any(tok in label for tok in watchdog_tokens) or "逾時" in str(t.get("comment", "")):
                    fallback_timeout_s = max(fallback_timeout_s, sec)
                else:
                    dwell_sum_s += sec
            for sp in u.get("setpoints") or []:
                raw_val = sp.get("value")
                unit_s = str(sp.get("unit") or "").strip().lower()
                if isinstance(raw_val, bool) or not isinstance(raw_val, (int, float)) or unit_s not in ("s", "sec", "秒"):
                    continue
                sec = float(raw_val)
                if sec <= 0.0:
                    continue
                label = f"{sp.get('name', '')} {sp.get('comment', '')}".lower()
                if any(tok in label for tok in watchdog_tokens) or "逾時" in str(sp.get("comment", "")):
                    fallback_timeout_s = max(fallback_timeout_s, sec)
                else:
                    setpoint_dwell_s += sec

    if dwell_sum_s <= 0.0 and setpoint_dwell_s > 0.0:
        dwell_sum_s = setpoint_dwell_s

    if dwell_sum_s <= 0.0 and st_code:
        # Fallback: sum non-watchdog / non-blink T#... literals from ST constants / TON calls
        unit_mul = {"ms": 0.001, "s": 1.0, "m": 60.0, "h": 3600.0}
        for line in st_code.splitlines():
            low = line.lower()
            if any(tok in low for tok in aux_timer_tokens):
                continue
            for m in re.finditer(r"T#(\d+(?:\.\d+)?)(ms|s|m|h)\b", line, re.IGNORECASE):
                val = float(m.group(1)) * unit_mul[m.group(2).lower()]
                if 0.0 < val <= 3600.0:
                    dwell_sum_s += val

    multi_stop_count = 0
    if control_spec:
        for u in control_spec.get("units") or []:
            floor_sps = [
                sp for sp in (u.get("setpoints") or [])
                if re.match(r"^(?:F\d+|FLOOR_?\d+|LEVEL_F\d+|STATION_?\d+)(?:_|$)", str(sp.get("name") or "").strip(), re.IGNORECASE)
            ]
            if len(floor_sps) >= 3:
                multi_stop_count = max(multi_stop_count, min(8, len(floor_sps)))

    if dwell_sum_s > 0.0 and multi_stop_count >= 3 and dwell_sum_s < 10.0:
        dwell_sum_s = dwell_sum_s * multi_stop_count + multi_stop_count * 3.0

    estimated_cycle_s = round(max(dwell_sum_s, fallback_timeout_s * 0.6), 2)
    if estimated_cycle_s <= target_window_s:
        scale = 1.0
        reason = "標準節拍（<= 7s），維持 1x 即時驗證"
    else:
        scale = float(min(20, max(2, math.ceil(estimated_cycle_s / target_window_s))))
        reason = f"長週期規格（約 {estimated_cycle_s:g}s），協調 {int(scale)}x 虛擬時間縮放（保留原 ST 常數）"
    return {
        "time_scale": scale,
        "estimated_cycle_s": estimated_cycle_s,
        "reason": reason,
    }


def validate_spec(spec_input: dict[str, Any] | str) -> dict[str, Any]:
    """Validate control specification completeness, TBD items, and signoff hash."""
    sp = _spec_mod()
    spec = sp.load_spec(spec_input)
    report = sp.spec_check(spec)
    state, msg = sp.signoff_state(spec)
    draft_meta = spec.get("draft") if isinstance(spec.get("draft"), dict) else {}
    issues = list(report.get("issues", [])) + check_spec_timing_conflicts(spec)
    plan_stale_flag = False
    analog_scales_map: dict[str, Any] = {}
    try:
        plan_stale_flag = bool(_spec_edit_mod().plan_stale(spec))
    except Exception:
        plan_stale_flag = False
    rec_rack = recommend_rack_from_spec(spec)
    try:
        raw_scales = sp.analog_scales(spec)
        analog_scales_map = {
            addr: {
                "raw_min": vals[0],
                "raw_max": vals[1],
                "eng_min": vals[2],
                "eng_max": vals[3],
                "unit": vals[4],
            }
            for addr, vals in raw_scales.items()
        }
    except Exception:
        analog_scales_map = {}
    try:
        from ..plc_adapter.hw_bridge import parse_plc_st_auto_rack

        parsed_rk = parse_plc_st_auto_rack(rec_rack)
        for addr, meta in parsed_rk.analog_by_addr.items():
            if addr in analog_scales_map:
                continue
            sc = meta.get("scale")
            if isinstance(sc, list) and len(sc) == 2:
                ch_obj = parsed_rk.get_channel(addr)
                r0, r1 = (ch_obj.r0, ch_obj.r1) if ch_obj is not None else (0, 27648)
                eng_unit = (ch_obj.unit if ch_obj is not None else "") or str(meta.get("scale_unit") or "")
                analog_scales_map[addr] = {
                    "raw_min": r0,
                    "raw_max": r1,
                    "eng_min": sc[0],
                    "eng_max": sc[1],
                    "unit": eng_unit,
                }
    except Exception:
        pass
    return {
        "spec": spec,
        "spec_hash": sp.spec_hash(spec),
        "percent": report.get("percent", 0.0),
        "filled": report.get("filled", 0),
        "total": report.get("total", 0),
        "issues": issues,
        "signoff_state": state,
        "signoff_message": msg,
        "recommended_rack": rec_rack,
        "io_summary": _count_io(spec),
        "reverted": list(draft_meta.get("reverted") or []),
        "plan": spec.get("plan"),
        "plan_stale": plan_stale_flag,
        "analog_scales": analog_scales_map,
        "time_scale_plan": compute_spec_time_scale(spec),
    }


def replan_spec(spec_input: dict[str, Any], spare: float | None = None) -> dict[str, Any]:
    """Re-run upstream E16 `plc_st.spec_edit.replan` after I/O table edits."""
    se = _spec_edit_mod()
    replanned, notes = se.replan(spec_input, spare=spare)
    res = validate_spec(replanned)
    res["replan_notes"] = list(notes)
    return res


def spec_to_workspace(spec_input: dict[str, Any], program: str = "Main") -> dict[str, Any]:
    """Convert a control spec into a Multi-POU workspace bundle via upstream `plc_st.spec_edit.workspace_from_spec`."""
    se = _spec_edit_mod()
    ws = se.workspace_from_spec(spec_input, program=program or "Main")
    return {
        "ok": True,
        "program": ws.get("program", program or "Main"),
        "pous": list(ws.get("pous") or []),
        "tags_csv": str(ws.get("tags_csv") or ""),
        "rack": ws.get("rack"),
        "warnings": list(ws.get("warnings") or []),
    }


def sign_spec(spec_input: dict[str, Any], by: str, date: str | None = None) -> dict[str, Any]:
    """Apply cryptographic hash sign-off to the control specification."""
    sp = _spec_mod()
    spec = sp.load_spec(spec_input)
    sign_date = (date or "").strip() or _dt.date.today().isoformat()
    signed = sp.sign(spec, by=by, date=sign_date)
    return validate_spec(signed)


def _consolidate_spec_for_single_program(spec: dict[str, Any]) -> dict[str, Any]:
    """Merge multi-unit spec entries into one deduplicated unit for single-PROGRAM 3D cell checks."""
    units = spec.get("units") or []
    if len(units) <= 1:
        return spec
    seen_io: set[str] = set()
    seen_sp: set[str] = set()
    seen_to: set[str] = set()
    seen_il: set[str] = set()
    seen_sf: set[str] = set()
    merged_io: list[dict[str, Any]] = []
    merged_sp: list[dict[str, Any]] = []
    merged_to: list[dict[str, Any]] = []
    merged_il: list[dict[str, Any]] = []
    merged_sf: list[dict[str, Any]] = []
    for u in units:
        for r in u.get("io") or []:
            k = str(r.get("name") or "").lower()
            if k and k not in seen_io:
                seen_io.add(k)
                merged_io.append(r)
        for s in u.get("setpoints") or []:
            k = str(s.get("name") or "").lower()
            if k and k not in seen_sp:
                seen_sp.add(k)
                merged_sp.append(s)
        for t in u.get("timeouts") or []:
            k = str(t.get("name") or "").lower()
            if k and k not in seen_to:
                seen_to.add(k)
                merged_to.append(t)
        for il in u.get("interlocks") or []:
            k = str(il.get("name") or "").lower()
            if k and k not in seen_il:
                seen_il.add(k)
                merged_il.append(il)
        for sf in u.get("safety_functions") or []:
            k = str(sf.get("name") or "").lower()
            if k and k not in seen_sf:
                seen_sf.add(k)
                merged_sf.append(sf)
    return {
        "spec_version": spec.get("spec_version", 1),
        "project": spec.get("project", ""),
        "units": [
            {
                "name": "UnifiedCell",
                "io": merged_io,
                "setpoints": merged_sp,
                "timeouts": merged_to,
                "sequences": [sq for u in units for sq in (u.get("sequences") or [])],
                "interlocks": merged_il,
                "safety_functions": merged_sf,
                "open_questions": [],
            }
        ],
    }


def check_st_against_spec(
    spec_input: dict[str, Any],
    st_code: str,
    unit_name: str | None = None,
    profile: str = "siemens-s7-1200",
) -> dict[str, Any]:
    """Run PLC_ST_Auto static checker + safety lint + deterministic spec consistency checks."""
    _ensure_plc_st_importable()
    import plc_st.checker as checker_mod
    import plc_st.spec as sp

    spec = sp.load_spec(spec_input)
    syntax_issues = checker_mod.check(st_code, profile)
    spec_issues = sp.check_program(spec, st_code, unit=unit_name or None)
    if (
        not unit_name
        and len(spec.get("units") or []) > 1
        and any("找不到規格單元" in str(getattr(i, "msg", "")) for i in spec_issues)
    ):
        consolidated = _consolidate_spec_for_single_program(spec)
        spec_issues = sp.check_program(consolidated, st_code, unit=None)

    # Identify REAL/LREAL engineering-unit analog inputs (Virtual Factory passes engineering float directly, not 0..27648 raw)
    real_ai_tags: set[str] = set()
    for u in spec.get("units") or []:
        for r in u.get("io") or []:
            if str(r.get("type") or "").upper() in ("REAL", "LREAL") and str(r.get("direction") or "").upper() in ("IN", "INPUT"):
                nm = str(r.get("name") or "").strip()
                if nm:
                    real_ai_tags.add(nm)
    for m_real in re.finditer(r"^\s*([A-Za-z_]\w*)\s*:\s*(?:REAL|LREAL)\b", st_code, re.MULTILINE | re.IGNORECASE):
        real_ai_tags.add(m_real.group(1))

    filtered_spec_issues = []
    for i in spec_issues:
        msg_str = str(getattr(i, "msg", ""))
        if "是類比模組的原始值" in msg_str and any(f": {tag} 是類比模組的原始值" in msg_str for tag in real_ai_tags):
            continue
        filtered_spec_issues.append(i)

    all_issues = [
        {
            "severity": str(getattr(i, "severity", "error")),
            "line": int(getattr(i, "line", 0) or 0),
            "msg": str(getattr(i, "msg", "")),
            "source": "spec" if str(getattr(i, "msg", "")).startswith("spec") else "checker",
            "feedback": bool(getattr(i, "feedback", False)),
        }
        for i in (*syntax_issues, *filtered_spec_issues)
    ]
    errors = [i for i in all_issues if i["severity"] == "error"]
    warnings = [i for i in all_issues if i["severity"] == "warning"]
    return {
        "ok": len(errors) == 0,
        "error_count": len(errors),
        "warning_count": len(warnings),
        "feedback_count": sum(1 for i in all_issues if i.get("feedback")),
        "issues": all_issues,
    }


def spec_to_tags_csv(spec_input: dict[str, Any], unit_name: str | None = None) -> str:
    """Convert a spec unit's I/O table into polarity-annotated CSV."""
    sp = _spec_mod()
    spec = sp.load_spec(spec_input)
    u = _select_unit(spec, unit_name)
    return sp.unit_tags_csv(u)


def spec_to_prompt_block(spec_input: dict[str, Any], unit_name: str | None = None) -> str:
    """E14: Build an authoritative CONTROL SPECIFICATION section via upstream `plc_st.spec_assets`
    combined with the unit's authoritative I/O declaration table (names, types, directions, AT addresses).
    When `unit_name` is omitted and the spec defines multiple units, merges all units so 3D cell
    generation receives the complete plant specification.
    """
    sp = _spec_mod()
    assets = _spec_assets_mod()
    spec = sp.load_spec(spec_input)
    units = spec.get("units") or []
    selected = [_select_unit(spec, unit_name)] if (unit_name or len(units) <= 1) else units

    sections: list[str] = []
    for u in selected:
        io_lines = [
            "",
            "I/O Tag Table (declare EXACT names, types, directions, and AT addresses):",
        ]
        for r in u.get("io") or []:
            rtype = str(r.get("type") or "BOOL").upper()
            addr = str(r.get("address") or "").strip()
            parts = [f"- {r.get('name')} : {rtype} [{r.get('direction', 'IN')}]"]
            if addr:
                is_word_addr = addr.upper().startswith(("%IW", "%QW"))
                if rtype in ("REAL", "LREAL", "DINT", "DWORD") and is_word_addr:
                    parts.append(f"(rack channel {addr}; omit AT clause in ST so 32-bit {rtype} does not collide with 16-bit word address)")
                else:
                    parts.append(f"AT {addr}")
            if r.get("comment"):
                parts.append(f"// {r['comment']}")
            io_lines.append(" ".join(parts))
        sections.append(assets.prompt_section(spec, u) + ("\n" + "\n".join(io_lines) if len(io_lines) > 2 else ""))
    return "\n\n".join(sections)


def spec_to_scenario_skeleton(
    spec_input: dict[str, Any],
    unit_name: str | None = None,
    scan_ms: int = 100,
) -> dict[str, Any]:
    """E14: Deterministically derive PLC_ST_Auto scenario JSON skeleton via `plc_st.spec_assets`."""
    sp = _spec_mod()
    assets = _spec_assets_mod()
    spec = sp.load_spec(spec_input)
    u = _select_unit(spec, unit_name)
    return assets.scenario_skeleton(spec, u, scan_ms=scan_ms)


def merge_spec_invariants(
    scenario: dict[str, Any] | str,
    spec_input: dict[str, Any],
    unit_name: str | None = None,
) -> dict[str, Any]:
    """E14: Merge control spec invariants into an existing scenario without duplicates."""
    sp = _spec_mod()
    assets = _spec_assets_mod()
    spec = sp.load_spec(spec_input)
    u = _select_unit(spec, unit_name)
    return assets.merge_invariants(scenario, spec, u)


def spec_to_safety_assumptions(spec_input: dict[str, Any], unit_name: str | None = None) -> list[dict[str, str]]:
    """E14: Pre-fill electrical polarity & safety responsibility checklist via `plc_st.spec_assets`."""
    sp = _spec_mod()
    assets = _spec_assets_mod()
    spec = sp.load_spec(spec_input)
    u = _select_unit(spec, unit_name)
    lines = assets.assumption_lines(spec, u)
    items: list[dict[str, str]] = []
    for line in lines:
        cat = "polarity"
        point = line.split(":", 1)[0].strip()
        if "安全責任" in line:
            cat = "responsibility"
        elif "hardwired" in line:
            cat = "safety:hardwired"
        elif "備援" in line or "backup" in line:
            cat = "safety:backup"
        items.append({"category": cat, "point": point, "detail": line})
    return items


def apply_spec_header(st_code: str, spec_input: dict[str, Any] | None, unit_name: str | None = None) -> str:
    """E14: Idempotently prepend upstream ASSUMPTIONS header from control spec onto ST source."""
    if not spec_input:
        return st_code
    try:
        sp = _spec_mod()
        assets = _spec_assets_mod()
        spec = sp.load_spec(spec_input)
        u = _select_unit(spec, unit_name)
        return assets.apply_header(st_code, spec, u)
    except Exception:
        return st_code


def _safety_header_comment(spec: dict[str, Any] | None, unit_name: str | None = None) -> str:
    if not spec:
        return ""
    try:
        sp = _spec_mod()
        u = _select_unit(spec, unit_name)
        state, msg = sp.signoff_state(spec)
        lines = [
            "(* ================================================================",
            f" * CONTROL SPECIFICATION: {spec.get('project', '')} / Unit: {u.get('name', '')}",
            f" * Spec Hash: {sp.spec_hash(spec)} ({state} - {msg})",
        ]
        if u.get("safety_functions"):
            lines.append(" * SAFETY RESPONSIBILITIES (non-safety-rated PLC warning):")
            for sf in u["safety_functions"]:
                lines.append(
                    f" *   - {sf.get('name', '')} [{sf.get('responsibility', 'TBD')}] "
                    f"IO={', '.join(sf.get('io') or [])}: {sf.get('description', '')}"
                )
        lines.append(" * ================================================================ *)\n")
        return "\n".join(lines)
    except Exception:
        return ""


def export_st_bundle(
    st_code: str,
    fmt: str = "scl",
    control_spec: dict[str, Any] | None = None,
    unit_name: str | None = None,
) -> dict[str, Any]:
    """Export ST code using integrated PLC_ST_Auto multi-vendor exporters (carrying E14 assumptions)."""
    _ensure_plc_st_importable()
    import plc_st.export as exp_mod

    fmt_clean = fmt.strip().lower()
    ext_map = {
        "st": ("st", "text/plain", "st"),
        "scl": ("scl", "text/plain", "scl"),
        "plcopen": ("xml", "application/xml", "plcopen"),
        "l5x": ("L5X", "application/xml", "l5x"),
        "gx": ("txt", "text/plain", "gxworks"),
        "gxworks": ("txt", "text/plain", "gxworks"),
        "sysmac": ("txt", "text/plain", "sysmac"),
    }
    if fmt_clean not in ext_map:
        raise ValueError(f"不支援的匯出格式: {fmt_clean}")

    ext, mime, upstream_fmt = ext_map[fmt_clean]
    prepared_st = apply_spec_header(st_code, control_spec, unit_name)
    content = exp_mod.export(prepared_st, upstream_fmt)
    header = _safety_header_comment(control_spec, unit_name)
    if header and fmt_clean in ("st", "scl"):
        if fmt_clean == "scl":
            scl_lines = [
                "// " + ln.lstrip("(*").rstrip("*)").lstrip("* ").strip()
                for ln in header.strip().splitlines()
                if ln.strip() and not ln.strip().startswith(("(* ===", " * ==="))
            ]
            content = "\n".join(scl_lines) + "\n\n" + content
        else:
            content = header + "\n" + content
    base_name = (unit_name or (control_spec or {}).get("units", [{}])[0].get("name") or "program").strip()
    safe_base = "".join(c if (c.isalnum() or c in "_-") else "_" for c in base_name) or "program"
    return {
        "format": fmt_clean,
        "filename": f"{safe_base}.{ext}",
        "mime": mime,
        "content": content,
        "size_bytes": len(content.encode("utf-8")),
    }
