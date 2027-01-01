"""Multi-provider LLM client supporting Anthropic, OpenAI, and Google Gemini.

Dynamically queries each provider's live `/models` API (with TTL cache + force
refresh) so the UI always lists the newest non-retired models automatically.
Never logs or exposes raw API keys.
"""

from __future__ import annotations

import os
import re
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable


class LLMError(RuntimeError):
    """Raised when an LLM API request fails or is misconfigured."""

    def __init__(
        self,
        message: str,
        *,
        status: int | None = None,
        temporary: bool = False,
        retry_after: float | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.temporary = temporary
        self.retry_after = retry_after


# Fallback defaults used ONLY when a provider has no API key or live fetch fails
PROVIDER_FALLBACK: list[dict[str, Any]] = [
    {
        "id": "anthropic",
        "label": "Anthropic Claude",
        "env_vars": ["ANTHROPIC_API_KEY"],
        "default_model": "claude-sonnet-5-5",
        "models": [
            "claude-sonnet-5-5",
            "claude-opus-5-5",
            "claude-haiku-5-5",
            "claude-sonnet-5",
            "claude-opus-5",
            "claude-sonnet-4-6",
        ],
    },
    {
        "id": "openai",
        "label": "OpenAI",
        "env_vars": ["OPENAI_API_KEY"],
        "default_model": "gpt-5.4",
        "models": [
            "gpt-5.4",
            "gpt-5.4-mini",
            "gpt-5.3-codex",
            "gpt-5.2",
            "gpt-4.1",
        ],
    },
    {
        "id": "gemini",
        "label": "Google Gemini",
        "env_vars": ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
        "default_model": "gemini-4-carbon",
        "models": [
            "gemini-4-carbon",
            "gemini-4-neon",
            "gemini-4-hydrogen",
            "gemini-3.8-flash",
            "gemini-2.5-pro",
        ],
    },
]

_PROVIDER_BY_ID = {p["id"]: p for p in PROVIDER_FALLBACK}
_CACHE_LOCK = threading.RLock()
_LIVE_CACHE: dict[str, tuple[float, list[str], str]] = {}  # provider -> (ts, models, default)
_CACHE_TTL_S = 600.0  # 10 minutes


@dataclass
class LLMResponse:
    provider: str
    model: str
    text: str
    elapsed_s: float
    retries: list[dict[str, Any]] = field(default_factory=list)


def _get_plc_st_llm():
    """Lazily import vendored `plc_st.llm` (QA5 retry & error classification helpers)."""
    import sys

    from ..config import get_plc_st_auto_path

    root_str = str(get_plc_st_auto_path())
    if root_str not in sys.path:
        sys.path.insert(0, root_str)
    import plc_st.llm as plc_llm

    return plc_llm


def _resolve_api_key(provider: str, override: str | None = None) -> str:
    if override and override.strip():
        return override.strip()
    spec = _PROVIDER_BY_ID.get(provider)
    if not spec:
        raise LLMError(f"不支援的 LLM 供應商: {provider}")
    for env_name in spec["env_vars"]:
        val = os.environ.get(env_name)
        if val and val.strip():
            return val.strip()
    raise LLMError(
        f"找不到 {spec['label']} API 金鑰，請設定環境變數 {' / '.join(spec['env_vars'])} 或於介面輸入。"
    )


def _version_tuple(model_id: str) -> tuple[int, ...]:
    nums = [int(x) for x in re.findall(r"\d+", model_id)]
    # Ignore 8-digit date suffixes like 20251001 when comparing major/minor versions
    return tuple(n for n in nums if n < 1000)[:4]


def _fetch_live_models_for_provider(provider: str, api_key: str) -> tuple[list[str], str]:
    """Query the provider's live model catalog API and return (newest_models, default_model)."""
    if provider == "anthropic":
        import anthropic

        client = anthropic.Anthropic(api_key=api_key, timeout=12.0)
        raw = list(client.models.list(limit=30).data)
        # Anthropic returns newest first; filter to claude chat models
        ids = [m.id for m in raw if getattr(m, "id", "").startswith("claude-")]
        if not ids:
            raise RuntimeError("No claude models returned")
        # Prefer latest sonnet as balanced fast/quality default
        sonnets = [m for m in ids if "sonnet" in m]
        sonnets.sort(key=_version_tuple, reverse=True)
        default = sonnets[0] if sonnets else ids[0]
        # Keep top 12 newest
        return ids[:12], default

    if provider == "openai":
        import openai

        client = openai.OpenAI(api_key=api_key, timeout=12.0)
        raw = list(client.models.list().data)
        exclude = (
            "audio",
            "realtime",
            "transcribe",
            "tts",
            "whisper",
            "embedding",
            "dall-e",
            "sora",
            "moderation",
            "search",
            "image",
            "babbage",
            "davinci",
            "omni-",
            "instruct",
            "-healthcare",
        )
        dated_re = re.compile(r"-\d{4}-\d{2}-\d{2}$")
        candidates = []
        for m in raw:
            mid = getattr(m, "id", "")
            if not mid.startswith(("gpt-", "o1", "o3", "o4")):
                continue
            if any(bad in mid.lower() for bad in exclude):
                continue
            created = int(getattr(m, "created", 0) or 0)
            candidates.append((created, _version_tuple(mid), not bool(dated_re.search(mid)), mid))
        # Sort by version desc, alias before dated snapshot, created desc
        candidates.sort(key=lambda x: (x[1], x[2], x[0]), reverse=True)
        seen: list[str] = []
        for _, _, is_alias, mid in candidates:
            # Skip dated duplicate if base alias already included
            base = dated_re.sub("", mid)
            if not is_alias and base in seen:
                continue
            if mid not in seen:
                seen.append(mid)
            if len(seen) >= 14:
                break
        if not seen:
            raise RuntimeError("No OpenAI chat models returned")
        # Pick newest non-pro/non-codex/non-astra flagship gpt-5/gpt-6 model as default
        preferred = [
            m
            for m in seen
            if m.startswith("gpt-")
            and "pro" not in m
            and "codex" not in m
            and "astra" not in m
            and "mini" not in m
            and "nano" not in m
        ]
        default = preferred[0] if preferred else seen[0]
        return seen, default

    if provider == "gemini":
        from google import genai

        client = genai.Client(api_key=api_key)
        exclude = (
            "embedding",
            "imagen",
            "veo",
            "tts",
            "image",
            "nano-banana",
            "aqa",
            "robotics",
            "computer-use",
            "deep-research",
            "live",
            "audio",
            "customtools",
            "gemini-4-argon",
        )
        ids: list[str] = []
        for m in client.models.list():
            name = (getattr(m, "name", "") or "").replace("models/", "")
            if not name.startswith("gemini-"):
                continue
            if any(bad in name.lower() for bad in exclude):
                continue
            # Only keep Gemini 2.5+ and 3.x/4.x active generations
            ver = _version_tuple(name)
            if not ver or (ver[0] < 2) or (ver[0] == 2 and len(ver) > 1 and ver[1] < 5):
                continue
            if name not in ids:
                ids.append(name)
        ids.sort(
            key=lambda m: (
                _version_tuple(m),
                "carbon" in m,
                "neon" in m,
                "pro" in m,
                "lite" not in m,
            ),
            reverse=True,
        )
        if not ids:
            raise RuntimeError("No active Gemini models returned")
        # Prefer newest non-lite model
        non_lite = [m for m in ids if "lite" not in m]
        default = non_lite[0] if non_lite else ids[0]
        return ids[:12], default

    raise LLMError(f"不支援的供應商: {provider}")


def get_provider_catalog(refresh: bool = False) -> list[dict[str, Any]]:
    """Return provider metadata with LIVE-fetched newest models (cached 10 min, never exposes keys)."""
    now = time.time()
    out: list[dict[str, Any]] = []
    for p in PROVIDER_FALLBACK:
        pid = p["id"]
        env_key = ""
        for e in p["env_vars"]:
            val = (os.environ.get(e) or "").strip()
            if val:
                env_key = val
                break
        has_key = bool(env_key)
        models = list(p["models"])
        default_model = p["default_model"]
        live_fetched = False

        if has_key:
            with _CACHE_LOCK:
                cached = _LIVE_CACHE.get(pid)
            if not refresh and cached and (now - cached[0]) < _CACHE_TTL_S:
                models = list(cached[1])
                default_model = cached[2]
                live_fetched = True
            else:
                try:
                    live_models, live_default = _fetch_live_models_for_provider(pid, env_key)
                    with _CACHE_LOCK:
                        _LIVE_CACHE[pid] = (now, live_models, live_default)
                    models = list(live_models)
                    default_model = live_default
                    live_fetched = True
                except Exception:
                    # Keep fallback cleanly if offline / transient network issue
                    pass

        out.append(
            {
                "id": pid,
                "label": p["label"],
                "env_var": p["env_vars"][0],
                "has_env_key": has_key,
                "live_fetched": live_fetched,
                "default_model": default_model,
                "models": models,
            }
        )
    return out


def _resolve_default_model(provider: str) -> str:
    """Use the live-fetched newest default model when available."""
    with _CACHE_LOCK:
        cached = _LIVE_CACHE.get(provider)
    if cached and (time.time() - cached[0]) < _CACHE_TTL_S:
        return cached[2]
    # Populate cache once on demand
    for item in get_provider_catalog(refresh=False):
        if item["id"] == provider:
            return item["default_model"]
    return _PROVIDER_BY_ID[provider]["default_model"]


def call_llm(
    *,
    provider: str,
    system_prompt: str,
    user_prompt: str,
    model: str | None = None,
    api_key: str | None = None,
    base_url: str | None = None,
    max_tokens: int = 8192,
    temperature: float = 0.2,
    on_retry: Callable[[dict[str, Any]], None] | None = None,
    max_retries: int | None = None,
) -> LLMResponse:
    """Invoke Anthropic, OpenAI, or Google Gemini and return raw text completion.

    Uses vendored `plc_st.llm.with_retry` (QA5) for HTTP 429 / 5xx transient
    errors while never retrying hopeless quota/limit errors or request timeouts.
    """
    prov = (provider or "anthropic").strip().lower()
    if prov not in _PROVIDER_BY_ID:
        raise LLMError(f"不支援的 LLM 供應商: {prov}")
    spec = _PROVIDER_BY_ID[prov]
    key = _resolve_api_key(prov, api_key)
    chosen_model = (model or "").strip() or _resolve_default_model(prov)
    plc_llm = _get_plc_st_llm()
    retry_log: list[dict[str, Any]] = []

    def _notify_retry(info: dict[str, Any]) -> None:
        if info.get("wait_s"):
            retry_log.append({"status": info.get("status"), "wait_s": info["wait_s"]})
        if on_retry is not None:
            on_retry(info)

    def _invoke_once() -> str:
        try:
            if prov == "anthropic":
                import anthropic

                kwargs: dict[str, Any] = {"api_key": key, "timeout": 300.0, "max_retries": 0}
                if base_url and base_url.strip():
                    kwargs["base_url"] = base_url.strip()
                client = anthropic.Anthropic(**kwargs)
                create_kwargs: dict[str, Any] = {
                    "model": chosen_model,
                    "max_tokens": max(max_tokens, 20000),
                    "system": system_prompt,
                    "messages": [{"role": "user", "content": user_prompt}],
                }
                if "haiku" in chosen_model or any(tok in chosen_model for tok in ("4-6", "4-7", "4-8")):
                    create_kwargs["thinking"] = {"type": "disabled"}
                elif "-5" in chosen_model:
                    create_kwargs["thinking"] = {"type": "between_tools"}

                def _run_stream(req_args: dict[str, Any]):
                    with client.messages.stream(**req_args) as stream:
                        return stream.get_final_message()

                try:
                    msg = _run_stream(create_kwargs)
                except Exception as first_err:
                    if "thinking" in str(first_err).lower():
                        if create_kwargs.get("thinking", {}).get("type") == "between_tools":
                            create_kwargs["thinking"] = {"type": "disabled"}
                            try:
                                msg = _run_stream(create_kwargs)
                            except Exception:
                                create_kwargs.pop("thinking", None)
                                msg = _run_stream(create_kwargs)
                        else:
                            create_kwargs.pop("thinking", None)
                            msg = _run_stream(create_kwargs)
                    else:
                        raise
                parts = [b.text for b in msg.content if getattr(b, "type", "") == "text"]
                result_text = "\n".join(parts).strip()
                if not result_text and create_kwargs.get("thinking", {}).get("type") != "disabled":
                    # Fallback if model spent entire output budget on thinking blocks
                    create_kwargs["thinking"] = {"type": "disabled"}
                    try:
                        msg = _run_stream(create_kwargs)
                        parts = [b.text for b in msg.content if getattr(b, "type", "") == "text"]
                        result_text = "\n".join(parts).strip()
                    except Exception:
                        pass
                return result_text

            if prov == "openai":
                import openai

                kwargs = {"api_key": key, "timeout": 180.0, "max_retries": 0}
                if base_url and base_url.strip():
                    kwargs["base_url"] = base_url.strip()
                client = openai.OpenAI(**kwargs)
                uses_completion_tokens = chosen_model.startswith(("o1", "o3", "o4", "gpt-5", "gpt-6", "gpt-7"))
                req_kwargs: dict[str, Any] = {
                    "model": chosen_model,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                }
                if uses_completion_tokens:
                    req_kwargs["max_completion_tokens"] = max(max_tokens, 20000)
                else:
                    req_kwargs["max_tokens"] = max_tokens
                    req_kwargs["temperature"] = temperature
                resp = client.chat.completions.create(**req_kwargs)
                return (resp.choices[0].message.content or "").strip()

            if prov == "gemini":
                from google import genai
                from google.genai import types

                http_opts = types.HttpOptions(timeout=180_000)
                client = genai.Client(api_key=key, http_options=http_opts)
                resp = client.models.generate_content(
                    model=chosen_model,
                    contents=user_prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=system_prompt,
                        temperature=temperature,
                        max_output_tokens=max(max_tokens, 16384),
                    ),
                )
                return (resp.text or "").strip()

            raise LLMError(f"未實作供應商: {prov}")
        except LLMError:
            raise
        except Exception as exc:
            raw_code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
            try:
                status_code = int(raw_code) if raw_code is not None else None
            except (TypeError, ValueError):
                status_code = None
            body_detail = ""
            resp_headers: dict[str, Any] = {}
            resp_obj = getattr(exc, "response", None)
            if resp_obj is not None:
                try:
                    body_detail = getattr(resp_obj, "text", "") or ""
                except Exception:
                    body_detail = ""
                try:
                    resp_headers = dict(getattr(resp_obj, "headers", None) or {})
                except Exception:
                    resp_headers = {}
            if not resp_headers and getattr(exc, "headers", None):
                try:
                    resp_headers = dict(getattr(exc, "headers", None) or {})
                except Exception:
                    resp_headers = {}
            msg_json = getattr(exc, "message", None)
            extra_parts = []
            if status_code:
                extra_parts.append(f"HTTP {status_code}")
            if msg_json and str(msg_json) not in str(exc):
                extra_parts.append(str(msg_json))
            if body_detail:
                extra_parts.append(body_detail[:300])
            suffix = f" [{' | '.join(extra_parts)}]" if extra_parts else ""
            full_msg = f"{spec['label']} ({chosen_model}) 呼叫失敗{suffix}: {exc}"
            combined_body = f"{body_detail}\n{msg_json or ''}\n{exc}"
            is_temp = bool(status_code and plc_llm._is_temporary(status_code, combined_body, resp_headers))
            retry_after = plc_llm._retry_after(resp_headers, combined_body) if is_temp else None
            if is_temp:
                transient = plc_llm.LLMError(full_msg)
                transient.status = status_code
                transient.temporary = True
                transient.retry_after = retry_after
                raise transient from exc
            raise LLMError(full_msg, status=status_code, temporary=False) from exc

    t0 = time.perf_counter()
    try:
        text = plc_llm.with_retry(_invoke_once, _notify_retry, max_retries)
    except plc_llm.LLMError as exc:
        raise LLMError(
            str(exc),
            status=getattr(exc, "status", None),
            temporary=bool(getattr(exc, "temporary", False)),
            retry_after=getattr(exc, "retry_after", None),
        ) from exc

    if not text:
        raise LLMError(f"{spec['label']} ({chosen_model}) 回傳空內容")

    return LLMResponse(
        provider=prov,
        model=chosen_model,
        text=text,
        elapsed_s=round(time.perf_counter() - t0, 2),
        retries=retry_log,
    )
