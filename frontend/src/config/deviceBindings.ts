/**
 * Unified bidirectional mapping between:
 *   - 3D/2D factory devices & operator panel buttons
 *   - PLC rack LEDs (DI.x / DQ.x)
 *   - PLC tags (I_* / Q_*), internal variables, and TON timers
 *   - 3D world anchor coordinates [worldX, worldY, worldZ] for highlight beacons
 */

export interface DeviceBinding {
  id: string;
  label: string;
  category: 'actuator' | 'sensor' | 'panel' | 'cabinet' | 'bin';
  worldAnchor: [number, number, number]; // backend metric [x, y, z]
  highlightRadius: number;
  tags: string[]; // I_* / Q_* tags bound to this device
  internals: string[]; // relevant ST internal variables
  timers: string[]; // relevant TON FB names
  ledIds: string[]; // S7-1200 LED IDs on CPU 1214C
  panelButton?: 'start' | 'stop' | 'reset' | 'estop';
  description: string;
}

export const DEVICE_BINDINGS: DeviceBinding[] = [
  {
    id: 'conveyor',
    label: '主輸送帶 CV-01 與驅動馬達 M1',
    category: 'actuator',
    worldAnchor: [0.45, 0.38, 0.72],
    highlightRadius: 0.36,
    tags: ['Q_BeltMotor', 'I_MotorOlOk'],
    internals: ['state', 'AlarmCode'],
    timers: [],
    ledIds: ['DQ.0', 'DI.4'],
    description: '三相減速馬達驅動主輸送帶（0.65 m/s），含過載保護 NC 接點',
  },
  {
    id: 'entry_pe',
    label: '進料光電感測器 PE1',
    category: 'sensor',
    worldAnchor: [0.45, 0.0, 0.96],
    highlightRadius: 0.24,
    tags: ['I_EntryPE'],
    internals: ['C_EntryCount'],
    timers: [],
    ledIds: ['DI.5'],
    description: '進料口對射式光電感測器（x=0.45m），偵測新工件進線並計數',
  },
  {
    id: 'metal_sensor',
    label: '電感式金屬種類感測器 M1',
    category: 'sensor',
    worldAnchor: [1.75, 0.0, 1.05],
    highlightRadius: 0.24,
    tags: ['I_MetalSens'],
    internals: ['metalLatched', 'state'],
    timers: [],
    ledIds: ['DI.7'],
    description: '高頻電感探頭（x=1.75m），偵測金屬件 Fe 並鎖存 metalLatched',
  },
  {
    id: 'sort_pe',
    label: '分揀區到位光電 PE2',
    category: 'sensor',
    worldAnchor: [2.0, 0.0, 0.96],
    highlightRadius: 0.24,
    tags: ['I_SortPE'],
    internals: ['metalLatched', 'state', 'AlarmCode'],
    timers: ['tmrJamSort'],
    ledIds: ['DI.6'],
    description: '分揀到位光電（x=2.00m），配合 metalLatched 觸發氣缸或 3s 堵料偵測',
  },
  {
    id: 'exit_pe',
    label: '出料端光電感測器 PE3',
    category: 'sensor',
    worldAnchor: [3.55, 0.0, 0.96],
    highlightRadius: 0.24,
    tags: ['I_ExitPE'],
    internals: ['C_PassCount', 'AlarmCode'],
    timers: ['tmrJamExit'],
    ledIds: ['DI.8'],
    description: '出料計數與末端堵料光電（x=3.55m），持續遮斷 3s 觸發 AlarmCode=3',
  },
  {
    id: 'pusher_cyl',
    label: '分揀氣缸推桿 CYL-01',
    category: 'actuator',
    worldAnchor: [2.0, -0.58, 0.95],
    highlightRadius: 0.34,
    tags: ['Q_PusherExtend', 'I_PusherRetLS', 'I_PusherExtLS'],
    internals: ['state', 'C_MetalCount', 'AlarmCode'],
    timers: ['tmrCylExt', 'tmrCylRet'],
    ledIds: ['DQ.1', 'DI.9', 'DI.10'],
    description: 'ISO 15552 氣缸推桿，附後極限 (RET LS) 與前極限 (EXT LS) 磁簧開關',
  },
  {
    id: 'tower_light',
    label: '三色燈塔與蜂鳴器',
    category: 'actuator',
    worldAnchor: [-0.28, -0.72, 1.56],
    highlightRadius: 0.28,
    tags: ['Q_TowerGreen', 'Q_TowerYellow', 'Q_TowerRed', 'Q_Buzzer'],
    internals: ['state', 'AlarmCode', 'alarmActive', 'blink'],
    timers: ['tmrBlink'],
    ledIds: ['DQ.2', 'DQ.3', 'DQ.4', 'DQ.5'],
    description: '綠燈運轉 / 黃燈待機或動作中 / 紅燈 1Hz 閃爍 + 蜂鳴警報',
  },
  {
    id: 'bin_metal',
    label: 'Bin A 金屬剔除料盒',
    category: 'bin',
    worldAnchor: [2.0, 0.76, 0.65],
    highlightRadius: 0.38,
    tags: ['Q_PusherExtend', 'I_PusherExtLS'],
    internals: ['C_MetalCount'],
    timers: [],
    ledIds: ['DQ.1', 'DI.10'],
    description: '接收氣缸推入的金屬件 (Fe)，同步比對實體計數與 PLC C_MetalCount',
  },
  {
    id: 'bin_pass',
    label: 'Bin B 塑膠良品料盒',
    category: 'bin',
    worldAnchor: [4.38, 0.0, 0.65],
    highlightRadius: 0.38,
    tags: ['I_ExitPE', 'Q_BeltMotor'],
    internals: ['C_PassCount'],
    timers: [],
    ledIds: ['DI.8', 'DQ.0'],
    description: '接收自然通過的非金屬塑膠件 (PL)，同步比對 PLC C_PassCount',
  },
  {
    id: 'control_cabinet',
    label: 'PLC 控制櫃 (S7-1200 CPU 1214C)',
    category: 'cabinet',
    worldAnchor: [0.74, -1.04, 1.12],
    highlightRadius: 0.42,
    tags: ['I_EStopOk', 'I_StopOk', 'I_StartPB', 'I_ResetPB'],
    internals: ['state', 'AlarmCode', 'alarmActive', 'canReset'],
    timers: [],
    ledIds: ['RUN', 'ERROR', 'DI.0', 'DI.1', 'DI.2', 'DI.3'],
    description: 'Rittal 電控櫃，內含 24V 電源、CPU 1214C (14DI/10DQ)、安全繼電器與 17 點端子排',
  },
  {
    id: 'pb_start',
    label: '現場啟動按鈕 START (NO)',
    category: 'panel',
    worldAnchor: [0.74, -1.04, 1.12],
    highlightRadius: 0.3,
    tags: ['I_StartPB'],
    internals: ['state'],
    timers: [],
    ledIds: ['DI.0'],
    panelButton: 'start',
    description: 'OP-01 綠色啟動按鈕，常開 NO（按下 = TRUE）',
  },
  {
    id: 'pb_stop',
    label: '現場停止按鈕 STOP (NC)',
    category: 'panel',
    worldAnchor: [0.74, -1.04, 1.12],
    highlightRadius: 0.3,
    tags: ['I_StopOk'],
    internals: ['state'],
    timers: [],
    ledIds: ['DI.1'],
    panelButton: 'stop',
    description: 'OP-01 紅色停止按鈕，常閉 NC（未按 = TRUE，按下 = FALSE）',
  },
  {
    id: 'pb_reset',
    label: '現場復歸按鈕 RESET (NO)',
    category: 'panel',
    worldAnchor: [0.74, -1.04, 1.12],
    highlightRadius: 0.3,
    tags: ['I_ResetPB'],
    internals: ['alarmActive', 'canReset', 'AlarmCode'],
    timers: [],
    ledIds: ['DI.2'],
    panelButton: 'reset',
    description: 'OP-01 藍色復歸按鈕，上升緣清除已排除之警報',
  },
  {
    id: 'pb_estop',
    label: '緊急停止蘑菇頭 E-STOP (NC)',
    category: 'panel',
    worldAnchor: [0.74, -1.04, 1.12],
    highlightRadius: 0.3,
    tags: ['I_EStopOk'],
    internals: ['alarmActive', 'AlarmCode', 'state'],
    timers: [],
    ledIds: ['DI.3', 'ERROR'],
    panelButton: 'estop',
    description: 'OP-01 自鎖型急停迴路，常閉 NC（正常 = TRUE，急停鎖定 = FALSE）',
  },
  // ---- Scene #2: Tank Level Control Devices ----
  {
    id: 'main_tank',
    label: '製程反應液位槽 TK-01 & 攪拌機 M-01',
    category: 'actuator',
    worldAnchor: [2.15, 0.1, 1.45],
    highlightRadius: 0.56,
    tags: ['Q_Mixer', 'I_LevelPct', 'I_HighFloat', 'I_LowFloat'],
    internals: ['state', 'C_BatchCount', 'AlarmCode'],
    timers: ['tmrMix'],
    ledIds: ['DQ.1', 'DI.5', 'DI.6'],
    description: '工業不鏽鋼/視鏡反應槽，配備槽頂攪拌機 M-01 與超音波液位變送器 LT-01',
  },
  {
    id: 'inlet_pump',
    label: '進水離心幫浦 P-01',
    category: 'actuator',
    worldAnchor: [0.85, 0.15, 0.45],
    highlightRadius: 0.34,
    tags: ['Q_InletPump', 'I_MotorOlOk'],
    internals: ['state', 'AlarmCode'],
    timers: ['tmrFillTimeout'],
    ledIds: ['DQ.0', 'DI.4'],
    description: '離心補水幫浦（含過載電驛 NC 接點與 12s 補水超時保護）',
  },
  {
    id: 'drain_valve',
    label: '比例排水控制閥 V-02 (SM 1232 AQ2)',
    category: 'actuator',
    worldAnchor: [3.15, 0.12, 0.48],
    highlightRadius: 0.32,
    tags: ['Q_DrainValve', 'Q_DrainValvePct'],
    internals: ['state', 'C_BatchCount'],
    timers: ['tmrDrainTimeout'],
    ledIds: ['DQ.2'],
    description: '電動比例排水閥，接收 SM 1232 AQ2 類比開度指令 (%QW80)',
  },
  {
    id: 'high_float',
    label: '高液位浮球開關 LS-H',
    category: 'sensor',
    worldAnchor: [2.78, 0.1, 1.55],
    highlightRadius: 0.24,
    tags: ['I_HighFloat'],
    internals: ['state'],
    timers: [],
    ledIds: ['DI.5'],
    description: '高液位數位浮球開關 (%IX0.5)，到達上限觸發進入攪拌階段',
  },
  {
    id: 'low_float',
    label: '低液位浮球開關 LS-L',
    category: 'sensor',
    worldAnchor: [2.78, 0.1, 0.65],
    highlightRadius: 0.24,
    tags: ['I_LowFloat'],
    internals: ['state', 'C_BatchCount'],
    timers: [],
    ledIds: ['DI.6'],
    description: '低液位數位浮球開關 (%IX0.6)，排空至下限完成批次計數',
  },
  {
    id: 'level_tx',
    label: '超音波液位變送器 LT-01 (SM 1231 AI4)',
    category: 'sensor',
    worldAnchor: [2.15, 0.1, 1.98],
    highlightRadius: 0.26,
    tags: ['I_LevelPct'],
    internals: ['state', 'AlarmCode'],
    timers: ['tmrFillTimeout', 'tmrDrainTimeout'],
    ledIds: [],
    description: '連續類比液位感測器 (0..100%)，接至 SM 1231 AI4 (%IW64)',
  },
  // ---- Scene #3: 3-Axis Gantry Pick & Place Cell (3D Skill Plugin) ----
  {
    id: 'gantry_bridge',
    label: '三軸龍門 X 軸橫樑與伺服驅動',
    category: 'actuator',
    worldAnchor: [2.09, 0.15, 2.02],
    highlightRadius: 0.45,
    tags: ['Q_MoveToPick', 'Q_MoveToPlace', 'I_XPosMm', 'I_XAtPickLS', 'I_XAtPlaceLS', 'I_ServoOlOk'],
    internals: ['state', 'AlarmCode'],
    timers: ['tmrXTimeout'],
    ledIds: ['DQ.0', 'DQ.1', 'DI.6', 'DI.7'],
    description: '雙柱鋁擠型龍門結構與 X 軸滾珠螺桿伺服驅動 (%QX0.0 / %QX0.1, %IW64)',
  },
  {
    id: 'gantry_z_gripper',
    label: 'Z 軸垂直滑台與雙指氣動夾爪',
    category: 'actuator',
    worldAnchor: [1.25, 0.15, 1.35],
    highlightRadius: 0.30,
    tags: ['Q_ZLower', 'Q_GripClose', 'I_ZPosMm', 'I_ZUpLS', 'I_ZDownLS', 'I_GripClosedLS', 'I_PartHeld'],
    internals: ['state', 'carryingPart'],
    timers: ['tmrGrip', 'tmrRelease', 'tmrZTimeout'],
    ledIds: ['DQ.2', 'DQ.3', 'DI.8', 'DI.9', 'DI.10', 'DI.11'],
    description: '伸縮式雙導桿 Z 軸機構與安全橘氣動平行夾爪（含夾持壓力檢知與超時保護）',
  },
  {
    id: 'infeed_station',
    label: 'ST-A 精密進料夾具與光電感測',
    category: 'sensor',
    worldAnchor: [1.25, 0.15, 0.92],
    highlightRadius: 0.32,
    tags: ['I_PartAtInfeed'],
    internals: ['state'],
    timers: [],
    ledIds: ['DI.5'],
    description: '進料定位 V 型治具與光纖存在檢知 (%IX0.5)，確認工件到位後觸發取料',
  },
  {
    id: 'pallet_station',
    label: 'ST-B 2×2 棧板堆疊工作台',
    category: 'bin',
    worldAnchor: [2.85, 0.15, 0.92],
    highlightRadius: 0.38,
    tags: ['I_PalletFull'],
    internals: ['C_PlacedCount', 'state'],
    timers: [],
    ledIds: ['DI.12'],
    description: '四宮格 CNC 工件成品棧板 (%IX1.4 滿載檢知)，集滿 4 件後自動或手動更換空棧板',
  },
];

export const DEVICE_BY_ID = new Map(DEVICE_BINDINGS.map((d) => [d.id, d]));

let DYNAMIC_BINDINGS: DeviceBinding[] = [];
let DYNAMIC_BY_ID = new Map<string, DeviceBinding>();

export function setDynamicDeviceBindings(bindings?: DeviceBinding[] | null): void {
  DYNAMIC_BINDINGS = Array.isArray(bindings) ? bindings : [];
  DYNAMIC_BY_ID = new Map(DYNAMIC_BINDINGS.map((d) => [d.id, d]));
}

export function getDeviceById(deviceId: string | null | undefined): DeviceBinding | undefined {
  if (!deviceId) return undefined;
  return DYNAMIC_BY_ID.get(deviceId) ?? DEVICE_BY_ID.get(deviceId);
}

export function findDeviceByTag(tag: string): DeviceBinding | undefined {
  const lower = tag.toLowerCase();
  const all = [...DYNAMIC_BINDINGS, ...DEVICE_BINDINGS];
  // Prefer direct panel button match first for panel inputs
  const panelHit = all.find(
    (d) => d.category === 'panel' && d.tags.some((t) => t.toLowerCase() === lower)
  );
  if (panelHit) return panelHit;
  // Prefer dynamic scene devices before static devices
  return (
    all.find(
      (d) =>
        (d.category === 'sensor' || d.category === 'actuator' || d.category === 'bin') &&
        d.tags.some((t) => t.toLowerCase() === lower)
    ) ??
    all.find(
      (d) =>
        d.tags.some((t) => t.toLowerCase() === lower) ||
        d.internals.some((v) => v.toLowerCase() === lower)
    )
  );
}

export function findDeviceByLed(ledId: string): DeviceBinding | undefined {
  const all = [...DYNAMIC_BINDINGS, ...DEVICE_BINDINGS];
  const panelHit = all.find((d) => d.category === 'panel' && d.ledIds.includes(ledId));
  if (panelHit) return panelHit;
  return (
    all.find(
      (d) =>
        (d.category === 'sensor' || d.category === 'actuator' || d.category === 'bin') &&
        d.ledIds.includes(ledId)
    ) ?? all.find((d) => d.ledIds.includes(ledId))
  );
}
