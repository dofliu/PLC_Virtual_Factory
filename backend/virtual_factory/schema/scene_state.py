"""Standardized Renderer-Agnostic SceneState JSON Schema (2D Canvas & 3D Three.js).

All coordinates use right-handed metric 3D space [x, y, z] in meters:
  - x: conveyor travel direction (infeed -> outfeed)
  - y: lateral axis (-y actuator side, +y reject chute side)
  - z: vertical height above floor (0.0m = floor)
"""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field

Vec3 = tuple[float, float, float]


class WorldBounds(BaseModel):
    min: Vec3
    max: Vec3


class ConveyorState(BaseModel):
    id: str
    label: str = "Main Conveyor"
    position: Vec3  # center [x, y, z] in meters
    size: Vec3  # [length_x, width_y, height_z] in meters
    running: bool
    velocity_mps: float
    target_velocity_mps: float
    belt_offset_m: float
    overloaded: bool = False


class ChuteState(BaseModel):
    id: str
    label: str
    kind: Literal["reject_metal", "pass_plastic", "scrap"] = "pass_plastic"
    position: Vec3
    size: Vec3
    count: int = 0
    miscount: int = 0


class SensorState(BaseModel):
    id: str
    label: str
    kind: Literal["photoelectric", "inductive", "capacitive", "limit_switch"]
    position: Vec3
    beam_axis: Vec3 = (0.0, 1.0, 0.0)
    active: bool
    plc_tag: str = ""
    fault: str | None = None


class ActuatorState(BaseModel):
    id: str
    label: str
    kind: Literal["pneumatic_cylinder", "motor", "diverter"]
    base_position: Vec3
    axis: Vec3 = (0.0, 1.0, 0.0)
    max_stroke_m: float = 0.55
    stroke: float = 0.0  # normalized 0.0 (retracted) .. 1.0 (extended)
    cmd_extend: bool = False
    retracted_ls: bool = True
    extended_ls: bool = False
    jammed: bool = False


class WorkpieceState(BaseModel):
    id: str
    kind: Literal["metal", "plastic"]
    position: Vec3
    size: Vec3
    rotation: Vec3 = (0.0, 0.0, 0.0)
    velocity: Vec3 = (0.0, 0.0, 0.0)
    state: Literal["on_belt", "being_pushed", "in_chute_metal", "in_chute_pass", "jammed"] = "on_belt"
    jammed: bool = False


class TowerLightState(BaseModel):
    position: Vec3
    red: bool = False
    yellow: bool = False
    green: bool = False
    buzzer: bool = False


class TankState(BaseModel):
    id: str
    label: str = "製程液位槽 TK-01"
    position: Vec3 = (2.0, 0.0, 0.0)
    radius_m: float = 0.62
    height_m: float = 1.65
    level_pct: float = 35.0
    high_setpoint_pct: float = 80.0
    low_setpoint_pct: float = 25.0
    high_float: bool = False
    low_float: bool = False
    inlet_active: bool = False
    drain_active: bool = False
    drain_opening_pct: float = 0.0
    mixer_active: bool = False
    mixer_angle_rad: float = 0.0
    temp_c: float = 25.0
    pump_overloaded: bool = False
    cavitation: bool = False


class RackModuleSpec(BaseModel):
    slot: int
    model: str  # Exact model key in PLC_ST_Auto s7_1200/index.json
    role: Literal["cpu", "sb", "di", "dq", "di_dq", "ai", "aq", "ai_aq"] = "cpu"
    label: str = ""


class WorldState(BaseModel):
    bounds: WorldBounds
    conveyors: list[ConveyorState] = Field(default_factory=list)
    chutes: list[ChuteState] = Field(default_factory=list)
    sensors: list[SensorState] = Field(default_factory=list)
    actuators: list[ActuatorState] = Field(default_factory=list)
    items: list[WorkpieceState] = Field(default_factory=list)
    tanks: list[TankState] = Field(default_factory=list)
    tower_light: TowerLightState | None = None
    custom: dict[str, Any] = Field(default_factory=dict)


class OperatorPanelState(BaseModel):
    start_pb: bool = False
    stop_pb_pressed: bool = False
    reset_pb: bool = False
    estop_latched: bool = False
    auto_feed: bool = True
    feed_interval_s: float = 2.8
    metal_ratio: float = 0.5


class FaultStatus(BaseModel):
    id: str
    label: str
    description: str = ""
    active: bool = False
    category: Literal["mechanical", "electrical", "sensor", "material"] = "mechanical"


class SimulationClockState(BaseModel):
    running: bool
    sim_time_ms: int
    plc_cycles: int
    scan_ms: int
    physics_dt_ms: int
    speed_scale: float = 1.0
    adapter_mode: Literal["direct", "http", "modbus_hil", "opcua_hil"] = "direct"
    plc_error: str | None = None
    hil_status: dict[str, Any] | None = None


class SortingMetrics(BaseModel):
    spawned: int = 0
    sorted_metal_ok: int = 0
    sorted_pass_ok: int = 0
    missorted: int = 0
    active_items: int = 0


class PLCTimerState(BaseModel):
    name: str
    fb_type: str = "TON"
    in_sig: bool = False
    pt_ms: int = 0
    et_ms: int = 0
    q: bool = False


class PLCTelemetry(BaseModel):
    program_name: str = ""
    inputs: dict[str, Any] = Field(default_factory=dict)
    outputs: dict[str, Any] = Field(default_factory=dict)
    internals: dict[str, Any] = Field(default_factory=dict)
    var_types: dict[str, str] = Field(default_factory=dict)
    enum_labels: dict[str, str] = Field(default_factory=dict)
    timers: list[PLCTimerState] = Field(default_factory=list)
    analog_telemetry: dict[str, Any] = Field(default_factory=dict)
    alarm_code: int = 0
    alarm_text: str = "正常"
    state_label: str = "IDLE"


class SceneState(BaseModel):
    schema_version: str = "1.1.0"
    scene_id: str
    scene_name: str
    sim: SimulationClockState
    world: WorldState
    panel: OperatorPanelState
    faults: list[FaultStatus] = Field(default_factory=list)
    metrics: SortingMetrics = Field(default_factory=SortingMetrics)
    plc: PLCTelemetry = Field(default_factory=PLCTelemetry)
    rack_modules: list[RackModuleSpec] = Field(default_factory=list)
    layout: dict[str, Any] = Field(default_factory=dict)
    custom_plugin_url: str | None = None
    custom_meta: dict[str, Any] = Field(default_factory=dict)
