"""Live OPC UA HIL PLC Adapter & Built-in VirtualPLC OPC UA Gateway.

Completes P1 #5 on the PLC Studio Roadmap (`OPC UA Live HIL 連線驅動 3D`) using
`asyncua` and the exact NodeID convention produced by `hil_bridge.build_hil_tag_map`:
    ns=3;s="<scene_id>"."<plc_tag>"

Supports two live operating modes matching `ModbusHilPLCAdapter`:
  - `control`: Bidirectional closed-loop HIL. Virtual Factory writes 3D sensors
    (`plant_to_plc`) to the external OPC UA server and reads PLC outputs
    (`plc_to_plant`) plus optional internal state/alarm/cycle mirror nodes
    (`__state__`, `__alarm_code__`, `__cycle_count__`) to drive the 3D factory.
  - `monitor`: Non-intrusive read-only shadow mode. Local `DirectPLCAdapter`
    runs deterministic ST logic while polling the external OPC UA server to
    track output mismatches (`mismatch_count`, `mismatched_tags`) and RTT.
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import socket
import threading
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any

from asyncua import Client, Server, ua, uamethod
from asyncua.server.user_managers import User, UserManager, UserRole

from ..config import PROJECT_ROOT
from .base import BasePLCAdapter, CheckIssue, IOVariableMeta, PLCAdapterError, PLCStepResult
from .direct_adapter import DirectPLCAdapter

if TYPE_CHECKING:
    from ..wiring.mapper import WiringMap

logger = logging.getLogger(__name__)

# Silence verbose asyncua transport INFO logs during normal HIL polling
logging.getLogger("asyncua").setLevel(logging.WARNING)

HIL_META_NS_URI = "urn:plc-virtual-factory:meta"
HIL_TAG_NS_URI = "urn:plc-virtual-factory:hil"

SUPPORTED_SECURITY_POLICIES = ("None", "Basic256Sha256", "Aes128Sha256RsaOaep", "Aes256Sha256RsaPss")
SUPPORTED_SECURITY_MODES = ("None", "Sign", "SignAndEncrypt")
DEFAULT_CERT_DIR = PROJECT_ROOT / ".opcua_certs"


def _normalize_security(policy: str | None, mode: str | None) -> tuple[str, str]:
    pol_raw = (policy or "None").strip()
    pol_map = {p.lower(): p for p in SUPPORTED_SECURITY_POLICIES}
    pol = pol_map.get(pol_raw.lower())
    if not pol:
        raise PLCAdapterError(f"不支援的 OPC UA Security Policy: {policy!r}")
    mode_raw = (mode or ("None" if pol == "None" else "SignAndEncrypt")).strip()
    mode_map = {m.lower(): m for m in SUPPORTED_SECURITY_MODES}
    sec_mode = mode_map.get(mode_raw.lower())
    if not sec_mode:
        raise PLCAdapterError(f"不支援的 OPC UA Message Security Mode: {mode!r}")
    if pol == "None":
        return "None", "None"
    if sec_mode == "None":
        sec_mode = "SignAndEncrypt"
    return pol, sec_mode


def ensure_opcua_certs(
    role: str = "client",
    cert_dir: Path | None = None,
    common_name: str | None = None,
) -> tuple[Path, Path]:
    """Ensure self-signed OPC UA X.509 certificate + RSA private key PEM files exist."""
    from asyncua.crypto.cert_gen import generate_self_signed_app_certificate
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509 import DNSName, IPAddress, UniformResourceIdentifier
    from cryptography.x509.oid import ExtendedKeyUsageOID

    target_dir = Path(cert_dir) if cert_dir else DEFAULT_CERT_DIR
    target_dir.mkdir(parents=True, exist_ok=True)
    role_norm = "server" if role == "server" else "client"
    cert_path = target_dir / f"opcua_{role_norm}_cert.pem"
    key_path = target_dir / f"opcua_{role_norm}_key.pem"
    if cert_path.is_file() and key_path.is_file():
        return cert_path, key_path

    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    app_uri = "urn:freeopcua:python:server" if role_norm == "server" else "urn:freeopcua:client"
    cn = common_name or ("PLC-Virtual-Factory-OPCUA-Gateway" if role_norm == "server" else "PLC-Virtual-Factory-OPCUA-HIL")
    eku = [ExtendedKeyUsageOID.SERVER_AUTH] if role_norm == "server" else [ExtendedKeyUsageOID.CLIENT_AUTH]
    cert = generate_self_signed_app_certificate(
        private_key=private_key,
        common_name=cn,
        names={"organizationName": "PLC Virtual Factory", "countryName": "TW"},
        subject_alt_names=[
            UniformResourceIdentifier(app_uri),
            DNSName("localhost"),
            IPAddress(ipaddress.ip_address("127.0.0.1")),
        ],
        extended=eku,
        days=3650,
    )
    key_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.TraditionalOpenSSL,
        encryption_algorithm=serialization.NoEncryption(),
    )
    cert_pem = cert.public_bytes(serialization.Encoding.PEM)
    key_path.write_bytes(key_pem)
    cert_path.write_bytes(cert_pem)
    return cert_path, key_path


class _StaticUserManager(UserManager):
    """Simple username/password authenticator for embedded VirtualPLCOpcUaGateway."""

    def __init__(self, username: str, password: str) -> None:
        self._username = username
        self._password = password

    def get_user(self, iserver: Any, username: str | None = None, password: str | None = None, certificate: Any = None):
        if username == self._username and (password or "") == self._password:
            return User(role=UserRole.User)
        return None

TELEMETRY_NODES = (
    ("__state__", "INT"),
    ("__alarm_code__", "INT"),
    ("__cycle_count__", "INT"),
    ("__gateway_cycles__", "UINT"),
)


def _find_free_port(host: str = "127.0.0.1") -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        return int(s.getsockname()[1])


def _variant_type_for(data_type: str) -> ua.VariantType:
    dt = (data_type or "BOOL").upper()
    if dt == "BOOL":
        return ua.VariantType.Boolean
    if dt in ("INT",):
        return ua.VariantType.Int16
    if dt in ("UINT", "WORD"):
        return ua.VariantType.UInt16
    if dt in ("DINT",):
        return ua.VariantType.Int32
    if dt in ("UDINT", "DWORD"):
        return ua.VariantType.UInt32
    if dt == "REAL":
        return ua.VariantType.Float
    if dt == "LREAL":
        return ua.VariantType.Double
    return ua.VariantType.Float


def _coerce_value(val: Any, data_type: str) -> Any:
    dt = (data_type or "BOOL").upper()
    if dt == "BOOL":
        return bool(val)
    if dt == "INT":
        try:
            n = int(round(float(val)))
        except (TypeError, ValueError):
            n = 0
        return max(-32768, min(32767, n))
    if dt in ("UINT", "WORD"):
        try:
            n = int(round(float(val)))
        except (TypeError, ValueError):
            n = 0
        return max(0, min(65535, n))
    if dt == "DINT":
        try:
            n = int(round(float(val)))
        except (TypeError, ValueError):
            n = 0
        return max(-2147483648, min(2147483647, n))
    if dt in ("UDINT", "DWORD"):
        try:
            n = int(round(float(val)))
        except (TypeError, ValueError):
            n = 0
        return max(0, min(4294967295, n))
    try:
        return float(val)
    except (TypeError, ValueError):
        return 0.0


def _make_variant(val: Any, data_type: str) -> ua.Variant:
    vtype = _variant_type_for(data_type)
    return ua.Variant(_coerce_value(val, data_type), vtype)


def _node_id_str(scene_id: str, tag_name: str, ns_idx: int = 3) -> str:
    return f'ns={ns_idx};s="{scene_id}"."{tag_name}"'


def _extract_opcua_layout(wiring_map: WiringMap | None, scene_id: str, ns_idx: int = 3) -> dict[str, Any]:
    from .hil_bridge import build_hil_tag_map

    if wiring_map is None or not wiring_map.entries:
        return {"in_tags": [], "out_tags": [], "total_tags": 0}
    hil = build_hil_tag_map(wiring_map, scene_id)
    in_tags: list[dict[str, Any]] = []
    out_tags: list[dict[str, Any]] = []
    for r in hil["rows"]:
        nid = str(r.get("opcua_node_id") or _node_id_str(scene_id, r["plc_tag"], ns_idx))
        if ns_idx != 3 and nid.startswith("ns=3;"):
            nid = f"ns={ns_idx};" + nid[5:]
        entry = {
            "plc_tag": r["plc_tag"],
            "data_type": r["data_type"],
            "direction": r["direction"],
            "contact": r.get("contact", "NO"),
            "node_id": nid,
        }
        if r["direction"] == "plant_to_plc":
            in_tags.append(entry)
        else:
            out_tags.append(entry)
    return {"in_tags": in_tags, "out_tags": out_tags, "total_tags": len(hil["rows"])}


class _AsyncLoopThread:
    """Dedicated background asyncio event loop thread for synchronous adapter/gateway calls."""

    def __init__(self, name: str) -> None:
        self._ready = threading.Event()
        self.loop: asyncio.AbstractEventLoop | None = None
        self._thread = threading.Thread(target=self._run, name=name, daemon=True)
        self._thread.start()
        self._ready.wait(timeout=5.0)

    def _run(self) -> None:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        self.loop = loop
        self._ready.set()
        try:
            loop.run_forever()
        finally:
            pending = asyncio.all_tasks(loop)
            for t in pending:
                t.cancel()
            if pending:
                loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
            loop.close()

    def run(self, coro: Any, timeout: float = 5.0) -> Any:
        if self.loop is None or self.loop.is_closed():
            raise RuntimeError("OPC UA event loop is closed")
        fut = asyncio.run_coroutine_threadsafe(coro, self.loop)
        return fut.result(timeout=timeout)

    def stop(self) -> None:
        if self.loop is not None and not self.loop.is_closed():
            self.loop.call_soon_threadsafe(self.loop.stop)
            self._thread.join(timeout=3.0)


class OpcUaHilPLCAdapter(BasePLCAdapter):
    """Live OPC UA Hardware-in-the-Loop adapter (`control` or `monitor`)."""

    mode = "opcua_hil"

    def __init__(
        self,
        endpoint_url: str = "opc.tcp://127.0.0.1:4840",
        hil_mode: str = "control",
        namespace_index: int = 3,
        timeout_s: float = 2.0,
        wiring_map: WiringMap | None = None,
        scene_id: str = "conveyor_sorting",
        security_policy: str = "None",
        security_mode: str = "None",
        username: str = "",
        password: str = "",
        client_cert_path: str = "",
        client_key_path: str = "",
        server_cert_path: str = "",
    ) -> None:
        url = (endpoint_url or "opc.tcp://127.0.0.1:4840").strip()
        if not url.lower().startswith("opc.tcp://"):
            raise PLCAdapterError(f"無效的 OPC UA Endpoint URL: {url!r}（須以 opc.tcp:// 開頭）")
        self.endpoint_url = url
        norm_mode = (hil_mode or "control").strip().lower()
        self.hil_mode = norm_mode if norm_mode in ("control", "monitor") else "control"
        self.namespace_index = max(1, int(namespace_index))
        self.timeout_s = max(0.3, float(timeout_s))
        self.scene_id = scene_id
        self.security_policy, self.security_mode = _normalize_security(security_policy, security_mode)
        self.username = (username or "").strip()
        self._password = password or ""
        self.client_cert_path = (client_cert_path or "").strip()
        self.client_key_path = (client_key_path or "").strip()
        self.server_cert_path = (server_cert_path or "").strip()
        self._wiring_map = wiring_map
        self._layout = _extract_opcua_layout(wiring_map, scene_id, self.namespace_index)

        self._shadow = DirectPLCAdapter()
        self._bg = _AsyncLoopThread("opcua-hil-client")
        self._client: Client | None = None
        self._step_obj_node: Any = None
        self._step_method_node: Any = None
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
        self._rtt_ms: float = 0.0
        self._rtt_min_ms: float | None = None
        self._rtt_max_ms: float = 0.0
        self._rtt_sum_ms: float = 0.0
        self._rtt_samples: int = 0
        self._tx_packets: int = 0
        self._rx_packets: int = 0

    def _record_rtt(self, rtt_ms: float) -> None:
        self._rtt_ms = round(rtt_ms, 2)
        if rtt_ms <= 0.0:
            return
        self._rtt_samples += 1
        self._rtt_sum_ms += rtt_ms
        self._rtt_max_ms = max(self._rtt_max_ms, rtt_ms)
        if self._rtt_min_ms is None or rtt_ms < self._rtt_min_ms:
            self._rtt_min_ms = rtt_ms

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

    def _resolve_client_certs(self) -> tuple[str, str]:
        if self.client_cert_path and self.client_key_path:
            if not Path(self.client_cert_path).is_file():
                raise PLCAdapterError(f"找不到 OPC UA 用戶端憑證檔案: {self.client_cert_path}")
            if not Path(self.client_key_path).is_file():
                raise PLCAdapterError(f"找不到 OPC UA 用戶端私鑰檔案: {self.client_key_path}")
            return self.client_cert_path, self.client_key_path
        cert_p, key_p = ensure_opcua_certs("client")
        return str(cert_p), str(key_p)

    async def _async_connect(self) -> None:
        if self._client is not None:
            try:
                await self._client.disconnect()
            except Exception:
                pass
        client = Client(url=self.endpoint_url, timeout=self.timeout_s)
        if self.username:
            client.set_user(self.username)
            if self._password:
                client.set_password(self._password)
        if self.security_policy != "None":
            cert_p, key_p = self._resolve_client_certs()
            sec_str = f"{self.security_policy},{self.security_mode},{cert_p},{key_p}"
            if self.server_cert_path:
                if not Path(self.server_cert_path).is_file():
                    raise PLCAdapterError(f"找不到 OPC UA 伺服器憑證檔案: {self.server_cert_path}")
                sec_str += f",{self.server_cert_path}"
            await client.set_security_string(sec_str)
        t0 = time.perf_counter()
        await client.connect()
        self._record_rtt((time.perf_counter() - t0) * 1000.0)
        self._client = client
        self._tx_packets += 1
        self._rx_packets += 1
        # Detect optional built-in VirtualPLCOpcUaGateway lockstep __step__ method
        try:
            obj = client.get_node(_node_id_str(self.scene_id, "__folder__", self.namespace_index))
            meth = client.get_node(_node_id_str(self.scene_id, "__step__", self.namespace_index))
            await meth.read_browse_name()
            self._step_obj_node = obj
            self._step_method_node = meth
        except Exception:
            self._step_obj_node = None
            self._step_method_node = None

    async def _async_disconnect(self) -> None:
        if self._client is not None:
            try:
                await self._client.disconnect()
            except Exception:
                pass
            self._client = None
        self._step_obj_node = None
        self._step_method_node = None

    async def _async_write_inputs(self, values: dict[str, Any]) -> None:
        if self._client is None:
            await self._async_connect()
        assert self._client is not None
        in_tags = self._layout["in_tags"]
        if not in_tags:
            return
        nodes = [self._client.get_node(t["node_id"]) for t in in_tags]
        variants = [
            ua.DataValue(_make_variant(values.get(t["plc_tag"], False if t["data_type"].upper() == "BOOL" else 0), t["data_type"]))
            for t in in_tags
        ]
        t0 = time.perf_counter()
        try:
            await self._client.write_values(nodes, variants)
        except Exception:
            # Auto-reconnect once if gateway restarted or session expired
            await self._async_connect()
            assert self._client is not None
            nodes = [self._client.get_node(t["node_id"]) for t in in_tags]
            await self._client.write_values(nodes, variants)
        self._tx_packets += 1
        if self._step_obj_node is not None and self._step_method_node is not None:
            try:
                await self._step_obj_node.call_method(self._step_method_node, ua.Variant(2, ua.VariantType.Int16))
            except Exception:
                self._step_obj_node = None
                self._step_method_node = None
        self._record_rtt((time.perf_counter() - t0) * 1000.0)
        self._rx_packets += 1

    async def _async_read_outputs(self) -> dict[str, Any]:
        if self._client is None:
            await self._async_connect()
        assert self._client is not None
        out: dict[str, Any] = {}
        out_tags = self._layout["out_tags"]
        if out_tags:
            nodes = [self._client.get_node(t["node_id"]) for t in out_tags]
            t0 = time.perf_counter()
            try:
                vals = await self._client.read_values(nodes)
            except Exception:
                await self._async_connect()
                assert self._client is not None
                nodes = [self._client.get_node(t["node_id"]) for t in out_tags]
                vals = await self._client.read_values(nodes)
            self._record_rtt((time.perf_counter() - t0) * 1000.0)
            self._tx_packets += 1
            self._rx_packets += 1
            for t, v in zip(out_tags, vals):
                out[t["plc_tag"]] = _coerce_value(v, t["data_type"])

        # Optional internal telemetry mirror (__state__, __alarm_code__, __cycle_count__)
        try:
            t_nodes = [
                self._client.get_node(_node_id_str(self.scene_id, nm, self.namespace_index))
                for nm, _ in TELEMETRY_NODES[:3]
            ]
            t_vals = await self._client.read_values(t_nodes)
            self._tx_packets += 1
            self._rx_packets += 1
            st_val = int(t_vals[0])
            al_val = int(t_vals[1])
            cy_val = int(t_vals[2])
            self._telemetry_synced = True
            self._remote_state_raw = st_val
            self._remote_alarm_code = al_val
            self._remote_cycle_count = cy_val
            out[self._state_tag] = st_val
            out[self._alarm_tag] = al_val
            if self._cycle_tag in self._last_snapshot:
                out[self._cycle_tag] = cy_val
        except Exception:
            self._telemetry_synced = False
        return out

    def set_wiring_context(self, wiring_map: WiringMap, scene_id: str) -> None:
        with self._lock:
            self._wiring_map = wiring_map
            self.scene_id = scene_id
            self._layout = _extract_opcua_layout(wiring_map, scene_id, self.namespace_index)
            if self._connected and self._client is not None:
                try:
                    self._bg.run(self._async_connect(), timeout=self.timeout_s + 2.0)
                except Exception:
                    pass

    def check(self, code: str, profile: str = "iec") -> list[CheckIssue]:
        return self._shadow.check(code, profile=profile)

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
            self._rtt_ms = 0.0
            self._rtt_min_ms = None
            self._rtt_max_ms = 0.0
            self._rtt_sum_ms = 0.0
            self._rtt_samples = 0
            try:
                self._bg.run(self._async_connect(), timeout=self.timeout_s + 3.0)
                if self._layout["out_tags"]:
                    self._bg.run(self._async_read_outputs(), timeout=self.timeout_s + 2.0)
                self._connected = True
                self._last_error = None
            except Exception as exc:
                self._connected = False
                self._last_error = f"OPC UA 連線失敗 ({self.endpoint_url}): {exc}"
                raise PLCAdapterError(self._last_error) from exc
            return meta

    def write_inputs(self, values: dict[str, Any]) -> None:
        with self._lock:
            self._pending_inputs.update(values)
            self._shadow.write_inputs(values)
            if self.hil_mode == "control":
                try:
                    self._bg.run(self._async_write_inputs(self._pending_inputs), timeout=self.timeout_s + 2.0)
                    self._connected = True
                    self._last_error = None
                except Exception as exc:
                    self._connected = False
                    self._last_error = str(exc)
                    raise PLCAdapterError(f"OPC UA 寫入失敗: {exc}") from exc

    def step(self, cycles: int = 1) -> PLCStepResult:
        with self._lock:
            cyc = max(1, int(cycles))
            self._cycles += cyc
            self._time_ms += cyc * self._scan_ms

            if self.hil_mode == "control":
                try:
                    if self._pending_inputs:
                        self._bg.run(self._async_write_inputs(self._pending_inputs), timeout=self.timeout_s + 2.0)
                    remote_out = self._bg.run(self._async_read_outputs(), timeout=self.timeout_s + 2.0)
                    self._connected = True
                    self._last_error = None
                except Exception as exc:
                    self._connected = False
                    self._last_error = str(exc)
                    raise PLCAdapterError(f"OPC UA 掃描失敗: {exc}") from exc
                self._remote_outputs = remote_out
                snap = dict(self._last_snapshot)
                snap.update(self._pending_inputs)
                snap.update(remote_out)
                self._last_snapshot = snap
                self._mismatch_count = 0
                self._mismatched_tags = []
                return PLCStepResult(cycles=self._cycles, time_ms=self._time_ms, snapshot=dict(snap))

            # monitor mode: local shadow VirtualPLC + non-intrusive OPC UA comparison
            shadow_res = self._shadow.step(cyc)
            self._cycles = shadow_res.cycles
            self._time_ms = shadow_res.time_ms
            self._last_snapshot = dict(shadow_res.snapshot)
            try:
                remote_out = self._bg.run(self._async_read_outputs(), timeout=self.timeout_s + 2.0)
                self._connected = True
                self._last_error = None
                self._remote_outputs = remote_out
                mismatches = [
                    k for k, rv in remote_out.items()
                    if k in self._last_snapshot and self._last_snapshot[k] != rv
                ]
                self._mismatch_count = len(mismatches)
                self._mismatched_tags = mismatches
            except Exception as exc:
                self._connected = False
                self._last_error = str(exc)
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
            if self.hil_mode == "control" and self._client is not None:
                try:
                    self._last_snapshot.update(
                        self._bg.run(self._async_read_outputs(), timeout=self.timeout_s + 2.0)
                    )
                except Exception:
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
                "protocol": "opcua",
                "connected": self._connected,
                "endpoint_url": self.endpoint_url,
                "host": self.endpoint_url,
                "port": 0,
                "unit_id": self.namespace_index,
                "hil_mode": self.hil_mode,
                "rtt_ms": self._rtt_ms,
                "rtt_min_ms": round(self._rtt_min_ms, 2) if self._rtt_min_ms is not None else 0.0,
                "rtt_avg_ms": avg_rtt,
                "rtt_max_ms": round(self._rtt_max_ms, 2),
                "tx_packets": self._tx_packets,
                "rx_packets": self._rx_packets,
                "mismatch_count": self._mismatch_count,
                "mismatched_tags": list(self._mismatched_tags),
                "tag_count": self._layout["total_tags"],
                "telemetry_synced": self._telemetry_synced,
                "remote_state_raw": self._remote_state_raw,
                "remote_alarm_code": self._remote_alarm_code,
                "remote_cycle_count": self._remote_cycle_count,
                "last_error": self._last_error,
                "security_policy": self.security_policy,
                "security_mode": self.security_mode,
                "auth_mode": "username" if self.username else "anonymous",
                "username": self.username,
                "remote_outputs_sample": dict(list(self._remote_outputs.items())[:10]),
            }

    def close(self) -> None:
        with self._lock:
            self._connected = False
            try:
                self._bg.run(self._async_disconnect(), timeout=2.0)
            except Exception:
                pass
            self._bg.stop()
            self._shadow.close()


class VirtualPLCOpcUaGateway:
    """In-process VirtualPLC + `asyncua.Server` for instant OPC UA Live HIL testing."""

    def __init__(
        self,
        st_code: str,
        wiring_map: WiringMap,
        scene_id: str,
        host: str = "127.0.0.1",
        port: int = 0,
        scan_ms: int = 10,
        security_policy: str = "None",
        security_mode: str = "None",
        username: str = "",
        password: str = "",
        cert_dir: Path | None = None,
    ) -> None:
        self.host = (host or "127.0.0.1").strip()
        self.port = int(port) if int(port) > 0 else _find_free_port(self.host)
        self.endpoint_url = f"opc.tcp://{self.host}:{self.port}"
        self.scan_ms = max(5, int(scan_ms))
        self.scene_id = scene_id
        self.security_policy, self.security_mode = _normalize_security(security_policy, security_mode)
        self.username = (username or "").strip()
        self._password = password or ""
        self._cert_dir = cert_dir
        self._st_code = st_code
        self._wiring_map = wiring_map
        self._layout = _extract_opcua_layout(wiring_map, scene_id, 3)
        self._plc = DirectPLCAdapter()
        self._plc.load(st_code, scan_ms=self.scan_ms)
        self._lock = threading.RLock()
        self._bg = _AsyncLoopThread("opcua-hil-gateway")
        self._server: Server | None = None
        self._in_nodes: dict[str, tuple[Any, str]] = {}
        self._out_nodes: dict[str, tuple[Any, str]] = {}
        self._tel_nodes: dict[str, Any] = {}
        self._stop_flag = False
        self._has_input_write = False
        self._loop_task: Any = None
        self._ns_idx = 3
        self.cycles = 0
        self._last_state_raw = 0
        self._last_alarm_code = 0
        self._bg.run(self._start_server(), timeout=10.0)

    async def _start_server(self) -> None:
        user_mgr = _StaticUserManager(self.username, self._password) if self.username else None
        server = Server(user_manager=user_mgr)
        await server.init()
        server.set_endpoint(self.endpoint_url)
        server.set_server_name("PLC Virtual Factory OPC UA HIL Gateway")
        if self.username:
            server.set_identity_tokens([ua.UserNameIdentityToken])
        if self.security_policy != "None":
            srv_cert, srv_key = ensure_opcua_certs("server", cert_dir=self._cert_dir)
            await server.load_certificate(str(srv_cert))
            await server.load_private_key(str(srv_key))
            pol_type = getattr(ua.SecurityPolicyType, f"{self.security_policy}_{self.security_mode}")
            server.set_security_policy([pol_type])
        await server.register_namespace(HIL_META_NS_URI)
        self._ns_idx = await server.register_namespace(HIL_TAG_NS_URI)
        self._server = server
        await self._populate_scene_nodes()
        await server.start()
        self._loop_task = asyncio.create_task(self._periodic_loop())

    async def _populate_scene_nodes(self) -> None:
        assert self._server is not None
        objects = self._server.nodes.objects
        folder_nid = ua.NodeId(f'"{self.scene_id}"."__folder__"', self._ns_idx)
        folder = await objects.add_object(folder_nid, self.scene_id)

        self._in_nodes.clear()
        self._out_nodes.clear()
        self._tel_nodes.clear()

        for t in self._layout["in_tags"]:
            is_nc = str(t.get("contact") or "").upper() == "NC"
            init_val: Any = is_nc if t["data_type"].upper() == "BOOL" else _coerce_value(0, t["data_type"])
            nid = ua.NodeId(f'"{self.scene_id}"."{t["plc_tag"]}"', self._ns_idx)
            node = await folder.add_variable(nid, t["plc_tag"], _make_variant(init_val, t["data_type"]))
            await node.set_writable()
            self._in_nodes[t["plc_tag"]] = (node, t["data_type"])

        for t in self._layout["out_tags"]:
            init_val = False if t["data_type"].upper() == "BOOL" else _coerce_value(0, t["data_type"])
            nid = ua.NodeId(f'"{self.scene_id}"."{t["plc_tag"]}"', self._ns_idx)
            node = await folder.add_variable(nid, t["plc_tag"], _make_variant(init_val, t["data_type"]))
            self._out_nodes[t["plc_tag"]] = (node, t["data_type"])

        for nm, dtype in TELEMETRY_NODES:
            nid = ua.NodeId(f'"{self.scene_id}"."{nm}"', self._ns_idx)
            node = await folder.add_variable(nid, nm, _make_variant(0, dtype))
            self._tel_nodes[nm] = (node, dtype)

        @uamethod
        async def _step_method(_parent: Any, cycles_arg: Any) -> int:
            raw_cyc = cycles_arg.Value if isinstance(cycles_arg, ua.Variant) else cycles_arg
            cyc = max(1, min(10, int(raw_cyc or 2)))
            self._has_input_write = True
            await self._sync_plc_once(cyc)
            return int(self.cycles)

        meth_nid = ua.NodeId(f'"{self.scene_id}"."__step__"', self._ns_idx)
        await folder.add_method(
            meth_nid,
            "__step__",
            _step_method,
            [ua.VariantType.Int16],
            [ua.VariantType.Int32],
        )

    async def _sync_plc_once(self, cycles: int = 2) -> None:
        in_vals: dict[str, Any] = {}
        if self._in_nodes:
            keys = list(self._in_nodes.keys())
            nodes = [self._in_nodes[k][0] for k in keys]
            dtypes = [self._in_nodes[k][1] for k in keys]
            raw_vals = await asyncio.gather(*(n.read_value() for n in nodes))
            for k, v, dt in zip(keys, raw_vals, dtypes):
                in_vals[k] = _coerce_value(v, dt)

        with self._lock:
            self._plc.write_inputs(in_vals)
            res = self._plc.step(cycles)
            self.cycles = res.cycles
            snap = res.snapshot

        for tag_name, (node, dt) in self._out_nodes.items():
            await node.write_value(_make_variant(snap.get(tag_name, False if dt.upper() == "BOOL" else 0), dt))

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
        self._last_state_raw = _coerce_value(state_raw, "INT")
        self._last_alarm_code = _coerce_value(alarm_raw, "INT")
        await self._tel_nodes["__state__"][0].write_value(_make_variant(self._last_state_raw, "INT"))
        await self._tel_nodes["__alarm_code__"][0].write_value(_make_variant(self._last_alarm_code, "INT"))
        await self._tel_nodes["__cycle_count__"][0].write_value(_make_variant(cycle_raw, "INT"))
        await self._tel_nodes["__gateway_cycles__"][0].write_value(_make_variant(self.cycles & 0xFFFF, "UINT"))

    async def _periodic_loop(self) -> None:
        while not self._stop_flag:
            await asyncio.sleep(0.05)
            # Defer PLC scanning until real plant sensor inputs have arrived (avoids latching
            # low-pressure / low-level faults on uninitialized 0.0 analog inputs before connect)
            try:
                if self._in_nodes and self._has_input_write and not self._stop_flag:
                    await self._sync_plc_once(1)
            except Exception:
                pass

    def reload(self, st_code: str, wiring_map: WiringMap, scene_id: str) -> None:
        """Restart the embedded OPC UA namespace tree cleanly for a switched scene."""
        with self._lock:
            self._stop_flag = True
            self._st_code = st_code
            self._wiring_map = wiring_map
            self.scene_id = scene_id
            self._layout = _extract_opcua_layout(wiring_map, scene_id, self._ns_idx)
            self._plc.load(st_code, scan_ms=self.scan_ms)
            self.cycles = 0
            self._has_input_write = False

        async def _restart() -> None:
            if self._loop_task is not None:
                self._loop_task.cancel()
                try:
                    await self._loop_task
                except BaseException:
                    pass
            if self._server is not None:
                await self._server.stop()
            self._stop_flag = False
            await self._start_server()

        self._bg.run(_restart(), timeout=10.0)

    def status(self) -> dict[str, Any]:
        return {
            "running": not self._stop_flag,
            "protocol": "opcua",
            "host": self.host,
            "port": self.port,
            "endpoint_url": self.endpoint_url,
            "namespace_index": self._ns_idx,
            "scene_id": self.scene_id,
            "cycles": self.cycles,
            "tag_count": self._layout["total_tags"],
            "state_raw": self._last_state_raw,
            "alarm_code": self._last_alarm_code,
            "security_policy": self.security_policy,
            "security_mode": self.security_mode,
            "auth_required": bool(self.username),
            "username": self.username,
        }

    def close(self) -> None:
        self._stop_flag = True

        async def _shutdown() -> None:
            if self._loop_task is not None:
                self._loop_task.cancel()
                try:
                    await self._loop_task
                except BaseException:
                    pass
            if self._server is not None:
                await self._server.stop()
                self._server = None

        try:
            self._bg.run(_shutdown(), timeout=5.0)
        except Exception:
            pass
        self._bg.stop()
        self._plc.close()
