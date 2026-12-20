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


def recommend_rack_from_spec(spec: dict[str, Any]) -> dict[str, Any]:
    """Deterministically recommend an S7-1200 rack configuration from spec I/O counts."""
    io_counts = _count_io(spec)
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
    return cfg


def validate_spec(spec_input: dict[str, Any] | str) -> dict[str, Any]:
    """Validate control specification completeness, TBD items, and signoff hash."""
    sp = _spec_mod()
    spec = sp.load_spec(spec_input)
    report = sp.spec_check(spec)
    state, msg = sp.signoff_state(spec)
    return {
        "spec": spec,
        "spec_hash": sp.spec_hash(spec),
        "percent": report.get("percent", 0.0),
        "filled": report.get("filled", 0),
        "total": report.get("total", 0),
        "issues": report.get("issues", []),
        "signoff_state": state,
        "signoff_message": msg,
        "recommended_rack": recommend_rack_from_spec(spec),
        "io_summary": _count_io(spec),
    }


def sign_spec(spec_input: dict[str, Any], by: str, date: str | None = None) -> dict[str, Any]:
    """Apply cryptographic hash sign-off to the control specification."""
    sp = _spec_mod()
    spec = sp.load_spec(spec_input)
    sign_date = (date or "").strip() or _dt.date.today().isoformat()
    signed = sp.sign(spec, by=by, date=sign_date)
    return validate_spec(signed)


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
    all_issues = [
        {
            "severity": str(getattr(i, "severity", "error")),
            "line": int(getattr(i, "line", 0) or 0),
            "msg": str(getattr(i, "msg", "")),
            "source": "spec" if str(getattr(i, "msg", "")).startswith("spec:") else "checker",
        }
        for i in (*syntax_issues, *spec_issues)
    ]
    errors = [i for i in all_issues if i["severity"] == "error"]
    warnings = [i for i in all_issues if i["severity"] == "warning"]
    return {
        "ok": len(errors) == 0,
        "error_count": len(errors),
        "warning_count": len(warnings),
        "issues": all_issues,
    }


def spec_to_tags_csv(spec_input: dict[str, Any], unit_name: str | None = None) -> str:
    """Convert a spec unit's I/O table into polarity-annotated CSV."""
    sp = _spec_mod()
    spec = sp.load_spec(spec_input)
    u = _select_unit(spec, unit_name)
    return sp.unit_tags_csv(u)


def spec_to_prompt_block(spec_input: dict[str, Any], unit_name: str | None = None) -> str:
    """E14: Build an authoritative CONTROL SPECIFICATION section for LLM ST generation prompts."""
    sp = _spec_mod()
    spec = sp.load_spec(spec_input)
    u = _select_unit(spec, unit_name)
    state, msg = sp.signoff_state(spec)
    lines = [
        "=== CONTROL SPECIFICATION (AUTHORITATIVE — DO NOT INVENT OR ALTER VALUES) ===",
        f"Project: {spec.get('project', '')}",
        f"Unit / PROGRAM Name: {u.get('pou') or u.get('name')}",
        f"Description: {u.get('description', '')}",
        f"Spec Hash: {sp.spec_hash(spec)} ({state}: {msg})",
        "",
        "## I/O Points & Contact Polarity (declare EXACT names, types, directions, addresses):",
    ]
    for r in u.get("io") or []:
        parts = [
            f"- {r.get('name')}",
            f": {r.get('type', 'BOOL')}",
            f"[{r.get('direction', 'IN')}]",
        ]
        if r.get("address"):
            parts.append(f"AT {r['address']}")
        if r.get("contact"):
            parts.append(f"contact={r['contact']}")
        if r.get("active"):
            parts.append(f"TRUE={r['active']}")
        if r.get("fail_state"):
            parts.append(f"fail_state={r['fail_state']}")
        if r.get("safety") and r.get("safety") != "none":
            parts.append(f"safety={r['safety']}")
        if r.get("comment"):
            parts.append(f"// {r['comment']}")
        lines.append(" ".join(parts))

    if u.get("setpoints"):
        lines.append("\n## Setpoints (declare as VAR CONSTANT with EXACT values):")
        for s in u["setpoints"]:
            val = s.get("value")
            src = s.get("source", "tbd")
            hyst = f" (hysteresis={s['hysteresis']})" if s.get("hysteresis") is not None else ""
            lines.append(
                f"- {s.get('name')} = {val if val is not None else 'TBD'} {s.get('unit', '')}{hyst} [source={src}] {s.get('comment', '')}".strip()
            )

    if u.get("timeouts"):
        lines.append("\n## Timeouts (use independent TON timers with EXACT PT values):")
        for t in u["timeouts"]:
            sec = t.get("seconds")
            src = t.get("source", "tbd")
            lines.append(
                f"- {t.get('name')} = {sec if sec is not None else 'TBD'} s [source={src}] {t.get('comment', '')}".strip()
            )

    if u.get("sequences"):
        lines.append("\n## Required Sequences:")
        for seq in u["sequences"]:
            lines.append(f"- {seq.get('name', 'Sequence')}: " + " -> ".join(str(x) for x in (seq.get("steps") or [])))

    if u.get("interlocks"):
        lines.append("\n## Hard Interlocks (MUST hold TRUE every PLC scan):")
        for il in u["interlocks"]:
            lines.append(f"- {il.get('name', 'Interlock')}: `{il.get('expr', '')}`")

    if u.get("safety_functions"):
        lines.append("\n## Safety Responsibilities:")
        for sf in u["safety_functions"]:
            resp = sf.get("responsibility", "")
            ios = ", ".join(sf.get("io") or [])
            lines.append(f"- {sf.get('name', '')} [{resp}] IO=[{ios}]: {sf.get('description', '')}")

    lines.append(
        "\nSTRICT RULES: For NC stop/estop/overload contacts, FALSE = triggered/open/wire-break; "
        "NEVER write `NOT estop_ok` as a stop trigger! NEVER write to outputs marked `safety=hardwired`!"
    )
    return "\n".join(lines)


def spec_to_scenario_skeleton(spec_input: dict[str, Any], unit_name: str | None = None) -> dict[str, Any]:
    """E14: Deterministically derive PLC_ST_Auto scenario JSON skeleton with invariants from spec."""
    sp = _spec_mod()
    spec = sp.load_spec(spec_input)
    u = _select_unit(spec, unit_name)
    invariants = [
        {"name": str(il.get("name") or f"IL_{idx + 1}"), "expr": str(il.get("expr") or "")}
        for idx, il in enumerate(u.get("interlocks") or [])
        if str(il.get("expr") or "").strip()
    ]
    init_set: dict[str, Any] = {}
    for r in u.get("io") or []:
        if str(r.get("direction") or "").upper() in ("IN", "INPUT"):
            nm = str(r.get("name") or "")
            if not nm:
                continue
            if str(r.get("type") or "BOOL").upper() == "BOOL":
                # NC safety/stop contacts start healthy = TRUE
                init_set[nm] = str(r.get("contact") or "").upper() == "NC"
            else:
                init_set[nm] = 0

    steps: list[dict[str, Any]] = [
        {"name": "初始健康狀態待機 (NC 安全迴路閉合)", "set": init_set, "cycles": 5, "expect": {}}
    ]
    for seq in u.get("sequences") or []:
        for i, st_txt in enumerate(seq.get("steps") or []):
            steps.append(
                {
                    "name": f"{seq.get('name', 'SEQ')} 步驟 {i + 1}: {st_txt}",
                    "cycles": 10,
                    "expect": {},
                }
            )
    for t in u.get("timeouts") or []:
        sec = t.get("seconds")
        cycles = int(sec * 10) if isinstance(sec, (int, float)) else 50
        steps.append(
            {
                "name": f"逾時測試 {t.get('name', '')} ({sec if sec is not None else 'TBD'}s)",
                "cycles": min(cycles, 6000),
                "expect": {},
            }
        )
    return {
        "name": f"{spec.get('project', 'Spec')} — {u.get('name', 'Unit')} 自動衍生情境骨架",
        "scan_ms": 100,
        "spec_hash": sp.spec_hash(spec),
        "invariants": invariants,
        "steps": steps,
    }


def spec_to_safety_assumptions(spec_input: dict[str, Any], unit_name: str | None = None) -> list[dict[str, str]]:
    """E14: Pre-fill electrical polarity & safety responsibility checklist directly from spec."""
    sp = _spec_mod()
    spec = sp.load_spec(spec_input)
    u = _select_unit(spec, unit_name)
    items: list[dict[str, str]] = []
    for r in u.get("io") or []:
        contact = str(r.get("contact") or "").upper()
        fail_state = str(r.get("fail_state") or "")
        safety = str(r.get("safety") or "none")
        if contact == "NC" or safety != "none" or fail_state:
            items.append(
                {
                    "category": "polarity" if safety == "none" else f"safety:{safety}",
                    "point": str(r.get("name") or ""),
                    "detail": (
                        f"{r.get('name')} ({r.get('address', '-')}) "
                        f"接點={contact or '類比'} / TRUE={r.get('active') or '—'} / "
                        f"斷線值={fail_state or '待確認'} / 安全層級={safety}"
                    ),
                }
            )
    for sf in u.get("safety_functions") or []:
        items.append(
            {
                "category": f"responsibility:{sf.get('responsibility', 'tbd')}",
                "point": str(sf.get("name") or ""),
                "detail": f"[{sf.get('responsibility', 'TBD')}] {sf.get('description', '')} (IO: {', '.join(sf.get('io') or [])})",
            }
        )
    return items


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
    """Export ST code using integrated PLC_ST_Auto multi-vendor exporters."""
    _ensure_plc_st_importable()
    import plc_st.export as exp_mod

    fmt_clean = fmt.strip().lower()
    ext_map = {
        "st": ("st", "text/plain"),
        "scl": ("scl", "text/plain"),
        "plcopen": ("xml", "application/xml"),
        "l5x": ("L5X", "application/xml"),
        "gx": ("txt", "text/plain"),
        "sysmac": ("st", "text/plain"),
    }
    if fmt_clean not in ext_map:
        raise ValueError(f"不支援的匯出格式: {fmt_clean}")

    content = exp_mod.export(st_code, fmt_clean)
    header = _safety_header_comment(control_spec, unit_name)
    if header and fmt_clean in ("st", "scl"):
        if fmt_clean == "scl":
            # TIA Portal SCL prefers clean // header comments
            scl_lines = [
                "// " + ln.lstrip("(*").rstrip("*)").lstrip("* ").strip()
                for ln in header.strip().splitlines()
                if ln.strip() and not ln.strip().startswith(("(* ===", " * ==="))
            ]
            content = "\n".join(scl_lines) + "\n\n" + content
        else:
            content = header + "\n" + content
    ext, mime = ext_map[fmt_clean]
    base_name = (unit_name or (control_spec or {}).get("units", [{}])[0].get("name") or "program").strip()
    safe_base = "".join(c if (c.isalnum() or c in "_-") else "_" for c in base_name) or "program"
    return {
        "format": fmt_clean,
        "filename": f"{safe_base}.{ext}",
        "mime": mime,
        "content": content,
        "size_bytes": len(content.encode("utf-8")),
    }
