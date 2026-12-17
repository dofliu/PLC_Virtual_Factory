"""Configuration for PLC Virtual Factory.

Strictly read-only reference to sibling PLC_ST_Auto repository.
"""

from __future__ import annotations

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES_DIR = PROJECT_ROOT / "examples"
CUSTOM_SCENES_DIR = PROJECT_ROOT / "custom_scenes"
FRONTEND_DIST_DIR = PROJECT_ROOT / "frontend" / "dist"


def get_plc_st_auto_path() -> Path:
    """Resolve the read-only path to PLC_ST_Auto."""
    env_path = os.environ.get("PLC_ST_AUTO_PATH")
    if env_path:
        return Path(env_path).resolve()
    return (PROJECT_ROOT.parent / "PLC_ST_Auto").resolve()


DEFAULT_PLC_HTTP_URL = os.environ.get("PLC_ST_AUTO_HTTP_URL", "http://127.0.0.1:8765")
DEFAULT_SCAN_MS = 10
DEFAULT_PHYSICS_DT_MS = 20  # 50 Hz physics loop -> 2 PLC scans per physics tick
