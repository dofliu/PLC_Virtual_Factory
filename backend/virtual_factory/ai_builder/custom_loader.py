"""Dynamic discovery & hot-loader for self-contained AI-generated custom scenes.

Each generated custom scene package lives under `custom_scenes/<scene_id>/`:
  - manifest.json
  - program.st
  - wiring_map.json
  - physics.py          (defines a subclass of DynamicCustomScene)
  - cell_3d_plugin.js   (defines buildCustomCell(THREE, ctx))
"""

from __future__ import annotations

import importlib.util
import json
import re
import shutil
import sys
import uuid
from pathlib import Path
from typing import Any

from ..config import CUSTOM_SCENES_DIR
from ..engine.base_scene import BaseScene
from ..engine.dynamic_scene import DynamicCustomScene

_VALID_SLUG_RE = re.compile(r"^[a-z][a-z0-9_]{1,48}$")
_REQUIRED_FILES = ("manifest.json", "program.st", "wiring_map.json", "physics.py", "cell_3d_plugin.js")


def is_valid_scene_slug(scene_id: str) -> bool:
    return bool(_VALID_SLUG_RE.fullmatch(scene_id))


def discover_custom_scenes() -> dict[str, dict[str, Any]]:
    """Scan `custom_scenes/` for valid self-contained custom scene packages."""
    out: dict[str, dict[str, Any]] = {}
    root = CUSTOM_SCENES_DIR
    if not root.is_dir():
        return out
    for child in sorted(root.iterdir()):
        if not child.is_dir() or not is_valid_scene_slug(child.name):
            continue
        if not all((child / f).is_file() for f in _REQUIRED_FILES):
            continue
        try:
            manifest = json.loads((child / "manifest.json").read_text(encoding="utf-8"))
        except Exception:
            continue
        sid = child.name
        out[sid] = {
            "id": sid,
            "name": str(manifest.get("scene_name") or sid),
            "description": str(manifest.get("description") or ""),
            "is_custom": True,
            "dir": child,
            "created_by": str(manifest.get("created_by") or "AI Builder"),
        }
    return out


def load_custom_scene_from_dir(scene_dir: Path) -> BaseScene:
    """Dynamically import `physics.py` from `scene_dir` and instantiate its DynamicCustomScene."""
    scene_dir = Path(scene_dir).resolve()
    physics_file = scene_dir / "physics.py"
    if not physics_file.is_file():
        raise FileNotFoundError(f"Missing physics.py in {scene_dir}")

    mod_name = f"vf_custom_scene_{scene_dir.name}_{uuid.uuid4().hex[:8]}"
    spec = importlib.util.spec_from_file_location(mod_name, str(physics_file))
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load module spec for {physics_file}")

    module = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = module
    try:
        spec.loader.exec_module(module)
        # Find concrete subclass of DynamicCustomScene (or BaseScene)
        target_cls: type[BaseScene] | None = None
        for attr in vars(module).values():
            if (
                isinstance(attr, type)
                and issubclass(attr, DynamicCustomScene)
                and attr is not DynamicCustomScene
            ):
                target_cls = attr
                break
        if target_cls is None:
            raise RuntimeError("physics.py must define a subclass of DynamicCustomScene")
        return target_cls(scene_dir)  # type: ignore[call-arg]
    finally:
        sys.modules.pop(mod_name, None)


def delete_custom_scene_package(scene_id: str) -> bool:
    """Safely delete an AI-generated custom scene directory under custom_scenes/."""
    if not is_valid_scene_slug(scene_id):
        raise ValueError(f"Invalid scene_id: {scene_id}")
    root = CUSTOM_SCENES_DIR.resolve()
    target = (root / scene_id).resolve()
    if not str(target).startswith(str(root)) or not target.is_dir():
        return False
    # Never delete non-package folders (like built-in gantry_pick_place which has no manifest.json)
    if not (target / "manifest.json").is_file():
        raise ValueError(f"Scene '{scene_id}' is a built-in scene and cannot be deleted.")
    shutil.rmtree(target)
    return True
