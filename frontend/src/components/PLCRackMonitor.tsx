import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RackModuleSpec, SceneState, WiringBindingRow } from '../types/sceneState';
import { findDeviceByLed, findDeviceByTag, getDeviceById } from '../config/deviceBindings';

interface HwLedSpec {
  id: string;
  kind: string;
  index?: number;
  x: number;
  y: number;
  w: number;
  h: number;
  on?: string;
  alt?: string;
  label?: string;
}

interface HwModelSpec {
  slug: string;
  w: number;
  h: number;
  off: string;
  leds_img: string;
  leds: HwLedSpec[];
}

interface PLCRackMonitorProps {
  state: SceneState | null;
  selectedDeviceId: string | null;
  selectedTag: string | null;
  onSelectDevice: (deviceId: string | null, tag?: string | null) => void;
}

const DEFAULT_MODULES: RackModuleSpec[] = [
  { slot: 1, model: 'CPU 1214C DC/DC/DC', role: 'cpu', label: 'CPU 1214C (14DI / 10DQ)' },
];

/**
 * Multi-Module Siemens S7-1200 DIN Rail Rack Monitor (read-only Blender assets from PLC_ST_Auto).
 * Renders CPU 1214C plus any attached SM 1221 / SM 1222 / SM 1231 / SM 1232 expansion modules side-by-side.
 */
export const PLCRackMonitor: React.FC<PLCRackMonitorProps> = ({
  state,
  selectedDeviceId,
  selectedTag,
  onSelectDevice,
}) => {
  const [hwIndex, setHwIndex] = useState<Record<string, HwModelSpec>>({});
  const [bindings, setBindings] = useState<WiringBindingRow[]>([]);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [imgVersion, setImgVersion] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());

  const modules = useMemo(
    () => (state?.rack_modules && state.rack_modules.length > 0 ? state.rack_modules : DEFAULT_MODULES),
    [state?.rack_modules]
  );

  // Load S7-1200 catalog index once
  useEffect(() => {
    fetch('/api/hw/s7_1200/index.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.models) setHwIndex(data.models);
      })
      .catch(() => {});
  }, []);

  // Refresh active wiring table whenever scene or program changes (cancel stale requests on switch)
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setBindings([]);
    fetch('/api/wiring', { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.bindings) setBindings(data.bindings);
      })
      .catch(() => {});
    return () => {
      active = false;
      controller.abort();
    };
  }, [state?.scene_id, state?.plc.program_name]);

  // Preload Blender .off.webp & .leds.webp for all mounted modules
  useEffect(() => {
    const needed: string[] = [];
    for (const m of modules) {
      const spec = hwIndex[m.model];
      if (!spec) continue;
      for (const f of [spec.off, spec.leds_img]) {
        if (f && !imgCacheRef.current.has(f)) needed.push(f);
      }
    }
    if (needed.length === 0) return;

    let alive = true;
    Promise.all(
      needed.map(
        (fname) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
              imgCacheRef.current.set(fname, img);
              resolve();
            };
            img.onerror = () => resolve();
            img.src = `/api/hw/s7_1200/${fname}`;
          })
      )
    ).then(() => {
      if (alive) setImgVersion((v) => v + 1);
    });
    return () => {
      alive = false;
    };
  }, [modules, hwIndex]);

  const inputs = state?.plc.inputs ?? {};
  const outputs = state?.plc.outputs ?? {};
  const running = state?.sim.running ?? false;
  const isAlarm = (state?.plc.alarm_code ?? 0) !== 0;
  const rxBlink = running && ((state?.sim.plc_cycles ?? 0) % 10 < 5);

  const diRows = useMemo(() => bindings.filter((b) => b.direction === 'plant_to_plc'), [bindings]);
  const dqRows = useMemo(() => bindings.filter((b) => b.direction === 'plc_to_plant'), [bindings]);
  const boolDiRows = useMemo(() => diRows.filter((b) => b.data_type === 'BOOL'), [diRows]);
  const boolDqRows = useMemo(() => dqRows.filter((b) => b.data_type === 'BOOL'), [dqRows]);
  const aiRows = useMemo(() => diRows.filter((b) => b.data_type !== 'BOOL'), [diRows]);
  const aqRows = useMemo(() => dqRows.filter((b) => b.data_type !== 'BOOL'), [dqRows]);

  const selectedDevice = getDeviceById(selectedDeviceId);
  const selectedTagSet = useMemo(() => {
    const s = new Set<string>();
    if (selectedDevice) selectedDevice.tags.forEach((t) => s.add(t.toLowerCase()));
    if (selectedTag) s.add(selectedTag.toLowerCase());
    return s;
  }, [selectedDevice, selectedTag]);

  // Compute combined multi-module rack dimensions
  const rackLayout = useMemo(() => {
    let xCursor = 0;
    const items: Array<{ mod: RackModuleSpec; spec: HwModelSpec; offsetX: number }> = [];
    let maxH = 624;
    for (const mod of modules) {
      const spec = hwIndex[mod.model];
      if (!spec) continue;
      items.push({ mod, spec, offsetX: xCursor });
      xCursor += spec.w + 8;
      maxH = Math.max(maxH, spec.h);
    }
    return { items, totalW: Math.max(1, xCursor - 8), totalH: maxH };
  }, [modules, hwIndex]);

  // Draw all mounted S7-1200 modules side-by-side on one crisp canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || rackLayout.items.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (canvas.width !== rackLayout.totalW || canvas.height !== rackLayout.totalH) {
      canvas.width = rackLayout.totalW;
      canvas.height = rackLayout.totalH;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const pad = 2;
    let diExtraOffset = 14;
    let dqExtraOffset = 10;
    const analogTel = state?.plc.analog_telemetry ?? {};
    const analogList = Object.values(analogTel);

    for (const { mod, spec, offsetX } of rackLayout.items) {
      const offImg = imgCacheRef.current.get(spec.off);
      const ledsImg = imgCacheRef.current.get(spec.leds_img);
      if (!offImg) continue;

      const offsetY = Math.round((rackLayout.totalH - spec.h) / 2);
      ctx.drawImage(offImg, offsetX, offsetY, spec.w, spec.h);

      const modAnalogFault = analogList.some((a) => a.module === mod.model && a.is_fault);

      const blitLed = (led: HwLedSpec, useAlt: boolean, glowColor: string) => {
        if (!ledsImg) return;
        const sx = Math.max(0, Math.floor(led.x - pad));
        const syBase = Math.max(0, Math.floor(led.y - pad));
        const sy = useAlt ? syBase + spec.h : syBase;
        const sw = Math.ceil(led.w + pad * 2);
        const sh = Math.ceil(led.h + pad * 2);
        ctx.drawImage(ledsImg, sx, sy, sw, sh, offsetX + sx, offsetY + syBase, sw, sh);

        ctx.save();
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = 12;
        ctx.fillStyle = glowColor;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(offsetX + led.x + 1, offsetY + led.y + 1, led.w - 2, led.h - 2);
        ctx.restore();
      };

      for (const led of spec.leds) {
        let lit = false;
        let useAlt = false;
        let glow = '#22c55e';
        let boundTag: string | null = null;

        if (mod.role === 'cpu') {
          if (led.id === 'RUN') {
            lit = true;
            useAlt = !running;
            glow = running ? '#22c55e' : '#facc15';
          } else if (led.id === 'ERROR') {
            lit = isAlarm || modAnalogFault;
            glow = '#ef4444';
          } else if (led.id === 'P1.LINK') {
            lit = true;
          } else if (led.id === 'P1.RXTX') {
            lit = rxBlink;
            glow = '#facc15';
          } else if (led.kind === 'DI' && typeof led.index === 'number') {
            const row = boolDiRows[led.index];
            if (row) {
              boundTag = row.plc_tag;
              lit = Boolean(inputs[row.plc_tag]);
            }
          } else if (led.kind === 'DQ' && typeof led.index === 'number') {
            const row = boolDqRows[led.index];
            if (row) {
              boundTag = row.plc_tag;
              lit = Boolean(outputs[row.plc_tag]);
            }
          }
        } else {
          // Signal Board (SB) & Expansion SM modules (SM 1221 / 1222 / 1223 / 1231 AI / 1232 AQ)
          if (led.id === 'DIAG') {
            lit = true;
            useAlt = isAlarm || modAnalogFault;
            glow = isAlarm || modAnalogFault ? '#ef4444' : '#22c55e';
          } else if (led.kind === 'AI' && typeof led.index === 'number') {
            const an = analogList.find((a) => a.module === mod.model && a.kind === 'AI' && a.index === led.index);
            const row = an ? aiRows.find((r) => r.plc_tag === an.plc_tag) : aiRows[led.index];
            if (row) {
              boundTag = row.plc_tag;
              lit = true;
              useAlt = Boolean(an?.is_fault);
              glow = an?.is_fault ? '#ef4444' : '#22c55e';
            }
          } else if (led.kind === 'AQ' && typeof led.index === 'number') {
            const an = analogList.find((a) => a.module === mod.model && a.kind === 'AQ' && a.index === led.index);
            const row = an ? aqRows.find((r) => r.plc_tag === an.plc_tag) : aqRows[led.index];
            if (row) {
              boundTag = row.plc_tag;
              lit = Number(outputs[row.plc_tag] ?? 0) > 0.5 || Boolean(an?.is_fault);
              useAlt = Boolean(an?.is_fault);
              glow = an?.is_fault ? '#ef4444' : '#22c55e';
            }
          } else if (led.kind === 'DI' && typeof led.index === 'number') {
            const row = boolDiRows[diExtraOffset + led.index] ?? boolDiRows.find((r) => r.address.includes(`8.${led.index}`));
            if (row) {
              boundTag = row.plc_tag;
              lit = Boolean(inputs[row.plc_tag]);
            }
          } else if (led.kind === 'DQ' && typeof led.index === 'number') {
            const row = boolDqRows[dqExtraOffset + led.index] ?? boolDqRows.find((r) => r.address.includes(`8.${led.index}`));
            if (row) {
              boundTag = row.plc_tag;
              lit = Boolean(outputs[row.plc_tag]);
            }
          }
        }

        if (lit) blitLed(led, useAlt, glow);

        const isSelected = boundTag ? selectedTagSet.has(boundTag.toLowerCase()) : false;
        const isHovered = hoveredKey !== null && boundTag === hoveredKey;
        if (isSelected || isHovered) {
          ctx.save();
          ctx.strokeStyle = isSelected ? '#0ea5e9' : '#facc15';
          ctx.lineWidth = 4;
          ctx.strokeRect(offsetX + led.x - 4, offsetY + led.y - 4, led.w + 8, led.h + 8);
          ctx.restore();
        }
      }

      if (mod.role === 'di' || mod.role === 'di_dq') diExtraOffset += 8;
      if (mod.role === 'dq' || mod.role === 'di_dq') dqExtraOffset += 8;
    }
  }, [rackLayout, imgVersion, state, hoveredKey, selectedTagSet, boolDiRows, boolDqRows, aiRows, aqRows]);

  const formatRowVal = (
    row: WiringBindingRow
  ): { text: string; active: boolean; isFault?: boolean; isWarn?: boolean; title?: string } => {
    const raw = row.direction === 'plant_to_plc' ? inputs[row.plc_tag] : outputs[row.plc_tag];
    if (row.data_type === 'BOOL') {
      const b = Boolean(raw);
      return { text: b ? '1' : '0', active: b };
    }
    const an = state?.plc.analog_telemetry?.[row.plc_tag];
    if (an) {
      const title = `${an.module} (${an.range}) · raw=${an.raw}${an.signal !== null && an.signal !== undefined ? ` · ${an.signal.toFixed(2)} ${an.signal_unit}` : ''}${an.eng_min != null && an.eng_max != null ? ` · 量程 ${an.eng_min}..${an.eng_max} ${an.eng_unit}` : ''} · ${an.state_text}`;
      if (an.is_fault) {
        return { text: `${an.state_text} (${an.raw})`, active: true, isFault: true, title };
      }
      const isWarn = an.state === 'over' || an.state === 'under';
      if (an.eng !== null && an.eng !== undefined) {
        return {
          text: `${an.eng.toFixed(1)} ${an.eng_unit} (${an.signal?.toFixed(1) ?? ''}${an.signal_unit})`.trim(),
          active: Math.abs(an.raw) > 10 || Math.abs(an.eng) > 0.05,
          isWarn,
          title,
        };
      }
      return { text: an.text || String(an.raw), active: Math.abs(an.raw) > 10, isWarn, title };
    }
    const num = Number(raw ?? 0);
    return { text: row.data_type === 'INT' ? String(Math.round(num)) : `${num.toFixed(1)}`, active: Math.abs(num) > 0.05 };
  };

  const analogEntries = Object.values(state?.plc.analog_telemetry ?? {});

  return (
    <div className="rack-workbench">
      {/* Left: Dynamic Multi-Module S7-1200 Rack */}
      <div className="rack-hw-pane" style={{ width: modules.length >= 3 ? 404 : modules.length === 2 ? 356 : 316 }}>
        <div className="rack-hw-header">
          <span className="rack-hw-title">
            S7-1200 機架 ({modules.map((m) => m.model.split(' ').slice(0, 2).join(' ')).join(' + ')})
          </span>
          <span className={`rack-cpu-pill ${isAlarm || analogEntries.some((a) => a.is_fault) ? 'err' : running ? 'run' : 'stop'}`}>
            {isAlarm || analogEntries.some((a) => a.is_fault) ? 'ERROR' : running ? 'RUN' : 'STOP'}
          </span>
        </div>

        <div className="rack-stage">
          {rackLayout.items.length > 0 ? (
            <div className="rack-rail-row">
              <div
                className="plc-module-frame"
                style={{ aspectRatio: `${rackLayout.totalW} / ${rackLayout.totalH}` }}
              >
                <canvas ref={canvasRef} className="plc-canvas-img" />
              </div>

              {modules.length === 1 && (
                <div
                  className="rack-slot-placeholder"
                  title="可於頂欄「產線配置 → 模式 B」自由掛載 SM 1221 / SM 1222 / SM 1231 / SM 1232 擴充模組"
                >
                  <span className="slot-num">SLOT 2</span>
                  <span className="slot-desc">SM 擴充槽</span>
                  <span className="slot-sub">可於配置器新增</span>
                </div>
              )}
            </div>
          ) : (
            <div className="rack-loading">載入 PLC_ST_Auto S7-1200 模組圖資...</div>
          )}
        </div>

        {analogEntries.length > 0 && (
          <div className="rack-analog-strip" title="S7-1200 類比通道即時工程值、電流/電壓與診斷狀態">
            {analogEntries.slice(0, 4).map((an) => (
              <div
                key={an.plc_tag}
                className={`rack-analog-item ${an.is_fault ? 'fault' : an.state === 'over' || an.state === 'under' ? 'warn' : ''}`}
                onClick={() => {
                  const dev = findDeviceByTag(an.plc_tag);
                  onSelectDevice(dev ? dev.id : null, an.plc_tag);
                }}
              >
                <div className="ra-top">
                  <span className="ra-tag">{an.address} {an.plc_tag}</span>
                  <span className="ra-val">
                    {an.is_fault
                      ? `${an.state_text} (${an.raw})`
                      : an.eng !== null && an.eng !== undefined
                      ? `${an.eng.toFixed(1)} ${an.eng_unit}`
                      : `${an.raw}`}
                  </span>
                  <span className={`ra-pill ${an.is_fault ? 'fault' : an.state === 'over' || an.state === 'under' ? 'warn' : 'ok'}`}>
                    {an.signal !== null && an.signal !== undefined ? `${an.signal.toFixed(1)}${an.signal_unit}` : an.state_text}
                  </span>
                </div>
                {typeof an.pct === 'number' && !an.is_fault && (
                  <div className="ra-bar">
                    <div className="ra-fill" style={{ width: `${Math.max(0, Math.min(100, an.pct))}%` }} />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Right: Dynamic Terminal Wiring Matrix (Digital + Analog) */}
      <div className="rack-wiring-pane">
        <div className="wiring-col">
          <div className="wiring-col-head">
            <span>輸入端子 (DI / AI)</span>
            <span className="col-sub">點擊點位定位上方 3D/2D 設備</span>
          </div>
          <div className="terminal-list">
            {diRows.map((row) => {
              const { text, active, isFault, isWarn, title } = formatRowVal(row);
              const isSelected = selectedTagSet.has(row.plc_tag.toLowerCase());
              const hi = hoveredKey === row.plc_tag || isSelected;
              return (
                <div
                  key={row.plc_tag}
                  className={`term-row ${isFault ? 'fault-lit' : active ? 'di-lit' : ''} ${hi ? 'hi' : ''} ${isSelected ? 'selected' : ''}`}
                  title={title}
                  onMouseEnter={() => setHoveredKey(row.plc_tag)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => {
                    const dev = findDeviceByTag(row.plc_tag);
                    onSelectDevice(dev ? dev.id : null, row.plc_tag);
                  }}
                >
                  <span className="term-addr">{row.address}</span>
                  <span className={`term-led ${isFault ? 'on-fault' : active ? 'on-di' : ''}`} />
                  <span className="term-tag">{row.plc_tag}</span>
                  <span className={`term-ct ${isFault ? 'fault' : row.contact === 'NC' ? 'nc' : row.data_type !== 'BOOL' ? 'analog' : ''}`}>
                    {row.data_type === 'BOOL' ? row.contact : 'AI'}
                  </span>
                  <span className="term-dev">{row.description}</span>
                  <span className={`term-bit ${isFault ? 'fault' : isWarn ? 'warn' : ''}`}>{text}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="wiring-col">
          <div className="wiring-col-head">
            <span>輸出端子 (DQ / AQ)</span>
            <span className="col-sub">點擊點位定位上方 3D/2D 設備</span>
          </div>
          <div className="terminal-list">
            {dqRows.map((row) => {
              const { text, active, isFault, isWarn, title } = formatRowVal(row);
              const isSelected = selectedTagSet.has(row.plc_tag.toLowerCase());
              const hi = hoveredKey === row.plc_tag || isSelected;
              return (
                <div
                  key={row.plc_tag}
                  className={`term-row ${isFault ? 'fault-lit' : active ? 'dq-lit' : ''} ${hi ? 'hi' : ''} ${isSelected ? 'selected' : ''}`}
                  title={title}
                  onMouseEnter={() => setHoveredKey(row.plc_tag)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => {
                    const dev = findDeviceByTag(row.plc_tag) ?? findDeviceByLed(row.plc_tag);
                    onSelectDevice(dev ? dev.id : null, row.plc_tag);
                  }}
                >
                  <span className="term-addr">{row.address}</span>
                  <span className={`term-led ${isFault ? 'on-fault' : active ? 'on-dq' : ''}`} />
                  <span className="term-tag">{row.plc_tag}</span>
                  <span className={`term-ct out ${isFault ? 'fault' : row.data_type !== 'BOOL' ? 'analog' : ''}`}>
                    {row.data_type === 'BOOL' ? 'DO' : 'AQ'}
                  </span>
                  <span className="term-dev">{row.description}</span>
                  <span className={`term-bit ${isFault ? 'fault' : isWarn ? 'warn' : ''}`}>{text}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
