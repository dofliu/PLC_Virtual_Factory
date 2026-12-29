import React, { useEffect, useRef, useState } from 'react';
import { SceneState } from '../types/sceneState';
import { getDeviceById } from '../config/deviceBindings';
import { PLCRackMonitor } from './PLCRackMonitor';
import { WatchTable } from './WatchTable';
import { LiveSTView } from './LiveSTView';
import { LiveLadderView } from './LiveLadderView';
import { WaveformMonitor, WaveformSample } from './WaveformMonitor';

export type WorkbenchTab = 'rack' | 'watch' | 'livest' | 'ladder' | 'waveform' | 'json';

const MAX_WF_SAMPLES = 600;

interface BottomWorkbenchProps {
  state: SceneState | null;
  open: boolean;
  selectedDeviceId: string | null;
  selectedTag: string | null;
  onSelectDevice: (deviceId: string | null, tag?: string | null) => void;
  onFocusSelectedDevice: () => void;
  onToggleOpen: () => void;
  onReloaded: () => void;
}

export const BottomWorkbench: React.FC<BottomWorkbenchProps> = ({
  state,
  open,
  selectedDeviceId,
  selectedTag,
  onSelectDevice,
  onFocusSelectedDevice,
  onToggleOpen,
  onReloaded,
}) => {
  const [tab, setTab] = useState<WorkbenchTab>('rack');
  const [splitMode, setSplitMode] = useState(false);
  const [splitRightTab, setSplitRightTab] = useState<WorkbenchTab>('rack');
  const [height, setHeight] = useState(268);
  const draggingRef = useRef(false);
  const startYRef = useRef(0);
  const startHRef = useRef(268);

  // Continuous ring-buffer recording across all tabs so Waveform opens with live history
  const wfSamplesRef = useRef<WaveformSample[]>([]);
  const wfLastSceneRef = useRef<string | null>(null);
  const wfLastTimeRef = useRef<number>(-1);
  const wfLastStateLblRef = useRef<string>('');
  const [wfVersion, setWfVersion] = useState(0);

  useEffect(() => {
    if (!state) return;
    const t_s = (state.sim.sim_time_ms ?? 0) / 1000;
    const sid = state.scene_id;
    if (wfLastSceneRef.current !== sid || t_s < wfLastTimeRef.current - 0.05) {
      wfSamplesRef.current = [];
      wfLastSceneRef.current = sid;
      wfLastTimeRef.current = -1;
      wfLastStateLblRef.current = '';
    }
    const stateLbl = state.plc.state_label || '';
    const stateChanged = stateLbl !== wfLastStateLblRef.current;
    if (wfLastTimeRef.current >= 0 && !stateChanged && t_s - wfLastTimeRef.current < 0.095) {
      return;
    }
    wfLastTimeRef.current = t_s;
    wfLastStateLblRef.current = stateLbl;

    const values: Record<string, boolean | number | string> = {
      STATE: stateLbl,
    };
    const analogTel = state.plc.analog_telemetry || {};
    for (const [k, v] of Object.entries(state.plc.inputs || {})) {
      if (typeof v === 'boolean') {
        values[k] = v;
      } else if (typeof v === 'number') {
        const eng = analogTel[k]?.eng;
        values[k] = typeof eng === 'number' && Number.isFinite(eng) ? eng : v;
      }
    }
    for (const [k, v] of Object.entries(state.plc.outputs || {})) {
      if (typeof v === 'boolean') {
        values[k] = v;
      } else if (typeof v === 'number') {
        const eng = analogTel[k]?.eng;
        values[k] = typeof eng === 'number' && Number.isFinite(eng) ? eng : v;
      }
    }
    if (
      (state.sim.adapter_mode === 'modbus_hil' || state.sim.adapter_mode === 'opcua_hil') &&
      typeof state.sim.hil_status?.rtt_ms === 'number'
    ) {
      values.HIL_RTT_ms = state.sim.hil_status.rtt_ms;
    }
    wfSamplesRef.current.push({ t_s, values });
    if (wfSamplesRef.current.length > MAX_WF_SAMPLES) {
      wfSamplesRef.current.splice(0, wfSamplesRef.current.length - MAX_WF_SAMPLES);
    }
    setWfVersion((v) => v + 1);
  }, [state]);

  const clearWaveform = () => {
    wfSamplesRef.current = [];
    wfLastTimeRef.current = -1;
    setWfVersion((v) => v + 1);
  };

  const selectedDevice = getDeviceById(selectedDeviceId);

  const lookupVal = (name: string): { display: string; isBool: boolean; boolVal: boolean } => {
    if (!state) return { display: '—', isBool: false, boolVal: false };
    const { inputs, outputs, internals, enum_labels } = state.plc;
    const raw =
      name in inputs ? inputs[name] : name in outputs ? outputs[name] : internals[name];
    if (raw === undefined) return { display: '—', isBool: false, boolVal: false };
    const enumLbl = enum_labels?.[name];
    if (enumLbl) return { display: enumLbl.split('#').pop() || String(raw), isBool: false, boolVal: false };
    if (typeof raw === 'boolean') return { display: raw ? 'TRUE' : 'FALSE', isBool: true, boolVal: raw };
    return { display: String(raw), isBool: false, boolVal: false };
  };

  const onResizeMouseDown = (e: React.MouseEvent) => {
    draggingRef.current = true;
    startYRef.current = e.clientY;
    startHRef.current = height;

    const onMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      const dy = startYRef.current - ev.clientY;
      setHeight(Math.max(175, Math.min(480, startHRef.current + dy)));
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const toggleSplitMode = () => {
    setSplitMode((prev) => {
      const next = !prev;
      if (next) {
        if (tab === 'rack') setSplitRightTab('rack');
        else if (tab === 'waveform') setSplitRightTab('waveform');
        else if (tab === 'watch') setSplitRightTab('watch');
        else setSplitRightTab('rack');
        setTab('ladder');
        setHeight((h) => Math.max(h, 315));
        if (!open) onToggleOpen();
      }
      return next;
    });
  };

  const renderTabContent = (activeTab: WorkbenchTab) => {
    switch (activeTab) {
      case 'rack':
        return (
          <PLCRackMonitor
            state={state}
            selectedDeviceId={selectedDeviceId}
            selectedTag={selectedTag}
            onSelectDevice={onSelectDevice}
          />
        );
      case 'watch':
        return (
          <WatchTable
            state={state}
            selectedDeviceId={selectedDeviceId}
            selectedTag={selectedTag}
            onSelectDevice={onSelectDevice}
          />
        );
      case 'livest':
        return <LiveSTView state={state} onReloaded={onReloaded} />;
      case 'ladder':
        return (
          <LiveLadderView
            state={state}
            selectedTag={selectedTag}
            onSelectDevice={onSelectDevice}
          />
        );
      case 'waveform':
        return (
          <WaveformMonitor
            state={state}
            samples={wfSamplesRef.current}
            sampleVersion={wfVersion}
            onClearBuffer={clearWaveform}
            selectedTag={selectedTag}
            onSelectDevice={onSelectDevice}
          />
        );
      default:
        return (
          <pre className="json-viewer full-json">
            {state
              ? JSON.stringify(
                  {
                    schema_version: state.schema_version,
                    sim: state.sim,
                    conveyor: state.world.conveyors[0],
                    pusher: state.world.actuators[0],
                    sensors: state.world.sensors.map((s) => ({
                      id: s.id,
                      tag: s.plc_tag,
                      pos: s.position,
                      active: s.active,
                    })),
                    items: state.world.items,
                    plc_timers: state.plc.timers,
                  },
                  null,
                  2
                )
              : '// waiting for state...'}
          </pre>
        );
    }
  };

  return (
    <section
      className={`bottom-workbench ${open ? 'open' : 'collapsed'}`}
      style={{ height: open ? `${height}px` : '34px' }}
    >
      {open && (
        <div
          className="wb-resize-handle"
          onMouseDown={onResizeMouseDown}
          title="拖曳調整監控區高度"
        />
      )}

      <div className="wb-header">
        <div className="wb-tabs">
          <button
            className={`wb-tab ${tab === 'rack' && open ? 'active' : ''}`}
            onClick={() => {
              setTab('rack');
              if (!open) onToggleOpen();
            }}
          >
            PLC 控制櫃 &amp; 模組燈號
          </button>
          <button
            className={`wb-tab ${tab === 'watch' && open ? 'active' : ''}`}
            onClick={() => {
              setTab('watch');
              if (!open) onToggleOpen();
            }}
          >
            變數與計時器監控表
          </button>
          <button
            className={`wb-tab ${tab === 'livest' && open ? 'active' : ''}`}
            onClick={() => {
              setTab('livest');
              if (!open) onToggleOpen();
            }}
          >
            ST 即時線上監控
          </button>
          <button
            className={`wb-tab ${tab === 'ladder' && open ? 'active' : ''}`}
            onClick={() => {
              setTab('ladder');
              if (!open) onToggleOpen();
            }}
          >
            階梯圖即時監控
          </button>
          <button
            className={`wb-tab ${tab === 'waveform' && open ? 'active' : ''}`}
            onClick={() => {
              setTab('waveform');
              if (!open) onToggleOpen();
            }}
          >
            數位波形圖
          </button>
          <button
            className={`wb-tab ${tab === 'json' && open ? 'active' : ''}`}
            onClick={() => {
              setTab('json');
              if (!open) onToggleOpen();
            }}
          >
            標準 JSON 狀態
          </button>
        </div>

        <div className="wb-right">
          <button
            type="button"
            className={`wb-split-btn ${splitMode && open ? 'active' : ''}`}
            onClick={toggleSplitMode}
            title="同屏並排顯示階梯圖即時亮燈與機架燈號/波形圖"
          >
            {splitMode ? '關閉雙欄' : '雙欄聯動'}
          </button>
          <span className="wb-meta">
            PLC_ST_Auto ·{' '}
            {state?.sim.adapter_mode === 'opcua_hil'
              ? `OPC UA HIL (${state?.sim.hil_status?.hil_mode === 'monitor' ? 'Monitor' : 'Control'} · ${state?.sim.hil_status?.rtt_ms ?? 0}ms${state?.sim.hil_status?.telemetry_synced ? ' · 狀態同步' : ''})`
              : state?.sim.adapter_mode === 'modbus_hil'
              ? `Modbus HIL (${state?.sim.hil_status?.hil_mode === 'monitor' ? 'Monitor' : 'Control'} · ${state?.sim.hil_status?.rtt_ms ?? 0}ms${state?.sim.hil_status?.telemetry_synced ? ' · HR2000狀態同步' : ''})`
              : state?.sim.adapter_mode === 'http'
              ? 'HTTP'
              : 'Direct'}{' '}
            · Scan {state?.sim.scan_ms ?? 10}ms
          </span>
          <button className="wb-collapse-btn" onClick={onToggleOpen}>
            {open ? '收合面板 ▾' : '展開 PLC 監控台 ▴'}
          </button>
        </div>
      </div>

      {/* Live Bidirectional Device Inspector Strip (appears when any 3D/2D device or PLC point is selected) */}
      {open && selectedDevice && (
        <div className="inspector-strip">
          <div className="insp-left">
            <span className="insp-badge">已選取設備</span>
            <strong className="insp-name">{selectedDevice.label}</strong>
            <div className="insp-chips">
              {selectedDevice.tags.map((tag) => {
                const info = lookupVal(tag);
                return (
                  <span
                    key={tag}
                    className={`insp-chip ${info.isBool ? (info.boolVal ? 'on' : 'off') : 'num'} ${selectedTag === tag ? 'focus' : ''}`}
                  >
                    <span className="ic-k">{tag}</span>
                    <span className="ic-v">{info.display}</span>
                  </span>
                );
              })}
              {selectedDevice.internals.slice(0, 3).map((v) => {
                const info = lookupVal(v);
                return (
                  <span key={v} className="insp-chip var">
                    <span className="ic-k">{v}</span>
                    <span className="ic-v">{info.display}</span>
                  </span>
                );
              })}
              {selectedDevice.timers.map((tn) => {
                const t = state?.plc.timers.find((x) => x.name === tn);
                if (!t) return null;
                return (
                  <span key={tn} className={`insp-chip tmr ${t.in_sig ? 'on' : ''}`}>
                    <span className="ic-k">{tn}</span>
                    <span className="ic-v">
                      {t.et_ms}/{t.pt_ms}ms
                    </span>
                  </span>
                );
              })}
            </div>
          </div>

          <div className="insp-actions">
            <button className="insp-btn" onClick={onFocusSelectedDevice}>
              鏡頭對焦
            </button>
            <button className="insp-btn ghost" onClick={() => onSelectDevice(null, null)}>
              清除
            </button>
          </div>
        </div>
      )}

      {open && (
        <div className="wb-body">
          {splitMode ? (
            <div className="wb-split-grid">
              <div className="wb-split-pane">
                <div className="wb-split-hdr">
                  <span className="wb-split-lbl">左欄（即時連動）</span>
                  <select
                    className="wb-split-sel"
                    value={tab}
                    onChange={(e) => setTab(e.target.value as WorkbenchTab)}
                  >
                    <option value="ladder">階梯圖即時監控</option>
                    <option value="rack">PLC 控制櫃 &amp; 模組燈號</option>
                    <option value="watch">變數與計時器監控表</option>
                    <option value="waveform">數位波形圖</option>
                    <option value="livest">ST 即時線上監控</option>
                  </select>
                </div>
                <div className="wb-split-body">{renderTabContent(tab)}</div>
              </div>
              <div className="wb-split-pane">
                <div className="wb-split-hdr">
                  <span className="wb-split-lbl">右欄（同步對照）</span>
                  <select
                    className="wb-split-sel"
                    value={splitRightTab}
                    onChange={(e) => setSplitRightTab(e.target.value as WorkbenchTab)}
                  >
                    <option value="rack">PLC 控制櫃 &amp; 模組燈號</option>
                    <option value="waveform">數位波形圖</option>
                    <option value="watch">變數與計時器監控表</option>
                    <option value="ladder">階梯圖即時監控</option>
                    <option value="livest">ST 即時線上監控</option>
                  </select>
                </div>
                <div className="wb-split-body">{renderTabContent(splitRightTab)}</div>
              </div>
            </div>
          ) : (
            renderTabContent(tab)
          )}
        </div>
      )}
    </section>
  );
};
