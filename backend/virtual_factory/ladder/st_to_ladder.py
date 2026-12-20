"""Deterministic IEC 61131-3 ST → Ladder Logic (LD) Rung Extractor.

Uses the integrated `PLC_ST_Auto` parser (`plc_st.parser.parse`) directly so
every contact, comparison, timer/counter block, and coil reflects the exact
AST of the running program (zero LLM guessing).

Output JSON is designed for 50 Hz real-time green power-flow highlighting in
the frontend Live Ladder View.
"""

from __future__ import annotations

import sys
from typing import Any

from ..config import get_plc_st_auto_path


def _ensure_plc_st() -> None:
    root = str(get_plc_st_auto_path())
    if root not in sys.path:
        sys.path.insert(0, root)


def _fmt_expr(node: Any) -> str:
    if not isinstance(node, tuple):
        return str(node)
    kind = node[0]
    if kind == "var":
        return str(node[1])
    if kind == "member":
        return f"{_fmt_expr(node[1])}.{node[2]}"
    if kind == "index":
        idxs = ", ".join(_fmt_expr(i) for i in node[2])
        return f"{_fmt_expr(node[1])}[{idxs}]"
    if kind == "bool":
        return "TRUE" if node[1] else "FALSE"
    if kind == "num":
        return str(node[1])
    if kind == "time":
        ms = node[1]
        if ms >= 1000 and ms % 1000 == 0:
            return f"T#{int(ms // 1000)}s"
        return f"T#{ms}ms"
    if kind == "str":
        return f"'{node[1]}'"
    if kind == "enum":
        return f"{node[1]}#{node[2]}" if len(node) >= 3 else str(node[1])
    if kind == "un":
        return f"{node[1]} {_fmt_expr(node[2])}"
    if kind == "not":
        return f"NOT {_fmt_expr(node[1])}"
    if kind == "neg":
        return f"-{_fmt_expr(node[1])}"
    if kind == "bin":
        return f"{_fmt_expr(node[2])} {node[1]} {_fmt_expr(node[3])}"
    if kind == "call":
        target = _fmt_expr(node[1]) if isinstance(node[1], tuple) else str(node[1])
        args = ", ".join(_fmt_expr(a) for a in (node[2] or []))
        return f"{target}({args})"
    return str(node)


def _expr_to_node(expr: Any) -> dict[str, Any]:
    """Convert an AST boolean expression into a structured LD node tree."""
    if not isinstance(expr, tuple):
        return {"kind": "const", "value": bool(expr), "label": str(expr)}
    k = expr[0]
    if k == "bool":
        return {"kind": "const", "value": bool(expr[1]), "label": "TRUE" if expr[1] else "FALSE"}
    if k in ("var", "member", "index"):
        return {"kind": "contact", "negated": False, "tag": _fmt_expr(expr)}
    if k == "not":
        sub = expr[1]
        if isinstance(sub, tuple) and sub[0] in ("var", "member", "index"):
            return {"kind": "contact", "negated": True, "tag": _fmt_expr(sub)}
        inner = _expr_to_node(sub)
        return {"kind": "not", "child": inner, "label": f"NOT ({_fmt_expr(sub)})"}
    if k == "un" and str(expr[1]).upper() == "NOT":
        sub = expr[2]
        if isinstance(sub, tuple) and sub[0] in ("var", "member", "index"):
            return {"kind": "contact", "negated": True, "tag": _fmt_expr(sub)}
        inner = _expr_to_node(sub)
        return {"kind": "not", "child": inner, "label": f"NOT ({_fmt_expr(sub)})"}
    if k == "bin":
        op = str(expr[1]).upper()
        if op == "AND":
            items = _flatten_bin(expr, "AND")
            return {"kind": "series", "items": [_expr_to_node(x) for x in items]}
        if op == "OR":
            items = _flatten_bin(expr, "OR")
            return {"kind": "parallel", "items": [_expr_to_node(x) for x in items]}
        if op in ("=", "<>", "<", "<=", ">", ">="):
            return {
                "kind": "cmp",
                "op": op,
                "left": _fmt_expr(expr[2]),
                "right": _fmt_expr(expr[3]),
                "label": f"{_fmt_expr(expr[2])} {op} {_fmt_expr(expr[3])}",
            }
    return {"kind": "expr", "label": _fmt_expr(expr)}


def _flatten_bin(node: Any, op: str) -> list[Any]:
    if isinstance(node, tuple) and node[0] == "bin" and str(node[1]).upper() == op:
        return _flatten_bin(node[2], op) + _flatten_bin(node[3], op)
    return [node]


def _make_series(conditions: list[dict[str, Any]]) -> dict[str, Any]:
    if not conditions:
        return {"kind": "const", "value": True, "label": "ALWAYS"}
    flat: list[dict[str, Any]] = []
    for c in conditions:
        if c.get("kind") == "series":
            flat.extend(c.get("items") or [])
        else:
            flat.append(c)
    return flat[0] if len(flat) == 1 else {"kind": "series", "items": flat}


def _collect_fb_types(program_node: dict[str, Any]) -> dict[str, str]:
    """Map declared variable name (lowercased) -> FB type (TON/CTU/R_TRIG/...)."""
    out: dict[str, str] = {}
    for d in program_node.get("decls") or []:
        if isinstance(d, dict) and d.get("name") and d.get("type"):
            out[str(d["name"]).lower()] = str(d["type"]).upper()
    return out


def _walk_stmts(
    stmts: list[Any],
    cond_stack: list[dict[str, Any]],
    fb_types: dict[str, str],
    rungs: list[dict[str, Any]],
    max_rungs: int = 80,
) -> None:
    for st in stmts:
        if len(rungs) >= max_rungs:
            return
        if not isinstance(st, tuple):
            continue
        kind = st[0]
        if kind == "assign":
            lhs_str = _fmt_expr(st[1])
            rhs = st[2]
            line = int(st[3]) if len(st) > 3 and isinstance(st[3], int) else 0
            if isinstance(rhs, tuple) and rhs[0] == "bool":
                coil_type = "S" if rhs[1] else "R"
                rungs.append(
                    {
                        "id": len(rungs) + 1,
                        "line": line,
                        "kind": "coil",
                        "coil_type": coil_type,
                        "target": lhs_str,
                        "condition": _make_series(cond_stack),
                        "comment": f"{'SET' if rhs[1] else 'RESET'} {lhs_str}",
                    }
                )
            elif isinstance(rhs, tuple) and rhs[0] in ("bin", "un", "not", "var", "member", "index"):
                # Heuristic: treat pure boolean/comparison RHS as standard LD coil rung
                is_bool_rhs = (
                    rhs[0] == "not"
                    or (rhs[0] == "un" and str(rhs[1]).upper() == "NOT")
                ) or (
                    rhs[0] == "bin" and str(rhs[1]).upper() in ("AND", "OR", "=", "<>", "<", "<=", ">", ">=")
                ) or (
                    rhs[0] in ("var", "member", "index")
                    and (
                        lhs_str.startswith(("Q_", "b", "x", "m"))
                        or any(w in lhs_str.lower() for w in ("pump", "valve", "run", "alarm", "fault", "light", "lamp", "motor", "fan", "cyl", "push", "enable", "ok", "busy", "done", "ready"))
                    )
                )
                if is_bool_rhs:
                    conds = list(cond_stack) + [_expr_to_node(rhs)]
                    rungs.append(
                        {
                            "id": len(rungs) + 1,
                            "line": line,
                            "kind": "coil",
                            "coil_type": "OUT",
                            "target": lhs_str,
                            "condition": _make_series(conds),
                            "comment": f"{lhs_str} := {_fmt_expr(rhs)}",
                        }
                    )
                else:
                    rungs.append(
                        {
                            "id": len(rungs) + 1,
                            "line": line,
                            "kind": "move",
                            "target": lhs_str,
                            "value": _fmt_expr(rhs),
                            "condition": _make_series(cond_stack),
                            "comment": f"MOVE {_fmt_expr(rhs)} → {lhs_str}",
                        }
                    )
            else:
                rungs.append(
                    {
                        "id": len(rungs) + 1,
                        "line": line,
                        "kind": "move",
                        "target": lhs_str,
                        "value": _fmt_expr(rhs),
                        "condition": _make_series(cond_stack),
                        "comment": f"MOVE {_fmt_expr(rhs)} → {lhs_str}",
                    }
                )

        elif kind in ("fbcall", "call"):
            inst = _fmt_expr(st[1]) if isinstance(st[1], tuple) else str(st[1])
            args_list = st[2] or []
            line = int(st[3]) if len(st) > 3 and isinstance(st[3], int) else 0
            in_expr = None
            pt_val = None
            params: dict[str, str] = {}
            for a in args_list:
                if isinstance(a, tuple) and len(a) >= 2:
                    pname = str(a[0]).upper()
                    # plc_st.parser emits (name, ':=', expr) or (name, '=>', expr)
                    pval = a[2] if len(a) >= 3 else a[1]
                    params[pname] = _fmt_expr(pval)
                    if pname in ("IN", "CU", "CD", "CLK", "S"):
                        in_expr = pval
                    elif pname in ("PT", "PV"):
                        pt_val = _fmt_expr(pval)
            conds = list(cond_stack) + ([_expr_to_node(in_expr)] if in_expr is not None else [])
            rungs.append(
                {
                    "id": len(rungs) + 1,
                    "line": line,
                    "kind": "fb",
                    "fb_type": fb_types.get(inst.lower(), "FB"),
                    "instance": inst,
                    "preset": pt_val,
                    "params": params,
                    "condition": _make_series(conds),
                    "comment": f"{inst} ({', '.join(f'{k}={v}' for k, v in params.items())})",
                }
            )

        elif kind == "if":
            branches = st[1] or []
            else_body = st[2] or []
            neg_prev: list[dict[str, Any]] = []
            for cond, body in branches:
                cnode = _expr_to_node(cond)
                _walk_stmts(body, cond_stack + neg_prev + [cnode], fb_types, rungs, max_rungs)
                neg_prev.append({"kind": "not", "child": cnode, "label": f"NOT ({_fmt_expr(cond)})"})
            if else_body:
                _walk_stmts(else_body, cond_stack + neg_prev, fb_types, rungs, max_rungs)

        elif kind == "case":
            sel_str = _fmt_expr(st[1])
            cases = st[2] or []
            else_body = st[3] or []
            for labels, body in cases:
                if len(rungs) >= max_rungs:
                    break
                lbl_texts = []
                for lb in labels or []:
                    if isinstance(lb, tuple) and len(lb) == 2 and lb[0] != "range" and (lb[1] is None or isinstance(lb[1], tuple)):
                        # plc_st.parser emits (val_expr, None) for single CASE label or (lo_expr, hi_expr) for range
                        lo_txt = _fmt_expr(lb[0])
                        lbl_texts.append(lo_txt if lb[1] is None else f"{lo_txt}..{_fmt_expr(lb[1])}")
                    elif isinstance(lb, tuple) and lb[0] == "range":
                        lbl_texts.append(f"{_fmt_expr(lb[1])}..{_fmt_expr(lb[2])}")
                    else:
                        lbl_texts.append(_fmt_expr(lb))
                label_join = " / ".join(lbl_texts)
                step_node = {
                    "kind": "cmp",
                    "op": "=",
                    "left": sel_str,
                    "right": lbl_texts[0] if len(lbl_texts) == 1 else label_join,
                    "label": f"{sel_str} = {label_join}",
                }
                _walk_stmts(body, cond_stack + [step_node], fb_types, rungs, max_rungs)
            if else_body:
                _walk_stmts(else_body, cond_stack + [{"kind": "expr", "label": f"{sel_str} ELSE"}], fb_types, rungs, max_rungs)


def st_to_ladder(st_code: str, max_rungs: int = 80) -> dict[str, Any]:
    """Deterministically extract IEC Ladder Logic rungs from an ST program."""
    _ensure_plc_st()
    from plc_st.parser import parse as parse_st

    try:
        prog = parse_st(st_code)
    except Exception as exc:
        return {"ok": False, "error": str(exc), "program_name": "", "rungs": []}

    # plc_st.parser.parse returns a dict: {'name', 'decls', 'body', ...}
    if not isinstance(prog, dict) or "body" not in prog:
        return {"ok": False, "error": "找不到 PROGRAM 主程式區段", "program_name": "", "rungs": []}

    prog_name = str(prog.get("name") or "Main")
    fb_types = _collect_fb_types(prog)
    rungs: list[dict[str, Any]] = []
    _walk_stmts(list(prog.get("body") or []), [], fb_types, rungs, max_rungs=max_rungs)

    return {
        "ok": True,
        "program_name": prog_name,
        "rung_count": len(rungs),
        "rungs": rungs,
    }
