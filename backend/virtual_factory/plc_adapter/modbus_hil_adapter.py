"""Live Modbus TCP HIL PLC Adapter & Built-in VirtualPLC Modbus Gateway.

Supports two live HIL operating modes using the deterministic register layout
produced by `build_hil_tag_map(wiring_map, scene_id)`:
  - `control`: Bidirectional closed-loop HIL. Virtual Factory writes 3D sensors
    (`plant_to_plc`) to Modbus Coils (`1000+`) / Holding Registers (`1000+`),
    and reads PLC outputs (`plc_to_plant`) from Modbus Coils (`0+`) / Holding
    Registers (`0+`) to drive the 3D factory in real time.
  - `monitor`: Non-intrusive read-only shadow mode. Local `DirectPLCAdapter`
    executes deterministic ST logic while polling an external Modbus TCP PLC to
    compare outputs (`mismatch_count`, `mismatched_tags`) and display RTT latency.
"""

from __future__ import annotations

import threading
import time
from typing import TYPE_CHECKING, Any

from .base import BasePLCAdapter, CheckIssue, IOVariableMeta, PLCAdapterError, PLCStepResult
from .direct_adapter import DirectPLCAdapter
from .modbus_tcp import (
    ModbusSlaveServer,
    ModbusTCPClient,
    ModbusTCPError,
    decode_modbus_registers,
    encode_modbus_registers,
)

if TYPE_CHECKING:
    from ..wiring.mapper import WiringMap


def _extract_layout(wiring_map: WiringMap | None, scene_id: str) -> dict[str, Any]:
    from .hil_bridge import build_hil_tag_map

    if wiring_map is None or not wiring_map.entries:
        return {
            "in_bools": [],
            "out_bools": [],
            "in_regs": [],
            "out_regs": [],
            "in_reg_words": 0,
            "out_reg_words": 0,
            "total_tags": 0,
        }
    hil = build_hil_tag_map(wiring_map, scene_id)
    in_bools: list[dict[str, Any]] = []
    out_bools: list[dict[str, Any]] = []
    in_regs: list[dict[str, Any]] = []
    out_regs: list[dict[str, Any]] = []
    in_words = 0
    out_words = 0
    for r in hil["rows"]:
        if r["direction"] == "plant_to_plc":
            if r["hil_rw_coil_addr"] is not None:
                in_bools.append(r)
            elif r["hil_rw_hr_addr"] is not None:
                in_regs.append(r)
                in_words += int(r.get("word_count") or 1)
        else:
            if r["hil_rw_coil_addr"] is not None:
                out_bools.append(r)
            elif r["hil_rw_hr_addr"] is not None:
                out_regs.append(r)
                out_words += int(r.get("word_count") or 1)
    return {
        "in_bools": in_bools,
        "out_bools": out_bools,
        "in_regs": in_regs,
        "out_regs": out_regs,
        "in_reg_words": in_words,
        "out_reg_words": out_words,
        "total_tags": len(hil["rows"]),
    }


class ModbusHilPLCAdapter(BasePLCAdapter):
    """Live Modbus TCP Hardware-in-the-Loop adapter (`control` or `monitor`)."""

    mode = "modbus_hil"

    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 502,
        unit_id: int = 1,
        hil_mode: str = "control",
        timeout_s: float = 1.0,
        wiring_map: WiringMap | None = None,
        scene_id: str = "conveyor_sorting",
    ) -> None:
        self.host = (host or "127.0.0.1").strip()
        self.port = int(port)
        self.unit_id = int(unit_id)
        norm_mode = (hil_mode or "control").strip().lower()
        self.hil_mode = norm_mode if norm_mode in ("control", "monitor") else "control"
        self.timeout_s = float(timeout_s)
        self.scene_id = scene_id
        self._wiring_map = wiring_map
        self._layout = _extract_layout(wiring_map, scene_id)

        self._shadow = DirectPLCAdapter()
        self._client = ModbusTCPClient(
            host=self.host,
            port=self.port,
            unit_id=self.unit_id,
            timeout_s=self.timeout_s,
        )
        self._lock = threading.RLock()
        self._pending_inputs: dict[str, Any] = {}
        self._last_snapshot: dict[str, Any] = {}
        self._cycles: int = 0
        self._time_ms: int = 0
        self._scan_ms: int = 10
        self._connected: bool = False
        self._last_error: str | None = None
        self._mismatch_count: int = 0
        self._mismatched_tags: list[str] = []
        self._remote_outputs: dict[str, Any] = {}
        self._state_tag: str = "state"
        self._alarm_tag: str = "AlarmCode"
        self._cycle_tag: str = "C_CycleCount"
        self._telemetry_synced: bool = False
        self._remote_state_raw: int | None = None
        self._remote_alarm_code: int | None = None
        self._remote_cycle_count: int | None = None
        self._rtt_min_ms: float | None = None
        self._rtt_max_ms: float = 0.0
        self._rtt_sum_ms: float = 0.0
        self._rtt_samples: int = 0

    def set_wiring_context(self, wiring_map: WiringMap, scene_id: str) -> None:
        with self._lock:
            self._wiring_map = wiring_map
            self.scene_id = scene_id
            self._layout = _extract_layout(wiring_map, scene_id)

    def connect(self) -> None:
        with self._lock:
            try:
                self._client.connect()
                self._connected = True
                self._last_error = None
            except ModbusTCPError as exc:
                self._connected = False
                self._last_error = str(exc)
                raise PLCAdapterError(str(exc)) from exc

    def check(self, code: str, profile: str = "iec") -> list[CheckIssue]:
        return self._shadow.check(code, profile=profile)

    def _refresh_telemetry_tag_names(self, meta: list[IOVariableMeta]) -> None:
        names = [m.name for m in meta]
        lower_map = {n.lower(): n for n in names}
        self._state_tag = next(
            (lower_map[k] for k in ("state", "step_no", "step", "fsm_state", "seq_step") if k in lower_map),
            "state",
        )
        self._alarm_tag = next(
            (lower_map[k] for k in ("alarmcode", "alarm_code") if k in lower_map),
            "AlarmCode",
        )
        self._cycle_tag = next(
            (
                lower_map[k]
                for k in ("c_cyclecount", "c_batchcount", "c_placedcount", "cycle_count", "cyclecount")
                if k in lower_map
            ),
            "C_CycleCount",
        )

    def _record_rtt(self) -> None:
        rtt = float(self._client.last_rtt_ms or 0.0)
        if rtt <= 0.0:
            return
        self._rtt_samples += 1
        self._rtt_sum_ms += rtt
        self._rtt_max_ms = max(self._rtt_max_ms, rtt)
        if self._rtt_min_ms is None or rtt < self._rtt_min_ms:
            self._rtt_min_ms = rtt

    def load(self, code: str, scan_ms: int = 10, profile: str = "iec") -> list[IOVariableMeta]:
        with self._lock:
            self._scan_ms = max(1, int(scan_ms))
            meta = self._shadow.load(code, scan_ms=self._scan_ms, profile=profile)
            self._refresh_telemetry_tag_names(meta)
            self._last_snapshot = self._shadow.snapshot()
            self._cycles = 0
            self._time_ms = 0
            self._telemetry_synced = False
            self._remote_state_raw = None
            self._remote_alarm_code = None
            self._remote_cycle_count = None
            self._rtt_min_ms = None
            self._rtt_max_ms = 0.0
            self._rtt_sum_ms = 0.0
            self._rtt_samples = 0
            # Verify TCP connectivity upfront when switching into modbus_hil
            try:
                if not self._client.is_connected:
                    self._client.connect()
                # Quick non-destructive read probe
                if self._layout["out_bools"]:
                    self._client.read_coils(0, len(self._layout["out_bools"]))
                    self._record_rtt()
                self._connected = True
                self._last_error = None
            except ModbusTCPError as exc:
                self._connected = False
                self._last_error = str(exc)
                raise PLCAdapterError(str(exc)) from exc
            return meta

    def write_inputs(self, values: dict[str, Any]) -> None:
        with self._lock:
            self._pending_inputs.update(values)
            self._shadow.write_inputs(values)
            if self.hil_mode == "control":
                self._push_inputs_modbus_unlocked()

    def _push_inputs_modbus_unlocked(self) -> None:
        in_bools = self._layout["in_bools"]
        in_regs = self._layout["in_regs"]
        try:
            if in_regs:
                words: list[int] = []
                for r in in_regs:
                    val = self._pending_inputs.get(r["plc_tag"], 0)
                    words.extend(encode_modbus_registers(val, r["data_type"]))
                if words:
                    self._client.write_multiple_registers(1000, words)
                    self._record_rtt()
            if in_bools:
                bits = [bool(self._pending_inputs.get(r["plc_tag"], False)) for r in in_bools]
                self._client.write_multiple_coils(1000, bits)
                self._record_rtt()
            self._connected = True
            self._last_error = None
        except ModbusTCPError as exc:
            self._connected = False
            self._last_error = str(exc)
            raise PLCAdapterError(str(exc)) from exc

    def _read_outputs_modbus_unlocked(self) -> dict[str, Any]:
        out: dict[str, Any] = {}
        out_bools = self._layout["out_bools"]
        out_regs = self._layout["out_regs"]
        out_words = self._layout["out_reg_words"]
        try:
            if out_bools:
                bits = self._client.read_coils(0, len(out_bools))
                self._record_rtt()
                for idx, r in enumerate(out_bools):
                    out[r["plc_tag"]] = bool(bits[idx]) if idx < len(bits) else False
            if out_regs and out_words > 0:
                regs = self._client.read_holding_registers(0, out_words)
                self._record_rtt()
                offset = 0
                for r in out_regs:
                    wc = int(r.get("word_count") or 1)
                    out[r["plc_tag"]] = decode_modbus_registers(regs[offset : offset + wc], r["data_type"])
                    offset += wc
            # Optional HR 2000..2003 internal FSM state / AlarmCode / CycleCount mirror
            try:
                t_regs = self._client.read_holding_registers(2000, 4)
                self._record_rtt()
                if len(t_regs) >= 3:
                    st_val = decode_modbus_registers([t_regs[0]], "INT")
                    al_val = decode_modbus_registers([t_regs[1]], "INT")
                    cy_val = decode_modbus_registers([t_regs[2]], "INT")
                    self._telemetry_synced = True
                    self._remote_state_raw = st_val
                    self._remote_alarm_code = al_val
                    self._remote_cycle_count = cy_val
                    out[self._state_tag] = st_val
                    out[self._alarm_tag] = al_val
                    if self._cycle_tag in self._last_snapshot:
                        out[self._cycle_tag] = cy_val
            except ModbusTCPError:
                # Third-party Modbus slaves without HR 2000..2003 remain fully supported
                self._telemetry_synced = False
            self._connected = True
            self._last_error = None
            return out
        except ModbusTCPError as exc:
            self._connected = False
            self._last_error = str(exc)
            raise PLCAdapterError(str(exc)) from exc

    def step(self, cycles: int = 1) -> PLCStepResult:
        with self._lock:
            cyc = max(1, int(cycles))
            self._cycles += cyc
            self._time_ms += cyc * self._scan_ms

            if self.hil_mode == "control":
                if self._pending_inputs:
                    self._push_inputs_modbus_unlocked()
                remote_out = self._read_outputs_modbus_unlocked()
                self._remote_outputs = remote_out
                snap = dict(self._last_snapshot)
                snap.update(self._pending_inputs)
                snap.update(remote_out)
                self._last_snapshot = snap
                self._mismatch_count = 0
                self._mismatched_tags = []
                return PLCStepResult(cycles=self._cycles, time_ms=self._time_ms, snapshot=dict(snap))

            # monitor mode: run local shadow VirtualPLC and compare non-intrusively against external Modbus PLC
            shadow_res = self._shadow.step(cyc)
            self._cycles = shadow_res.cycles
            self._time_ms = shadow_res.time_ms
            self._last_snapshot = dict(shadow_res.snapshot)
            try:
                remote_out = self._read_outputs_modbus_unlocked()
                self._remote_outputs = remote_out
                mismatches = [
                    k for k, rv in remote_out.items()
                    if k in self._last_snapshot and self._last_snapshot[k] != rv
                ]
                self._mismatch_count = len(mismatches)
                self._mismatched_tags = mismatches
            except PLCAdapterError:
                # Non-intrusive monitor keeps local twin running and surfaces last_error in telemetry
                pass
            return PLCStepResult(
                cycles=self._cycles,
                time_ms=self._time_ms,
                snapshot=dict(self._last_snapshot),
            )

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._last_snapshot)

    def get_meta(self) -> list[IOVariableMeta]:
        return self._shadow.get_meta()

    def get_cycles_and_time(self) -> tuple[int, int]:
        with self._lock:
            return self._cycles, self._time_ms

    def reset(self, warm: bool = False) -> PLCStepResult:
        with self._lock:
            self._cycles = 0
            self._time_ms = 0
            self._pending_inputs.clear()
            res = self._shadow.reset(warm=warm)
            self._last_snapshot = dict(res.snapshot)
            if self.hil_mode == "control" and self._client.is_connected:
                # Re-sync initial outputs without blanking NC safety contacts to FALSE
                try:
                    self._last_snapshot.update(self._read_outputs_modbus_unlocked())
                except PLCAdapterError:
                    pass
            return PLCStepResult(cycles=0, time_ms=0, snapshot=dict(self._last_snapshot))

    def get_timers(self) -> list[dict[str, Any]]:
        return self._shadow.get_timers()

    def get_enum_label(self, var_name: str, value: Any) -> str | None:
        return self._shadow.get_enum_label(var_name, value)

    def get_hil_status(self) -> dict[str, Any]:
        with self._lock:
            avg_rtt = round(self._rtt_sum_ms / self._rtt_samples, 2) if self._rtt_samples > 0 else 0.0
            return {
                "connected": self._connected,
                "host": self.host,
                "port": self.port,
                "unit_id": self.unit_id,
                "hil_mode": self.hil_mode,
                "rtt_ms": self._client.last_rtt_ms,
                "rtt_min_ms": round(self._rtt_min_ms, 2) if self._rtt_min_ms is not None else 0.0,
                "rtt_avg_ms": avg_rtt,
                "rtt_max_ms": round(self._rtt_max_ms, 2),
                "tx_packets": self._client.tx_packets,
                "rx_packets": self._client.rx_packets,
                "mismatch_count": self._mismatch_count,
                "mismatched_tags": list(self._mismatched_tags),
                "tag_count": self._layout["total_tags"],
                "telemetry_synced": self._telemetry_synced,
                "remote_state_raw": self._remote_state_raw,
                "remote_alarm_code": self._remote_alarm_code,
                "remote_cycle_count": self._remote_cycle_count,
                "last_error": self._last_error,
                "remote_outputs_sample": dict(list(self._remote_outputs.items())[:10]),
            }

    def close(self) -> None:
        with self._lock:
            self._connected = False
            self._client.close()
            self._shadow.close()


class VirtualPLCModbusGateway:
    """In-process VirtualPLC + Modbus TCP Slave Server for instant closed-loop HIL testing."""

    def __init__(
        self,
        st_code: str,
        wiring_map: WiringMap,
        scene_id: str,
        host: str = "127.0.0.1",
        port: int = 0,
        scan_ms: int = 10,
    ) -> None:
        self.host = host
        self.scan_ms = max(5, int(scan_ms))
        self.scene_id = scene_id
        self._layout = _extract_layout(wiring_map, scene_id)
        self._plc = DirectPLCAdapter()
        self._plc.load(st_code, scan_ms=self.scan_ms)
        self._lock = threading.RLock()
        self._dirty = threading.Event()
        self._stop = threading.Event()
        self._has_input_write = False
        self._last_write_sync_ts = 0.0
        self.cycles = 0

        def _on_write(fc: int, addr: int, _cnt: int) -> None:
            if addr >= 1000:
                self._has_input_write = True
                # When both in_regs (FC16) and in_bools (FC15) are sent in a scan,
                # defer PLC scan until in_bools arrives so analog+bool stay lockstep 1:1.
                if fc in (6, 16) and self._layout["in_bools"]:
                    return
                try:
                    self._sync_plc_once()
                    self._last_write_sync_ts = time.monotonic()
                except Exception:
                    pass

        self._server = ModbusSlaveServer(
            host=host,
            port=port,
            size=4096,
            on_write=_on_write,
        )
        self.port = self._server.port
        self._init_safe_input_defaults()
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def _init_safe_input_defaults(self) -> None:
        """Seed NC safety contacts to TRUE before the first client frame arrives."""
        with self._server._lock:
            for idx, r in enumerate(self._layout["in_bools"]):
                is_nc = str(r.get("contact") or "").upper() == "NC"
                self._server.coils[1000 + idx] = is_nc
                self._server.discrete_inputs[idx] = is_nc

    def reload(self, st_code: str, wiring_map: WiringMap, scene_id: str) -> None:
        with self._lock:
            self.scene_id = scene_id
            self._layout = _extract_layout(wiring_map, scene_id)
            self._plc.load(st_code, scan_ms=self.scan_ms)
            self.cycles = 0
            self._has_input_write = False
            self._init_safe_input_defaults()

    def _sync_plc_once(self) -> None:
        with self._lock, self._server._lock:
            in_vals: dict[str, Any] = {}
            for idx, r in enumerate(self._layout["in_bools"]):
                b = bool(self._server.coils[1000 + idx])
                self._server.discrete_inputs[idx] = b
                in_vals[r["plc_tag"]] = b

            offset = 0
            for r in self._layout["in_regs"]:
                wc = int(r.get("word_count") or 1)
                regs = self._server.holding_registers[1000 + offset : 1000 + offset + wc]
                for w_i, w_v in enumerate(regs):
                    self._server.input_registers[offset + w_i] = w_v
                in_vals[r["plc_tag"]] = decode_modbus_registers(regs, r["data_type"])
                offset += wc

            self._plc.write_inputs(in_vals)
            res = self._plc.step(2)
            self.cycles = res.cycles
            snap = res.snapshot

            for idx, r in enumerate(self._layout["out_bools"]):
                self._server.coils[idx] = bool(snap.get(r["plc_tag"], False))

            out_offset = 0
            for r in self._layout["out_regs"]:
                wc = int(r.get("word_count") or 1)
                words = encode_modbus_registers(snap.get(r["plc_tag"], 0), r["data_type"])
                for w_i in range(wc):
                    self._server.holding_registers[out_offset + w_i] = words[w_i] if w_i < len(words) else 0
                out_offset += wc

            # Mirror internal FSM state enum, AlarmCode, CycleCount & cycles into HR 2000..2003
            lower_snap = {str(k).lower(): v for k, v in snap.items()}
            state_raw = next(
                (lower_snap[k] for k in ("state", "step_no", "step", "fsm_state", "seq_step") if k in lower_snap),
                0,
            )
            alarm_raw = lower_snap.get("alarmcode", lower_snap.get("alarm_code", 0))
            cycle_raw = next(
                (
                    lower_snap[k]
                    for k in ("c_cyclecount", "c_batchcount", "c_placedcount", "cycle_count", "cyclecount")
                    if k in lower_snap
                ),
                0,
            )
            self._server.holding_registers[2000] = encode_modbus_registers(state_raw, "INT")[0]
            self._server.holding_registers[2001] = encode_modbus_registers(alarm_raw, "INT")[0]
            self._server.holding_registers[2002] = encode_modbus_registers(cycle_raw, "INT")[0]
            self._server.holding_registers[2003] = int(self.cycles) & 0xFFFF

    def _loop(self) -> None:
        interval = max(0.02, self.scan_ms / 1000.0)
        while not self._stop.is_set():
            self._dirty.wait(timeout=interval)
            self._dirty.clear()
            if self._stop.is_set() or not self._has_input_write:
                continue
            # Only step asynchronously if no synchronous client write drove a scan recently
            if time.monotonic() - self._last_write_sync_ts < max(0.06, interval * 3.0):
                continue
            try:
                self._sync_plc_once()
            except Exception:
                pass

    def status(self) -> dict[str, Any]:
        with self._server._lock:
            state_raw = decode_modbus_registers([self._server.holding_registers[2000]], "INT")
            alarm_raw = decode_modbus_registers([self._server.holding_registers[2001]], "INT")
        return {
            "running": not self._stop.is_set(),
            "host": self.host,
            "port": self.port,
            "scene_id": self.scene_id,
            "cycles": self.cycles,
            "tag_count": self._layout["total_tags"],
            "telemetry_hr_base": 2000,
            "state_raw": state_raw,
            "alarm_code": alarm_raw,
        }

    def close(self) -> None:
        self._stop.set()
        self._dirty.set()
        self._server.close()
        self._plc.close()
