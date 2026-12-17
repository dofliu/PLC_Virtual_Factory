"""Mode C: Requirement + Optional ST -> Declarative Scene Layout, Rack & Wiring Generator."""

from __future__ import annotations

import re
from typing import Any

from ..plc_adapter.base import BasePLCAdapter
from ..scenes import create_scene
from .auto_infer import infer_wiring, recommend_rack_modules, recommend_scene_id


def _extract_float(text: str, patterns: list[str], lo: float, hi: float) -> float | None:
    for pat in patterns:
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            try:
                val = float(m.group(1))
                return max(lo, min(hi, val))
            except ValueError:
                continue
    return None


def generate_scene_configuration(
    requirement: str,
    adapter: BasePLCAdapter,
    st_code: str | None = None,
) -> dict[str, Any]:
    """Analyze a natural-language factory requirement (and optional ST code) to propose
    scene_id, parametric layout overrides, S7-1200 rack modules, and inferred wiring."""
    req = (requirement or "").strip()
    combined = f"{req}\n{st_code or ''}"

    # 1. Select best scene template
    scene_id = recommend_scene_id(combined, [])
    scene = create_scene(scene_id)
    effective_st = st_code.strip() if st_code and st_code.strip() else scene.default_st_code()

    # 2. Extract numeric layout parameters from requirement text
    layout = dict(scene.get_layout())
    notes: list[str] = []

    if scene_id == "conveyor_sorting":
        belt_len = _extract_float(
            req,
            [r"(?:輸送帶|皮帶|長度|length)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(?:m|公尺|米)"],
            3.0,
            5.5,
        )
        if belt_len is not None:
            layout["belt_length_m"] = belt_len
            layout["exit_pe_x"] = round(belt_len - 0.45, 2)
            notes.append(f"輸送帶長度自動設定為 {belt_len} m")

        speed = _extract_float(
            req,
            [r"(?:速度|線速|speed)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(?:m/s|公尺)"],
            0.3,
            1.2,
        )
        if speed is not None:
            layout["belt_speed_mps"] = speed
            notes.append(f"輸送帶線速設定為 {speed} m/s")
        elif any(k in req for k in ("高速", "快速", "fast")):
            layout["belt_speed_mps"] = 0.90
            notes.append("偵測到「高速」關鍵字，設定線速 0.90 m/s")

        pusher_x = _extract_float(
            req,
            [r"(?:氣缸|推桿|分揀)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(?:m|公尺|米)"],
            1.2,
            max(1.8, layout.get("belt_length_m", 4.0) - 0.9),
        )
        if pusher_x is not None:
            layout["pusher_x"] = pusher_x
            layout["sort_pe_x"] = pusher_x
            layout["metal_sens_x"] = round(max(0.8, pusher_x - 0.25), 2)
            notes.append(f"氣缸與分揀光電定位於 x = {pusher_x} m")

        interval = _extract_float(
            req,
            [r"(?:間隔|週期|每)[^\d]{0,6}(\d+(?:\.\d+)?)\s*(?:s|秒)"],
            1.2,
            6.0,
        )
        if interval is not None:
            layout["feed_interval_s"] = interval
            notes.append(f"供料間隔設定為 {interval} s")
    else:
        hi_sp = _extract_float(
            req,
            [r"(?:高液位|上限|high)[^\d]{0,8}(\d+(?:\.\d+)?)\s*%?"],
            55.0,
            95.0,
        )
        if hi_sp is not None:
            layout["high_setpoint_pct"] = hi_sp
            notes.append(f"高液位上限設定為 {hi_sp:.0f}%")

        lo_sp = _extract_float(
            req,
            [r"(?:低液位|下限|low)[^\d]{0,8}(\d+(?:\.\d+)?)\s*%?"],
            10.0,
            45.0,
        )
        if lo_sp is not None:
            layout["low_setpoint_pct"] = lo_sp
            notes.append(f"低液位下限設定為 {lo_sp:.0f}%")

        inflow = _extract_float(
            req,
            [r"(?:進水|補水|流量|flow)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(?:%/s|%|L/s)?"],
            4.0,
            25.0,
        )
        if inflow is not None:
            layout["inlet_rate_pct_s"] = inflow
            notes.append(f"進水速率設定為 {inflow} %/s")

    # 3. Parse ST metadata read-only to infer wiring & S7-1200 rack modules
    from ..plc_adapter import DirectPLCAdapter

    probe = DirectPLCAdapter()
    try:
        meta = probe.load(effective_st, scan_ms=10)
    finally:
        probe.close()

    inferred = infer_wiring(effective_st, meta, scene.default_wiring_map())
    rack_modules = recommend_rack_modules(meta)
    if any(k in req.lower() for k in ("sm 1221", "擴充輸入", "di擴充")) and not any(m.role == "di" for m in rack_modules):
        rack_modules.append(
            type(rack_modules[0])(slot=len(rack_modules) + 1, model="SM 1221 DI8", role="di", label="數位輸入擴充模組")
        )
        notes.append("依需求掛載 SM 1221 DI8 擴充模組")
    if any(k in req.lower() for k in ("sm 1222", "擴充輸出", "dq擴充")) and not any(m.role == "dq" for m in rack_modules):
        rack_modules.append(
            type(rack_modules[0])(slot=len(rack_modules) + 1, model="SM 1222 DQ8", role="dq", label="數位輸出擴充模組")
        )
        notes.append("依需求掛載 SM 1222 DQ8 擴充模組")

    if not notes:
        notes.append(f"已依需求自動選配「{scene.scene_name}」標準產線參數")

    return {
        "scene_id": scene_id,
        "scene_name": scene.scene_name,
        "layout": layout,
        "rack_modules": [m.model_dump() for m in rack_modules],
        "wiring_map": inferred["wiring_map"].model_dump(),
        "wiring_diagnostics": inferred["diagnostics"],
        "matched_count": inferred["matched_count"],
        "total_count": inferred["total_count"],
        "st_code": effective_st,
        "notes": notes,
    }
