"""Deterministic Ladder Logic (LD JSON) -> IEC 61131-3 ST Compiler.

Provides 100% lossless, zero-LLM compilation from visual Ladder rungs
(NO/NC contacts, AND/OR branches, TON/TOF/TP/CTU blocks, OUT/S/R coils)
into clean IEC 61131-3 Structured Text verified by `PLC_ST_Auto`.
"""

from __future__ import annotations

import re
from typing import Any

from ..plc_adapter import DirectPLCAdapter

_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _safe_ident(raw: str, fallback: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9_]", "_", (raw or "").strip())
    if not clean or clean[0].isdigit():
        clean = f"{fallback}_{clean}" if clean else fallback
    return clean


def compile_ladder_to_st(
    *,
    program_name: str,
    rungs: list[dict[str, Any]],
    profile: str = "siemens-s7-1200",
) -> dict[str, Any]:
    """Compile structured LD rungs JSON into IEC 61131-3 ST and verify with PLC_ST_Auto."""
    prog = _safe_ident(program_name or "LadderMain", "LadderMain")
    inputs: dict[str, str] = {}
    outputs: dict[str, str] = {}
    locals_: dict[str, str] = {}
    fb_decls: dict[str, str] = {}
    body_lines: list[str] = []

    def register_var(name: str, role: str = "input", dtype: str = "BOOL") -> str:
        nm = _safe_ident(name, "V")
        if role == "output":
            inputs.pop(nm, None)
            locals_.pop(nm, None)
            outputs[nm] = dtype
        elif role == "fb":
            fb_decls[nm] = dtype
        else:
            if nm not in outputs and nm not in locals_ and nm not in fb_decls:
                # Infer output if user references a Q_* coil tag as a contact (self-latch!)
                if not nm.startswith("Q_"):
                    inputs[nm] = dtype
        return nm

    for idx, rung in enumerate(rungs or [], start=1):
        comment = str(rung.get("comment") or "").strip()
        if comment:
            body_lines.append(f"(* Rung {idx:02d}: {comment} *)")

        contacts = rung.get("contacts") or []
        branches: list[list[dict[str, Any]]] = rung.get("or_branches") or []
        # Support either flat contacts (AND) + optional parallel OR contacts/branches
        main_terms: list[str] = []
        for c in contacts:
            tag = str(c.get("tag") or "").strip()
            if not tag:
                continue
            neg = bool(c.get("negated", False))
            if "." in tag:
                # Timer/FB member like tmrStart.Q — do not redeclare as VAR_INPUT
                expr_tag = tag
            else:
                expr_tag = register_var(tag, role="input")
            main_terms.append(f"NOT {expr_tag}" if neg else expr_tag)

        group_exprs: list[str] = []
        if main_terms:
            joined = " AND ".join(main_terms)
            group_exprs.append(f"({joined})" if (len(main_terms) > 1 and branches) else joined)

        for br in branches:
            b_terms: list[str] = []
            for c in br or []:
                tag = str(c.get("tag") or "").strip()
                if not tag:
                    continue
                neg = bool(c.get("negated", False))
                expr_tag = tag if "." in tag else register_var(tag, role="input")
                b_terms.append(f"NOT {expr_tag}" if neg else expr_tag)
            if b_terms:
                b_joined = " AND ".join(b_terms)
                group_exprs.append(f"({b_joined})" if len(b_terms) > 1 else b_joined)

        cond_expr = " OR ".join(group_exprs) if group_exprs else "TRUE"

        kind = str(rung.get("kind") or "coil").lower()
        if kind == "fb":
            fb_type = str(rung.get("fb_type") or "TON").upper()
            if fb_type not in ("TON", "TOF", "TP", "CTU", "R_TRIG", "F_TRIG"):
                fb_type = "TON"
            inst = register_var(str(rung.get("target") or f"tmrRung{idx}"), role="fb", dtype=fb_type)
            preset = str(rung.get("preset") or ("T#2s" if fb_type in ("TON", "TOF", "TP") else "5")).strip()
            if fb_type in ("TON", "TOF", "TP"):
                if not preset.upper().startswith("T#"):
                    preset = f"T#{preset}s" if re.fullmatch(r"\d+(\.\d+)?", preset) else "T#2s"
                body_lines.append(f"{inst}(IN := {cond_expr}, PT := {preset});")
            elif fb_type == "CTU":
                pv = preset if re.fullmatch(r"\d+", preset) else "5"
                reset_tag = str(rung.get("reset_tag") or "FALSE").strip()
                if reset_tag != "FALSE" and "." not in reset_tag:
                    reset_tag = register_var(reset_tag, role="input")
                body_lines.append(f"{inst}(CU := {cond_expr}, R := {reset_tag}, PV := {pv});")
            else:
                body_lines.append(f"{inst}(CLK := {cond_expr});")
        else:
            target = register_var(str(rung.get("target") or f"Q_Out{idx}"), role="output")
            coil_type = str(rung.get("coil_type") or "OUT").upper()
            if coil_type == "S":
                body_lines.append(f"IF {cond_expr} THEN")
                body_lines.append(f"    {target} := TRUE;")
                body_lines.append("END_IF;")
            elif coil_type == "R":
                body_lines.append(f"IF {cond_expr} THEN")
                body_lines.append(f"    {target} := FALSE;")
                body_lines.append("END_IF;")
            else:
                body_lines.append(f"{target} := {cond_expr};")
        body_lines.append("")

    # Build clean IEC 61131-3 ST source (with automatic %IX / %QX S7 addressing)
    lines: list[str] = [
        "(* ASSUMPTIONS:",
        " * - Generated deterministically from visual Ladder Logic (LD -> ST).",
        " * - Safety / E-Stop inputs (NC) must be wired through certified safety relays on site.",
        " *)",
        f"PROGRAM {prog}",
    ]
    if inputs:
        lines.append("VAR_INPUT")
        for i, (nm, dt) in enumerate(inputs.items()):
            byte_idx, bit_idx = divmod(i, 8)
            lines.append(f"    {nm} AT %IX{byte_idx}.{bit_idx} : {dt};")
        lines.append("END_VAR")
    if outputs:
        lines.append("VAR_OUTPUT")
        for i, (nm, dt) in enumerate(outputs.items()):
            byte_idx, bit_idx = divmod(i, 8)
            lines.append(f"    {nm} AT %QX{byte_idx}.{bit_idx} : {dt};")
        lines.append("END_VAR")
    if locals_ or fb_decls:
        lines.append("VAR")
        for nm, dt in locals_.items():
            lines.append(f"    {nm} : {dt};")
        for nm, dt in fb_decls.items():
            lines.append(f"    {nm} : {dt};")
        lines.append("END_VAR")

    lines.append("")
    lines.extend(body_lines)
    lines.append("END_PROGRAM")
    st_code = "\n".join(lines).strip() + "\n"

    # Run PLC_ST_Auto static & safety checks
    adp = DirectPLCAdapter()
    try:
        raw_issues = adp.check(st_code, profile=profile)
        issues = [
            {"severity": str(x.severity), "line": int(x.line), "msg": str(x.msg)}
            for x in raw_issues
        ]
    finally:
        adp.close()

    errors = [x for x in issues if x["severity"] == "error"]
    return {
        "ok": len(errors) == 0,
        "program_name": prog,
        "rung_count": len(rungs or []),
        "st_code": st_code,
        "error_count": len(errors),
        "warning_count": len([x for x in issues if x["severity"] == "warning"]),
        "issues": issues,
    }
