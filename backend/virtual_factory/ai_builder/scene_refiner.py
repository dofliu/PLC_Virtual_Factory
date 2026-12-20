"""Mode C+ · Incremental Refine Engine & Version Snapshot Manager.

Allows editing an existing custom scene in-place (preserving its working architecture,
ST, wiring, physics, and 3D plugin) with automatic Impact Analysis, version snapshots
under `custom_scenes/<scene_id>/.versions/`, targeted verification gates, and one-click
rollback.
"""

from __future__ import annotations

import json
import re
import shutil
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from ..config import CUSTOM_SCENES_DIR
from .custom_generator import (
    SKILL_MD_PATH,
    _STAGE1A_ST_SYSTEM,
    _STAGE1B_MANIFEST_SYSTEM,
    _STAGE2_SYSTEM,
    _build_stage3_system,
    _check_st_anti_patterns,
    _extract_code_block,
    _extract_json_block,
    _extract_st_block,
    _normalize_manifest,
    _verify_stage1,
    _verify_stage2,
    _verify_stage3_js,
)
from .custom_loader import is_valid_scene_slug
from .llm_client import LLMError, call_llm
from ..plc_adapter import DirectPLCAdapter, PLCAdapterError

_PACKAGE_FILES = (
    "manifest.json",
    "program.st",
    "wiring_map.json",
    "physics.py",
    "cell_3d_plugin.js",
    "rack.json",
    "spec.json",
)


def _scene_dir(scene_id: str) -> Path:
    if not is_valid_scene_slug(scene_id):
        raise ValueError(f"無效的場景 ID: {scene_id}")
    root = CUSTOM_SCENES_DIR.resolve()
    target = (root / scene_id).resolve()
    if not str(target).startswith(str(root)) or not target.is_dir():
        raise FileNotFoundError(f"找不到自訂場景: {scene_id}")
    if not (target / "manifest.json").is_file():
        raise ValueError(f"場景 '{scene_id}' 為內建範例，請先透過模式 C 複製或新建自訂場景。")
    return target


def list_scene_versions(scene_id: str) -> list[dict[str, Any]]:
    """List saved snapshots for a custom scene (newest first)."""
    sdir = _scene_dir(scene_id)
    vroot = sdir / ".versions"
    if not vroot.is_dir():
        return []
    out: list[dict[str, Any]] = []
    for child in sorted(vroot.iterdir(), reverse=True):
        if not child.is_dir():
            continue
        meta_file = child / "meta.json"
        if meta_file.is_file():
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
                meta["version_id"] = child.name
                out.append(meta)
                continue
            except Exception:
                pass
        out.append({"version_id": child.name, "timestamp": child.name, "instruction": "手動快照", "scope": "unknown"})
    return out


def create_scene_snapshot(
    scene_id: str,
    *,
    instruction: str,
    scope: str,
    changed_files: list[str] | None = None,
) -> str:
    """Create a snapshot of the current custom scene files before applying a refinement."""
    sdir = _scene_dir(scene_id)
    vroot = sdir / ".versions"
    vroot.mkdir(parents=True, exist_ok=True)
    existing = [p for p in vroot.iterdir() if p.is_dir()]
    ver_num = len(existing) + 1
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    version_id = f"v{ver_num}_{stamp}"
    dest = vroot / version_id
    dest.mkdir(parents=True, exist_ok=True)

    for fname in _PACKAGE_FILES:
        src = sdir / fname
        if src.is_file():
            shutil.copy2(src, dest / fname)

    meta = {
        "version_id": version_id,
        "version_num": ver_num,
        "timestamp": datetime.now().isoformat(timespec="seconds"),
        "instruction": instruction,
        "scope": scope,
        "changed_files": changed_files or [],
    }
    (dest / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return version_id


def rollback_scene_version(scene_id: str, version_id: str) -> dict[str, Any]:
    """Restore a saved snapshot version into the live custom scene directory."""
    sdir = _scene_dir(scene_id)
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", version_id):
        raise ValueError("無效的 version_id")
    vroot = (sdir / ".versions").resolve()
    snap_dir = (vroot / version_id).resolve()
    if not str(snap_dir).startswith(str(vroot)) or not snap_dir.is_dir():
        raise FileNotFoundError(f"找不到版本快照: {version_id}")

    restored: list[str] = []
    for fname in _PACKAGE_FILES:
        src = snap_dir / fname
        if src.is_file():
            shutil.copy2(src, sdir / fname)
            restored.append(fname)
    return {"ok": True, "scene_id": scene_id, "restored_version": version_id, "restored_files": restored}


def analyze_refine_impact(instruction: str, requested_scope: str = "auto") -> str:
    """Deterministically classify the refinement scope."""
    req = (requested_scope or "auto").strip().lower()
    if req in ("3d", "physics", "logic", "full"):
        return req

    low = (instruction or "").lower()
    full_kw = (
        "加一站", "加兩站", "新增工站", "加站", "增加感測器", "加感測器", "新增感測器",
        "加點位", "新增點位", "擴充", "新增致動器", "加氣缸", "加馬達", "sm 122", "sm 123",
        "add station", "add sensor", "new module", "add actuator",
    )
    if any(k in low for k in full_kw):
        return "full"

    only_3d_kw = (
        "顏色", "配色", "外觀", "護欄", "銘牌", "貼圖", "大小", "尺寸", "高度", "位置",
        "燈光", "材質", "金屬", "透明度", "標籤", "color", "material", "3d", "guard", "paint",
    )
    physics_kw = (
        "速度", "加速度", "卡料", "故障", "阻力", "摩擦力", "時間常數", "溫度曲線",
        "液位", "行程", "門檻", "speed", "fault", "physics", "friction", "jam", "threshold",
    )
    logic_kw = (
        "邏輯", "延時", "秒", "順序", "互鎖", "警報", "復歸", "計時", "次數",
        "狀態機", "啟動條件", "timer", "logic", "delay", "interlock", "alarm", "sequence",
    )

    has_3d = any(k in low for k in only_3d_kw)
    has_phy = any(k in low for k in physics_kw)
    has_log = any(k in low for k in logic_kw)

    if has_3d and not has_phy and not has_log:
        return "3d"
    if has_phy and not has_log and not has_3d:
        return "physics"
    if has_log and not has_3d:
        return "logic"
    if has_phy:
        return "physics"
    return "full"


@dataclass
class RefineResult:
    scene_id: str
    scene_name: str
    scope: str
    backup_version_id: str
    changed_files: list[str]
    elapsed_s: float
    logs: list[str] = field(default_factory=list)


def refine_existing_scene(
    *,
    scene_id: str,
    instruction: str,
    scope: str = "auto",
    provider: str = "openai",
    model: str | None = None,
    api_key: str | None = None,
    base_url: str | None = None,
    on_progress: Callable[[str, int, str], None] | None = None,
) -> RefineResult:
    """Incrementally refine an existing custom scene in-place with targeted verification."""
    t0 = time.perf_counter()
    logs: list[str] = []

    def emit(stage: str, pct: int, msg: str) -> None:
        logs.append(f"[{pct:3d}%] {msg}")
        if on_progress:
            on_progress(stage, pct, msg)

    inst = (instruction or "").strip()
    if not inst:
        raise ValueError("請輸入欲修改或擴充的內容指示。")

    sdir = _scene_dir(scene_id)
    eff_scope = analyze_refine_impact(inst, scope)
    emit("analyze", 8, f"影響範圍分析完成：{eff_scope.upper()}（保留原架構與現有程式碼進行增量修訂）")

    # Read current package files
    manifest = json.loads((sdir / "manifest.json").read_text(encoding="utf-8"))
    st_code = (sdir / "program.st").read_text(encoding="utf-8")
    wiring_raw = json.loads((sdir / "wiring_map.json").read_text(encoding="utf-8"))
    physics_code = (sdir / "physics.py").read_text(encoding="utf-8")
    js_code = (sdir / "cell_3d_plugin.js").read_text(encoding="utf-8")
    rack_cfg = json.loads((sdir / "rack.json").read_text(encoding="utf-8")) if (sdir / "rack.json").is_file() else None

    changed_files: list[str] = []
    actual_model = model or ""
    staging_root = Path(tempfile.mkdtemp(prefix="vf_refine_"))
    staging_dir = staging_root / scene_id
    staging_dir.mkdir(parents=True, exist_ok=True)
    for fn in _PACKAGE_FILES:
        src = sdir / fn
        if src.is_file():
            shutil.copy2(src, staging_dir / fn)

    try:
        # ---- Stage 1A: ST Incremental Patch (logic | full) ----
        st_meta_summary: list[dict[str, str]] = []
        if eff_scope in ("logic", "full"):
            emit("stage1a", 18, "正在於原 program.st 上執行增量邏輯修訂...")
            st_errors: list[str] = []
            new_st = st_code
            for attempt in range(3):
                p = (
                    f"任務：請在以下【現有 ST 程式】的基礎上，只針對使用者修訂需求做精準增量修改"
                    f"（保留原本穩定運作且未要求改動的邏輯、安全急停與 I/O 名稱）：\n\n"
                    f"【修訂需求】：\n{inst}\n\n"
                    f"【現有 program.st】：\n```iecst\n{st_code}\n```"
                )
                if eff_scope == "logic":
                    p += "\n注意：此次為純邏輯修訂，盡量不要更動 VAR_INPUT / VAR_OUTPUT 名稱以免破壞現有接線！"
                if attempt > 0:
                    emit("stage1a", 22 + attempt * 3, f"ST 檢查自動修復 ({attempt})：{st_errors[0][:80]}")
                    p += "\n\n前次檢查錯誤：\n" + "\n".join(f"- {e}" for e in st_errors) + f"\n\n前次輸出：\n```iecst\n{new_st}\n```"
                resp = call_llm(
                    provider=provider,
                    model=actual_model or model,
                    system_prompt=_STAGE1A_ST_SYSTEM,
                    user_prompt=p,
                    api_key=api_key,
                    base_url=base_url,
                    max_tokens=6144,
                    temperature=0.15,
                )
                actual_model = resp.model
                new_st = _extract_st_block(resp.text, {})
                if not new_st or "PROGRAM" not in new_st.upper():
                    st_errors = ["未輸出包含 PROGRAM ... END_PROGRAM 的 ST"]
                    continue
                adp = DirectPLCAdapter()
                try:
                    issues = adp.check(new_st, profile="iec")
                    errs = [i for i in issues if i.severity == "error"]
                    if errs:
                        st_errors = [f"L{e.line}: {e.msg}" for e in errs[:8]]
                        continue
                    anti = _check_st_anti_patterns(new_st)
                    if anti:
                        st_errors = anti
                        continue
                    meta = adp.load(new_st, scan_ms=10)
                    st_meta_summary = [{"name": m.name, "section": m.section, "type": m.type} for m in meta if m.section in ("input", "output")]
                    st_errors = []
                    break
                except PLCAdapterError as exc:
                    st_errors = [str(exc)]
                finally:
                    adp.close()
            if st_errors:
                raise LLMError("增量 ST 修訂未通過靜態檢查：\n" + "\n".join(st_errors[:5]))
            st_code = new_st
            (staging_dir / "program.st").write_text(st_code, encoding="utf-8")
            changed_files.append("program.st")

            # Verify existing wiring still matches; if new I/O points exist or full scope, patch Stage 1B
            _, wire_errs = _verify_stage1(st_code, wiring_raw, scene_id)
            if wire_errs or eff_scope == "full":
                emit("stage1b", 35, "偵測到 I/O 或機架變更，增量更新 manifest.json 與 wiring_map.json...")
                w_errors: list[str] = list(wire_errs)
                for attempt in range(3):
                    wp = (
                        f"修訂需求：{inst}\n\n"
                        f"=== 更新後 ST 的完整 VAR_INPUT / VAR_OUTPUT 清單 ===\n"
                        f"{json.dumps(st_meta_summary, ensure_ascii=False, indent=2)}\n\n"
                        f"=== 現有 manifest.json ===\n{json.dumps(manifest, ensure_ascii=False, indent=2)}\n\n"
                        f"=== 現有 wiring_map.json ===\n{json.dumps(wiring_raw, ensure_ascii=False, indent=2)}\n\n"
                        f"請保留原本的 scene_id (`{scene_id}`) 與既有未變更條目，只補齊/更新受影響的 device_bindings、faults、rack_modules 與 wiring_map.entries。"
                    )
                    if attempt > 0:
                        wp += "\n\n前次驗證錯誤：\n" + "\n".join(f"- {e}" for e in w_errors[:8])
                    resp_w = call_llm(
                        provider=provider,
                        model=actual_model or model,
                        system_prompt=_STAGE1B_MANIFEST_SYSTEM,
                        user_prompt=wp,
                        api_key=api_key,
                        base_url=base_url,
                        max_tokens=6144,
                        temperature=0.15,
                    )
                    actual_model = resp_w.model
                    try:
                        parsed = _extract_json_block(resp_w.text)
                        manifest = _normalize_manifest(parsed.get("manifest") or manifest, scene_id, rack_config=rack_cfg)
                        wiring_raw = parsed.get("wiring_map") or wiring_raw
                        wmap, w_errors = _verify_stage1(st_code, wiring_raw, scene_id)
                        if not w_errors:
                            wiring_raw = wmap.model_dump()
                            break
                    except Exception as exc:
                        w_errors = [f"JSON 解析失敗: {exc}"]
                if w_errors:
                    raise LLMError("增量接線與機架更新未通過驗證：\n" + "\n".join(w_errors[:5]))
                (staging_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
                (staging_dir / "wiring_map.json").write_text(json.dumps(wiring_raw, ensure_ascii=False, indent=2), encoding="utf-8")
                changed_files.extend(["manifest.json", "wiring_map.json"])

        # ---- Stage 2: Physics Incremental Patch + 600-tick Audit (physics | logic | full) ----
        sim_samples: dict[str, Any] = {}
        if eff_scope in ("physics", "logic", "full"):
            emit("stage2", 52, "增量驗證 / 修訂 physics.py（600-tick 閉環與物料流稽核）...")
            if eff_scope == "logic":
                # First try keeping existing physics untouched!
                sim_samples, phy_errs = _verify_stage2(staging_dir, physics_code)
            else:
                phy_errs = ["requested_physics_update"]

            if phy_errs:
                stage2_errors = [] if phy_errs == ["requested_physics_update"] else phy_errs
                new_phy = physics_code
                for attempt in range(3):
                    pp = (
                        f"請在以下【現有 physics.py】基礎上，依修訂需求做精準增量修改：\n\n"
                        f"【修訂需求】：\n{inst}\n\n"
                        f"=== manifest.json ===\n{json.dumps(manifest, ensure_ascii=False, indent=2)}\n\n"
                        f"=== wiring_map.json ===\n{json.dumps(wiring_raw, ensure_ascii=False, indent=2)}\n\n"
                        f"=== program.st ===\n{st_code}\n\n"
                        f"=== 現有 physics.py ===\n```python\n{physics_code}\n```"
                    )
                    if stage2_errors:
                        emit("stage2", 58 + attempt * 4, f"物理閉環自動修復 ({attempt})：{stage2_errors[0][:80]}")
                        pp += "\n\n閉環測試錯誤：\n" + "\n".join(f"- {e}" for e in stage2_errors[:5]) + f"\n\n前次輸出：\n```python\n{new_phy}\n```"
                    resp_p = call_llm(
                        provider=provider,
                        model=actual_model or model,
                        system_prompt=_STAGE2_SYSTEM,
                        user_prompt=pp,
                        api_key=api_key,
                        base_url=base_url,
                        max_tokens=6144,
                        temperature=0.15,
                    )
                    actual_model = resp_p.model
                    new_phy = _extract_code_block(resp_p.text, ("python", "py"))
                    sim_samples, stage2_errors = _verify_stage2(staging_dir, new_phy)
                    if not stage2_errors:
                        break
                if stage2_errors:
                    raise LLMError("增量物理修訂未通過 600-tick 閉環驗證：\n" + "\n".join(stage2_errors[:5]))
                physics_code = new_phy
                (staging_dir / "physics.py").write_text(physics_code, encoding="utf-8")
                changed_files.append("physics.py")
            emit("stage2_done", 68, "600-tick (12s) 閉環、致動器與實體物料流稽核通過！")
        else:
            # 3D-only refinement still grabs a quick sample of world.custom for context
            sim_samples, _ = _verify_stage2(staging_dir, physics_code)

        # ---- Stage 3: 3D Plugin Incremental Patch + Node.js Check (3d | full) ----
        if eff_scope in ("3d", "full"):
            emit("stage3", 78, "正在於原 cell_3d_plugin.js 上執行增量 3D 視覺修訂...")
            skill_text = SKILL_MD_PATH.read_text(encoding="utf-8") if SKILL_MD_PATH.is_file() else ""
            stage3_system = _build_stage3_system(skill_text)
            new_js = js_code
            js_errs: list[str] = []
            for attempt in range(3):
                jp = (
                    f"請在以下【現有 cell_3d_plugin.js】的基礎上，只針對修訂需求做精準增量修改"
                    f"（保留既有已驗證穩定的機構座標、避讓區與材質工藝）：\n\n"
                    f"【修訂需求】：\n{inst}\n\n"
                    f"【device_bindings】：\n{json.dumps(manifest.get('device_bindings', []), ensure_ascii=False, indent=2)}\n\n"
                    f"【最新 world.custom 樣本】：\n{json.dumps(sim_samples, ensure_ascii=False, indent=2)}\n\n"
                    f"【現有 cell_3d_plugin.js】：\n```javascript\n{js_code}\n```"
                )
                if attempt > 0:
                    emit("stage3", 84 + attempt * 4, f"3D 外掛 JS 語法修復 ({attempt})：{js_errs[0][:80]}")
                    jp += "\n\nJS 驗證錯誤：\n" + "\n".join(f"- {e}" for e in js_errs[:4])
                resp_j = call_llm(
                    provider=provider,
                    model=actual_model or model,
                    system_prompt=stage3_system,
                    user_prompt=jp,
                    api_key=api_key,
                    base_url=base_url,
                    max_tokens=16384,
                    temperature=0.2,
                )
                actual_model = resp_j.model
                new_js = _extract_code_block(resp_j.text, ("javascript", "js"))
                js_errs = _verify_stage3_js(staging_dir, new_js)
                if not js_errs:
                    break
            if js_errs:
                raise LLMError("增量 3D 外掛修訂未通過 Node.js 驗證：\n" + "\n".join(js_errs[:4]))
            js_code = new_js
            (staging_dir / "cell_3d_plugin.js").write_text(js_code, encoding="utf-8")
            changed_files.append("cell_3d_plugin.js")

        # ---- Stage 4: Backup snapshot + Atomic publish ----
        backup_id = create_scene_snapshot(
            scene_id,
            instruction=inst,
            scope=eff_scope,
            changed_files=changed_files,
        )
        for fname in set(changed_files):
            shutil.copy2(staging_dir / fname, sdir / fname)

        elapsed = round(time.perf_counter() - t0, 1)
        emit(
            "done",
            100,
            f"增量修訂完成（已備份 {backup_id} · 更新 {', '.join(changed_files) or '無變更'} · 耗時 {elapsed}s）！",
        )
        return RefineResult(
            scene_id=scene_id,
            scene_name=str(manifest.get("scene_name") or scene_id),
            scope=eff_scope,
            backup_version_id=backup_id,
            changed_files=sorted(set(changed_files)),
            elapsed_s=elapsed,
            logs=logs,
        )
    finally:
        shutil.rmtree(staging_root, ignore_errors=True)
