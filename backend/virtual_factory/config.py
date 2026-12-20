"""Configuration for PLC Virtual Factory.

Strictly read-only reference to sibling PLC_ST_Auto repository.
"""

from __future__ import annotations

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
VENDOR_PLC_ST_AUTO_DIR = PROJECT_ROOT / "vendor" / "plc_st_auto"
EXAMPLES_DIR = PROJECT_ROOT / "examples"
CUSTOM_SCENES_DIR = PROJECT_ROOT / "custom_scenes"
FRONTEND_DIST_DIR = PROJECT_ROOT / "frontend" / "dist"


def get_plc_st_auto_path() -> Path:
    """Resolve the path to the integrated PLC_ST_Auto core.

    Priority:
      1. PLC_ST_AUTO_PATH env var (explicit override)
      2. Self-contained vendored snapshot at vendor/plc_st_auto (synced via scripts/sync_plc_st_auto.py)
      3. Sibling ../PLC_ST_Auto checkout (read-only fallback)
    """
    env_path = os.environ.get("PLC_ST_AUTO_PATH")
    if env_path:
        return Path(env_path).resolve()
    if (VENDOR_PLC_ST_AUTO_DIR / "plc_st").is_dir():
        return VENDOR_PLC_ST_AUTO_DIR.resolve()
    return (PROJECT_ROOT.parent / "PLC_ST_Auto").resolve()


def get_plc_st_auto_sync_meta() -> dict:
    """Return metadata about the synced PLC_ST_Auto core snapshot."""
    import json

    active_path = get_plc_st_auto_path()
    meta_file = active_path / "SYNC_META.json"
    if meta_file.is_file():
        try:
            data = json.loads(meta_file.read_text(encoding="utf-8"))
            data["source_mode"] = "vendored" if active_path == VENDOR_PLC_ST_AUTO_DIR.resolve() else "external"
            data["active_path"] = str(active_path)
            return data
        except Exception:
            pass
    return {
        "upstream_repo": "dofliu/PLC_ST_Auto",
        "upstream_short_commit": "external",
        "source_mode": "external",
        "active_path": str(active_path),
    }


DEFAULT_PLC_HTTP_URL = os.environ.get("PLC_ST_AUTO_HTTP_URL", "http://127.0.0.1:8765")
DEFAULT_SCAN_MS = 10
DEFAULT_PHYSICS_DT_MS = 20  # 50 Hz physics loop -> 2 PLC scans per physics tick
