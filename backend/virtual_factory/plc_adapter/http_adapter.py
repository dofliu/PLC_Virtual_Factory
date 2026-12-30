"""HTTP PLC Adapter connecting read-only to PLC_ST_Auto's /api/sim/* endpoints."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any

from ..config import DEFAULT_PLC_HTTP_URL
from .base import BasePLCAdapter, CheckIssue, IOVariableMeta, PLCAdapterError, PLCStepResult


class HttpPLCAdapter(BasePLCAdapter):
    """Remote HTTP adapter talking to `python -m plc_st serve`."""

    mode = "http"

    def __init__(self, base_url: str = DEFAULT_PLC_HTTP_URL, timeout_s: float = 5.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout_s = timeout_s
        self._sim_id: str | None = None
        self._columns: list[str] = []
        self._meta: list[IOVariableMeta] = []
        self._known_writable: set[str] = set()
        self._pending_inputs: dict[str, Any] = {}
        self._last_snapshot: dict[str, Any] = {}
        self._cycles: int = 0
        self._time_ms: int = 0
        self._code: str = ""
        self._scan_ms: int = 10
        self._profile: str = "iec"

    def _request(self, method: str, path: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        url = f"{self.base_url}{path}"
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            method=method,
            headers={"Content-Type": "application/json; charset=utf-8"},
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_s) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            try:
                err_msg = json.loads(body).get("error", body)
            except Exception:
                err_msg = body
            raise PLCAdapterError(f"PLC HTTP {exc.code} on {path}: {err_msg}") from exc
        except Exception as exc:
            raise PLCAdapterError(
                f"Cannot reach PLC_ST_Auto HTTP server at {self.base_url}: {exc}"
            ) from exc

    def health_check(self) -> dict[str, Any]:
        return self._request("GET", "/api/version")

    def check(self, code: str, profile: str = "iec") -> list[CheckIssue]:
        res = self._request("POST", "/api/check", {"code": code, "profile": profile})
        return [
            CheckIssue(
                severity=str(item.get("severity", "error")),
                line=int(item.get("line", 0) or 0),
                msg=str(item.get("msg", "")),
                feedback=bool(item.get("feedback", False)),
            )
            for item in res.get("issues", [])
        ]

    def _row_to_snapshot(self, row: list[Any]) -> PLCStepResult:
        if len(row) < 2 or len(self._columns) != len(row):
            raise PLCAdapterError("Malformed simulation row received from PLC_ST_Auto HTTP API.")
        cycles = int(row[0])
        time_ms = int(row[1])
        snap = {col: val for col, val in zip(self._columns[2:], row[2:])}
        self._cycles = cycles
        self._time_ms = time_ms
        self._last_snapshot = snap
        return PLCStepResult(cycles=cycles, time_ms=time_ms, snapshot=dict(snap))

    def load(self, code: str, scan_ms: int = 10, profile: str = "iec") -> list[IOVariableMeta]:
        self.close()
        res = self._request(
            "POST",
            "/api/sim/start",
            {"code": code, "scan_ms": int(scan_ms), "profile": profile},
        )
        self._sim_id = res["id"]
        self._columns = list(res["columns"])
        self._code = code
        self._scan_ms = int(scan_ms)
        self._profile = profile
        self._pending_inputs = {}
        self._meta = [
            IOVariableMeta(
                name=str(m["name"]),
                type=str(m.get("type", "")),
                section=str(m.get("section", "local")),
                addr=m.get("addr"),
                const=bool(m.get("const", False)),
                retain=bool(m.get("retain", False)),
                is_global=bool(m.get("global", False)),
            )
            for m in res.get("meta", [])
        ]
        self._known_writable = {
            m.name.lower() for m in self._meta if m.section != "output" and not m.const
        }
        self._row_to_snapshot(res["row"])
        return list(self._meta)

    def write_inputs(self, values: dict[str, Any]) -> None:
        if not self._sim_id:
            raise PLCAdapterError("No active HTTP simulation session; call load() first.")
        for name, val in values.items():
            if name.lower() in self._known_writable:
                self._pending_inputs[name] = val

    def step(self, cycles: int = 1) -> PLCStepResult:
        if not self._sim_id:
            raise PLCAdapterError("No active HTTP simulation session; call load() first.")
        payload: dict[str, Any] = {
            "id": self._sim_id,
            "cycles": int(cycles),
        }
        if self._pending_inputs:
            payload["set"] = dict(self._pending_inputs)
            self._pending_inputs.clear()
        res = self._request("POST", "/api/sim/step", payload)
        rows = res.get("rows") or []
        if not rows:
            raise PLCAdapterError("Empty rows returned from /api/sim/step.")
        return self._row_to_snapshot(rows[-1])

    def snapshot(self) -> dict[str, Any]:
        return dict(self._last_snapshot)

    def get_meta(self) -> list[IOVariableMeta]:
        return list(self._meta)

    def get_cycles_and_time(self) -> tuple[int, int]:
        return self._cycles, self._time_ms

    def reset(self, warm: bool = False) -> PLCStepResult:
        if not warm and self._code:
            self.load(self._code, scan_ms=self._scan_ms, profile=self._profile)
            return PLCStepResult(
                cycles=self._cycles,
                time_ms=self._time_ms,
                snapshot=dict(self._last_snapshot),
            )
        if not self._sim_id:
            raise PLCAdapterError("No active HTTP simulation session.")
        res = self._request(
            "POST",
            "/api/sim/step",
            {"id": self._sim_id, "restart": "warm" if warm else "cold", "cycles": 1},
        )
        return self._row_to_snapshot(res["rows"][-1])

    def close(self) -> None:
        if self._sim_id:
            try:
                self._request("POST", "/api/sim/stop", {"id": self._sim_id})
            except Exception:
                pass
            self._sim_id = None
