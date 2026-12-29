"""PLC Adapter factory and exports."""

from typing import Any

from .base import BasePLCAdapter, CheckIssue, IOVariableMeta, PLCAdapterError, PLCStepResult
from .direct_adapter import DirectPLCAdapter
from .http_adapter import HttpPLCAdapter
from .modbus_hil_adapter import ModbusHilPLCAdapter, VirtualPLCModbusGateway
from .modbus_tcp import ModbusTCPError
from .opcua_hil_adapter import OpcUaHilPLCAdapter, VirtualPLCOpcUaGateway

__all__ = [
    "BasePLCAdapter",
    "CheckIssue",
    "DirectPLCAdapter",
    "HttpPLCAdapter",
    "IOVariableMeta",
    "ModbusHilPLCAdapter",
    "ModbusTCPError",
    "OpcUaHilPLCAdapter",
    "PLCAdapterError",
    "PLCStepResult",
    "VirtualPLCModbusGateway",
    "VirtualPLCOpcUaGateway",
    "create_adapter",
]


def create_adapter(
    mode: str = "direct",
    http_url: str | None = None,
    **kwargs: Any,
) -> BasePLCAdapter:
    mode_norm = mode.strip().lower()
    if mode_norm == "direct":
        return DirectPLCAdapter()
    if mode_norm == "http":
        return HttpPLCAdapter(base_url=http_url) if http_url else HttpPLCAdapter()
    if mode_norm == "modbus_hil":
        return ModbusHilPLCAdapter(
            host=str(kwargs.get("modbus_host") or "127.0.0.1"),
            port=int(kwargs.get("modbus_port") or 502),
            unit_id=int(kwargs.get("modbus_unit_id") or 1),
            hil_mode=str(kwargs.get("hil_mode") or "control"),
            wiring_map=kwargs.get("wiring_map"),
            scene_id=str(kwargs.get("scene_id") or "conveyor_sorting"),
        )
    if mode_norm == "opcua_hil":
        return OpcUaHilPLCAdapter(
            endpoint_url=str(kwargs.get("opcua_endpoint") or "opc.tcp://127.0.0.1:4840"),
            hil_mode=str(kwargs.get("hil_mode") or "control"),
            namespace_index=int(kwargs.get("opcua_ns") or 3),
            wiring_map=kwargs.get("wiring_map"),
            scene_id=str(kwargs.get("scene_id") or "conveyor_sorting"),
        )
    raise PLCAdapterError(
        f"Unsupported PLC adapter mode: {mode!r} (expected 'direct', 'http', 'modbus_hil', or 'opcua_hil')"
    )
