export type Vec3 = [number, number, number];

export interface WorldBounds {
  min: Vec3;
  max: Vec3;
}

export interface ConveyorState {
  id: string;
  label: string;
  position: Vec3;
  size: Vec3;
  running: boolean;
  velocity_mps: number;
  target_velocity_mps: number;
  belt_offset_m: number;
  overloaded: boolean;
}

export interface ChuteState {
  id: string;
  label: string;
  kind: 'reject_metal' | 'pass_plastic' | 'scrap';
  position: Vec3;
  size: Vec3;
  count: number;
  miscount: number;
}

export interface SensorState {
  id: string;
  label: string;
  kind: 'photoelectric' | 'inductive' | 'capacitive' | 'limit_switch';
  position: Vec3;
  beam_axis: Vec3;
  active: boolean;
  plc_tag: string;
  fault: string | null;
}

export interface ActuatorState {
  id: string;
  label: string;
  kind: 'pneumatic_cylinder' | 'motor' | 'diverter';
  base_position: Vec3;
  axis: Vec3;
  max_stroke_m: number;
  stroke: number;
  cmd_extend: boolean;
  retracted_ls: boolean;
  extended_ls: boolean;
  jammed: boolean;
}

export interface WorkpieceState {
  id: string;
  kind: 'metal' | 'plastic';
  position: Vec3;
  size: Vec3;
  rotation: Vec3;
  velocity: Vec3;
  state: 'on_belt' | 'being_pushed' | 'in_chute_metal' | 'in_chute_pass' | 'jammed';
  jammed: boolean;
}

export interface TowerLightState {
  position: Vec3;
  red: boolean;
  yellow: boolean;
  green: boolean;
  buzzer: boolean;
}

export interface TankState {
  id: string;
  label: string;
  position: Vec3;
  radius_m: number;
  height_m: number;
  level_pct: number;
  high_setpoint_pct: number;
  low_setpoint_pct: number;
  high_float: boolean;
  low_float: boolean;
  inlet_active: boolean;
  drain_active: boolean;
  drain_opening_pct: number;
  mixer_active: boolean;
  mixer_angle_rad: number;
  temp_c: number;
  pump_overloaded: boolean;
  cavitation: boolean;
}

export interface RackModuleSpec {
  slot: number;
  model: string;
  role: 'cpu' | 'sb' | 'di' | 'dq' | 'di_dq' | 'ai' | 'aq' | 'ai_aq';
  label: string;
}

export interface WorldState {
  bounds: WorldBounds;
  conveyors: ConveyorState[];
  chutes: ChuteState[];
  sensors: SensorState[];
  actuators: ActuatorState[];
  items: WorkpieceState[];
  tanks?: TankState[];
  tower_light: TowerLightState | null;
  custom?: Record<string, unknown>;
}

export interface OperatorPanelState {
  start_pb: boolean;
  stop_pb_pressed: boolean;
  reset_pb: boolean;
  estop_latched: boolean;
  auto_feed: boolean;
  feed_interval_s: number;
  metal_ratio: number;
}

export interface FaultStatus {
  id: string;
  label: string;
  description: string;
  active: boolean;
  category: 'mechanical' | 'electrical' | 'sensor' | 'material';
}

export interface HilStatusInfo {
  protocol?: 'modbus' | 'opcua';
  connected: boolean;
  endpoint_url?: string;
  host: string;
  port: number;
  unit_id: number;
  hil_mode: 'control' | 'monitor';
  rtt_ms: number;
  rtt_min_ms?: number;
  rtt_avg_ms?: number;
  rtt_max_ms?: number;
  tx_packets: number;
  rx_packets: number;
  mismatch_count: number;
  mismatched_tags: string[];
  tag_count: number;
  telemetry_synced?: boolean;
  remote_state_raw?: number | null;
  remote_alarm_code?: number | null;
  remote_cycle_count?: number | null;
  last_error: string | null;
  security_policy?: string;
  security_mode?: string;
  auth_mode?: 'anonymous' | 'username';
  username?: string;
}

export interface SimulationClockState {
  running: boolean;
  sim_time_ms: number;
  plc_cycles: number;
  scan_ms: number;
  physics_dt_ms: number;
  speed_scale: number;
  adapter_mode: 'direct' | 'http' | 'modbus_hil' | 'opcua_hil';
  plc_error: string | null;
  hil_status?: HilStatusInfo | null;
}

export interface SortingMetrics {
  spawned: number;
  sorted_metal_ok: number;
  sorted_pass_ok: number;
  missorted: number;
  active_items: number;
}

export interface PLCTimerState {
  name: string;
  fb_type: string;
  in_sig: boolean;
  pt_ms: number;
  et_ms: number;
  q: boolean;
}

export interface AnalogTelemetryEntry {
  plc_tag: string;
  address: string;
  data_type?: string;
  channel_id: string;
  module: string;
  kind: string;
  index: number;
  range: string;
  raw: number;
  state: string;
  state_text: string;
  is_fault: boolean;
  signal: number | null;
  signal_unit: string;
  eng: number | null;
  eng_unit: string;
  eng_min?: number | null;
  eng_max?: number | null;
  pct?: number | null;
  text: string;
}

export interface PLCTelemetry {
  program_name: string;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  internals: Record<string, unknown>;
  var_types: Record<string, string>;
  enum_labels: Record<string, string>;
  timers: PLCTimerState[];
  analog_telemetry?: Record<string, AnalogTelemetryEntry>;
  alarm_code: number;
  alarm_text: string;
  state_label: string;
}

export interface CustomHudMetric {
  label: string;
  key: string;
  source?: 'custom' | 'plc';
  unit?: string;
  sub?: string;
}

export interface CustomQuickAction {
  action: string;
  label: string;
  style?: 'metal' | 'plastic';
}

export interface CustomSceneMeta {
  is_custom_generated?: boolean;
  description?: string;
  hud_metrics?: CustomHudMetric[];
  quick_actions?: CustomQuickAction[];
  recommended_time_scale?: number;
  estimated_cycle_s?: number;
  scale_mode?: 'cell' | 'plant';
  device_bindings?: Array<{
    id: string;
    label: string;
    category: 'sensor' | 'actuator' | 'cabinet' | 'panel' | 'bin';
    worldAnchor: [number, number, number];
    highlightRadius: number;
    tags: string[];
    internals: string[];
    timers: string[];
    ledIds: string[];
    description: string;
  }>;
}

export interface SceneCatalogItem {
  id: string;
  name: string;
  description?: string;
  created_by?: string;
  is_custom?: boolean;
}

export interface SceneState {
  schema_version: string;
  scene_id: string;
  scene_name: string;
  sim: SimulationClockState;
  world: WorldState;
  panel: OperatorPanelState;
  faults: FaultStatus[];
  metrics: SortingMetrics;
  plc: PLCTelemetry;
  rack_modules?: RackModuleSpec[];
  layout?: Record<string, number | string | boolean>;
  custom_plugin_url?: string | null;
  custom_meta?: CustomSceneMeta;
}

export interface WiringBindingRow {
  plc_tag: string;
  plant_signal: string;
  direction: 'plant_to_plc' | 'plc_to_plant';
  data_type: string;
  address: string;
  contact: string;
  invert: boolean;
  description: string;
  bound_status: 'ok' | 'missing' | 'section_mismatch';
  plc_section: string | null;
  plc_type: string | null;
}

export interface STCheckIssue {
  severity: string;
  line: number;
  msg: string;
}
