"""Mode A: Automatic ST-to-Plant Wiring Inference & S7-1200 Rack Sizing Engine.

Parses VAR_INPUT / VAR_OUTPUT declarations, inline ST comments, and IEC addresses
to infer WiringMap entries with confidence scores and recommend required S7-1200 modules.
"""

from __future__ import annotations

import re
from typing import Any

from ..plc_adapter.base import IOVariableMeta
from ..schema.scene_state import RackModuleSpec
from .mapper import WiringEntry, WiringMap

# Semantic keyword rules for matching ST tag names & inline comments to plant signals
_SIGNAL_KEYWORDS: dict[str, list[str]] = {
    # Shared operator panel & tower
    "panel.start_pb": ["start", "runpb", "啟動", "開始"],
    "panel.stop_pb_pressed": ["stop", "停止"],
    "panel.reset_pb": ["reset", "rst", "復歸", "重置"],
    "panel.estop_latched": ["estop", "emg", "緊急", "急停"],
    "fault.motor_overload": ["overload", "olok", "motorol", "pumpol", "過載", "跳脫"],
    "tower.green": ["green", "runlamp", "綠燈", "運轉燈"],
    "tower.yellow": ["yellow", "amber", "warnlamp", "黃燈", "待機燈"],
    "tower.red": ["red", "alarmlamp", "faultlamp", "紅燈", "警報燈"],
    "tower.buzzer": ["buzzer", "horn", "alarm", "蜂鳴", "警鈴"],
    # Conveyor sorting signals
    "sensor.entry_pe": ["entry", "infeed", "pe1", "進料光電", "入料"],
    "sensor.sort_pe": ["sort", "pe2", "分揀光電", "到位光電"],
    "sensor.metal_sensor": ["metal", "induct", "金屬", "電感"],
    "sensor.exit_pe": ["exit", "outfeed", "jampe", "pe3", "出料光電", "末端"],
    "actuator.pusher_retracted_ls": ["retls", "retract", "home", "後極限", "縮回"],
    "actuator.pusher_extended_ls": ["extls", "extend", "fwd", "前極限", "伸出到位"],
    "actuator.belt_motor_cmd": ["belt", "conveyor", "cv1", "motor", "輸送帶", "馬達"],
    "actuator.pusher_extend_cmd": ["pusher", "cyl", "eject", "divert", "氣缸", "推桿"],
    # Tank level signals
    "sensor.high_float": ["high", "hi", "lsh", "高液位", "滿水"],
    "sensor.low_float": ["low", "lo", "lsl", "低液位", "空槽"],
    "sensor.level_pct": ["level", "lvl", "lt", "液位值", "液位計", "類比液位"],
    "actuator.inlet_pump_cmd": ["inlet", "fill", "pump", "進水", "補水", "幫浦", "泵"],
    "actuator.drain_valve_cmd": ["drain", "outlet", "valve", "排水", "出料閥", "電磁閥"],
    "actuator.drain_valve_pct": ["valvepct", "valvecmd", "opening", "開度", "比例閥"],
    "actuator.mixer_cmd": ["mix", "agitator", "stir", "攪拌"],
}

_NC_HINTS = ("ok", "nc", "常閉", "未按", "正常=true", "正常 = true")
_DECL_LINE_RE = re.compile(
    r"^\s*([A-Za-z_]\w*)\s*(?:AT\s+(%[IQM][XBWD]?[\d.]+))?\s*:\s*([A-Za-z_]\w*)\b[^;]*;(.*)$",
    re.IGNORECASE,
)


def extract_var_comments(st_code: str) -> dict[str, tuple[str | None, str]]:
    """Return {var_name_lower: (iec_address_or_none, inline_comment)} from ST source."""
    out: dict[str, tuple[str | None, str]] = {}
    for line in st_code.splitlines():
        m = _DECL_LINE_RE.match(line)
        if not m:
            continue
        name = m.group(1).lower()
        addr = m.group(2).upper() if m.group(2) else None
        comment = m.group(4).strip()
        if not addr:
            am = re.search(r"%[IQ][XBWD]?[\d.]+", comment, re.IGNORECASE)
            if am:
                addr = am.group(0).upper()
        out[name] = (addr, comment)
    return out


def recommend_scene_id(st_code: str, meta: list[IOVariableMeta]) -> str:
    """Detect whether ST program better matches conveyor_sorting or tank_level."""
    corpus = (st_code + " " + " ".join(m.name for m in meta)).lower()
    tank_hits = sum(
        1 for kw in ("tank", "level", "pump", "valve", "mixer", "drain", "inlet", "液位", "幫浦", "攪拌", "排水")
        if kw in corpus
    )
    conv_hits = sum(
        1 for kw in ("conveyor", "belt", "pusher", "metal", "sort", "chute", "輸送帶", "氣缸", "分揀", "金屬")
        if kw in corpus
    )
    return "tank_level" if tank_hits > conv_hits else "conveyor_sorting"


def recommend_rack_modules(meta: list[IOVariableMeta]) -> list[RackModuleSpec]:
    """Auto-size Siemens S7-1200 rack modules from PLC I/O metadata."""
    di_cnt = sum(1 for m in meta if m.section == "input" and m.type.upper() == "BOOL")
    dq_cnt = sum(1 for m in meta if m.section == "output" and m.type.upper() == "BOOL")
    ai_cnt = sum(1 for m in meta if m.section == "input" and m.type.upper() in ("INT", "DINT", "UINT", "WORD", "REAL", "LREAL"))
    aq_cnt = sum(1 for m in meta if m.section == "output" and m.type.upper() in ("INT", "DINT", "UINT", "WORD", "REAL", "LREAL"))

    modules: list[RackModuleSpec] = [
        RackModuleSpec(
            slot=1,
            model="CPU 1214C DC/DC/DC",
            role="cpu",
            label="CPU 1214C (14DI / 10DQ)",
        )
    ]
    next_slot = 2
    if di_cnt > 14:
        modules.append(
            RackModuleSpec(
                slot=next_slot,
                model="SM 1221 DI16" if di_cnt > 22 else "SM 1221 DI8",
                role="di",
                label="數位輸入擴充模組",
            )
        )
        next_slot += 1
    if dq_cnt > 10:
        modules.append(
            RackModuleSpec(
                slot=next_slot,
                model="SM 1222 DQ16" if dq_cnt > 18 else "SM 1222 DQ8",
                role="dq",
                label="數位輸出擴充模組",
            )
        )
        next_slot += 1
    if ai_cnt > 0:
        modules.append(
            RackModuleSpec(
                slot=next_slot,
                model="SM 1231 AI8" if ai_cnt > 4 else "SM 1231 AI4",
                role="ai",
                label="類比輸入模組 (4×AI)",
            )
        )
        next_slot += 1
    if aq_cnt > 0:
        modules.append(
            RackModuleSpec(
                slot=next_slot,
                model="SM 1232 AQ4" if aq_cnt > 2 else "SM 1232 AQ2",
                role="aq",
                label="類比輸出模組 (2×AQ)",
            )
        )
    return modules


def infer_wiring(
    st_code: str,
    meta: list[IOVariableMeta],
    default_wiring: WiringMap,
) -> dict[str, Any]:
    """Automatically infer wiring bindings from arbitrary ST code onto a scene's plant signals."""
    comments = extract_var_comments(st_code)
    io_vars = [m for m in meta if m.section in ("input", "output", "inout")]

    inferred_entries: list[WiringEntry] = []
    diagnostics: list[dict[str, Any]] = []
    used_tags: set[str] = set()

    for tmpl in default_wiring.entries:
        expected_sec = "input" if tmpl.direction == "plant_to_plc" else "output"
        best_var: IOVariableMeta | None = None
        best_score = 0
        best_reason = "未匹配（沿用範本預設）"

        kws = _SIGNAL_KEYWORDS.get(tmpl.plant_signal, [])
        for v in io_vars:
            if v.section != expected_sec and v.section != "inout":
                continue
            if v.name.lower() in used_tags:
                continue
            # Type compatibility check
            v_is_bool = v.type.upper() == "BOOL"
            t_is_bool = tmpl.data_type == "BOOL"
            if v_is_bool != t_is_bool:
                continue

            score = 0
            reasons: list[str] = []
            v_addr, v_comment = comments.get(v.name.lower(), (v.addr, ""))
            haystack = f"{v.name} {v_comment}".lower()

            if v.name.lower() == tmpl.plc_tag.lower():
                score += 100
                reasons.append("Tag 名稱完全符合")
            if v_addr and tmpl.address and v_addr.upper() == tmpl.address.upper():
                score += 80
                reasons.append(f"位址 {v_addr} 相符")
            kw_hits = [kw for kw in kws if kw in haystack]
            if kw_hits:
                score += 35 + min(30, len(kw_hits) * 15)
                reasons.append(f"關鍵字({', '.join(kw_hits[:2])})")

            if score > best_score:
                best_score = score
                best_var = v
                best_reason = " + ".join(reasons)

        if best_var and best_score >= 35:
            used_tags.add(best_var.name.lower())
            v_addr, v_comment = comments.get(best_var.name.lower(), (best_var.addr, ""))
            # Infer NC polarity from tag name/comment or template default
            hay = f"{best_var.name} {v_comment}".lower()
            if tmpl.direction == "plant_to_plc" and tmpl.data_type == "BOOL":
                is_nc = any(h in hay for h in _NC_HINTS) or (best_var.name.lower() == tmpl.plc_tag.lower() and tmpl.invert)
                contact = "NC" if is_nc else "NO"
                invert = is_nc
            else:
                contact = tmpl.contact
                invert = tmpl.invert

            entry = WiringEntry(
                plc_tag=best_var.name,
                plant_signal=tmpl.plant_signal,
                direction=tmpl.direction,
                data_type=best_var.type.upper() if best_var.type.upper() in ("BOOL", "INT", "DINT", "REAL") else tmpl.data_type,
                address=v_addr or tmpl.address,
                contact=contact,
                invert=invert,
                description=tmpl.description,
            )
            inferred_entries.append(entry)
            diagnostics.append(
                {
                    "plant_signal": tmpl.plant_signal,
                    "plc_tag": best_var.name,
                    "confidence": min(100, best_score),
                    "reason": best_reason,
                    "matched": True,
                }
            )
        else:
            inferred_entries.append(tmpl.model_copy())
            diagnostics.append(
                {
                    "plant_signal": tmpl.plant_signal,
                    "plc_tag": tmpl.plc_tag,
                    "confidence": 0,
                    "reason": best_reason,
                    "matched": False,
                }
            )

    matched_count = sum(1 for d in diagnostics if d["matched"])
    return {
        "wiring_map": WiringMap(scene_id=default_wiring.scene_id, entries=inferred_entries),
        "diagnostics": diagnostics,
        "matched_count": matched_count,
        "total_count": len(diagnostics),
        "recommended_rack": [m.model_dump() for m in recommend_rack_modules(meta)],
    }
