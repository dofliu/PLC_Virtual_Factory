"""Integrated PLC_ST_Auto Advanced Modules Service (E9 RAG, E4/E6/E7 Scenario+Coverage, E8b Multi-POU)."""

from __future__ import annotations

import json
import sys
import threading
from pathlib import Path
from typing import Any

from ..config import get_plc_st_auto_path


def _ensure_plc_st() -> Path:
    root = get_plc_st_auto_path()
    root_str = str(root)
    if root_str not in sys.path:
        sys.path.insert(0, root_str)
    return root


# ---------------------------------------------------------------------------
# E9: RAG / Plant SOP Document Store
# ---------------------------------------------------------------------------
class RAGService:
    """In-memory TF-IDF VectorStore backed by vendored `plc_st.rag`."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._store: Any = None
        self._docs: list[dict[str, Any]] = []

    def _get_store(self) -> Any:
        if self._store is None:
            _ensure_plc_st()
            from plc_st.rag import VectorStore

            self._store = VectorStore()
        return self._store

    def status(self) -> dict[str, Any]:
        with self._lock:
            store = self._get_store()
            chunks = len(getattr(store, "docs", []) or [])
            return {"ok": True, "doc_count": len(self._docs), "chunk_count": chunks, "docs": list(self._docs)}

    def load_sample_sop(self) -> dict[str, Any]:
        _ensure_plc_st()
        from plc_st.rag import sample_sop

        data = sample_sop()
        added = 0
        with self._lock:
            store = self._get_store()
            existing = {d["name"] for d in self._docs}
            for doc in data.get("docs") or []:
                name = str(doc.get("name") or doc.get("file") or "SOP")
                text = str(doc.get("text") or "")
                if not text.strip() or name in existing:
                    continue
                before = len(store.docs)
                store.add_text(name, text)
                self._docs.append({"name": name, "chunks": len(store.docs) - before, "sample": True})
                existing.add(name)
                added += 1
        return {
            "ok": True,
            "added": added,
            "queries": data.get("queries") or [],
            "demo": data.get("demo") or None,
            **self.status(),
        }

    def add_document(self, name: str, text: str) -> dict[str, Any]:
        _ensure_plc_st()
        clean_name = (name or "custom_sop.md").strip()
        clean_text = (text or "").strip()
        if not clean_text:
            raise ValueError("文件內容不可為空")
        with self._lock:
            store = self._get_store()
            before = len(store.docs)
            store.add_text(clean_name, clean_text)
            n_chunks = len(store.docs) - before
            self._docs.append({"name": clean_name, "chunks": n_chunks, "sample": False})
        return {"ok": True, "added_chunks": int(n_chunks or 0), **self.status()}

    def search(self, query: str, k: int = 4) -> dict[str, Any]:
        _ensure_plc_st()
        q = (query or "").strip()
        if not q:
            return {"ok": True, "hits": []}
        with self._lock:
            store = self._get_store()
            raw_hits = store.search(q, k=max(1, min(10, int(k))))
        hits = []
        for h in raw_hits:
            if isinstance(h, dict):
                hits.append({
                    "score": round(float(h.get("score", 0.0)), 3),
                    "source": str(h.get("source") or h.get("doc") or ""),
                    "text": str(h.get("text") or ""),
                })
            elif isinstance(h, tuple) and len(h) >= 3:
                hits.append({
                    "score": round(float(h[0]), 3),
                    "source": str(h[1] or ""),
                    "text": str(h[2] or ""),
                })
            elif isinstance(h, tuple) and len(h) == 2:
                # Could be (chunk_dict, score) or (score, chunk_dict)
                if isinstance(h[0], (int, float)):
                    score, payload = float(h[0]), h[1]
                else:
                    payload, score = h[0], float(h[1])
                if isinstance(payload, dict):
                    hits.append({
                        "score": round(score, 3),
                        "source": str(payload.get("source") or ""),
                        "text": str(payload.get("text") or ""),
                    })
                else:
                    hits.append({"score": round(score, 3), "source": "", "text": str(payload)})
            else:
                hits.append({"score": 0.0, "source": "", "text": str(h)})
        return {"ok": True, "query": q, "hits": hits}

    def clear(self) -> dict[str, Any]:
        _ensure_plc_st()
        from plc_st.rag import VectorStore

        with self._lock:
            self._store = VectorStore()
            self._docs = []
        return {"ok": True, **self.status()}


# ---------------------------------------------------------------------------
# E4 / E6 / E7: Scenario Runner + CASE Coverage + Fast-Forward + Feedback
# ---------------------------------------------------------------------------
def run_st_scenario(
    *,
    st_code: str,
    scenario: dict[str, Any],
    profile: str = "iec",
    fast_forward: bool = True,
    rack_config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run deterministic scenario JSON against VirtualPLC with CASE coverage & fast-forward."""
    _ensure_plc_st()
    from plc_st.scenario import run_scenario_full

    sc = dict(scenario)
    if not fast_forward:
        sc["fast_forward"] = False
    if rack_config and "analog" not in sc:
        try:
            import plc_st.rack as rack_mod

            rk = rack_mod.build(rack_config)
            if hasattr(rk, "analog_map"):
                amap = rk.analog_map(st_code)
                if amap:
                    sc["analog"] = amap
        except Exception:
            pass

    res = run_scenario_full(st_code, sc, profile=profile)
    steps = res.get("steps") or []
    passed = sum(1 for s in steps if s.get("passed") or s.get("ok") or s.get("pass"))
    failed = len(steps) - passed
    return {
        "ok": failed == 0,
        "passed": passed,
        "failed": failed,
        "total": len(steps),
        "steps": steps,
        "coverage": res.get("coverage"),
        "fast_forward": res.get("fast_forward"),
        "feedback": res.get("feedback"),
    }


# ---------------------------------------------------------------------------
# E8b: Multi-POU Workspace (TYPE / FB / FUNCTION / PROGRAM)
# ---------------------------------------------------------------------------
def list_workspace_examples() -> list[dict[str, Any]]:
    root = _ensure_plc_st()
    samples_dir = root / "plc_st" / "samples"
    out: list[dict[str, Any]] = []
    for key, label in [
        ("tank", "儲槽轉送站 (TYPE + FB_Valve + Main)"),
        ("lift4", "四柱同步升降平台 (4 軸 FB_Axis 陣列 + S7-1200 機架)"),
        ("geothermal", "地熱閃蒸發電輔助站 (E17 多 POU 範例)"),
    ]:
        fp = samples_dir / f"workspace_{key}.json"
        if fp.is_file():
            out.append({"id": key, "name": label})
    return out


def load_workspace_example(example_id: str) -> dict[str, Any]:
    root = _ensure_plc_st()
    key = example_id if example_id in ("tank", "lift4", "geothermal") else ""
    if not key:
        raise FileNotFoundError(f"未知的工作區範例: {example_id}")
    fp = root / "plc_st" / "samples" / f"workspace_{key}.json"
    if not fp.is_file():
        raise FileNotFoundError(f"找不到工作區範例檔: {fp.name}")
    return {"ok": True, "id": key, "workspace": json.loads(fp.read_text(encoding="utf-8-sig"))}


def verify_and_merge_workspace(pous: list[dict[str, Any]], profile: str = "iec") -> dict[str, Any]:
    """Verify every POU sequentially (with optional unit scenario) and merge into one ST program."""
    _ensure_plc_st()
    import plc_st.workspace as ws_mod

    results: list[dict[str, Any]] = []
    verified_codes: list[str] = []
    all_ok = True

    for pou in pous:
        name = str(pou.get("name") or "POU")
        kind = str(pou.get("kind") or "PROGRAM").upper()
        code = str(pou.get("code") or "")
        scenario = pou.get("scenario")
        if isinstance(scenario, str) and scenario.strip():
            try:
                scenario = json.loads(scenario)
            except Exception:
                scenario = None
        verified_so_far = "\n\n".join(verified_codes)
        ver = ws_mod.verify_pou(
            code,
            kind=kind,
            name=name,
            verified=verified_so_far,
            vendor=profile,
            scenario=scenario if isinstance(scenario, dict) else None,
        )
        ok = bool(ver.get("ok", True)) if isinstance(ver, dict) else True
        if not ok:
            all_ok = False
        results.append({"name": name, "kind": kind, "ok": ok, "detail": ver})
        if ok:
            verified_codes.append(code)

    merged = ""
    merge_error = ""
    if all_ok and verified_codes:
        try:
            merged = ws_mod.merge(verified_codes)
        except Exception as exc:
            merge_error = str(exc)
            all_ok = False

    return {"ok": all_ok, "results": results, "merged_st": merged, "merge_error": merge_error}
