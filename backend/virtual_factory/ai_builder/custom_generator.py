"""End-to-end 4-piece AI Custom Production Line Generator with Self-Repair Loops.

Pipeline:
  Stage 1: Architecture + ST Program + WiringMap + Manifest  -> Verify with PLC_ST_Auto (0 errors & 100% bound)
  Stage 2: DynamicCustomScene Physics (`physics.py`)         -> Verify with 250-tick closed-loop SimulationRunner
  Stage 3: Three.js 3D Plugin (`cell_3d_plugin.js`, SKILL)   -> Verify with Node.js syntax check & contract check
  Stage 4: Persist verified package to `custom_scenes/<id>/` -> Immediately hot-loadable without restart/rebuild
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from ..config import CUSTOM_SCENES_DIR, PROJECT_ROOT
from ..engine.sim_runner import SimulationRunner
from ..plc_adapter import DirectPLCAdapter, PLCAdapterError
from ..plc_adapter.hw_bridge import (
    ParsedRackInfo,
    crosscheck_st_with_rack,
    parse_plc_st_auto_rack,
)
from ..wiring.mapper import WiringMap
from .custom_loader import is_valid_scene_slug, load_custom_scene_from_dir
from .llm_client import LLMError, call_llm

SKILL_MD_PATH = PROJECT_ROOT / "skills" / "threejs-industrial-cell" / "SKILL.md"

_S7_VALID_MODELS = {
    "CPU 1214C DC/DC/DC",
    "SM 1221 DI8",
    "SM 1221 DI16",
    "SM 1222 DQ8",
    "SM 1222 DQ16",
    "SM 1223 DI8/DQ8",
    "SM 1231 AI4",
    "SM 1231 AI8",
    "SM 1232 AQ2",
    "SM 1232 AQ4",
    "SM 1234 AI4/AQ2",
}


@dataclass
class GenerationResult:
    scene_id: str
    scene_name: str
    provider: str
    model: str
    elapsed_s: float
    verification: dict[str, Any] = field(default_factory=dict)
    logs: list[str] = field(default_factory=list)


def _extract_json_block(text: str) -> dict[str, Any]:
    """Robustly extract a JSON object from LLM output (fenced or raw)."""
    s = text.strip()
    m = re.search(r"```(?:json)?\s*\n(.*?)```", s, re.DOTALL | re.IGNORECASE)
    if m:
        s = m.group(1).strip()
    # Find outermost { ... }
    start = s.find("{")
    end = s.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("LLM 輸出中找不到有效的 JSON 物件")
    raw = s[start : end + 1]
    return json.loads(raw)


def _extract_code_block(text: str, lang_hints: tuple[str, ...]) -> str:
    s = text.strip()
    for lang in lang_hints:
        m = re.search(rf"```{re.escape(lang)}\s*\n(.*?)```", s, re.DOTALL | re.IGNORECASE)
        if m:
            return m.group(1).strip()
    m = re.search(r"```[a-zA-Z0-9_-]*\s*\n(.*?)```", s, re.DOTALL)
    if m:
        return m.group(1).strip()
    return s


def _sanitize_slug(raw: str) -> str:
    slug = re.sub(r"[^a-z0-9_]+", "_", (raw or "").strip().lower()).strip("_")
    slug = re.sub(r"_+", "_", slug)
    if not slug or not slug[0].isalpha():
        slug = f"cell_{slug}" if slug else "cell_custom"
    slug = slug[:42]
    if not is_valid_scene_slug(slug):
        slug = "cell_custom_line"
    return slug


def _unique_scene_slug(base_slug: str) -> str:
    slug = _sanitize_slug(base_slug)
    built_in = {"conveyor_sorting", "tank_level", "gantry_pick_place"}
    candidate = slug
    idx = 2
    while candidate in built_in or (CUSTOM_SCENES_DIR / candidate).exists():
        candidate = f"{slug[:38]}_{idx}"
        idx += 1
    return candidate


def _normalize_manifest(
    manifest: dict[str, Any],
    scene_id: str,
    parsed_rack: ParsedRackInfo | None = None,
    rack_config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    manifest = dict(manifest)
    manifest["scene_id"] = scene_id
    manifest.setdefault("scene_name", f"AI 產線 · {scene_id}")
    manifest.setdefault("description", "")

    if parsed_rack is not None:
        manifest["rack_modules"] = [m.model_dump() for m in parsed_rack.rack_modules]
        if rack_config:
            manifest["rack_config"] = rack_config
    else:
        # Ensure valid S7-1200 rack modules starting with CPU 1214C DC/DC/DC
        raw_rack = manifest.get("rack_modules") or []
        clean_rack: list[dict[str, Any]] = [
            {
                "slot": 1,
                "model": "CPU 1214C DC/DC/DC",
                "role": "cpu",
                "label": "CPU 1214C (主控 I/O)",
            }
        ]
        slot = 2
        for item in raw_rack:
            if slot > 3:
                break
            model = str(item.get("model") or "").strip()
            if model == "CPU 1214C DC/DC/DC" or model not in _S7_VALID_MODELS:
                continue
            role = str(item.get("role") or "di")
            if role not in ("di", "dq", "di_dq", "ai", "aq", "ai_aq"):
                role = "ai" if "1231" in model else "aq" if "1232" in model else "di"
            clean_rack.append(
                {
                    "slot": slot,
                    "model": model,
                    "role": role,
                    "label": str(item.get("label") or model),
                }
            )
            slot += 1
        manifest["rack_modules"] = clean_rack

    # Ensure at least 2 faults
    faults = manifest.get("faults") or []
    clean_faults = []
    seen_f: set[str] = set()
    for f in faults[:6]:
        fid = re.sub(r"[^a-z0-9_]+", "_", str(f.get("id") or "").lower()).strip("_")
        if not fid or fid in seen_f:
            continue
        seen_f.add(fid)
        clean_faults.append(
            {
                "id": fid,
                "label": str(f.get("label") or fid),
                "description": str(f.get("description") or ""),
                "category": str(f.get("category") or "mechanical"),
            }
        )
    manifest["faults"] = clean_faults

    # Sanitize device_bindings
    clean_devs = []
    for d in (manifest.get("device_bindings") or [])[:8]:
        did = str(d.get("id") or "").strip()
        if not did:
            continue
        anchor = d.get("worldAnchor") or [2.0, 0.15, 1.0]
        if not isinstance(anchor, list) or len(anchor) != 3:
            anchor = [2.0, 0.15, 1.0]
        cat = str(d.get("category") or "actuator")
        if cat not in ("sensor", "actuator", "bin", "cabinet", "panel"):
            cat = "actuator"
        clean_devs.append(
            {
                "id": did,
                "label": str(d.get("label") or did),
                "category": cat,
                "worldAnchor": [float(anchor[0]), float(anchor[1]), float(anchor[2])],
                "highlightRadius": float(d.get("highlightRadius") or 0.32),
                "tags": [str(t) for t in (d.get("tags") or [])],
                "internals": [str(t) for t in (d.get("internals") or [])],
                "timers": [str(t) for t in (d.get("timers") or [])],
                "ledIds": [str(t) for t in (d.get("ledIds") or [])],
                "description": str(d.get("description") or ""),
            }
        )
    manifest["device_bindings"] = clean_devs
    manifest.setdefault("hud_metrics", [])
    manifest.setdefault("quick_actions", [])
    manifest.setdefault("state_labels", {"0": "IDLE (待機)", "90": "ALARM (警報)"})
    manifest.setdefault("alarm_texts", {"0": "正常", "1": "急停觸發 (E-Stop)"})
    if manifest.get("recommended_time_scale") is not None:
        manifest["recommended_time_scale"] = max(1.0, min(20.0, float(manifest["recommended_time_scale"])))
    if manifest.get("estimated_cycle_s") is not None:
        manifest["estimated_cycle_s"] = max(0.0, float(manifest["estimated_cycle_s"]))
    manifest["scale_mode"] = "plant" if str(manifest.get("scale_mode") or "").lower() == "plant" else "cell"
    return manifest


def _extract_st_block(text: str, parsed_json: dict[str, Any]) -> str:
    """Extract IEC 61131-3 ST program from any fenced block containing PROGRAM..END_PROGRAM."""
    for _lang, body in re.findall(r"```([^\n`]*)\r?\n(.*?)```", text, re.DOTALL):
        up = body.upper()
        if "PROGRAM" in up and "END_PROGRAM" in up:
            return body.strip()
    # Fallback: raw PROGRAM..END_PROGRAM outside fences
    m = re.search(r"((?:TYPE\s+.*?END_TYPE\s*)?PROGRAM\s+\w+.*?END_PROGRAM)", text, re.DOTALL | re.IGNORECASE)
    if m:
        return m.group(1).strip()
    return str(parsed_json.get("st_code") or "").strip()


def _check_st_anti_patterns(st_code: str) -> list[str]:
    """Static guard against classic PLC state-machine traps (e.g. shared TON across adjacent states or no-op stubs)."""
    from ..spec_studio.spec_service import check_st_non_stub

    errs: list[str] = []
    stub_err = check_st_non_stub(st_code)
    if stub_err:
        errs.append(stub_err)
    # Match FB calls like `tStep(IN := ..., PT := ...);`
    for m in re.finditer(r"(\w+)\s*\(\s*IN\s*:=\s*(.*?)\s*,\s*PT\s*:=", st_code, re.DOTALL | re.IGNORECASE):
        fb_name, in_expr = m.group(1), m.group(2)
        state_eqs = re.findall(r"\bstate\s*=\s*[\w#]+", in_expr, re.IGNORECASE)
        if len(state_eqs) >= 2 and re.search(r"\bOR\b", in_expr, re.IGNORECASE):
            # Allow global timeout watchdogs (e.g. tTimeout / tmrTimeout / watchdog), forbid step timers
            if not any(kw in fb_name.lower() for kw in ("timeout", "watchdog", "wd", "alarm", "err", "fault")):
                errs.append(
                    f"計時器 `{fb_name}` 的 IN 條件同時以 OR 綁定 {len(state_eqs)} 個狀態（{', '.join(state_eqs[:3])}），"
                    "相鄰狀態切換時 IN 不會歸零，導致 Q 持續為 TRUE 而直接跳過後續致動器動作！請改用實體極限感測器到位切換，或為每個延時步驟宣告獨立 TON。"
                )
    return errs


def _verify_stage1(
    st_code: str,
    wiring_dict: dict[str, Any],
    scene_id: str,
    control_spec: dict[str, Any] | None = None,
) -> tuple[WiringMap, list[str]]:
    """Verify ST with read-only PLC_ST_Auto checker & verify 100% wiring binding match."""
    errors: list[str] = []
    if not st_code.strip() or "PROGRAM" not in st_code.upper():
        return WiringMap(scene_id=scene_id, entries=[]), [
            "未擷取到有效的 IEC 61131-3 ST 程式碼（必須包含 PROGRAM ... END_PROGRAM）"
        ]
    adapter = DirectPLCAdapter()
    try:
        issues = adapter.check(st_code, profile="iec")
        st_errs = [i for i in issues if i.severity == "error"]
        if st_errs:
            for e in st_errs[:10]:
                errors.append(f"ST 語法/型別錯誤 (Line {e.line}): {e.msg}")
            return WiringMap(scene_id=scene_id, entries=[]), errors

        meta = adapter.load(st_code, scan_ms=10)
    except PLCAdapterError as exc:
        errors.append(f"VirtualPLC 載入失敗: {exc}")
        return WiringMap(scene_id=scene_id, entries=[]), errors
    finally:
        adapter.close()

    try:
        wdict = dict(wiring_dict)
        wdict["scene_id"] = scene_id
        wmap = WiringMap.model_validate(wdict)
    except Exception as exc:
        errors.append(f"wiring_map.json 格式錯誤: {exc}")
        return WiringMap(scene_id=scene_id, entries=[]), errors

    if not wmap.entries:
        errors.append("wiring_map.entries 不可為空")
        return wmap, errors

    inspected = wmap.inspect_bindings(meta)
    for row in inspected:
        if row["bound_status"] != "ok":
            errors.append(
                f"接線綁定異常: plc_tag={row['plc_tag']} ({row['direction']}) -> {row['bound_status']} (plc_section={row['plc_section']})"
            )

    # Check that every VAR_INPUT and VAR_OUTPUT in ST is wired
    wired_tags = {e.plc_tag.lower() for e in wmap.entries}
    for m in meta:
        if m.section in ("input", "output") and m.name.lower() not in wired_tags:
            errors.append(f"ST 變數 `{m.name}` ({m.section}) 尚未加入 wiring_map.entries")

    # Ensure OP-01 panel.start_pb is bound so SimulationRunner start_pulse can drive the cell
    plant_signals = {e.plant_signal for e in wmap.entries if e.direction == "plant_to_plc"}
    if "panel.start_pb" not in plant_signals:
        errors.append(
            "wiring_map.entries 必須將 ST 的啟動按鈕輸入（例如 I_StartPB / StartButton / start_pb）"
            "映射至 `plant_signal: \"panel.start_pb\"`，否則 OP-01 啟動按鈕無法啟動自動循環！"
        )

    # Cross-check NO/NC polarity against control_spec when provided
    if control_spec:
        spec_contacts: dict[str, str] = {}
        for u in control_spec.get("units") or []:
            for r in u.get("io") or []:
                nm = str(r.get("name") or "").strip().lower()
                ct = str(r.get("contact") or "").strip().upper()
                if nm and ct in ("NO", "NC") and str(r.get("type") or "BOOL").upper() == "BOOL":
                    spec_contacts[nm] = ct
        for e in wmap.entries:
            if e.direction != "plant_to_plc" or e.data_type != "BOOL":
                continue
            want_ct = spec_contacts.get(e.plc_tag.lower())
            if not want_ct:
                continue
            want_inv = want_ct == "NC"
            if e.contact != want_ct or bool(e.invert) != want_inv:
                errors.append(
                    f"接點極性與控制規格不符：`{e.plc_tag}` 在規格中為 `{want_ct}`，"
                    f"但 wiring_map 設為 contact=`{e.contact}`, invert=`{e.invert}`（NC 必須設 invert=true、NO 設 invert=false）。"
                )

    return wmap, errors


def _check_stage2_real_eng_mismatch(
    physics_code: str,
    wiring_map: WiringMap,
) -> list[str]:
    """Static Stage 2 guard: forbid calling `eng_to_raw()` for `REAL`/`LREAL` analog tags."""
    real_entries = [
        e
        for e in wiring_map.entries
        if e.direction == "plant_to_plc" and (e.data_type or "").upper() in ("REAL", "LREAL")
    ]
    if not real_entries or "eng_to_raw" not in physics_code:
        return []

    real_signals = {e.plant_signal: e for e in real_entries}
    real_addrs = {e.address.strip().upper(): e for e in real_entries if e.address}
    errors: list[str] = []

    # 1. Direct line / dict-entry association: `"sensor.xxx": self.eng_to_raw(...)`
    for sig, entry in real_signals.items():
        if re.search(
            rf"""["']{re.escape(sig)}["']\s*:\s*[^\n#]*\beng_to_raw\s*\(""",
            physics_code,
        ):
            errors.append(
                f"Stage 2 REAL 工程量防線攔截：`{entry.plc_tag}`（{sig}）在 wiring_map 型別為 `{entry.data_type}`，"
                "ST 程式直接以工程物理量（如 °C / bar / A）比較，嚴禁呼叫 `self.eng_to_raw()` 回傳 0..27648 整數，請直接回傳 float 工程值！"
            )

    # 2. Channel address match: `self.eng_to_raw("%IW112", ...)` where %IW112 belongs to a REAL tag
    for m in re.finditer(r"""\beng_to_raw\s*\(\s*["']([^"']+)["']""", physics_code):
        arg = m.group(1).strip().upper()
        if arg in real_addrs:
            entry = real_addrs[arg]
            msg = (
                f"Stage 2 REAL 工程量防線攔截：通道 `{arg}` 對應 `{entry.plc_tag}`（{entry.data_type}），"
                "不可對 REAL 點位呼叫 `self.eng_to_raw()`，請直接回傳工程物理量 float！"
            )
            if msg not in errors:
                errors.append(msg)
    return errors


def _verify_stage2(
    staging_dir: Path,
    physics_code: str,
    control_spec: dict[str, Any] | None = None,
    st_code: str = "",
) -> tuple[dict[str, Any], list[str]]:
    """Compile physics.py, run 600-frame closed-loop SimulationRunner (with reversible
    Spec-to-3D time scaling for long-cycle processes), and collect custom telemetry samples.
    """
    from ..spec_studio.spec_service import compute_spec_time_scale

    ts_plan = compute_spec_time_scale(control_spec, st_code)
    scale_int = max(1, min(20, int(round(float(ts_plan.get("time_scale") or 1.0)))))
    errors: list[str] = []
    # 1. Basic safety & syntax check
    try:
        compile(physics_code, str(staging_dir / "physics.py"), "exec")
    except SyntaxError as exc:
        return {}, [f"physics.py 語法錯誤 (Line {exc.lineno}): {exc.msg}"]

    (staging_dir / "physics.py").write_text(physics_code, encoding="utf-8")

    try:
        scene = load_custom_scene_from_dir(staging_dir)
    except Exception as exc:
        return {}, [f"動態載入 physics.py 失敗: {exc}"]

    # Static guard against calling eng_to_raw() for REAL/LREAL engineering-unit signals
    try:
        wmap_check = scene.default_wiring_map()
        real_guard_errs = _check_stage2_real_eng_mismatch(physics_code, wmap_check)
        if real_guard_errs:
            return {}, real_guard_errs
    except Exception:
        pass

    runner: SimulationRunner | None = None
    samples: dict[str, Any] = {}
    try:
        runner = SimulationRunner(scene=scene)
        st0 = runner.get_state()
        init_label = st0.plc.state_label
        samples["t0_custom"] = st0.world.custom

        # Run 5 idle ticks first so any ST start-arming / R_TRIG initialization settles cleanly
        for _ in range(5):
            st_idle = runner.tick(1)
            if st_idle.plc.alarm_code != 0:
                errors.append(
                    f"待機初始化階段即觸發警報: ALM-{st_idle.plc.alarm_code:02d} {st_idle.plc.alarm_text}"
                )
                break

        # Pulse START and simulate 600 frames x `scale_int` ticks (reversible virtual time coordinator)
        pulse_s = max(0.22, scale_int * 0.02 + 0.08)
        runner.operator_action("start_pulse", {"duration_s": pulse_s})
        seen_states: set[str] = {init_label}
        seen_outputs_true: set[str] = set()
        actuator_active_ticks: dict[str, int] = {}
        # Collect motion/process BOOL actuator tags (exclude heater/cooler/aux/status that may idle)
        motion_actuators: list[str] = []
        for entry in runner.wiring_map.entries:
            if (
                entry.direction == "plc_to_plant"
                and entry.data_type == "BOOL"
                and entry.plant_signal.startswith("actuator.")
            ):
                sig_low = f"{entry.plant_signal} {entry.plc_tag}".lower()
                if not any(
                    kw in sig_low
                    for kw in (
                        "heater", "heat", "cool", "fan", "lamp", "light", "alarm", "buzzer",
                        "clear", "reset", "slot", "occupied", "status", "ind", "led",
                        "ready", "full", "empty", "done", "complete", "hmi",
                        "running", "enable", "servoen", "servo_en", "power", "brake",
                        "outfeed", "retrieve", "unload_conv", "discharge_conv", "manual", "jog",
                        "relief", "safety", "trip", "dump", "vent", "purge", "drain",
                        "emergency", "bypass", "override",
                    )
                ):
                    motion_actuators.append(entry.plc_tag)
                    actuator_active_ticks[entry.plc_tag] = 0

        def _extract_discrete_progress(custom: dict[str, Any]) -> tuple[bool, int]:
            has_counter = False
            best = 0
            for key, val in custom.items():
                klow = key.lower()
                if isinstance(val, (int, float)) and not isinstance(val, bool):
                    if any(
                        tok in klow
                        for tok in (
                            "completed_count", "cycle_count", "stored_count",
                            "slots_filled", "rack_occupied_count", "parts_done",
                            "produced_count", "packed_count", "physical_place_count",
                            "drilled_count", "loaded_count", "index_count",
                        )
                    ):
                        has_counter = True
                        best = max(best, int(val))
                elif isinstance(val, list) and val:
                    if any(tok in klow for tok in ("slots", "slot_occupied", "rack_slots", "stations")):
                        if all(isinstance(x, bool) for x in val):
                            has_counter = True
                            best = max(best, sum(1 for x in val if x))
                        elif any(isinstance(x, dict) for x in val):
                            has_counter = True
                            occ = sum(1 for x in val if isinstance(x, dict) and (x.get("present", True) or x.get("drilled")))
                            drilled = sum(1 for x in val if isinstance(x, dict) and x.get("drilled"))
                            best = max(best, occ + drilled)
            return has_counter, best

        def _extract_carrying(custom: dict[str, Any]) -> bool | None:
            for key in ("carrying_box", "fork_loaded", "part_held", "holding_part", "gripper_has_part"):
                if key in custom and isinstance(custom[key], bool):
                    return custom[key]
            return None

        has_discrete_counter, start_progress = _extract_discrete_progress(st0.world.custom)
        max_progress = start_progress
        prev_state = init_label
        state_visit_counts: dict[str, int] = {}
        recent_carrying: list[bool] = []
        empty_place_entries = 0
        sample_inputs_t10: dict[str, Any] = {}
        sample_outputs_t10: dict[str, Any] = {}

        if not errors:
            for step_idx in range(1, 601):
                st = runner.tick(scale_int)
                if step_idx == 10:
                    sample_inputs_t10 = dict(st.plc.inputs)
                    sample_outputs_t10 = dict(st.plc.outputs)
                cur_state = st.plc.state_label
                seen_states.add(cur_state)
                custom_now = st.world.custom
                hc_now, prog_now = _extract_discrete_progress(custom_now)
                has_discrete_counter = has_discrete_counter or hc_now
                if prog_now > max_progress:
                    max_progress = prog_now

                carry_now = _extract_carrying(custom_now)
                if carry_now is not None:
                    recent_carrying.append(carry_now)
                    if len(recent_carrying) > 6:
                        recent_carrying.pop(0)

                if cur_state != prev_state:
                    state_visit_counts[cur_state] = state_visit_counts.get(cur_state, 0) + 1
                    st_low = cur_state.lower()
                    if (
                        carry_now is not None
                        and any(kw in st_low for kw in ("place_ext", "fork_out_st", "store", "deposit"))
                        and not any(recent_carrying)
                    ):
                        empty_place_entries += 1
                    prev_state = cur_state

                for k, v in st.plc.outputs.items():
                    if v:
                        seen_outputs_true.add(k)
                        if k in actuator_active_ticks:
                            actuator_active_ticks[k] += 1
                if step_idx in (60, 200, 400, 600):
                    samples[f"t{step_idx}_custom"] = custom_now
                    samples[f"t{step_idx}_state"] = cur_state
                # Runtime REAL engineering-unit sanity check (catch accidental 0..27648 raw output on REAL tags)
                if step_idx == 10 or step_idx == 200:
                    for tag_name, tel in (st.plc.analog_telemetry or {}).items():
                        if tel.get("data_type") in ("REAL", "LREAL") and tel.get("eng_max") is not None:
                            raw_eng_val = st.plc.inputs.get(tag_name)
                            if isinstance(raw_eng_val, (int, float)) and not isinstance(raw_eng_val, bool):
                                span_cap = max(abs(float(tel.get("eng_min") or 0.0)), abs(float(tel["eng_max"])), 1.0)
                                if abs(float(raw_eng_val)) > max(1000.0, span_cap * 20.0):
                                    errors.append(
                                        f"Stage 2 REAL 工程量防線攔截：`{tag_name}` 為 `REAL` 工程量（預期約 {tel.get('eng_min')}..{tel.get('eng_max')} {tel.get('eng_unit', '')}），"
                                        f"但 physics.py 實際輸出 `{raw_eng_val}`（疑似誤用 eng_to_raw 回傳 0..27648 原始碼）。請直接回傳工程物理量 float！"
                                    )
                                    break
                    if errors:
                        break
                if st.sim.plc_error:
                    errors.append(f"PLC 執行期錯誤 (tick {step_idx}): {st.sim.plc_error}")
                    break
                if st.plc.alarm_code != 0:
                    errors.append(
                        f"正常啟動運行時不應觸發警報 (tick {step_idx}, t={step_idx*0.02:.2f}s): ALM-{st.plc.alarm_code:02d} {st.plc.alarm_text}, state={cur_state}"
                    )
                    break

        if not errors:
            if len(seen_states) < 2:
                false_bool_in = [k for k, v in sample_inputs_t10.items() if v is False]
                num_in = {k: v for k, v in sample_inputs_t10.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}
                true_out = [k for k, v in sample_outputs_t10.items() if v is True]
                errors.append(
                    f"按下 START 後連續運行 600 ticks (12s) 狀態始終停留在 `{init_label}` 未進入自動循環，請檢查 I_StartPB / I_StopOk / I_EStopOk 或開機互鎖條件。"
                    f" (tick 10 時為 FALSE 的輸入={false_bool_in}, 數值輸入={num_in}, 為 TRUE 的輸出={true_out})"
                )
            else:
                dead_acts = [tag for tag, cnt in actuator_active_ticks.items() if cnt < 4]
                total_acts = len(actuator_active_ticks)
                active_acts = total_acts - len(dead_acts)
                # If >=80% of >=5 motion actuators fired across >=4 states, only fail on core primary motion verbs
                if dead_acts and total_acts >= 5 and len(seen_states) >= 4 and (active_acts / total_acts) >= 0.80:
                    core_verbs = (
                        "eject", "press", "clamp", "drill", "rotate", "index", "fork",
                        "lift", "grip", "pump", "valve", "mixer", "push", "extend",
                        "retract", "stamp", "weld", "pick", "place",
                    )
                    dead_acts = [t for t in dead_acts if any(v in t.lower() for v in core_verbs)]
                if dead_acts:
                    virt_s = round(600 * scale_int * 0.02, 1)
                    errors.append(
                        f"閉環致動器動作稽核失敗：在 {virt_s:g} 秒 (600×{scale_int}x={600*scale_int} ticks) 完整運行中，以下致動器幾乎未實際動作 (<{4*scale_int*20}ms)：{', '.join(dead_acts)}。"
                        f"各致動器動作 frames={actuator_active_ticks}。"
                        "常見原因：多個連續狀態共用同一個 TON 計時器（導致 Q 持續 TRUE 跳過後續狀態），或物理條件未滿足。請確認每個動作確實執行完整行程並由極限開關切換下一步！"
                    )

                # Physical material-flow audit: catch zero-output or empty-cycling bugs
                non_idle_visits = [
                    cnt for label, cnt in state_visit_counts.items()
                    if label != init_label and "idle" not in label.lower()
                ]
                max_loops = max(non_idle_visits) if non_idle_visits else 0
                progress_delta = max_progress - start_progress
                if has_discrete_counter and len(seen_states) >= 4 and max_loops >= 2 and progress_delta <= 0:
                    errors.append(
                        "實體物料流稽核失敗：狀態機在 12 秒內已完成多輪自動循環，但 completed_count / 儲位佔用數始終未增加（0 產出）。"
                        "請檢查物理取放料交接條件與計數遞增邏輯，確保工件實際完成移載而非空車空跑！"
                    )
                elif empty_place_entries >= 1 and progress_delta < max(2, max_loops):
                    errors.append(
                        f"實體物料流稽核失敗：偵測到空載放料/空車空跑（進入放料/入庫狀態時 carrying_box/fork_loaded 為 False 共 {empty_place_entries} 次，實際產出僅 +{progress_delta}）。"
                        "常見原因：感測器到位門檻（如 >=0.95）與物理取料門檻（如 >=0.99）不一致，導致第 2 輪起無法夾取料箱！"
                    )
            # Verify JSON serializability of world.custom
            json.dumps(runner.get_state().model_dump())

            # Quick reset & fault toggle smoke check
            for f in st0.faults[:2]:
                runner.set_fault(f.id, True)
                runner.tick(5)
                runner.set_fault(f.id, False)
            runner.reset(warm=False)

        samples["seen_states"] = sorted(seen_states)
        samples["seen_outputs_true"] = sorted(seen_outputs_true)
        samples["time_scale"] = scale_int
        samples["estimated_cycle_s"] = ts_plan["estimated_cycle_s"]
        samples["virtual_duration_s"] = round(600 * scale_int * 0.02, 1)
    except Exception as exc:
        errors.append(f"閉環物理模擬執行失敗: {type(exc).__name__}: {exc}")
    finally:
        if runner is not None:
            runner.close()

    return samples, errors


def _verify_stage3_js(staging_dir: Path, js_code: str) -> list[str]:
    """Validate cell_3d_plugin.js contract & exact JS syntax using Node.js."""
    errors: list[str] = []
    if "function buildCustomCell" not in js_code:
        errors.append("cell_3d_plugin.js 必須定義 `function buildCustomCell(THREE, ctx)`")
    if re.search(r"^\s*import\s+", js_code, re.MULTILINE):
        errors.append("cell_3d_plugin.js 禁止使用 ES `import` 語句，THREE 與 ctx 由宿主直接注入")
    if re.search(r"\bfetch\s*\(", js_code):
        errors.append("cell_3d_plugin.js 禁止呼叫 fetch() 或載入外部資源")
    if errors:
        return errors

    js_path = staging_dir / "cell_3d_plugin.js"
    js_path.write_text(js_code, encoding="utf-8")

    # Verify syntax via local Node.js runtime (if available)
    node_exe = shutil.which("node")
    if node_exe:
        check_script = (
            "const fs = require('fs');"
            "const code = fs.readFileSync(process.argv[1], 'utf8');"
            "new Function('THREE', 'ctx', code + '\\nif (typeof buildCustomCell !== \"function\") throw new Error(\"buildCustomCell missing\");');"
        )
        proc = subprocess.run(
            [node_exe, "-e", check_script, str(js_path)],
            capture_output=True,
            text=True,
            timeout=15,
        )
        if proc.returncode != 0:
            err_msg = (proc.stderr or proc.stdout or "Unknown JS syntax error").strip()
            errors.append(f"Node.js 語法驗證失敗:\n{err_msg[:700]}")
    return errors


_STAGE1A_ST_SYSTEM = """你是資深工業自動化 PLC 系統架構師，專精 Siemens S7-1200 與 IEC 61131-3 Structured Text (ST)。
請根據使用者需求，只輸出一個 ```iecst ... ``` 程式碼區塊（不要輸出 JSON，不要額外說明），撰寫可直接通過 PLC_ST_Auto 檢查器並閉環自動循環運行的 ST 程式。

嚴格規範：
1. 標準電控盤 4 個輸入必含於 VAR_INPUT：
   - `I_StartPB : BOOL;`（啟動 NO）
   - `I_StopOk : BOOL;`（停止 NC：未按=TRUE）
   - `I_ResetPB : BOOL;`（復歸 NO）
   - `I_EStopOk : BOOL;`（急停 NC：正常=TRUE）
2. 標準三色燈塔 4 個輸出必含於 VAR_OUTPUT：
   - `Q_TowerGreen : BOOL;`、`Q_TowerYellow : BOOL;`、`Q_TowerRed : BOOL;`、`Q_Buzzer : BOOL;`
3. 類別與語法（PLC_ST_Auto 方言）：
   - ENUM 定義：`TYPE E_CellState : ( IDLE := 0, STEP1 := 10, STEP2 := 20, ..., ALARM := 90 ); END_TYPE`
   - 枚舉存取一律用 `E_CellState#IDLE`！
   - VAR 必須包含：`state : E_CellState;`、`AlarmCode : INT;`、`C_CycleCount : DINT;`、`alarmActive : BOOL;`、`blink : BOOL;`
   - 只用 `TON` 與 `R_TRIG` / `F_TRIG`，所有變數先宣告後使用。
   - 類比輸入/輸出：若無 %IW/%QW 位址可用 REAL；若機架或規格綁定 16-bit `%IW`/`%QW` 位址，INT 可直接綁定 `AT %IW..`，若變數型別為 `REAL`（32-bit）則必須宣告於 `VAR_INPUT`/`VAR_OUTPUT` 並**省略 `AT %IW`/`AT %QW`**（避免 32-bit REAL 與 16-bit Word 位址衝突）。
   - 若無綁定長週期控制規格，按下 `I_StartPB` 後請在 2.5~5.0 秒內完成一次循環；若已綁定長週期控制規格，請嚴格保留規格內指定的常數秒數（Stage 2 將自動套用時間縮放協調器）。
4. **嚴格機構閉環與計時器鐵律（違反將導致動作跳過而失敗）**：
   - **絕對禁止**讓多個相鄰狀態以 `OR` 共用同一個 `TON` 計時器（否則前一步 `Q=TRUE` 後 `IN` 沒歸零，下一步會在 10ms 內被直接跳過！）。每個需要計時的步驟必須宣告獨立 `TON` 實例。
   - 每個氣缸/液壓缸/馬達行程步驟，**必須依據真實實體極限感測器到位（例如 `I_FeedEnd`、`I_FeedHome`、`I_PressDownLS`、`I_PressUpLS`、`I_EjectEnd`）切換下一步**，不可用盲目開迴路計時器取代到位回饋！
   - 禁止設計需要 10ms 單掃描脈衝（如僅維持 1 scan 的 `cyclePulse`）給外部物理引擎做交接；物理與 PLC 應以持續狀態與累計計數器同步。
"""

_STAGE1B_MANIFEST_SYSTEM = """你是 Siemens S7-1200 控制櫃與數位孿生架構師。
請根據使用者需求與「已通過靜態驗證的 ST 程式碼與 I/O 變數清單」，只輸出一個合法的 ```json ... ``` 物件（不要放 st_code！），包含 `scene_id`、`manifest`、`wiring_map`。

JSON 結構：
{
  "scene_id": "snake_case_english_slug",
  "manifest": {
    "scene_name": "CELL-AI · 中文產線名稱",
    "description": "一句話描述工作站與工藝",
    "rack_modules": [
      {"slot": 1, "model": "CPU 1214C DC/DC/DC", "role": "cpu", "label": "CPU 1214C (主控 I/O)"},
      {"slot": 2, "model": "SM 1221 DI8 或 SM 1222 DQ8 或 SM 1231 AI4 或 SM 1232 AQ2", "role": "di|dq|ai|aq", "label": "模組中文用途"}
    ],
    "faults": [
      {"id": "fault_snake_id", "label": "故障中文名稱", "description": "現象與警報碼", "category": "mechanical|electrical|sensor|material"}
    ],
    "state_labels": {"0": "IDLE (待機)", "10": "...", "90": "ALARM (異常警報)"},
    "alarm_texts": {"0": "正常", "1": "急停觸發 (E-Stop)", "2": "..."},
    "hud_metrics": [
      {"label": "KPI標題", "key": "custom或plc變數名", "source": "custom|plc", "unit": "單位", "sub": "副標"}
    ],
    "quick_actions": [
      {"action": "feed_part", "label": "+ 補充進料", "style": "metal"},
      {"action": "clear_output", "label": "清空成品", "style": "plastic"}
    ],
    "device_bindings": [
      {
        "id": "unique_device_id",
        "label": "3D設備中文名稱",
        "category": "actuator|sensor|bin",
        "worldAnchor": [2.0, 0.15, 1.0],
        "highlightRadius": 0.34,
        "tags": ["Q_xxx", "I_xxx"],
        "internals": ["state"],
        "timers": [],
        "ledIds": ["DQ.0", "DI.5"],
        "description": "設備功能"
      }
    ]
  },
  "wiring_map": {
    "scene_id": "same_slug",
    "version": "1.0.0",
    "entries": [
      {
        "plc_tag": "I_StartPB",
        "plant_signal": "panel.start_pb",
        "direction": "plant_to_plc",
        "data_type": "BOOL",
        "address": "%IX0.0",
        "contact": "NO",
        "invert": false,
        "description": "啟動按鈕"
      }
    ]
  }
}

嚴格規定：
1. `wiring_map.entries` 必須 100% 涵蓋所列出的每一個 `VAR_INPUT` (`direction: "plant_to_plc"`) 與 `VAR_OUTPUT` (`direction: "plc_to_plant"`)，不可多也不可少！
2. 標準映射不可改名（若 ST 使用 StartButton / EStop / StopPB / ResetPB 等名稱，亦必須對應至此標準 plant_signal）：
   - 啟動按鈕 (`I_StartPB` / `StartButton` / `start_pb`) -> `panel.start_pb` (NO, invert=false)
   - 停止按鈕 (`I_StopOk` / `StopPB` / `stop_ok`) -> `panel.stop_pb_pressed` (NC, invert=true)
   - 復歸按鈕 (`I_ResetPB` / `ResetPB` / `reset_pb`) -> `panel.reset_pb` (NO, invert=false)
   - 急停迴路 (`I_EStopOk` / `EStop` / `EStopOk` / `estop_ok`) -> `panel.estop_latched` (NC, invert=true)
   - 三色燈塔 (`Q_TowerGreen` / `GreenLamp` 等) -> `tower.green`, `Q_TowerYellow` -> `tower.yellow`, `Q_TowerRed` -> `tower.red`, `Q_Buzzer` -> `tower.buzzer`
3. 過載類 NC 輸入請對應到 `fault.<fault_id>` (contact="NC", invert=true)，並確保 `<fault_id>` 存在於 `manifest.faults`！
4. 其他感測器請用 `sensor.<name>`，致動器請用 `actuator.<name>`；REAL 型別請用 `data_type: "REAL"`, `contact: "ANALOG"`, `address: "%IW64"` / `"%QW80"`。
5. `rack_modules.model` 僅可選自：`CPU 1214C DC/DC/DC`, `SM 1221 DI8`, `SM 1221 DI16`, `SM 1222 DQ8`, `SM 1222 DQ16`, `SM 1223 DI8/DQ8`, `SM 1231 AI4`, `SM 1232 AQ2`, `SM 1234 AI4/AQ2`（最多 3 顆含 CPU）。
"""

_STAGE2_SYSTEM = """你是資深工業物理模擬工程師（Python）。
請根據提供的 `manifest.json`、`wiring_map.json` 與 `program.st`，撰寫一個乾淨、穩定、純 Python 標準函式庫的 `physics.py`。

你必須只輸出一個 ```python ... ``` 程式碼區塊，繼承 `DynamicCustomScene`：

```python
from __future__ import annotations
import math
from typing import Any
from virtual_factory.engine.dynamic_scene import DynamicCustomScene

class CustomPhysicsScene(DynamicCustomScene):
    def reset_plant(self) -> None:
        # 初始化所有機構位置、工件狀態、計數器（確保初始感測器狀態能讓按下 START 後立即順暢進入自動循環！）
        ...

    def apply_plant_commands(self, plant_cmds: dict[str, Any]) -> None:
        # 從 plant_cmds 讀取 wiring_map 中 direction=="plc_to_plant" 的所有 plant_signal (tower.* 已由基類處理)
        ...

    def step_plant(self, dt_s: float) -> None:
        # 推進 dt_s (約 0.02s) 的物理運動：馬達旋轉、氣缸行程、加熱溫度、工件傳遞等
        # 注意 self.estop_latched 或 self.is_fault("xxx") 時正確停止或模擬故障！
        # 當完成一次循環時可遞增 self._completed_count += 1
        ...

    def read_plant_sensors(self) -> dict[str, Any]:
        # 回傳 wiring_map 中 direction=="plant_to_plc" 的所有感測器 plant_signal (panel.* 與 fault.* 已由基類自動填入)
        ...

    def export_custom_state(self) -> dict[str, Any]:
        # 回傳給 Three.js 3D 外掛與 HUD 顯示的所有數值與布林狀態（僅包含 float / int / bool / str / list，必須可 JSON 序列化）
        # 務必涵蓋 manifest.hud_metrics 中 source=="custom" 的所有 key！
        ...

    def handle_custom_action(self, action: str, payload: dict[str, Any]) -> None:
        # 處理 manifest.quick_actions 中定義的動作（例如補料、清空成品）
        ...
```

嚴格注意事項：
1. 只能匯入 Python 標準庫（如 `math`, `typing`）與 `DynamicCustomScene`。
2. 不可覆寫 `reset`, `step`, `read_plant_signals`, `apply_actuators`, `build_world_state`（這些由基類自動處理）。
3. 按下 `I_StartPB` 後，在 8 秒 (400 ticks) 內必須平順推進狀態機並可連續完成多輪循環，不能觸發任何超時或異常警報！
4. **重要時序規範**：物理引擎每 20ms 推進一次（每 tick 跑 2 個 10ms PLC scan），**切勿**將物理循環重置/批次交接綁定在僅維持 1 個 scan (10ms) 的單掃描脈衝輸出上（可能被 20ms 採樣漏接），請直接依據實體機構歸位與工件狀態（或累計計數器遞增）完成交接！
5. 所有類比/位置數值請用 `round(..., 2)` 並限定在合理物理範圍內。
6. **感測器與物理交接門檻一致原則**：當感測器觸發到位停止（例如 `conv_box_pos >= 0.95`）時，物理取料/放料判定門檻必須 **<= 該感測器門檻**（嚴禁出現感測器 `0.95` 停車、但取料判定要求 `>= 0.99` 導致第 2 輪起永遠空車空跑的錯誤！），且每完成一次實體工件搬運或加工必須正確更新儲位/工件狀態並遞增 `self._completed_count`。
7. **NC 安全與到位條件初始化**：所有 `contact="NC"` 的輸入（如急停 `I_EStopOk`、停止 `I_StopOk`、門鎖連鎖 `I_DoorLockClosedOk`、極限開關 `I_OvertravelOk`）於正常待機 `reset_plant()` 必須讀回安全常態值（使 PLC 端收到 `TRUE`）；且若控制程式含樓層/工站自動巡迴模式，請確保僅按下 `I_StartPB` 即可自動依序推進，無須額外人工呼叫按鈕。
8. **機構行程速度合理性**：門機開關、升降平台、氣缸伸縮等動作行程應設計為 `0.6s ~ 1.5s`（約 `30 ~ 75` ticks），切勿在 `1~2 ticks` 內瞬間到位，確保各致動器輸出訊號可完整執行並通過閉環稽核。
"""


def _build_stage3_system(skill_text: str) -> str:
    return f"""你是頂尖的工業數位孿生 Three.js WebGL 視覺工程師（Factory I/O / Festo Studio 等級）。
請嚴格遵守以下 Skill 規範，為這條全新的無樣板產線撰寫一個獨立熱載入的 `cell_3d_plugin.js`：

================ SKILL SPECIFICATION ================
{skill_text}
=====================================================

額外強制規則：
1. 你必須只輸出一個 ```javascript ... ``` 程式碼區塊，內容定義 `function buildCustomCell(THREE, ctx)` 並 `return {{ root, update, dispose }};`。
2. 嚴禁任何 `import`、`export`、`require`、`fetch`、外部圖片或 `.glb`。
3. 整個工作站必須擺放在安全區域：`tx ∈ [-1.25, +1.55]`、`tz ∈ [-0.30, +0.58]`、`ty >= 0.0`（絕對不可與後方 Rittal 控制櫃 `tx ∈ [-1.75, -0.78], tz ∈ [-1.35, -0.70]` 或左側三色燈塔 `tx ∈ [-2.50, -2.05], tz ∈ [-0.95, -0.50]` 重疊！）。
4. 每個機座、支架、工作台都必須有清楚的底板與調整腳座平貼於地板 `ty = 0.0`，並且所有主要網格設定 `castShadow = true; receiveShadow = true;`。
5. 必須為 `manifest.device_bindings` 中的每一個 `id` 呼叫 `ctx.registerPickable(groupOrMesh, deviceId)`，讓使用者點擊 3D 設備或底部 PLC 點位時能雙向高亮！
6. 在 `update(state, dt, elapsed)` 中讀取 `state.world.custom`（使用防呆預設值 `Number(c.xxx ?? 0)`），讓所有軸向移動、旋轉、夾爪、指示燈、工件狀態、故障紅光警示都能流暢以 60 FPS 即時連動！
7. 建議用 procedural `CanvasTexture` 製作 1~2 塊高質感的工業銘牌（如機台編號與工站名稱），加上鍍鉻導桿、藍色氣管 (`TubeGeometry`)、安全黃護欄或發光狀態燈，讓整體看起來像真實工業設備。
8. **精煉完整原則**：善用小型 helper 函式與 `for` 迴圈建立對稱立柱、腳座、指示燈，總長度控制在約 **240～360 行**，務必完整收尾 `return {{ root, update, dispose }}; }}`，不可因冗長重複代碼導致截斷。
"""


def generate_custom_production_line(
    *,
    requirement: str,
    provider: str = "anthropic",
    model: str | None = None,
    user_st_code: str | None = None,
    rack_config: dict[str, Any] | None = None,
    control_spec: dict[str, Any] | None = None,
    tags_csv: str | None = None,
    api_key: str | None = None,
    base_url: str | None = None,
    on_progress: Callable[[str, int, str], None] | None = None,
) -> GenerationResult:
    """Run the complete 4-stage AI build + verification + self-repair pipeline."""
    t_start = time.perf_counter()
    logs: list[str] = []

    def emit(stage: str, pct: int, msg: str) -> None:
        logs.append(f"[{pct:3d}%] {msg}")
        if on_progress:
            on_progress(stage, pct, msg)

    req_clean = (requirement or "").strip()
    if not req_clean and not (user_st_code and user_st_code.strip()):
        raise ValueError("請輸入產線需求描述或貼上 ST 程式碼")

    # =====================================================================
    # STAGE 1A: IEC 61131-3 ST Program Generation & PLC_ST_Auto Static Check
    # =====================================================================
    has_user_st = bool(user_st_code and user_st_code.strip())
    spec_prompt_block = ""
    if control_spec:
        from ..spec_studio.spec_service import (
            _enrich_rack_analog_scales,
            recommend_rack_from_spec,
            spec_to_prompt_block,
        )

        spec_prompt_block = spec_to_prompt_block(control_spec)
        if not rack_config:
            rec = recommend_rack_from_spec(control_spec)
            rack_config = {k: v for k, v in rec.items() if k in ("catalog", "name", "note", "cpu", "sb", "slots")}
        else:
            rack_config = _enrich_rack_analog_scales(dict(rack_config), control_spec)
        emit(
            "stage1a",
            6,
            f"已綁定控制規格：{control_spec.get('project', 'Control Spec')}（將執行極性 / 常數 / hardwired 一致性驗證）",
        )
    parsed_rack: ParsedRackInfo | None = None
    if rack_config:
        parsed_rack = parse_plc_st_auto_rack(rack_config)
        emit(
            "stage1a",
            8,
            f"已唯讀載入 PLC_ST_Auto 機架：{parsed_rack.name}（{', '.join(m.model for m in parsed_rack.rack_modules)}）",
        )

    actual_model = model or ""
    st_code = ""
    st_meta_summary: list[dict[str, str]] = []
    stage1_repairs = 0

    if has_user_st:
        st_code = user_st_code.strip()  # type: ignore[union-attr]
        emit("stage1a", 12, "以 PLC_ST_Auto 靜態檢查器 + 機架交叉比對驗證匯入的 ST 程式...")
        import_errs: list[str] = []
        if rack_config:
            ck_issues = crosscheck_st_with_rack(st_code, rack_config)
            ck_errs = [i for i in ck_issues if i["severity"] == "error"]
            if ck_errs:
                import_errs.extend(f"L{e['line']}: {e['msg']}" for e in ck_errs[:6])
        import_errs.extend(_check_st_anti_patterns(st_code))
        adp = DirectPLCAdapter()
        try:
            issues = adp.check(st_code, profile="iec")
            errs = [i for i in issues if i.severity == "error"]
            if errs:
                import_errs.extend(f"L{e.line}: {e.msg}" for e in errs[:6])
            if not import_errs:
                meta = adp.load(st_code, scan_ms=10)
                st_meta_summary = [{"name": m.name, "section": m.section, "type": m.type} for m in meta if m.section in ("input", "output")]
        finally:
            adp.close()

        if import_errs:
            if not req_clean:
                raise LLMError("匯入的 ST 檢查未通過：" + "; ".join(import_errs[:4]))
            # Auto-repair imported draft ST when requirement/spec context is available
            stage1_repairs += 1
            emit("stage1a", 15, f"匯入 ST 發現 {len(import_errs)} 個靜態問題，啟動 AI 自動修復...")
            has_user_st = False
            st_errors = import_errs

    if not has_user_st:
        if not st_meta_summary:
            emit("stage1a", 10, f"呼叫 {provider} ({model or '最新預設模型'}) 撰寫 IEC 61131-3 ST 控制程式...")
        st_errors_local = locals().get("st_errors", [])
        st_errors = list(st_errors_local)
        asked_feedback = False
        best_fallback: tuple[str, list[dict[str, str]]] | None = None
        for attempt in range(3):
            prompt = f"請為以下全新工業產線撰寫完整可閉環運行的 IEC 61131-3 ST 程式：\n{req_clean}"
            if spec_prompt_block:
                from ..spec_studio.spec_service import compute_spec_time_scale

                pre_ts = compute_spec_time_scale(control_spec)
                timing_rule = (
                    f"時間常數請嚴格保留 CONTROL SPECIFICATION 的原始簽核秒數（Stage 2 將自動套用 {int(pre_ts['time_scale'])}x 時間縮放協調器，切勿自行改小規格常數）"
                    if pre_ts["time_scale"] > 1.0
                    else "確保按下啟動按鈕後能在 3~6 秒內完成完整循環（避免過長秒數延時導致 12s 測試逾時）"
                )
                prompt += (
                    f"\n\n{spec_prompt_block}\n\n"
                    "重要整合要求：請保留上述 CONTROL SPECIFICATION 的所有 I/O 點位名稱、型別、極性與常數（若 REAL 點位對應 16-bit %IW/%QW 請省略 AT %IW/%QW 避免位寬錯誤），"
                    "同時於 PROGRAM 內宣告 `state : E_CellState;`、`AlarmCode : INT;`、`C_CycleCount : DINT;` "
                    f"以及 `Q_TowerGreen / Q_TowerYellow / Q_TowerRed / Q_Buzzer` 輸出，並{timing_rule}。"
                )
            if st_errors:
                if attempt > 0:
                    stage1_repairs += 1
                emit("stage1a", 14 + attempt * 3, f"ST 靜態檢查自動修復 (第 {attempt + 1} 次)：{st_errors[0][:100]}")
                prompt += (
                    "\n\n前一次 ST 程式在 PLC_ST_Auto 檢查器中發現以下問題：\n"
                    + "\n".join(f"- {e}" for e in st_errors)
                    + (f"\n\n前次 ST 程式：\n```iecst\n{st_code}\n```" if st_code else "")
                    + "\n請修正後重新輸出完整 ```iecst 區塊。"
                )
            resp_st = call_llm(
                provider=provider,
                model=actual_model or model,
                system_prompt=_STAGE1A_ST_SYSTEM,
                user_prompt=prompt,
                api_key=api_key,
                base_url=base_url,
                max_tokens=4096,
                temperature=0.2,
            )
            actual_model = resp_st.model
            st_code = _extract_st_block(resp_st.text, {})
            if not st_code or "PROGRAM" not in st_code.upper():
                st_errors = ["未輸出包含 PROGRAM ... END_PROGRAM 的 ST 程式碼"]
                continue
            adp = DirectPLCAdapter()
            try:
                issues = adp.check(st_code, profile="iec")
                errs = [
                    i
                    for i in issues
                    if i.severity == "error" or ("always FALSE" in str(i.msg) or "永遠為 FALSE" in str(i.msg))
                ]
                if errs:
                    st_errors = [f"Line {e.line}: {e.msg}" for e in errs[:8]]
                    continue
                anti_errs = _check_st_anti_patterns(st_code)
                if anti_errs:
                    st_errors = anti_errs
                    continue
                if control_spec:
                    from ..spec_studio.spec_service import check_st_against_spec

                    sp_chk = check_st_against_spec(control_spec, st_code, profile="iec")
                    sp_errs = [
                        f"Line {i['line']}: {i['msg']}"
                        for i in sp_chk.get("issues", [])
                        if i.get("severity") == "error" and i.get("source") == "spec"
                    ]
                    if sp_errs:
                        st_errors = sp_errs[:8]
                        continue
                meta = adp.load(st_code, scan_ms=10)
                meta_summary = [{"name": m.name, "section": m.section, "type": m.type} for m in meta if m.section in ("input", "output")]
                best_fallback = (st_code, meta_summary)
                fb_warns = [i for i in issues if getattr(i, "feedback", False)]
                if fb_warns and not asked_feedback and attempt < 2:
                    asked_feedback = True
                    st_errors = [f"Line {w.line}: [feedback warning] {w.msg}" for w in fb_warns[:8]]
                    continue
                st_meta_summary = meta_summary
                st_errors = []
                break
            except PLCAdapterError as exc:
                st_errors = [str(exc)]
            finally:
                adp.close()
        if st_errors and best_fallback is not None:
            st_code, st_meta_summary = best_fallback
            st_errors = []
        if st_errors:
            raise LLMError("階段 1A（ST 靜態檢查）未通過：\n" + "\n".join(st_errors[:5]))

    emit("stage1b", 24, f"ST 檢查 0 錯誤 ({len(st_meta_summary)} 個 I/O 點)，正在生成機架與接線表...")

    # =====================================================================
    # STAGE 1B: Manifest + S7-1200 Rack + WiringMap (exact match to ST meta)
    # =====================================================================
    manifest: dict[str, Any] = {}
    wiring_map: WiringMap | None = None
    scene_id = ""
    stage1b_errors: list[str] = []
    last_stage1b_raw = ""

    base_1b_prompt = (
        f"產線需求：\n{req_clean or (parsed_rack.name if parsed_rack else '依據 ST 程式建立對應工作站')}\n\n"
        f"已通過驗證的 ST 精確 I/O 變數清單（wiring_map 必須 100% 一對一涵蓋全部項目，data_type 請與變數型別一致，INT/REAL 類比點位用 contact='ANALOG'）：\n"
        f"{json.dumps(st_meta_summary, ensure_ascii=False, indent=2)}\n\n"
    )
    if parsed_rack is not None:
        base_1b_prompt += (
            f"已由 PLC_ST_Auto 鎖定的硬體機架與類比通道設定（請務必沿用完全相同的位址如 %I0.0 / %I8.0 / %IW64 / %IW80 / %QW64）：\n"
            f"模組：{[m.model_dump() for m in parsed_rack.rack_modules]}\n"
            f"類比通道：{json.dumps(list(parsed_rack.analog_by_addr.values()), ensure_ascii=False, indent=2)}\n\n"
        )
    if tags_csv and tags_csv.strip():
        base_1b_prompt += f"PLC_ST_Auto 點位表 CSV：\n{tags_csv.strip()}\n\n"
    base_1b_prompt += f"完整 ST 程式參考：\n```iecst\n{st_code}\n```\n"

    for attempt in range(3):
        prompt = base_1b_prompt
        if attempt > 0:
            stage1_repairs += 1
            emit("stage1b", 28 + attempt * 3, f"接線與機架自動修復 (第 {attempt} 次)：{stage1b_errors[0][:100]}")
            prompt += (
                "\n\n前一次 JSON 驗證發生錯誤，請修正並輸出完整 ```json 區塊：\n"
                + "\n".join(f"- {e}" for e in stage1b_errors)
                + f"\n\n前次輸出：\n{last_stage1b_raw[:5000]}"
            )
        resp_m = call_llm(
            provider=provider,
            model=actual_model or model,
            system_prompt=_STAGE1B_MANIFEST_SYSTEM,
            user_prompt=prompt,
            api_key=api_key,
            base_url=base_url,
            max_tokens=4096,
            temperature=0.15,
        )
        actual_model = resp_m.model
        last_stage1b_raw = resp_m.text
        try:
            parsed = _extract_json_block(resp_m.text)
            raw_slug = str(parsed.get("scene_id") or parsed.get("manifest", {}).get("scene_id") or "custom_cell")
            scene_id = _unique_scene_slug(raw_slug)
            manifest = _normalize_manifest(
                parsed.get("manifest") or {},
                scene_id,
                parsed_rack=parsed_rack,
                rack_config=rack_config,
            )
            wiring_raw = parsed.get("wiring_map") or {}
            wmap, stage1b_errors = _verify_stage1(st_code, wiring_raw, scene_id, control_spec=control_spec)
            if not stage1b_errors:
                wiring_map = wmap
                break
        except Exception as exc:
            stage1b_errors = [f"JSON 解析失敗: {exc}"]

    if wiring_map is None or stage1b_errors:
        raise LLMError("階段 1B（接線與機架驗證）在 3 次嘗試後仍未通過：\n" + "\n".join(stage1b_errors[:6]))

    manifest["created_by"] = f"{provider}:{actual_model}"
    emit(
        "stage1_done",
        35,
        f"ST 靜態檢查 0 錯誤、接線 100% 綁定 ({len(wiring_map.entries)} 點)，機架：{', '.join(m['model'] for m in manifest['rack_modules'])}",
    )

    # Create temporary staging directory for Stage 2 & Stage 3 verification
    staging_root = Path(tempfile.mkdtemp(prefix="vf_ai_stage_"))
    staging_dir = staging_root / scene_id
    staging_dir.mkdir(parents=True, exist_ok=True)
    try:
        (staging_dir / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        if rack_config:
            (staging_dir / "rack.json").write_text(
                json.dumps(rack_config, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        if control_spec:
            (staging_dir / "spec.json").write_text(
                json.dumps(control_spec, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        (staging_dir / "program.st").write_text(st_code, encoding="utf-8")
        (staging_dir / "wiring_map.json").write_text(
            json.dumps(wiring_map.model_dump(), ensure_ascii=False, indent=2), encoding="utf-8"
        )

        # =====================================================================
        # STAGE 2: Python Physics Generation + Closed-Loop Self-Test (Time-Scale Coordinated)
        # =====================================================================
        from ..spec_studio.spec_service import compute_spec_time_scale

        ts_plan = compute_spec_time_scale(control_spec, st_code)
        scale_int = max(1, min(20, int(round(float(ts_plan.get("time_scale") or 1.0)))))
        manifest["recommended_time_scale"] = scale_int
        manifest["estimated_cycle_s"] = ts_plan["estimated_cycle_s"]
        (staging_dir / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        if scale_int > 1:
            emit(
                "stage2",
                45,
                f"時間縮放協調器：偵測長週期規格 (約 {ts_plan['estimated_cycle_s']:g}s)，自動套用 {scale_int}x 可逆縮放並準備閉環稽核...",
            )
        else:
            emit("stage2", 45, "生成 Python 物理模型 (physics.py) 並準備 600-tick (12s) 閉環與動作稽核...")

        stage2_prompt = (
            f"目標產線需求：\n{req_clean or (parsed_rack.name if parsed_rack else '')}\n\n"
            f"=== manifest.json ===\n{json.dumps(manifest, ensure_ascii=False, indent=2)}\n\n"
            f"=== wiring_map.json ===\n{json.dumps(wiring_map.model_dump(), ensure_ascii=False, indent=2)}\n\n"
            f"=== program.st ===\n{st_code}\n"
        )
        int_analog_entries = [e for e in wiring_map.entries if e.data_type in ("INT", "WORD", "DINT", "UINT")]
        real_analog_entries = [e for e in wiring_map.entries if e.data_type in ("REAL", "LREAL")]
        if real_analog_entries:
            stage2_prompt += (
                "\n=== REAL 工程物理量點位規則（嚴禁 eng_to_raw） ===\n"
                "以下類比點位在 wiring_map 宣告為 `REAL`/`LREAL`，ST 程式直接以工程物理量（如 °C、bar、A）比較，"
                "**絕對禁止**呼叫 `self.eng_to_raw(...)`，請於 `read_plant_sensors()` 直接回傳 float 工程值：\n"
                + "\n".join(f"- {e.plc_tag} ({e.plant_signal}, {e.address}): {e.description}" for e in real_analog_entries)
                + "\n"
            )
        if parsed_rack and parsed_rack.analog_by_addr and int_analog_entries:
            stage2_prompt += (
                "\n=== PLC_ST_Auto S7-1200 INT 類比通道換算規則 ===\n"
                "以下類比點位在 wiring_map 為 `INT`，必須輸出 S7-1200 原始整數值 (0..27648)！\n"
                "請針對以下 INT 點位呼叫基類方法：\n"
                + "\n".join(f"- {e.plc_tag} ({e.plant_signal}, {e.address}): {e.description}" for e in int_analog_entries)
                + "\n"
                "- `self.eng_to_raw('%IW64', eng=temp_c, eng_min=0.0, eng_max=100.0)` -> 自動依 rack.json 量程換算成 0..27648 INT\n"
                "- `self.eng_to_raw('%IW64', special='overflow')` -> 回傳 32767 (上溢故障)\n"
                "- `self.eng_to_raw('%IW80', special='underflow')` -> 回傳 -32768 (下溢/斷線故障)\n"
                "- `self.raw_to_eng('%QW64', raw_speed, eng_min=0.0, eng_max=100.0)` -> 將 PLC 輸出的 AQ 原始值換回工程單位\n"
                f"本機架類比通道清單：{json.dumps(list(parsed_rack.analog_by_addr.values()), ensure_ascii=False, indent=2)}\n"
            )

        physics_code = ""
        sim_samples: dict[str, Any] = {}
        stage2_errors: list[str] = []
        stage2_repairs = 0

        for attempt in range(3):
            prompt = stage2_prompt
            if attempt > 0:
                stage2_repairs += 1
                emit("stage2", 52 + attempt * 5, f"物理閉環自動修復重試 (第 {attempt} 次)：{stage2_errors[0][:90]}")
                prompt = (
                    f"{stage2_prompt}\n\n"
                    f"前一次 physics.py 在 600-tick (12s) 閉環模擬測試中失敗，錯誤如下：\n"
                    + "\n".join(f"- {e}" for e in stage2_errors)
                    + f"\n\n前一次 physics.py：\n```python\n{physics_code}\n```\n請完整修正並重新輸出 ```python 區塊。"
                )
            resp2 = call_llm(
                provider=provider,
                model=actual_model,
                system_prompt=_STAGE2_SYSTEM,
                user_prompt=prompt,
                api_key=api_key,
                base_url=base_url,
                max_tokens=6144,
                temperature=0.2,
            )
            physics_code = _extract_code_block(resp2.text, ("python", "py"))
            sim_samples, stage2_errors = _verify_stage2(
                staging_dir,
                physics_code,
                control_spec=control_spec,
                st_code=st_code,
            )
            if not stage2_errors:
                break

        if stage2_errors:
            raise LLMError("階段 2（Python 物理 600-tick 閉環測試）未通過：\n" + "\n".join(stage2_errors[:5]))

        emit(
            "stage2_done",
            68,
            f"閉環與致動器稽核通過 ({sim_samples.get('virtual_duration_s', 12.0)}s · {scale_int}x 協調)！實測經歷狀態：{', '.join(sim_samples.get('seen_states', [])[:6])}",
        )

        # =====================================================================
        # STAGE 3: Three.js 3D Plugin Generation (via SKILL.md) + Node Syntax Check
        # =====================================================================
        emit("stage3", 75, "依據 Three.js Industrial Cell Skill 生成 3D 實景外掛 (cell_3d_plugin.js)...")

        skill_text = SKILL_MD_PATH.read_text(encoding="utf-8") if SKILL_MD_PATH.is_file() else ""
        stage3_system = _build_stage3_system(skill_text)
        stage3_prompt = (
            f"產線需求：\n{req_clean}\n\n"
            f"產線名稱：{manifest['scene_name']}\n"
            f"需要呼叫 ctx.registerPickable 的設備清單 (device_bindings)：\n"
            f"{json.dumps(manifest['device_bindings'], ensure_ascii=False, indent=2)}\n\n"
            f"250-tick 實際閉環模擬輸出的 `state.world.custom` 樣本資料（請 100% 依據這些欄位名稱與數值範圍驅動 3D 動畫）：\n"
            f"{json.dumps(sim_samples, ensure_ascii=False, indent=2)}\n"
        )

        js_code = ""
        stage3_errors: list[str] = []
        stage3_repairs = 0

        for attempt in range(3):
            prompt = stage3_prompt
            if attempt > 0:
                stage3_repairs += 1
                err_hint = stage3_errors[0].splitlines()[0][:90] if stage3_errors else "語法錯誤"
                emit("stage3", 82 + attempt * 4, f"3D 外掛 JS 語法自動修復重試 (第 {attempt} 次)：{err_hint}")
                trunc_hint = (
                    "\n注意：前一次輸出過長導致結尾截斷，請精簡重複程式碼並控制在 280 行以內，確保 `buildCustomCell` 完整閉合！"
                    if "Unexpected end of input" in "\n".join(stage3_errors)
                    else ""
                )
                prompt = (
                    f"{stage3_prompt}\n\n"
                    f"前一次 cell_3d_plugin.js 驗證失敗：\n"
                    + "\n".join(f"- {e}" for e in stage3_errors)
                    + trunc_hint
                    + f"\n\n前一次程式碼片段：\n```javascript\n{js_code[:9000]}\n```\n請修正並重新輸出完整 ```javascript 區塊。"
                )
            resp3 = call_llm(
                provider=provider,
                model=actual_model,
                system_prompt=stage3_system,
                user_prompt=prompt,
                api_key=api_key,
                base_url=base_url,
                max_tokens=16384,
                temperature=0.25,
            )
            js_code = _extract_code_block(resp3.text, ("javascript", "js"))
            stage3_errors = _verify_stage3_js(staging_dir, js_code)
            if not stage3_errors:
                break

        if stage3_errors:
            raise LLMError("階段 3（Three.js 3D 外掛語法驗證）未通過：\n" + "\n".join(stage3_errors[:4]))

        emit("stage3_done", 93, f"3D 實景外掛驗證通過 ({len(js_code)} bytes)，正在持久化與熱載入上架...")

        # =====================================================================
        # STAGE 4: Atomic Publish to custom_scenes/<scene_id>/
        # =====================================================================
        CUSTOM_SCENES_DIR.mkdir(parents=True, exist_ok=True)
        final_dir = CUSTOM_SCENES_DIR / scene_id
        if final_dir.exists():
            shutil.rmtree(final_dir)
        shutil.copytree(staging_dir, final_dir)

        elapsed = round(time.perf_counter() - t_start, 1)
        emit("done", 100, f"全新產線「{manifest['scene_name']}」已完成熱載入上架（耗時 {elapsed}s）！")

        return GenerationResult(
            scene_id=scene_id,
            scene_name=manifest["scene_name"],
            provider=provider,
            model=actual_model,
            elapsed_s=elapsed,
            verification={
                "st_errors": 0,
                "wiring_count": len(wiring_map.entries),
                "rack_modules": [m["model"] for m in manifest["rack_modules"]],
                "closed_loop_ticks": 600 * scale_int,
                "time_scale": scale_int,
                "estimated_cycle_s": ts_plan["estimated_cycle_s"],
                "seen_states": sim_samples.get("seen_states", []),
                "js_bytes": len(js_code),
                "repairs": {
                    "stage1": stage1_repairs,
                    "stage2": stage2_repairs,
                    "stage3": stage3_repairs,
                },
            },
            logs=logs,
        )
    finally:
        shutil.rmtree(staging_root, ignore_errors=True)
