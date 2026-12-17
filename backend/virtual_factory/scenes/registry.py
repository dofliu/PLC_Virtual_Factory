"""Scene registry supporting built-in + dynamically hot-loaded AI custom scenes."""

from __future__ import annotations

from typing import Any, Callable

from ..ai_builder.custom_loader import discover_custom_scenes, load_custom_scene_from_dir
from ..engine.base_scene import BaseScene
from .conveyor_sorting import ConveyorSortingScene
from .gantry_pick_place import GantryPickPlaceScene
from .tank_level import TankLevelScene

SCENE_FACTORIES: dict[str, Callable[[], BaseScene]] = {
    ConveyorSortingScene.scene_id: ConveyorSortingScene,
    TankLevelScene.scene_id: TankLevelScene,
    GantryPickPlaceScene.scene_id: GantryPickPlaceScene,
}


def list_scenes() -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for sid, factory in SCENE_FACTORIES.items():
        scene = factory()
        out.append({"id": sid, "name": scene.scene_name, "is_custom": False})
    for sid, meta in discover_custom_scenes().items():
        if sid in SCENE_FACTORIES:
            continue
        out.append(
            {
                "id": sid,
                "name": meta["name"],
                "description": meta["description"],
                "created_by": meta["created_by"],
                "is_custom": True,
            }
        )
    return out


def create_scene(scene_id: str = "conveyor_sorting") -> BaseScene:
    if scene_id in SCENE_FACTORIES:
        return SCENE_FACTORIES[scene_id]()
    custom = discover_custom_scenes()
    if scene_id in custom:
        return load_custom_scene_from_dir(custom[scene_id]["dir"])
    available = list(SCENE_FACTORIES) + list(custom)
    raise KeyError(f"Unknown scene_id: {scene_id!r}. Available: {available}")
