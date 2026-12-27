import React, { useEffect, useRef, useState } from 'react';
import { SceneState } from '../types/sceneState';
import { CameraPreset, ISceneRenderer, ProjectedAnchor } from '../renderers/ISceneRenderer';
import { Canvas2DRenderer } from '../renderers/Canvas2DRenderer';
import { Three3DRenderer } from '../renderers/Three3DRenderer';
import { getDeviceById } from '../config/deviceBindings';
import { IconAlert, IconCamera } from './Icons';

interface SceneViewportProps {
  state: SceneState | null;
  viewMode: '2d' | '3d';
  selectedDeviceId: string | null;
  focusRequestTick: number;
  onItemClick: (itemId: string) => void;
  onDeviceClick: (deviceId: string | null) => void;
}

const getCameraPresets = (
  sceneId: string | undefined,
  isCustom: boolean,
  scaleMode: string | undefined
): Array<{ id: CameraPreset; label: string }> => {
  const focusLabel =
    scaleMode === 'plant'
      ? '廠區近景'
      : sceneId === 'tank_level'
      ? '槽體特寫'
      : sceneId === 'gantry_pick_place' || isCustom
      ? '機台特寫'
      : '分揀特寫';
  return [
    { id: 'iso', label: scaleMode === 'plant' ? '廠區總覽' : '等角總覽' },
    { id: 'sorter', label: focusLabel },
    { id: 'cabinet', label: '電控櫃特寫' },
    { id: 'top', label: '俯視' },
    { id: 'side', label: '側視' },
  ];
};

export const SceneViewport: React.FC<SceneViewportProps> = ({
  state,
  viewMode,
  selectedDeviceId,
  focusRequestTick,
  onItemClick,
  onDeviceClick,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<ISceneRenderer | null>(null);
  const latestStateRef = useRef<SceneState | null>(state);
  const onItemClickRef = useRef(onItemClick);
  const onDeviceClickRef = useRef(onDeviceClick);
  onItemClickRef.current = onItemClick;
  onDeviceClickRef.current = onDeviceClick;

  const [doorOpen, setDoorOpen] = useState(true);
  const [showWiring, setShowWiring] = useState(true);
  const [projectedAnchor, setProjectedAnchor] = useState<ProjectedAnchor | null>(null);
  const [sceneSwitching, setSceneSwitching] = useState(false);
  const prevSceneRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const sid = state?.scene_id;
    if (!sid) return;
    if (prevSceneRef.current && prevSceneRef.current !== sid) {
      setSceneSwitching(true);
      const t = window.setTimeout(() => setSceneSwitching(false), 550);
      prevSceneRef.current = sid;
      return () => window.clearTimeout(t);
    }
    prevSceneRef.current = sid;
  }, [state?.scene_id]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const renderer: ISceneRenderer =
      viewMode === '3d' ? new Three3DRenderer() : new Canvas2DRenderer();
    renderer.mount(container, {
      onItemClick: (id) => onItemClickRef.current(id),
      onDeviceClick: (devId) => onDeviceClickRef.current(devId),
      onAnchorProjected: (anchor) => setProjectedAnchor(anchor),
    });
    rendererRef.current = renderer;

    if (latestStateRef.current) {
      renderer.render(latestStateRef.current);
    }
    if (selectedDeviceId) {
      renderer.setSelectedDevice?.(selectedDeviceId);
    }

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        renderer.resize(width, height);
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      renderer.dispose();
      rendererRef.current = null;
      setProjectedAnchor(null);
    };
  }, [viewMode]);

  useEffect(() => {
    latestStateRef.current = state;
    if (state && rendererRef.current) {
      rendererRef.current.render(state);
    }
  }, [state]);

  useEffect(() => {
    rendererRef.current?.setSelectedDevice?.(selectedDeviceId);
    if (!selectedDeviceId) setProjectedAnchor(null);
  }, [selectedDeviceId]);

  useEffect(() => {
    if (focusRequestTick > 0 && selectedDeviceId) {
      if (selectedDeviceId === 'control_cabinet') setDoorOpen(true);
      rendererRef.current?.focusDevice?.(selectedDeviceId);
    }
  }, [focusRequestTick, selectedDeviceId]);

  const isAlarm = (state?.plc.alarm_code ?? 0) !== 0;
  const isTank = state?.scene_id === 'tank_level';
  const isGantry = state?.scene_id === 'gantry_pick_place';
  const isAiCustom = Boolean(state?.custom_meta?.is_custom_generated);
  const tank = state?.world.tanks?.[0];
  const gantry = (state?.world.custom || {}) as Record<string, any>;
  const activeRun = isTank
    ? Boolean(state?.plc.outputs?.Q_InletPump || state?.plc.outputs?.Q_Mixer || state?.plc.outputs?.Q_DrainValve)
    : isGantry || isAiCustom
    ? Boolean(state?.plc.outputs?.Q_TowerGreen)
    : Boolean(state?.plc.outputs?.Q_BeltMotor);
  const plcMetal = Number(state?.plc.internals?.C_MetalCount ?? 0);
  const plcPass = Number(state?.plc.internals?.C_PassCount ?? 0);
  const plcBatch = Number(state?.plc.internals?.C_BatchCount ?? 0);
  const plcPlaced = Number(state?.plc.internals?.C_PlacedCount ?? 0);
  const selectedDevice = getDeviceById(selectedDeviceId);

  const formatTagVal = (tag: string): string => {
    if (!state) return '';
    const v = tag in state.plc.inputs ? state.plc.inputs[tag] : state.plc.outputs[tag];
    if (typeof v === 'boolean') return v ? '1' : '0';
    if (typeof v === 'number') return tag.endsWith('Mm') ? `${Math.round(v)}mm` : `${v.toFixed(1)}%`;
    return v === undefined ? '' : String(v);
  };

  return (
    <div className="viewport-shell">
      {sceneSwitching && viewMode === '3d' && (
        <div className="scene-loading-veil" aria-live="polite">
          <div className="scene-loading-pill">
            <span className="spec-spinner" />
            <span>正在載入 3D 工作站外掛...</span>
          </div>
        </div>
      )}
      {/* Top-Left Compact Telemetry Overlay */}
      <div className="hud-top-left">
        <div className={`status-chip ${isAlarm ? 'alarm' : activeRun ? 'running' : 'idle'}`}>
          <span className="status-led" />
          <span className="status-text">{state?.plc.state_label ?? 'CONNECTING'}</span>
        </div>

        {state && !isTank && !isGantry && !isAiCustom && (
          <div className="counter-strip">
            <div className="counter-cell">
              <span className="counter-k">BIN A 金屬</span>
              <span className="counter-v metal">{state.metrics.sorted_metal_ok}</span>
              <span className="counter-plc">PLC {plcMetal}</span>
            </div>
            <div className="counter-sep" />
            <div className="counter-cell">
              <span className="counter-k">BIN B 塑膠</span>
              <span className="counter-v plastic">{state.metrics.sorted_pass_ok}</span>
              <span className="counter-plc">PLC {plcPass}</span>
            </div>
            <div className="counter-sep" />
            <div className="counter-cell">
              <span className="counter-k">輸送帶規格</span>
              <span className="counter-v neutral">
                {(state.world.conveyors[0]?.size[0] ?? 4.0).toFixed(1)}m
              </span>
              <span className="counter-plc">
                {(state.world.conveyors[0]?.velocity_mps ?? 0).toFixed(2)} / {(state.world.conveyors[0]?.target_velocity_mps ?? 0.65).toFixed(2)} m/s
              </span>
            </div>
            <div className="counter-sep" />
            <div className="counter-cell">
              <span className="counter-k">誤分揀</span>
              <span className={`counter-v ${state.metrics.missorted > 0 ? 'err' : 'neutral'}`}>
                {state.metrics.missorted}
              </span>
              <span className="counter-plc">進料 {state.metrics.spawned}</span>
            </div>
          </div>
        )}

        {state && isTank && tank && (
          <div className="counter-strip">
            <div className="counter-cell">
              <span className="counter-k">槽內液位 (AI)</span>
              <span className="counter-v metal">{tank.level_pct.toFixed(1)}%</span>
              <span className="counter-plc">上限 {tank.high_setpoint_pct}%</span>
            </div>
            <div className="counter-sep" />
            <div className="counter-cell">
              <span className="counter-k">排水閥 (AQ)</span>
              <span className="counter-v plastic">{tank.drain_opening_pct.toFixed(0)}%</span>
              <span className="counter-plc">下限 {tank.low_setpoint_pct}%</span>
            </div>
            <div className="counter-sep" />
            <div className="counter-cell">
              <span className="counter-k">完成批次</span>
              <span className="counter-v neutral">{plcBatch}</span>
              <span className="counter-plc">{tank.temp_c.toFixed(1)} °C</span>
            </div>
          </div>
        )}

        {state && isGantry && (
          <div className="counter-strip">
            <div className="counter-cell">
              <span className="counter-k">X 軸編碼器</span>
              <span className="counter-v metal">{Math.round(Number(gantry.x_pos_mm ?? 0))}</span>
              <span className="counter-plc">mm (AI4)</span>
            </div>
            <div className="counter-sep" />
            <div className="counter-cell">
              <span className="counter-k">Z 軸行程</span>
              <span className="counter-v plastic">{Math.round(Number(gantry.z_pos_mm ?? 0))}</span>
              <span className="counter-plc">{gantry.part_held ? '夾持中' : '空載'}</span>
            </div>
            <div className="counter-sep" />
            <div className="counter-cell">
              <span className="counter-k">棧板 2×2</span>
              <span className="counter-v neutral">{Number(gantry.pallet_count ?? 0)} / 4</span>
              <span className="counter-plc">PLC 累計 {plcPlaced}</span>
            </div>
            <div className="counter-sep" />
            <div className="counter-cell">
              <span className="counter-k">3D 載入源</span>
              <span className="counter-v neutral">PLUGIN</span>
              <span className="counter-plc">Skill 熱載入</span>
            </div>
          </div>
        )}

        {state && isAiCustom && (
          <div className="counter-strip">
            {(state.custom_meta?.hud_metrics || []).slice(0, 4).map((m, idx) => {
              const rawVal =
                m.source === 'plc'
                  ? state.plc.internals?.[m.key] ?? state.plc.inputs?.[m.key] ?? state.plc.outputs?.[m.key]
                  : (state.world.custom as Record<string, unknown> | undefined)?.[m.key];
              const disp =
                typeof rawVal === 'boolean'
                  ? rawVal
                    ? 'ON'
                    : 'OFF'
                  : typeof rawVal === 'number'
                  ? Number.isInteger(rawVal)
                    ? String(rawVal)
                    : rawVal.toFixed(1)
                  : rawVal === undefined || rawVal === null
                  ? '—'
                  : String(rawVal);
              return (
                <React.Fragment key={`${m.key}-${idx}`}>
                  {idx > 0 && <div className="counter-sep" />}
                  <div className="counter-cell">
                    <span className="counter-k">{m.label}</span>
                    <span className={`counter-v ${idx === 0 ? 'metal' : idx === 1 ? 'plastic' : 'neutral'}`}>
                      {disp}
                    </span>
                    <span className="counter-plc">{m.unit || m.sub || 'LIVE'}</span>
                  </div>
                </React.Fragment>
              );
            })}
            {(state.custom_meta?.hud_metrics?.length ?? 0) > 0 && <div className="counter-sep" />}
            <div className="counter-cell">
              <span className="counter-k">3D 載入源</span>
              <span className="counter-v neutral">AI PLUGIN</span>
              <span className="counter-plc">Skill 熱載入</span>
            </div>
          </div>
        )}
      </div>

      {/* Alarm Banner */}
      {(isAlarm || state?.sim.plc_error) && (
        <div className="hud-alarm">
          <IconAlert size={16} />
          {isAlarm && state ? (
            <span>
              <strong>ALM-{String(state.plc.alarm_code).padStart(2, '0')}</strong> {state.plc.alarm_text} — 排除故障後按 RESET 復歸
            </span>
          ) : (
            <span>PLC 錯誤：{state?.sim.plc_error}</span>
          )}
        </div>
      )}

      {/* Floating 3D Device Callout Pin (when a device or PLC point is selected) */}
      {viewMode === '3d' && selectedDevice && projectedAnchor && projectedAnchor.visible && (
        <div
          className="hud-device-callout"
          style={{ left: `${projectedAnchor.x}px`, top: `${projectedAnchor.y}px` }}
        >
          <div className="callout-title">{selectedDevice.label}</div>
          <div className="callout-tags">
            {selectedDevice.tags.slice(0, 3).map((t) => {
              const val = formatTagVal(t);
              return (
                <span key={t} className={`callout-tag ${val === '1' ? 'on' : ''}`}>
                  {t}={val}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* 3D Camera Preset Bar (Bottom-Left) */}
      {viewMode === '3d' && (
        <div className="hud-camera-bar">
          <span className="cam-icon-label">
            <IconCamera size={13} />
          </span>
          {getCameraPresets(state?.scene_id, isAiCustom, state?.custom_meta?.scale_mode).map((p) => (
            <button
              key={p.id}
              className="cam-btn"
              onClick={() => {
                if (p.id === 'cabinet') setDoorOpen(true);
                rendererRef.current?.setCameraPreset?.(p.id);
              }}
            >
              {p.label}
            </button>
          ))}
          <span className="cam-sep" />
          <button
            className={`cam-btn ${doorOpen ? 'cam-toggle-on' : ''}`}
            onClick={() => {
              const next = !doorOpen;
              setDoorOpen(next);
              rendererRef.current?.setCabinetDoorOpen?.(next);
            }}
          >
            {doorOpen ? '櫃門：開' : '櫃門：關'}
          </button>
          <button
            className={`cam-btn ${showWiring ? 'cam-toggle-on' : ''}`}
            onClick={() => {
              const next = !showWiring;
              setShowWiring(next);
              rendererRef.current?.setShowWiring?.(next);
            }}
          >
            {showWiring ? '配線：顯' : '配線：隱'}
          </button>
        </div>
      )}

      <div ref={containerRef} className="viewport-canvas-host" />
    </div>
  );
};
