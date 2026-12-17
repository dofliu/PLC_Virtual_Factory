"""PLC Adapter factory and exports."""

from .base import BasePLCAdapter, CheckIssue, IOVariableMeta, PLCAdapterError, PLCStepResult
from .direct_adapter import DirectPLCAdapter
from .http_adapter import HttpPLCAdapter

__all__ = [
    "BasePLCAdapter",
    "CheckIssue",
    "DirectPLCAdapter",
    "HttpPLCAdapter",
    "IOVariableMeta",
    "PLCAdapterError",
    "PLCStepResult",
    "create_adapter",
]


def create_adapter(mode: str = "direct", http_url: str | None = None) -> BasePLCAdapter:
    mode_norm = mode.strip().lower()
    if mode_norm == "direct":
        return DirectPLCAdapter()
    if mode_norm == "http":
        return HttpPLCAdapter(base_url=http_url) if http_url else HttpPLCAdapter()
    raise PLCAdapterError(f"Unsupported PLC adapter mode: {mode!r} (expected 'direct' or 'http')")
