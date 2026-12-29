import React, { useEffect, useState } from 'react';
import { SceneCatalogItem, SceneState } from '../types/sceneState';
import {
  IconCode,
  IconCpu,
  IconCube3D,
  IconPanelToggle,
  IconPause,
  IconPlan2D,
  IconPlay,
  IconReset,
  IconStep,
  IconWiring,
} from './Icons';

export type StudioMode = 'spec' | 'commission';

interface TopToolbarProps {
  studioMode: StudioMode;
  onStudioModeChange: (mode: StudioMode) => void;
  state: SceneState | null;
  connected: boolean;
  viewMode: '2d' | '3d';
  dockOpen: boolean;
  scenesVersion: number;
  onToggleDock: () => void;
  onViewModeChange: (mode: '2d' | '3d') => void;
  onSwitchScene: (sceneId: string) => void;
  onOpenConfigurator: () => void;
  onSim: (cmd: 'start' | 'pause' | 'step' | 'reset' | 'speed', extra?: Record<string, unknown>) => void;
  onOpenST: () => void;
  onOpenWiring: () => void;
  onOpenAdapter: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  studioMode,
  onStudioModeChange,
  state,
  connected,
  viewMode,
  dockOpen,
  scenesVersion,
  onToggleDock,
  onViewModeChange,
  onSwitchScene,
  onOpenConfigurator,
  onSim,
  onOpenST,
  onOpenWiring,
  onOpenAdapter,
}) => {
  const [scenes, setScenes] = useState<SceneCatalogItem[]>([
    { id: 'conveyor_sorting', name: 'CELL-01 · 輸送帶分揀線', is_custom: false },
    { id: 'tank_level', name: 'CELL-02 · 工業製程液位槽 (SM AI/AQ)', is_custom: false },
    { id: 'gantry_pick_place', name: 'CELL-03 · 三軸龍門取放 (3D Skill 外掛)', is_custom: false },
  ]);

  useEffect(() => {
    fetch('/api/scenes')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.scenes) && data.scenes.length > 0) {
          setScenes(data.scenes);
        }
      })
      .catch(() => {});
  }, [scenesVersion, state?.scene_id]);

  const running = state?.sim.running ?? false;
  const speed = state?.sim.speed_scale ?? 1.0;
  const recScale = Math.round(state?.custom_meta?.recommended_time_scale ?? 1);
  const speedChoices = Array.from(
    new Set(recScale > 2 ? [0.5, 1, 2, recScale] : [0.5, 1, 2, 5])
  ).sort((a, b) => a - b);

  return (
    <header className="studio-header">
      <div className="hdr-group">
        <div className="brand-lockup">
          <div className="brand-mark">VF</div>
          <div className="brand-meta">
            <span className="brand-name">PLC STUDIO</span>
            <span className="brand-cell">規格設計 × 3D 虛擬試車</span>
          </div>
        </div>

        <div className="seg-control mode-switch" role="tablist" aria-label="統一工作區切換">
          <button
            className={`seg-btn ${studioMode === 'spec' ? 'active' : ''}`}
            onClick={() => onStudioModeChange('spec')}
            title="控制規格定義、AI 訪談、ST 產生與多格式匯出"
          >
            <span>規格與設計</span>
          </button>
          <button
            className={`seg-btn ${studioMode === 'commission' ? 'active' : ''}`}
            onClick={() => onStudioModeChange('commission')}
            title="3D 數位孿生、故障注入與 S7-1200 即時監控"
          >
            <span>3D 虛擬試車</span>
          </button>
        </div>

        {studioMode === 'commission' && (
        <>
        <label className="scene-picker-wrap" title="切換目前要模擬的工廠範例專案">
          <span className="scene-picker-lbl">場景</span>
          <select
            className="scene-picker"
            value={state?.scene_id ?? 'conveyor_sorting'}
            onChange={(e) => onSwitchScene(e.target.value)}
            aria-label="切換工廠場景"
          >
            {scenes.map((sc) => (
              <option key={sc.id} value={sc.id}>
                {sc.is_custom ? `[AI] ${sc.name}` : sc.name}
              </option>
            ))}
          </select>
        </label>

        <div className="hdr-sep" />

        <div className="transport-capsule">
          <button
            className={`t-btn ${running ? 't-running' : 't-play'}`}
            onClick={() => onSim(running ? 'pause' : 'start')}
            title="開始 / 暫停模擬時鐘"
          >
            {running ? <IconPause size={13} /> : <IconPlay size={13} />}
            <span>{running ? '暫停' : '執行'}</span>
          </button>
          <button
            className="t-btn"
            onClick={() => onSim('step', { steps: 1 })}
            disabled={running}
            title="單步推進 20ms (2 PLC Scans)"
          >
            <IconStep size={13} />
          </button>
          <button
            className="t-btn"
            onClick={() => onSim('reset', { warm: false })}
            title="重置場景與 VirtualPLC"
          >
            <IconReset size={13} />
          </button>
          <div className="t-sep" />
          {speedChoices.map((s) => (
            <button
              key={s}
              className={`t-rate ${Math.abs(speed - s) < 0.05 ? 'active' : ''}`}
              onClick={() => onSim('speed', { speed_scale: s })}
              title={recScale > 1 && s === recScale ? `規格建議時間縮放 ${s}x（保留原 ST 常數）` : `模擬倍率 ${s}x`}
            >
              {s}x
            </button>
          ))}
        </div>
        </>
        )}
      </div>

      <div className="hdr-group">
        {studioMode === 'commission' && (
        <>
        <div className="seg-control" role="group" aria-label="視圖切換">
          <button
            className={`seg-btn ${viewMode === '3d' ? 'active' : ''}`}
            onClick={() => onViewModeChange('3d')}
          >
            <IconCube3D size={14} />
            <span>3D 實景</span>
          </button>
          <button
            className={`seg-btn ${viewMode === '2d' ? 'active' : ''}`}
            onClick={() => onViewModeChange('2d')}
          >
            <IconPlan2D size={14} />
            <span>2D 工程圖</span>
          </button>
        </div>

        <div className="hdr-sep" />

        <button className="hdr-tool accent" onClick={onOpenConfigurator} title="三模式產線與 S7-1200 機架配置中心">
          <IconWiring size={14} />
          <span>產線配置</span>
        </button>
        <button className="hdr-tool" onClick={onOpenST} title="編輯與熱載入 ST 程式">
          <IconCode size={14} />
          <span>ST 程式</span>
        </button>
        <button className="hdr-tool" onClick={onOpenWiring} title="檢視 I/O 接線映射表">
          <span>接線表</span>
        </button>
        </>
        )}
        <button
          className="hdr-tool"
          onClick={onOpenAdapter}
          title={
            state?.sim.adapter_mode === 'opcua_hil'
              ? `OPC UA HIL (${state?.sim.hil_status?.endpoint_url ?? ''} · RTT ${state?.sim.hil_status?.rtt_ms ?? 0}ms)`
              : state?.sim.adapter_mode === 'modbus_hil'
              ? `Modbus TCP HIL (${state?.sim.hil_status?.host}:${state?.sim.hil_status?.port} · RTT ${state?.sim.hil_status?.rtt_ms ?? 0}ms)`
              : '切換 PLCAdapter / Modbus / OPC UA HIL 模式'
          }
        >
          <IconCpu size={14} />
          <span>
            {state?.sim.adapter_mode === 'opcua_hil'
              ? 'OPC UA'
              : state?.sim.adapter_mode === 'modbus_hil'
              ? 'HIL'
              : state?.sim.adapter_mode === 'http'
              ? 'HTTP'
              : 'Direct'}
          </span>
        </button>

        <div className="telemetry-pill" title="模擬時間與 PLC 掃描週期">
          <span className={`ws-dot ${connected ? 'ok' : 'err'}`} />
          <span>{((state?.sim.sim_time_ms ?? 0) / 1000).toFixed(1)}s</span>
          <span className="tele-dim">/</span>
          <span>{state?.sim.plc_cycles ?? 0} cyc</span>
        </div>

        <button
          className={`hdr-icon-btn ${dockOpen ? 'active' : ''}`}
          onClick={onToggleDock}
          title="展開 / 收合電控操作箱"
        >
          <IconPanelToggle size={15} />
        </button>
      </div>
    </header>
  );
};
