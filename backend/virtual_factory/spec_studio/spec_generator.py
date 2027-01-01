"""AI Control Specification Interview & Spec-Driven ST Generator (E14 + E15).

Core principle (aligned with PLC_ST_Auto U21 / U22):
  - LLM helps decompose customer requests, suggest unit/IO structure, and draft open questions.
  - LLM MUST NOT fabricate missing engineering setpoints/timeouts without marking `source: "tbd"`
    and adding a corresponding question to `open_questions`.
  - When generating ST from a spec, the authoritative CONTROL SPECIFICATION block is injected
    and every retry validates against BOTH `plc_st.checker.check` AND `plc_st.spec.check_program`.
"""

from __future__ import annotations

import copy
import json
import re
from typing import Any

from ..ai_builder.llm_client import LLMError, call_llm
from .spec_service import (
    _ensure_plc_st_importable,
    apply_spec_header,
    check_st_against_spec,
    check_st_non_stub,
    recommend_rack_from_spec,
    spec_to_prompt_block,
    validate_spec,
)


class _SpecDraftLLMBridge:
    """Adapter exposing `.name`, `.model`, `.complete(system, user)` for `plc_st.spec_draft`."""

    def __init__(
        self,
        *,
        provider: str,
        model: str | None = None,
        api_key: str | None = None,
        base_url: str | None = None,
        max_tokens: int = 24576,
        temperature: float = 0.15,
    ) -> None:
        self.name = provider
        self.model = model or ""
        self._api_key = api_key
        self._base_url = base_url
        self._max_tokens = max_tokens
        self._temperature = temperature
        self.elapsed_s = 0.0
        self.retry_log: list[dict[str, Any]] = []

    def complete(self, system: str, user: str) -> str:
        if self.name == "mock":
            _ensure_plc_st_importable()
            import plc_st.spec_draft as sd

            self.model = "mock-e15"
            self.elapsed_s = 0.01
            return "```json\n" + json.dumps(sd.mock_draft_reply(), ensure_ascii=False, indent=2) + "\n```"

        prompt = user
        last_text = ""
        for attempt in range(2):
            resp = call_llm(
                provider=self.name,
                model=self.model or None,
                system_prompt=system,
                user_prompt=prompt,
                api_key=self._api_key,
                base_url=self._base_url,
                max_tokens=self._max_tokens,
                temperature=self._temperature,
            )
            self.name = resp.provider
            self.model = resp.model
            self.elapsed_s += resp.elapsed_s
            if getattr(resp, "retries", None):
                self.retry_log.extend(resp.retries)
            last_text = resp.text
            try:
                parsed = _extract_json(last_text)
                if isinstance(parsed, dict) and isinstance(parsed.get("units"), list) and parsed["units"]:
                    return last_text
                err_msg = "JSON 缺少非空的 units 清單"
            except Exception as exc:
                err_msg = str(exc)
            if attempt == 0:
                prompt = (
                    f"{user}\n\n"
                    f"【重要修正】前一次輸出的 JSON 解析失敗（{err_msg}）。"
                    "請務必遵守以下要求後重新輸出完整合法的 ```json 區塊：\n"
                    "1. 字串內容中不可出現未跳脫的英文雙引號 \"，請改用全形「」或以 \\\" 跳脫。\n"
                    "2. 確保所有逗號與大括號/中括號成對閉合，勿在中途截斷。"
                )
        return last_text


_DRAFT_SPEC_SYSTEM = """你是資深工業自動化系統架構師，負責將「客戶建廠/產線需求」轉換為結構化的控制規格草稿（`spec_version: 1` JSON）。

核心紀律（U21/U22 防幻覺原則）：
1. 你只負責**拆解單元、規劃 I/O 點位與極性建議、找出缺口與列出待確認問題**，**絕對不可以替業主瞎編未指定的關鍵數值**。
2. 任何客戶需求中**沒有明確給定**的設定值（setpoints.value）或逾時秒數（timeouts.seconds），必須填 `null` 並標記 `"source": "tbd"`，同時在 `open_questions` 新增一題清楚詢問業主！
3. 若客戶需求中有明確寫出的數值（例如「額定轉速 3000 RPM」、「4.5 MW」、「滿架 6 格」），填該數值並標記 `"source": "user"`。
4. 急停、光柵、超溫/超速跳脫等高風險保護，必須寫入 `safety_functions` 並標明 `responsibility`（`safety_relay` / `safety_plc` / `plc_backup`），急停輸入 `contact` 一律 `"NC"`、`fail_state` 一律 `"FALSE"`、`safety` 一律 `"hardwired"` 或 `"backup"`。
5. `interlocks[].expr` 必須是合法的 IEC 61131-3 ST 布林運算式，且只引用該單元 `io` 內宣告的名稱（例如 `"estop_ok OR NOT pump"`、`"NOT (pump AND alarm_high)"`）。

請只輸出一個 ```json ... ``` 區塊，格式如下：
```json
{
  "spec_version": 1,
  "project": "專案簡稱（繁體中文）",
  "units": [
    {
      "name": "MainUnit",
      "description": "單元控制目標說明（繁體中文）",
      "io": [
        {
          "name": "I_StartPB",
          "type": "BOOL",
          "direction": "IN",
          "address": "%I0.0",
          "comment": "啟動按鈕",
          "contact": "NO",
          "active": "按下啟動",
          "fail_state": "",
          "safety": "none"
        },
        {
          "name": "I_EStopOk",
          "type": "BOOL",
          "direction": "IN",
          "address": "%I0.1",
          "comment": "急停迴路",
          "contact": "NC",
          "active": "急停未按下(迴路正常)",
          "fail_state": "FALSE",
          "safety": "hardwired",
          "role": "stop"
        }
      ],
      "setpoints": [
        {"name": "TARGET_TEMP", "value": null, "unit": "°C", "hysteresis": null, "source": "tbd", "comment": "目標溫度"}
      ],
      "timeouts": [
        {"name": "START_TIMEOUT", "seconds": null, "source": "tbd", "comment": "啟動逾時"}
      ],
      "sequences": [
        {"name": "自動啟動順序", "steps": ["安全迴路正常", "啟動輔助設備", "進入穩態運轉"]}
      ],
      "interlocks": [
        {"name": "急停時停止主設備", "expr": "I_EStopOk OR NOT Q_MainRun", "source": "user"}
      ],
      "safety_functions": [
        {"name": "急停保護", "description": "急停按鈕經安全繼電器切斷主電源", "responsibility": "safety_relay", "io": ["I_EStopOk"]}
      ],
      "open_questions": [
        {"id": "Q1", "question": "請問目標溫度設定值與回差(°C)為何？", "answer": ""}
      ]
    }
  ]
}
```
"""

_REFINE_SPEC_SYSTEM = """你是資深工業自動化系統架構師。請依據「現有控制規格 JSON」、「使用者對待確認問題的回答」與「額外修訂指示」，更新該份 `spec_version: 1` JSON。
規則：
1. 保留所有未被修改的單元、點位與互鎖；當使用者回答某個數值/極性問題時，更新對應 `setpoints`/`timeouts`/`io` 欄位，將 `source` 改為 `"user"`，並把該回答填回對應的 `open_questions[].answer`。
2. 若使用者提出加站、加感測器、加邏輯或改安全責任，直接於原架構上增量擴充 `io`、`sequences`、`interlocks` 與 `safety_functions`。
3. 絕不可擅自移除現有急停/安全互鎖，也不得編造未回答的數值（仍未知者維持 `null` + `"source": "tbd"`）。
4. 只輸出一個完整更新後的 ```json ... ``` 區塊，不含 signoff 欄位。
"""

_ST_FROM_SPEC_SYSTEM = """你是資深 Siemens S7-1200 / IEC 61131-3 ST 工程師。
請嚴格依據提供的 CONTROL SPECIFICATION 撰寫一份零錯誤、可直接通過 `PLC_ST_Auto` 靜態檢查、工控安全檢查與控制規格一致性檢查的 ST 程式。

強制規則：
1. 只輸出一個 ```st ... ``` 程式碼區塊，必須包含 `PROGRAM <UnitName> ... END_PROGRAM`。
2. **所有 I/O 變數名稱、型別、方向與 AT 位址**必須 100% 符合規格 `io` 清單：`direction=IN`（包含 `%IW` 類比輸入）一律宣告於 `VAR_INPUT`，`direction=OUT` 一律宣告於 `VAR_OUTPUT`，不可降格為區域 `VAR`。若規格中某點位型別為 `REAL`（32-bit）而機架配置為 16-bit `%IW`/`%QW` 位址，請保留 `REAL` 型別於 `VAR_INPUT`/`VAR_OUTPUT` 並**省略 `AT %IW`/`AT %QW`**（不可寫 `REAL AT %IW112`）。**重要：凡宣告為 `REAL` 型別的類比輸入/輸出，主機已直接傳遞物理工程量（如 `kg`、`m`、`°C`、`bar`、`%`），ST 程式必須直接使用該工程數值比較與輸出，嚴禁再乘/除以 `27648.0` 做二次縮放！（僅 `INT` 型別才使用 `0..27648` 原始計數）**。
3. **所有 setpoints / timeouts** 必須宣告為 `VAR CONSTANT` 並使用規格確切數值（若標為 TBD，使用保守安全預設值並於註解註記 `TBD`，切勿在 `(* ... *)` 內再寫入 `(* TBD *)`）。
4. **接點極性絕對不可寫反**：NC 接點（如 `I_EStopOk`, `I_StopOk`, `overflow_ok`）為 `FALSE` 時代表觸發/斷線/停機；運轉自保持條件寫 `AND I_EStopOk`，停止分支寫 `IF NOT I_EStopOk THEN ...`。
5. 每個獨立延時步驟必須使用獨立的 `TON` 實例，且**所有 `TON` / `CTU` / `R_TRIG` 呼叫必須放在 `IF`/`CASE` 分支之外**（確保每掃描週期都被執行，避免 `safety:` 警告）。
6. 禁止對 `safety=hardwired` 的輸出寫入。
7. 檔頭附上精簡的 `(* ASSUMPTIONS: ... *)` 註解區塊；**嚴禁使用巢狀 `(* (* ... *) *)` 註解或未加註解的純文字（例如 `spec:`），所有程式區段均須符合 IEC 61131-3 語法**。
8. **嚴禁輸出僅將所有輸出設為 `FALSE` 的「離線佔位」空程式，亦嚴禁宣告永遠為 `FALSE` 且無任何程式賦值的虛設許可變數（如 `SimDriveReady := FALSE`、`SimFeedbackValid := FALSE`）**：本程式將直接用於 PLC_Virtual_Factory 3D 虛擬試車閉環模擬！即使規格尚有未填寫的文字問題，亦必須依 `sequences` 完整實作 `state : INT`（`0=IDLE`、`10..=運行階段`、`90=ALARM`）`CASE state OF` 狀態機、獨立 `TON` 計時與所有致動器控制，並於 `(* ASSUMPTIONS: ... *)` 標註工程假設。
"""


def _extract_json(text: str) -> dict[str, Any]:
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    raw = m.group(1).strip() if m else text.strip()
    start = raw.find("{")
    end = raw.rfind("}")
    if start >= 0 and end > start:
        raw = raw[start : end + 1]
    return json.loads(raw)


def _sanitize_nested_st_comments(code: str) -> str:
    """Flatten nested `(* ... (* ... *) ... *)` comments for IEC 61131-3 lexers."""
    out: list[str] = []
    i = 0
    n = len(code)
    depth = 0
    in_str = False
    while i < n:
        ch = code[i]
        nxt = code[i : i + 2]
        if depth == 0 and ch == "'":
            in_str = not in_str
            out.append(ch)
            i += 1
            continue
        if not in_str and nxt == "(*":
            if depth == 0:
                out.append("(*")
            else:
                out.append("[")
            depth += 1
            i += 2
            continue
        if not in_str and nxt == "*)" and depth > 0:
            depth -= 1
            if depth == 0:
                out.append("*)")
            else:
                out.append("]")
            i += 2
            continue
        out.append(ch)
        i += 1
    if depth > 0:
        out.append("*)")
    return "".join(out)


def _extract_st(text: str) -> str:
    blocks = re.findall(r"```[a-zA-Z0-9_-]*\s*([\s\S]*?)```", text)
    for b in blocks:
        if "PROGRAM" in b.upper() and "END_PROGRAM" in b.upper():
            return _sanitize_nested_st_comments(b.strip())
    raw = text.strip()
    if "PROGRAM" in raw.upper() and "END_PROGRAM" in raw.upper():
        return _sanitize_nested_st_comments(raw)
    return _sanitize_nested_st_comments(blocks[0].strip() if blocks else raw)


def _enforce_tbd_sources(spec: dict[str, Any]) -> dict[str, Any]:
    """Deterministic anti-hallucination guard: any value missing a valid source becomes tbd."""
    spec.setdefault("spec_version", 1)
    spec.pop("signoff", None)
    for u in spec.get("units") or []:
        for sp_item in u.get("setpoints") or []:
            src = str(sp_item.get("source") or "").strip().lower()
            if src not in ("user", "doc", "tbd"):
                sp_item["source"] = "tbd"
            if sp_item.get("value") is None:
                sp_item["source"] = "tbd"
        for t_item in u.get("timeouts") or []:
            src = str(t_item.get("source") or "").strip().lower()
            if src not in ("user", "doc", "tbd"):
                t_item["source"] = "tbd"
            if t_item.get("seconds") is None:
                t_item["source"] = "tbd"
        for il in u.get("interlocks") or []:
            src = str(il.get("source") or "").strip().lower()
            if src not in ("user", "doc", "tbd"):
                il["source"] = "tbd"
    return spec


def draft_spec_from_requirement(
    *,
    requirement: str,
    provider: str = "openai",
    model: str | None = None,
    api_key: str | None = None,
    base_url: str | None = None,
) -> dict[str, Any]:
    """E15: Draft a structured control specification JSON + S7-1200 rack suggestion via `plc_st.spec_draft`.

    Enforces deterministic verbatim-quote verification (`sanitize`), automatic TBD question
    generation (`auto_questions`), and 20%-spare S7-1200 rack/address planning (`plan_rack`).
    """
    req_clean = (requirement or "").strip()
    if not req_clean:
        raise LLMError("請先輸入客戶需求或產線/廠區描述。")

    _ensure_plc_st_importable()
    import plc_st.spec_draft as sd

    adapter = _SpecDraftLLMBridge(
        provider=provider,
        model=model,
        api_key=api_key,
        base_url=base_url,
    )
    spec, reverted = sd.draft(adapter, req_clean)
    result = validate_spec(spec)
    result["reverted"] = reverted
    result["retries"] = list(adapter.retry_log)
    result["provider"] = adapter.name
    result["model"] = adapter.model
    result["elapsed_s"] = round(adapter.elapsed_s, 2)
    return result


def refine_spec_with_answers(
    *,
    spec: dict[str, Any],
    answers: dict[str, str] | None = None,
    instruction: str = "",
    provider: str = "openai",
    model: str | None = None,
    api_key: str | None = None,
    base_url: str | None = None,
    use_llm: bool = True,
) -> dict[str, Any]:
    """E15: Apply human Q&A answers deterministically and optionally re-organize with LLM."""
    _ensure_plc_st_importable()
    import plc_st.spec_draft as sd

    working = copy.deepcopy(spec)
    valid_ids = {
        str(q.get("id") or "")
        for u in (working.get("units") or [])
        for q in (u.get("open_questions") or [])
        if q.get("id")
    }
    ans_map = {
        str(k).strip(): str(v).strip()
        for k, v in (answers or {}).items()
        if str(v).strip() and str(k).strip() in valid_ids
    }
    inst_clean = (instruction or "").strip()

    # If user gave incremental instruction (e.g. add station/sensor/change logic), append to
    # requirement context temporarily so upstream _Guard accepts verbatim quotes from it.
    if inst_clean:
        base_req = str(working.get("requirement") or "").strip()
        if inst_clean not in base_req:
            working["requirement"] = f"{base_req}\n[修訂指示] {inst_clean}".strip()

    adapter = None
    if use_llm and (inst_clean or provider != "mock"):
        adapter = _SpecDraftLLMBridge(
            provider=provider,
            model=model,
            api_key=api_key,
            base_url=base_url,
        )

    refined_spec, reverted, applied = sd.refine(working, ans_map, provider=adapter)
    result = validate_spec(refined_spec)
    result["reverted"] = reverted
    result["applied"] = applied
    result["retries"] = list(adapter.retry_log) if adapter else []
    result["provider"] = adapter.name if adapter else "deterministic"
    result["model"] = adapter.model if adapter else "apply_answers"
    result["elapsed_s"] = round(adapter.elapsed_s, 2) if adapter else 0.01
    return result


def generate_st_from_spec(
    *,
    spec: dict[str, Any],
    unit_name: str | None = None,
    provider: str = "openai",
    model: str | None = None,
    profile: str = "siemens-s7-1200",
    api_key: str | None = None,
    base_url: str | None = None,
    max_repairs: int = 2,
) -> dict[str, Any]:
    """E14: Generate IEC 61131-3 ST strictly from a control specification with self-repair."""
    prompt_block = spec_to_prompt_block(spec, unit_name)
    base_prompt = f"{prompt_block}\n\nTarget profile: {profile}\n請產出完整可通過靜態檢查、安全檢查與規格一致性檢查的 ST 程式碼。"
    last_code = ""
    last_check: dict[str, Any] = {"ok": False, "issues": []}
    best_ok_code = ""
    best_ok_check: dict[str, Any] | None = None
    asked_feedback = False
    actual_model = model
    actual_provider = provider
    repairs = 0
    retries: list[dict[str, Any]] = []

    for attempt in range(max_repairs + 1):
        prompt = base_prompt
        if attempt > 0:
            repairs += 1
            err_lines = [
                f"- [{i['severity']} Line {i['line']}] {i['msg']}"
                for i in last_check.get("issues", [])
                if i.get("severity") == "error" or i.get("feedback")
            ]
            prompt = (
                f"{base_prompt}\n\n前一次產出的 ST 檢查發現以下問題，請逐項修正：\n"
                + "\n".join(err_lines[:15])
                + f"\n\n前一次 ST：\n```st\n{last_code}\n```"
            )
        resp = call_llm(
            provider=provider,
            model=actual_model,
            system_prompt=_ST_FROM_SPEC_SYSTEM,
            user_prompt=prompt,
            api_key=api_key,
            base_url=base_url,
            max_tokens=8192,
            temperature=0.15,
        )
        actual_model = resp.model
        actual_provider = resp.provider
        if getattr(resp, "retries", None):
            retries.extend(resp.retries)
        last_code = _extract_st(resp.text)
        last_check = check_st_against_spec(spec, last_code, unit_name=unit_name, profile=profile)
        if "PROGRAM" not in last_code.upper() or "END_PROGRAM" not in last_code.upper():
            issues = list(last_check.get("issues") or [])
            issues.insert(
                0,
                {
                    "severity": "error",
                    "line": 1,
                    "source": "liveness",
                    "msg": "未輸出 `PROGRAM ... END_PROGRAM`（禁止僅輸出註解或拒絕實作；本系統為虛擬試車模擬平台，請立即輸出完整可執行的 ST 狀態機程式）。",
                    "feedback": True,
                },
            )
            last_check["issues"] = issues
            last_check["error_count"] = int(last_check.get("error_count") or 0) + 1
            last_check["ok"] = False
        # Promote QA1 unwritten-BOOL-always-FALSE warnings to errors so deadlocked Sim* stubs are repaired
        for iss in last_check.get("issues") or []:
            msg_s = str(iss.get("msg") or "")
            if iss.get("severity") != "error" and ("always FALSE" in msg_s or "永遠為 FALSE" in msg_s):
                iss["severity"] = "error"
        recounted_errs = sum(1 for iss in (last_check.get("issues") or []) if iss.get("severity") == "error")
        last_check["error_count"] = recounted_errs
        last_check["warning_count"] = len(last_check.get("issues") or []) - recounted_errs
        last_check["ok"] = recounted_errs == 0
        stub_err = check_st_non_stub(last_code)
        if stub_err:
            issues = list(last_check.get("issues") or [])
            issues.insert(0, {"severity": "error", "line": 1, "source": "liveness", "msg": stub_err, "feedback": True})
            last_check["issues"] = issues
            last_check["error_count"] = int(last_check.get("error_count") or 0) + 1
            last_check["ok"] = False
        if last_check["ok"]:
            last_code = apply_spec_header(last_code, spec, unit_name)
            last_check = check_st_against_spec(spec, last_code, unit_name=unit_name, profile=profile)
            if last_check["ok"]:
                best_ok_code = last_code
                best_ok_check = last_check
                has_feedback = any(i.get("feedback") for i in last_check.get("issues", []))
                if not has_feedback or asked_feedback or attempt >= max_repairs:
                    break
                asked_feedback = True

    if not last_check.get("ok") and best_ok_check is not None:
        last_code = best_ok_code
        last_check = best_ok_check

    return {
        "ok": bool(last_check.get("ok")),
        "st_code": last_code,
        "check": last_check,
        "repairs": repairs,
        "retries": retries,
        "provider": actual_provider,
        "model": actual_model,
        "recommended_rack": recommend_rack_from_spec(spec),
    }
