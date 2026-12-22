"""Pure-Python RFC-compliant Modbus TCP Client, Slave Server & VirtualPLC Gateway.

Zero external dependencies: implements MBAP framing + FC01..FC06, FC15, FC16
using Python standard library (`socket`, `struct`, `threading`) so PLC Studio
can connect to real Siemens S7-1200 (MB_SERVER) / CODESYS / Modbus TCP PLCs
or launch an in-process VirtualPLC Modbus TCP Gateway for closed-loop HIL testing.
"""

from __future__ import annotations

import socket
import struct
import threading
import time
from typing import Any, Callable


class ModbusTCPError(RuntimeError):
    """Raised when a Modbus TCP connection, framing, or protocol error occurs."""


def _recv_exact(sock: socket.socket, n: int) -> bytes:
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ModbusTCPError("Modbus TCP 連線已由遠端關閉")
        buf.extend(chunk)
    return bytes(buf)


def _pack_bits(values: list[bool]) -> bytes:
    byte_count = (len(values) + 7) // 8
    out = bytearray(byte_count)
    for idx, val in enumerate(values):
        if val:
            out[idx // 8] |= 1 << (idx % 8)
    return bytes(out)


def _unpack_bits(raw: bytes, count: int) -> list[bool]:
    out: list[bool] = []
    for idx in range(count):
        b = raw[idx // 8] if (idx // 8) < len(raw) else 0
        out.append(bool((b >> (idx % 8)) & 1))
    return out


def encode_modbus_registers(value: Any, data_type: str) -> list[int]:
    """Encode a PLC value (INT/UINT/WORD/DINT/REAL) into 16-bit Modbus register words."""
    dt = (data_type or "INT").strip().upper()
    if dt == "REAL":
        raw = struct.pack(">f", float(value or 0.0))
        return list(struct.unpack(">HH", raw))
    if dt == "DINT":
        raw = struct.pack(">i", int(value or 0))
        return list(struct.unpack(">HH", raw))
    if dt in ("UINT", "WORD"):
        return [int(value or 0) & 0xFFFF]
    # Default: signed 16-bit INT
    iv = max(-32768, min(32767, int(value or 0)))
    return [iv & 0xFFFF]


def decode_modbus_registers(regs: list[int], data_type: str) -> Any:
    """Decode 16-bit Modbus register words into Python int/float according to data_type."""
    dt = (data_type or "INT").strip().upper()
    if dt == "REAL":
        r0 = regs[0] if len(regs) > 0 else 0
        r1 = regs[1] if len(regs) > 1 else 0
        return struct.unpack(">f", struct.pack(">HH", r0 & 0xFFFF, r1 & 0xFFFF))[0]
    if dt == "DINT":
        r0 = regs[0] if len(regs) > 0 else 0
        r1 = regs[1] if len(regs) > 1 else 0
        return struct.unpack(">i", struct.pack(">HH", r0 & 0xFFFF, r1 & 0xFFFF))[0]
    val = (regs[0] if regs else 0) & 0xFFFF
    if dt in ("UINT", "WORD"):
        return val
    return val - 0x10000 if val >= 0x8000 else val


class ModbusTCPClient:
    """Thread-safe synchronous Modbus TCP Master (Client)."""

    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 502,
        unit_id: int = 1,
        timeout_s: float = 1.5,
    ) -> None:
        self.host = host.strip() or "127.0.0.1"
        self.port = int(port)
        self.unit_id = max(0, min(255, int(unit_id)))
        self.timeout_s = max(0.1, float(timeout_s))
        self._sock: socket.socket | None = None
        self._lock = threading.Lock()
        self._tx_id = 0
        self.tx_packets = 0
        self.rx_packets = 0
        self.last_rtt_ms = 0.0

    @property
    def is_connected(self) -> bool:
        return self._sock is not None

    def connect(self) -> None:
        with self._lock:
            self._close_unlocked()
            try:
                sock = socket.create_connection((self.host, self.port), timeout=self.timeout_s)
                sock.settimeout(self.timeout_s)
                sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                self._sock = sock
            except OSError as exc:
                raise ModbusTCPError(f"無法連線 Modbus TCP {self.host}:{self.port} ({exc})") from exc

    def _close_unlocked(self) -> None:
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None

    def close(self) -> None:
        with self._lock:
            self._close_unlocked()

    def _transact(self, pdu: bytes) -> bytes:
        with self._lock:
            if self._sock is None:
                try:
                    sock = socket.create_connection((self.host, self.port), timeout=self.timeout_s)
                    sock.settimeout(self.timeout_s)
                    sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                    self._sock = sock
                except OSError as exc:
                    raise ModbusTCPError(f"無法連線 Modbus TCP {self.host}:{self.port} ({exc})") from exc

            self._tx_id = (self._tx_id + 1) & 0xFFFF
            tx_id = self._tx_id
            mbap = struct.pack(">HHHB", tx_id, 0, len(pdu) + 1, self.unit_id)
            t0 = time.perf_counter()
            try:
                self._sock.sendall(mbap + pdu)
                self.tx_packets += 1
                hdr = _recv_exact(self._sock, 7)
                rx_tx_id, proto_id, length, _rx_unit = struct.unpack(">HHHB", hdr)
                if proto_id != 0 or length < 2:
                    raise ModbusTCPError(f"無效 Modbus MBAP 標頭 (proto={proto_id}, len={length})")
                body = _recv_exact(self._sock, length - 1)
                self.rx_packets += 1
                self.last_rtt_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                if rx_tx_id != tx_id:
                    raise ModbusTCPError(f"Modbus Transaction ID 不符 ({rx_tx_id} != {tx_id})")
            except ModbusTCPError:
                self._close_unlocked()
                raise
            except OSError as exc:
                self._close_unlocked()
                raise ModbusTCPError(f"Modbus TCP 通訊失敗: {exc}") from exc

            fc = body[0]
            if fc & 0x80:
                exc_code = body[1] if len(body) > 1 else 0
                raise ModbusTCPError(f"Modbus 遠端例外回應 (FC={fc & 0x7F}, code=0x{exc_code:02X})")
            return body

    def read_coils(self, start_addr: int, count: int) -> list[bool]:
        if count <= 0:
            return []
        body = self._transact(struct.pack(">BHH", 1, start_addr, count))
        return _unpack_bits(body[2:], count)

    def read_discrete_inputs(self, start_addr: int, count: int) -> list[bool]:
        if count <= 0:
            return []
        body = self._transact(struct.pack(">BHH", 2, start_addr, count))
        return _unpack_bits(body[2:], count)

    def read_holding_registers(self, start_addr: int, count: int) -> list[int]:
        if count <= 0:
            return []
        body = self._transact(struct.pack(">BHH", 3, start_addr, count))
        n = min(count, body[1] // 2)
        return list(struct.unpack(f">{n}H", body[2 : 2 + n * 2]))

    def read_input_registers(self, start_addr: int, count: int) -> list[int]:
        if count <= 0:
            return []
        body = self._transact(struct.pack(">BHH", 4, start_addr, count))
        n = min(count, body[1] // 2)
        return list(struct.unpack(f">{n}H", body[2 : 2 + n * 2]))

    def write_single_coil(self, addr: int, value: bool) -> None:
        self._transact(struct.pack(">BHH", 5, addr, 0xFF00 if value else 0x0000))

    def write_single_register(self, addr: int, value: int) -> None:
        self._transact(struct.pack(">BHH", 6, addr, int(value) & 0xFFFF))

    def write_multiple_coils(self, start_addr: int, values: list[bool]) -> None:
        if not values:
            return
        packed = _pack_bits(values)
        pdu = struct.pack(">BHHB", 15, start_addr, len(values), len(packed)) + packed
        self._transact(pdu)

    def write_multiple_registers(self, start_addr: int, values: list[int]) -> None:
        if not values:
            return
        words = [int(v) & 0xFFFF for v in values]
        pdu = struct.pack(f">BHHB{len(words)}H", 16, start_addr, len(words), len(words) * 2, *words)
        self._transact(pdu)


class ModbusSlaveServer:
    """Lightweight multi-client Modbus TCP Slave Server (FC01..FC06, FC15, FC16)."""

    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 0,
        size: int = 4096,
        on_write: Callable[[int, int, int], None] | None = None,
    ) -> None:
        self.host = host
        self.size = size
        self._on_write = on_write
        self._lock = threading.RLock()
        self.coils: list[bool] = [False] * size
        self.discrete_inputs: list[bool] = [False] * size
        self.holding_registers: list[int] = [0] * size
        self.input_registers: list[int] = [0] * size

        self._srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._srv.bind((host, port))
        self._srv.listen(8)
        self._srv.settimeout(0.25)
        self.port: int = self._srv.getsockname()[1]
        self._stop = threading.Event()
        self._clients: list[socket.socket] = []
        self._thread = threading.Thread(target=self._accept_loop, daemon=True)
        self._thread.start()

    def _accept_loop(self) -> None:
        while not self._stop.is_set():
            try:
                conn, _addr = self._srv.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            conn.settimeout(2.0)
            with self._lock:
                self._clients.append(conn)
            t = threading.Thread(target=self._serve_client, args=(conn,), daemon=True)
            t.start()

    def _serve_client(self, conn: socket.socket) -> None:
        try:
            while not self._stop.is_set():
                try:
                    hdr = _recv_exact(conn, 7)
                except (ModbusTCPError, socket.timeout):
                    if self._stop.is_set():
                        break
                    continue
                tx_id, _proto, length, unit_id = struct.unpack(">HHHB", hdr)
                if length < 2:
                    break
                pdu = _recv_exact(conn, length - 1)
                resp_pdu = self._handle_pdu(pdu)
                resp = struct.pack(">HHHB", tx_id, 0, len(resp_pdu) + 1, unit_id) + resp_pdu
                conn.sendall(resp)
        except OSError:
            pass
        finally:
            try:
                conn.close()
            except OSError:
                pass

    def _handle_pdu(self, pdu: bytes) -> bytes:
        fc = pdu[0]
        with self._lock:
            if fc in (1, 2):
                start, qty = struct.unpack(">HH", pdu[1:5])
                if start + qty > self.size:
                    return struct.pack(">BB", fc | 0x80, 0x02)
                src = self.coils if fc == 1 else self.discrete_inputs
                packed = _pack_bits(src[start : start + qty])
                return struct.pack(">BB", fc, len(packed)) + packed

            if fc in (3, 4):
                start, qty = struct.unpack(">HH", pdu[1:5])
                if start + qty > self.size:
                    return struct.pack(">BB", fc | 0x80, 0x02)
                src = self.holding_registers if fc == 3 else self.input_registers
                vals = src[start : start + qty]
                return struct.pack(f">BB{len(vals)}H", fc, len(vals) * 2, *vals)

            if fc == 5:
                addr, raw_val = struct.unpack(">HH", pdu[1:5])
                if addr >= self.size:
                    return struct.pack(">BB", fc | 0x80, 0x02)
                self.coils[addr] = raw_val == 0xFF00
                if self._on_write:
                    self._on_write(fc, addr, 1)
                return pdu[:5]

            if fc == 6:
                addr, val = struct.unpack(">HH", pdu[1:5])
                if addr >= self.size:
                    return struct.pack(">BB", fc | 0x80, 0x02)
                self.holding_registers[addr] = val & 0xFFFF
                if self._on_write:
                    self._on_write(fc, addr, 1)
                return pdu[:5]

            if fc == 15:
                start, qty, byte_cnt = struct.unpack(">HHB", pdu[1:6])
                if start + qty > self.size:
                    return struct.pack(">BB", fc | 0x80, 0x02)
                bits = _unpack_bits(pdu[6 : 6 + byte_cnt], qty)
                for i, b in enumerate(bits):
                    self.coils[start + i] = b
                if self._on_write:
                    self._on_write(fc, start, qty)
                return struct.pack(">BHH", fc, start, qty)

            if fc == 16:
                start, qty, _byte_cnt = struct.unpack(">HHB", pdu[1:6])
                if start + qty > self.size:
                    return struct.pack(">BB", fc | 0x80, 0x02)
                vals = struct.unpack(f">{qty}H", pdu[6 : 6 + qty * 2])
                for i, v in enumerate(vals):
                    self.holding_registers[start + i] = v & 0xFFFF
                if self._on_write:
                    self._on_write(fc, start, qty)
                return struct.pack(">BHH", fc, start, qty)

        return struct.pack(">BB", fc | 0x80, 0x01)

    def close(self) -> None:
        self._stop.set()
        try:
            self._srv.close()
        except OSError:
            pass
        with self._lock:
            for c in self._clients:
                try:
                    c.close()
                except OSError:
                    pass
            self._clients.clear()
