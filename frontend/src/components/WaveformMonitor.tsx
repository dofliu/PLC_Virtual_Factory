import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SceneState } from '../types/sceneState';
import { findDeviceByTag } from '../config/deviceBindings';
import {
  computeCursorMeasurement,
  EdgeMode,
  findEdgeTimestamp,
  findNearestSample,
} from '../utils/waveformMeasure';

export interface WaveformSample {
  t_s: number;
  values: Record<string, boolean | number | string>;
}

export interface ChannelMeta {
  name: string;
  dir: 'in' | 'out' | 'state';
  kind: 'bool' | 'num' | 'enum';
}

interface WaveformMonitorProps {
  state: SceneState | null;
  samples: WaveformSample[];
  sampleVersion: number;
  onClearBuffer: () => void;
  selectedTag: string | null;
  onSelectDevice: (deviceId: string | null, tag?: string | null) => void;
}

type FilterMode = 'all' | 'in' | 'out' | 'analog' | 'pinned';

const PIN_STORAGE_KEY = 'vf.waveform.pinned';
const LABEL_COL_W = 196;
const RULER_H = 22;
const LANE_H_BOOL = 28;
const LANE_H_NUM = 44;
const LANE_H_ENUM = 26;

const STATE_PALETTE = [
  '#0f5ea8',
  '#15803d',
  '#b45309',
  '#6d28d9',
  '#0e7490',
  '#be185d',
  '#4338ca',
  '#4d7c0f',
];

function hashColor(label: string): string {
  const up = label.toUpperCase();
  if (up.includes('ALARM') || up.includes('FAULT') || up.includes('ERR') || up.includes('ESTOP')) {
    return '#dc2626';
  }
  if (up.includes('IDLE') || up.includes('STOP')) {
    return '#64748b';
  }
  let h = 0;
  for (let i = 0; i < label.length; i++) {
    h = (h * 31 + label.charCodeAt(i)) | 0;
  }
  return STATE_PALETTE[Math.abs(h) % STATE_PALETTE.length];
}

function channelStroke(ch: ChannelMeta): string {
  const low = ch.name.toLowerCase();
  if (ch.kind === 'bool') {
    if (low.includes('estop') || low.includes('alarm') || low.includes('fault') || low.includes('red') || low.includes('ovl') || low.includes('trip')) {
      return '#dc2626';
    }
    if (ch.dir === 'out') return '#15803d';
    return '#0f5ea8';
  }
  if (ch.kind === 'num') {
    if (low.includes('rtt')) return '#d97706';
    if (low.includes('temp')) return '#ea580c';
    if (low.includes('press')) return '#0284c7';
    if (low.includes('rpm') || low.includes('speed') || low.includes('vel')) return '#7c3aed';
    if (low.includes('power') || low.includes('mw')) return '#16a34a';
    return '#0f5ea8';
  }
  return '#334155';
}

function loadPinned(): string[] {
  try {
    const raw = localStorage.getItem(PIN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export const WaveformMonitor: React.FC<WaveformMonitorProps> = ({
  state,
  samples,
  sampleVersion,
  onClearBuffer,
  selectedTag,
  onSelectDevice,
}) => {
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [search, setSearch] = useState('');
  const [windowSec, setWindowSec] = useState<number>(20); // 0 = all
  const [frozen, setFrozen] = useState(false);
  const [frozenSamples, setFrozenSamples] = useState<WaveformSample[]>([]);
  const [pinned, setPinned] = useState<string[]>(() => loadPinned());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [cursorA, setCursorA] = useState<number | null>(null);
  const [cursorB, setCursorB] = useState<number | null>(null);
  const [activeCursor, setActiveCursor] = useState<'A' | 'B'>('A');
  const [measureChan, setMeasureChan] = useState<string>('');
  const [edgeMode, setEdgeMode] = useState<EdgeMode>('any');
  const [edgeNote, setEdgeNote] = useState<string>('');
  const [canvasW, setCanvasW] = useState(800);

  const scrollWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(pinned));
    } catch {
      // ignore storage errors
    }
  }, [pinned]);

  // Reset per-scene hidden map, cursors & frozen view on scene switch
  useEffect(() => {
    setFrozen(false);
    setFrozenSamples([]);
    setHoverIdx(null);
    setHoverX(null);
    setCursorA(null);
    setCursorB(null);
    setActiveCursor('A');
    setMeasureChan('');
    setEdgeNote('');
    setHidden({});
  }, [state?.scene_id]);

  // Observe container width for crisp high-DPI canvas sizing
  useEffect(() => {
    const el = scrollWrapRef.current;
    if (!el) return;
    const updateSize = () => {
      const w = Math.max(480, Math.floor(el.clientWidth - 2));
      setCanvasW(w);
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const activeData = frozen ? frozenSamples : samples;

  // Build ordered channel metadata from live state (inputs, outputs, enum state)
  const allChannels = useMemo<ChannelMeta[]>(() => {
    const list: ChannelMeta[] = [];
    const seen = new Set<string>();
    const sampleLast = activeData.length > 0 ? activeData[activeData.length - 1].values : null;

    if (sampleLast && 'STATE' in sampleLast) {
      list.push({ name: 'STATE', dir: 'state', kind: 'enum' });
      seen.add('STATE');
    }

    const pushMap = (obj: Record<string, unknown> | undefined, dir: 'in' | 'out') => {
      if (!obj) return;
      for (const [k, v] of Object.entries(obj)) {
        if (seen.has(k)) continue;
        seen.add(k);
        if (typeof v === 'boolean') {
          list.push({ name: k, dir, kind: 'bool' });
        } else if (typeof v === 'number') {
          list.push({ name: k, dir, kind: 'num' });
        }
      }
    };

    pushMap(state?.plc.inputs, 'in');
    pushMap(state?.plc.outputs, 'out');

    // Include any numeric/boolean keys recorded in buffer (e.g. if state briefly empty)
    if (sampleLast) {
      for (const [k, v] of Object.entries(sampleLast)) {
        if (seen.has(k)) continue;
        seen.add(k);
        if (typeof v === 'boolean') list.push({ name: k, dir: 'in', kind: 'bool' });
        else if (typeof v === 'number') list.push({ name: k, dir: 'in', kind: 'num' });
      }
    }
    return list;
  }, [state?.scene_id, state?.plc.inputs, state?.plc.outputs, activeData.length === 0]);

  const pinSet = useMemo(() => new Set(pinned.map((x) => x.toLowerCase())), [pinned]);

  const visibleChannels = useMemo<ChannelMeta[]>(() => {
    const terms = search
      .trim()
      .toLowerCase()
      .split(/[\s,]+/)
      .filter(Boolean);

    const pinnedList: ChannelMeta[] = [];
    for (const pName of pinned) {
      const ch = allChannels.find((c) => c.name.toLowerCase() === pName.toLowerCase());
      if (ch && !hidden[ch.name]) pinnedList.push(ch);
    }

    const rest = allChannels.filter((ch) => {
      if (pinSet.has(ch.name.toLowerCase())) return false;
      if (hidden[ch.name]) return false;
      if (filterMode === 'pinned') return false;
      if (filterMode === 'in' && ch.dir !== 'in' && ch.dir !== 'state') return false;
      if (filterMode === 'out' && ch.dir !== 'out' && ch.dir !== 'state') return false;
      if (filterMode === 'analog' && ch.kind !== 'num' && ch.kind !== 'enum') return false;
      if (terms.length > 0 && !terms.some((t) => ch.name.toLowerCase().includes(t))) return false;
      return true;
    });

    return [...pinnedList, ...rest];
  }, [allChannels, pinned, pinSet, hidden, filterMode, search]);

  // Slice samples to selected time window
  const windowedSamples = useMemo<WaveformSample[]>(() => {
    if (activeData.length === 0) return [];
    if (windowSec <= 0) return activeData;
    const tEnd = activeData[activeData.length - 1].t_s;
    const tMin = tEnd - windowSec;
    const idx = activeData.findIndex((s) => s.t_s >= tMin);
    return idx <= 0 ? activeData : activeData.slice(Math.max(0, idx - 1));
  }, [activeData, sampleVersion, windowSec, frozen]);

  // Compute lane geometry
  const laneOffsets = useMemo(() => {
    let y = RULER_H;
    const rows = visibleChannels.map((ch) => {
      const h = ch.kind === 'num' ? LANE_H_NUM : ch.kind === 'enum' ? LANE_H_ENUM : LANE_H_BOOL;
      const item = { ch, y, h };
      y += h;
      return item;
    });
    return { rows, totalH: Math.max(120, y + 6) };
  }, [visibleChannels]);

  const activeMeasureChannel = useMemo<ChannelMeta | null>(() => {
    if (measureChan) {
      const m = allChannels.find((c) => c.name === measureChan);
      if (m) return m;
    }
    if (selectedTag) {
      const s = allChannels.find((c) => c.name.toLowerCase() === selectedTag.toLowerCase());
      if (s) return s;
    }
    return (
      visibleChannels.find((c) => c.kind === 'num') ||
      visibleChannels.find((c) => c.kind === 'enum') ||
      visibleChannels[0] ||
      allChannels[0] ||
      null
    );
  }, [measureChan, selectedTag, visibleChannels, allChannels]);

  const measurement = useMemo(
    () =>
      computeCursorMeasurement(
        activeData,
        activeMeasureChannel?.name ?? null,
        activeMeasureChannel?.kind ?? null,
        cursorA,
        cursorB,
      ),
    [activeData, sampleVersion, frozen, activeMeasureChannel, cursorA, cursorB],
  );

  const unitMapForUi = useMemo(() => {
    const m: Record<string, string> = { HIL_RTT_ms: 'ms' };
    for (const [k, entry] of Object.entries(state?.plc.analog_telemetry || {})) {
      if (entry?.eng_unit) m[k] = entry.eng_unit;
    }
    for (const hm of state?.custom_meta?.hud_metrics || []) {
      if (hm?.key && hm?.unit && !m[hm.key]) m[hm.key] = hm.unit;
    }
    return m;
  }, [state?.plc.analog_telemetry, state?.custom_meta?.hud_metrics]);

  // Draw waveform canvas at devicePixelRatio
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = canvasW;
    const H = laneOffsets.totalH;
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Clear light precision background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    const plotX = LABEL_COL_W;
    const plotW = Math.max(100, W - plotX - 10);

    // Ruler background
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, W, RULER_H);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_H - 0.5);
    ctx.lineTo(W, RULER_H - 0.5);
    ctx.stroke();

    // Label column header
    ctx.fillStyle = '#475569';
    ctx.font = '600 10.5px "Segoe UI", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(`訊號通道 (${visibleChannels.length})`, 10, RULER_H / 2);

    const n = windowedSamples.length;
    const tStart = n > 0 ? windowedSamples[0].t_s : 0;
    const tEnd = n > 0 ? Math.max(windowedSamples[n - 1].t_s, tStart + 0.5) : Math.max(windowSec, 5);
    const tSpan = windowSec > 0 && n > 0 ? Math.max(windowSec, tEnd - tStart) : tEnd - tStart;
    const tOrigin = windowSec > 0 && n > 0 ? tEnd - tSpan : tStart;

    const toX = (t: number) => plotX + ((t - tOrigin) / Math.max(0.01, tSpan)) * plotW;

    // Draw vertical time grid & ruler ticks
    const tickCount = Math.max(4, Math.min(10, Math.floor(plotW / 100)));
    ctx.font = '500 10px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    for (let i = 0; i <= tickCount; i++) {
      const frac = i / tickCount;
      const gx = Math.round(plotX + frac * plotW) + 0.5;
      const tVal = tOrigin + frac * tSpan;
      ctx.strokeStyle = '#eef2f6';
      ctx.beginPath();
      ctx.moveTo(gx, RULER_H);
      ctx.lineTo(gx, H);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      const labelTxt = `${tVal.toFixed(1)}s`;
      const lx = i === 0 ? gx + 14 : i === tickCount ? gx - 16 : gx;
      ctx.fillText(labelTxt, lx, RULER_H / 2);
    }
    ctx.textAlign = 'left';

    const cursorSample =
      hoverIdx !== null && windowedSamples[hoverIdx]
        ? windowedSamples[hoverIdx]
        : n > 0
        ? windowedSamples[n - 1]
        : null;

    const unitMap: Record<string, string> = { HIL_RTT_ms: 'ms' };
    for (const [k, entry] of Object.entries(state?.plc.analog_telemetry || {})) {
      if (entry?.eng_unit) unitMap[k] = entry.eng_unit;
    }
    for (const hm of state?.custom_meta?.hud_metrics || []) {
      if (hm?.key && hm?.unit && !unitMap[hm.key]) unitMap[hm.key] = hm.unit;
    }

    // Divider between pinned and unpinned signals
    let lastWasPinned = false;

    for (let r = 0; r < laneOffsets.rows.length; r++) {
      const { ch, y, h } = laneOffsets.rows[r];
      const isPinned = pinSet.has(ch.name.toLowerCase());
      const isSel = selectedTag && ch.name.toLowerCase() === selectedTag.toLowerCase();

      // Subtle zebra row / selected highlight
      if (isSel) {
        ctx.fillStyle = '#e0f2fe';
        ctx.fillRect(0, y, W, h);
      } else if (isPinned) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, y, W, h);
      } else if (r % 2 === 1) {
        ctx.fillStyle = '#fcfdff';
        ctx.fillRect(0, y, W, h);
      }

      // Pin indicator left bar
      if (isPinned) {
        ctx.fillStyle = '#0f5ea8';
        ctx.fillRect(0, y, 3, h);
      }

      // Dashed divider after last pinned channel
      if (lastWasPinned && !isPinned) {
        ctx.strokeStyle = '#0f5ea8';
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(W, y + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      lastWasPinned = isPinned;

      // Row bottom border
      ctx.strokeStyle = '#e5e9f0';
      ctx.beginPath();
      ctx.moveTo(0, y + h - 0.5);
      ctx.lineTo(W, y + h - 0.5);
      ctx.stroke();

      // Channel label + badge
      const badgeColor =
        ch.dir === 'state' ? '#475569' : ch.dir === 'out' ? '#15803d' : '#0f5ea8';
      ctx.fillStyle = badgeColor;
      ctx.font = '700 8.5px "JetBrains Mono", Consolas, monospace';
      ctx.textBaseline = 'middle';
      const badge = ch.kind === 'enum' ? 'ST' : ch.name === 'HIL_RTT_ms' ? 'RT' : ch.dir === 'out' ? (ch.kind === 'num' ? 'AQ' : 'DQ') : ch.kind === 'num' ? 'AI' : 'DI';
      ctx.fillText(badge, 8, y + h / 2);

      ctx.fillStyle = '#1e293b';
      ctx.font = '600 10.5px "JetBrains Mono", Consolas, monospace';
      const dispName = ch.name.length > 15 ? `${ch.name.slice(0, 14)}…` : ch.name;
      ctx.fillText(dispName, 26, y + h / 2);

      // Current / cursor value readout on right side of label column
      const curVal = cursorSample?.values[ch.name];
      if (curVal !== undefined) {
        ctx.textAlign = 'right';
        ctx.font = '700 10px "JetBrains Mono", Consolas, monospace';
        if (typeof curVal === 'boolean') {
          ctx.fillStyle = curVal ? channelStroke(ch) : '#94a3b8';
          ctx.fillText(curVal ? '1' : '0', LABEL_COL_W - 8, y + h / 2);
        } else if (typeof curVal === 'number') {
          ctx.fillStyle = channelStroke(ch);
          const numTxt = Math.abs(curVal) >= 100 ? curVal.toFixed(0) : ch.name === 'HIL_RTT_ms' ? curVal.toFixed(2) : curVal.toFixed(1);
          const u = unitMap[ch.name];
          ctx.fillText(u && u.length <= 5 ? `${numTxt}${u}` : numTxt, LABEL_COL_W - 8, y + h / 2);
        } else {
          ctx.fillStyle = '#334155';
          const short = String(curVal).split(' ')[0].slice(0, 8);
          ctx.fillText(short, LABEL_COL_W - 8, y + h / 2);
        }
        ctx.textAlign = 'left';
      }

      // Draw waveform trace if samples exist
      if (n === 0) continue;
      const strokeCol = channelStroke(ch);

      if (ch.kind === 'bool') {
        const yHigh = y + 6;
        const yLow = y + h - 6;
        ctx.save();
        ctx.beginPath();
        ctx.rect(plotX, y, plotW, h);
        ctx.clip();

        // Filled HIGH rectangles
        ctx.fillStyle = strokeCol === '#dc2626' ? 'rgba(220,38,38,0.14)' : strokeCol === '#15803d' ? 'rgba(21,128,61,0.14)' : 'rgba(15,94,168,0.14)';
        for (let i = 0; i < n; i++) {
          const v = Boolean(windowedSamples[i].values[ch.name]);
          if (!v) continue;
          const x0 = Math.max(plotX, toX(windowedSamples[i].t_s));
          const x1 = i + 1 < n ? toX(windowedSamples[i + 1].t_s) : toX(tEnd);
          if (x1 > x0) {
            ctx.fillRect(x0, yHigh, x1 - x0, yLow - yHigh);
          }
        }

        // Crisp square-wave stroke
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = 1.65;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const v = Boolean(windowedSamples[i].values[ch.name]);
          const px = Math.max(plotX, toX(windowedSamples[i].t_s));
          const py = v ? yHigh : yLow;
          if (i === 0) {
            ctx.moveTo(px, py);
          } else {
            ctx.lineTo(px, py);
            const prevY = Boolean(windowedSamples[i - 1].values[ch.name]) ? yHigh : yLow;
            if (prevY !== py) {
              ctx.moveTo(px, prevY);
              ctx.lineTo(px, py);
            }
          }
          const nx = i + 1 < n ? toX(windowedSamples[i + 1].t_s) : toX(tEnd);
          ctx.lineTo(nx, py);
        }
        ctx.stroke();
        ctx.restore();
      } else if (ch.kind === 'num') {
        let minV = Infinity;
        let maxV = -Infinity;
        for (let i = 0; i < n; i++) {
          const raw = windowedSamples[i].values[ch.name];
          if (typeof raw === 'number' && Number.isFinite(raw)) {
            if (raw < minV) minV = raw;
            if (raw > maxV) maxV = raw;
          }
        }
        if (!Number.isFinite(minV)) continue;
        if (Math.abs(maxV - minV) < 1e-6) {
          minV -= 1;
          maxV += 1;
        }
        const padTop = 7;
        const padBot = 7;
        const range = maxV - minV;
        const valToY = (v: number) => y + h - padBot - ((v - minV) / range) * (h - padTop - padBot);

        ctx.save();
        ctx.beginPath();
        ctx.rect(plotX, y, plotW, h);
        ctx.clip();

        // Min/Max micro guide labels
        ctx.fillStyle = '#94a3b8';
        ctx.font = '500 8.5px "JetBrains Mono", Consolas, monospace';
        ctx.fillText(maxV.toFixed(Math.abs(maxV) >= 100 ? 0 : 1), plotX + 4, y + 7);
        ctx.fillText(minV.toFixed(Math.abs(minV) >= 100 ? 0 : 1), plotX + 4, y + h - 6);

        // Trend polyline
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < n; i++) {
          const raw = windowedSamples[i].values[ch.name];
          if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
          const px = Math.max(plotX, toX(windowedSamples[i].t_s));
          const py = valToY(raw);
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
        ctx.stroke();
        ctx.restore();
      } else {
        // Enum / State bus timeline blocks
        ctx.save();
        ctx.beginPath();
        ctx.rect(plotX, y, plotW, h);
        ctx.clip();
        let segStart = 0;
        for (let i = 1; i <= n; i++) {
          const prevLbl = String(windowedSamples[segStart].values[ch.name] ?? '');
          const curLbl = i < n ? String(windowedSamples[i].values[ch.name] ?? '') : '__END__';
          if (curLbl !== prevLbl) {
            const x0 = Math.max(plotX, toX(windowedSamples[segStart].t_s));
            const x1 = i < n ? toX(windowedSamples[i].t_s) : toX(tEnd);
            const bw = x1 - x0;
            if (bw > 2) {
              ctx.fillStyle = hashColor(prevLbl);
              ctx.globalAlpha = 0.86;
              ctx.fillRect(x0 + 0.5, y + 4, bw - 1, h - 8);
              ctx.globalAlpha = 1;
              if (bw > 44) {
                ctx.fillStyle = '#ffffff';
                ctx.font = '700 9.5px "JetBrains Mono", Consolas, monospace';
                const shortTxt = prevLbl.split(' ')[0].slice(0, Math.floor((bw - 8) / 6));
                ctx.fillText(shortTxt, x0 + 5, y + h / 2);
              }
            }
            segStart = i;
          }
        }
        ctx.restore();
      }
    }

    // Label column separator
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(LABEL_COL_W - 0.5, 0);
    ctx.lineTo(LABEL_COL_W - 0.5, H);
    ctx.stroke();

    // Dual Measurement Cursors A & B + Δt shaded span
    if (n > 0) {
      const drawLockedCursor = (tVal: number | null, tag: 'A' | 'B', color: string) => {
        if (tVal === null) return null;
        const cxRaw = toX(tVal);
        if (cxRaw < plotX - 1 || cxRaw > plotX + plotW + 1) return null;
        const cx = Math.round(Math.max(plotX, Math.min(plotX + plotW, cxRaw))) + 0.5;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, RULER_H);
        ctx.lineTo(cx, H);
        ctx.stroke();
        ctx.setLineDash([]);

        const pill = `${tag} ${tVal.toFixed(2)}s`;
        ctx.font = '700 9.5px "JetBrains Mono", Consolas, monospace';
        const pw = ctx.measureText(pill).width + 8;
        const bx = Math.min(W - pw - 2, Math.max(plotX, cx - pw / 2));
        ctx.fillStyle = color;
        ctx.fillRect(bx, 3, pw, RULER_H - 6);
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(pill, bx + pw / 2, RULER_H / 2);
        ctx.textAlign = 'left';
        return cx;
      };

      if (cursorA !== null && cursorB !== null) {
        const xA = Math.max(plotX, Math.min(plotX + plotW, toX(cursorA)));
        const xB = Math.max(plotX, Math.min(plotX + plotW, toX(cursorB)));
        const leftX = Math.min(xA, xB);
        const spanW = Math.abs(xB - xA);
        if (spanW >= 1) {
          ctx.fillStyle = 'rgba(124, 58, 237, 0.08)';
          ctx.fillRect(leftX, RULER_H, spanW, H - RULER_H);
        }
      }
      drawLockedCursor(cursorA, 'A', '#d97706');
      drawLockedCursor(cursorB, 'B', '#7c3aed');
    }

    // Hover vertical scrub cursor
    if (hoverX !== null && hoverX >= plotX && hoverX <= plotX + plotW && cursorSample) {
      const cx = Math.round(hoverX) + 0.5;
      ctx.strokeStyle = '#0f5ea8';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, RULER_H);
      ctx.lineTo(cx, H);
      ctx.stroke();
      ctx.setLineDash([]);

      // Timestamp pill on ruler
      const tagTxt = `t=${cursorSample.t_s.toFixed(2)}s`;
      ctx.font = '700 10px "JetBrains Mono", Consolas, monospace';
      const tw = ctx.measureText(tagTxt).width + 10;
      const bx = Math.min(W - tw - 2, Math.max(plotX, cx - tw / 2));
      ctx.fillStyle = '#0f5ea8';
      ctx.fillRect(bx, 3, tw, RULER_H - 6);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText(tagTxt, bx + tw / 2, RULER_H / 2);
      ctx.textAlign = 'left';
    }
  }, [windowedSamples, laneOffsets, canvasW, hoverX, hoverIdx, cursorA, cursorB, pinSet, selectedTag, windowSec, sampleVersion, state?.plc.analog_telemetry, state?.custom_meta?.hud_metrics]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const plotX = LABEL_COL_W;
    const plotW = Math.max(100, canvasW - plotX - 10);
    if (x < plotX || x > plotX + plotW || windowedSamples.length === 0) {
      setHoverX(null);
      setHoverIdx(null);
      return;
    }
    const n = windowedSamples.length;
    const tStart = windowedSamples[0].t_s;
    const tEnd = Math.max(windowedSamples[n - 1].t_s, tStart + 0.5);
    const tSpan = windowSec > 0 ? Math.max(windowSec, tEnd - tStart) : tEnd - tStart;
    const tOrigin = windowSec > 0 ? tEnd - tSpan : tStart;
    const tCursor = tOrigin + ((x - plotX) / plotW) * tSpan;

    // Nearest sample index
    let best = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(windowedSamples[i].t_s - tCursor);
      if (d < bestDiff) {
        bestDiff = d;
        best = i;
      }
    }
    setHoverX(x);
    setHoverIdx(best);
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x > LABEL_COL_W) {
      // Plot area click: lock Cursor A or Cursor B
      const plotX = LABEL_COL_W;
      const plotW = Math.max(100, canvasW - plotX - 10);
      if (x >= plotX && x <= plotX + plotW && windowedSamples.length > 0) {
        const n = windowedSamples.length;
        const tStart = windowedSamples[0].t_s;
        const tEnd = Math.max(windowedSamples[n - 1].t_s, tStart + 0.5);
        const tSpan = windowSec > 0 ? Math.max(windowSec, tEnd - tStart) : tEnd - tStart;
        const tOrigin = windowSec > 0 ? tEnd - tSpan : tStart;
        const tClick = tOrigin + ((x - plotX) / plotW) * tSpan;
        const nearest = findNearestSample(windowedSamples, tClick);
        if (nearest) {
          const target: 'A' | 'B' = e.shiftKey ? 'B' : activeCursor;
          if (target === 'A') {
            setCursorA(nearest.sample.t_s);
            if (cursorB === null) setActiveCursor('B');
          } else {
            setCursorB(nearest.sample.t_s);
            setActiveCursor('A');
          }
          setEdgeNote('');
        }
      }
      return;
    }
    if (y < RULER_H) return;
    const hit = laneOffsets.rows.find((r) => y >= r.y && y < r.y + r.h);
    if (!hit) return;
    setMeasureChan(hit.ch.name);
    if (x <= 24) {
      // Clicking left edge toggles pin!
      togglePin(hit.ch.name);
      return;
    }
    const dev = findDeviceByTag(hit.ch.name);
    if (dev) {
      onSelectDevice(dev.id, hit.ch.name);
    } else {
      togglePin(hit.ch.name);
    }
  };

  const handleJumpEdge = (direction: -1 | 1) => {
    const ch = activeMeasureChannel;
    if (!ch) return;
    const src = frozen ? frozenSamples : samples;
    if (src.length < 2) {
      setEdgeNote('樣本不足');
      return;
    }
    const refT =
      activeCursor === 'B'
        ? (cursorB ?? cursorA ?? null)
        : (cursorA ?? cursorB ?? null);
    const match = findEdgeTimestamp(src, ch.name, ch.kind, refT, direction, edgeMode);
    if (!match) {
      setEdgeNote(`未找到${direction < 0 ? '前' : '後'}續邊緣`);
      return;
    }
    if (!frozen) {
      setFrozenSamples([...samples]);
      setFrozen(true);
    }
    if (windowSec > 0 && src.length > 0) {
      const latestT = src[src.length - 1].t_s;
      if (match.t_s < latestT - windowSec) {
        setWindowSec(0);
      }
    }
    if (activeCursor === 'B') {
      setCursorB(match.t_s);
    } else {
      setCursorA(match.t_s);
    }
    setEdgeNote(`${match.description} @ ${match.t_s.toFixed(2)}s`);
  };

  const togglePin = (name: string) => {
    setPinned((prev) => {
      const low = name.toLowerCase();
      return prev.some((x) => x.toLowerCase() === low)
        ? prev.filter((x) => x.toLowerCase() !== low)
        : [...prev, name];
    });
  };

  const toggleFreeze = () => {
    if (!frozen) {
      setFrozenSamples([...samples]);
      setFrozen(true);
    } else {
      setFrozen(false);
    }
  };

  const exportCsv = () => {
    const src = activeData;
    if (src.length === 0) return;
    const cols = visibleChannels.map((c) => c.name);
    const lines = [['time_s', ...cols].join(',')];
    for (const s of src) {
      const row = [s.t_s.toFixed(3)];
      for (const c of cols) {
        const v = s.values[c];
        row.push(typeof v === 'boolean' ? (v ? '1' : '0') : v === undefined ? '' : String(v).replace(/,/g, ' '));
      }
      lines.push(row.join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `waveform_${state?.scene_id || 'scene'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="wf-shell">
      <div className="wf-toolbar">
        <div className="wf-filters">
          {(
            [
              ['all', '全部'],
              ['in', '輸入 DI/AI'],
              ['out', '輸出 DQ/AQ'],
              ['analog', '類比趨勢'],
              ['pinned', `釘選 (${pinned.length})`],
            ] as Array<[FilterMode, string]>
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              className={`wf-pill ${filterMode === k ? 'active' : ''}`}
              onClick={() => setFilterMode(k)}
            >
              {lbl}
            </button>
          ))}
          <input
            className="wf-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="篩選點位（空白/逗號分隔 OR）"
          />
          <button type="button" className="mini-btn" onClick={() => setPickerOpen((v) => !v)}>
            選擇訊號 ({visibleChannels.length}/{allChannels.length})
          </button>
        </div>

        <div className="wf-actions">
          <div className="wf-zoom">
            {[10, 20, 40, 0].map((w) => (
              <button
                key={w}
                type="button"
                className={`wf-zbtn ${windowSec === w ? 'active' : ''}`}
                onClick={() => setWindowSec(w)}
              >
                {w === 0 ? '全部' : `${w}s`}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`mini-btn ${frozen ? 'primary' : ''}`}
            onClick={toggleFreeze}
            title="凍結畫面檢視邊緣波形（不影響 3D 工廠運行）"
          >
            {frozen ? '恢復即時' : '凍結'}
          </button>
          <button type="button" className="mini-btn" onClick={onClearBuffer}>
            清除
          </button>
          <button type="button" className="mini-btn" onClick={exportCsv} disabled={activeData.length === 0}>
            匯出 CSV
          </button>
        </div>
      </div>

      {pickerOpen && (
        <div className="wf-picker">
          <div className="wf-picker-hdr">
            <span>點擊勾選顯示，點擊 PIN 釘選至最上方（點波形左側名稱亦可定位 3D 設備）</span>
            <div>
              <button type="button" className="mini-btn" onClick={() => setHidden({})}>
                全部顯示
              </button>
              <button type="button" className="mini-btn" onClick={() => setPinned([])} disabled={pinned.length === 0}>
                清除釘選
              </button>
              <button type="button" className="mini-btn" onClick={() => setPickerOpen(false)}>
                完成
              </button>
            </div>
          </div>
          <div className="wf-picker-grid">
            {allChannels.map((ch) => {
              const isVis = !hidden[ch.name];
              const isPin = pinSet.has(ch.name.toLowerCase());
              return (
                <div key={ch.name} className={`wf-pick-item ${isVis ? '' : 'dim'}`}>
                  <label>
                    <input
                      type="checkbox"
                      checked={isVis}
                      onChange={() => setHidden((prev) => ({ ...prev, [ch.name]: !prev[ch.name] }))}
                    />
                    <span className="mono">{ch.name}</span>
                  </label>
                  <button
                    type="button"
                    className={`wf-pin-btn ${isPin ? 'on' : ''}`}
                    onClick={() => togglePin(ch.name)}
                    title="釘選至最上方"
                  >
                    PIN
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="wf-measure-bar">
        <div className="wf-m-group">
          <span className="wf-m-title">量測游標</span>
          <button
            type="button"
            className={`wf-cur-pill cur-a ${activeCursor === 'A' ? 'active' : ''}`}
            onClick={() => setActiveCursor('A')}
            title="點擊波形圖設定游標 A 時間位置"
          >
            A {measurement.tA !== null ? `${measurement.tA.toFixed(2)}s` : '--'}
          </button>
          <button
            type="button"
            className={`wf-cur-pill cur-b ${activeCursor === 'B' ? 'active' : ''}`}
            onClick={() => setActiveCursor('B')}
            title="點擊波形圖（或 Shift+點擊）設定游標 B 時間位置"
          >
            B {measurement.tB !== null ? `${measurement.tB.toFixed(2)}s` : '--'}
          </button>
          {(cursorA !== null || cursorB !== null) && (
            <button
              type="button"
              className="mini-btn"
              onClick={() => {
                setCursorA(null);
                setCursorB(null);
                setActiveCursor('A');
                setEdgeNote('');
              }}
            >
              清除 A/B
            </button>
          )}
          <span className="wf-m-stat mono">
            Δt:{' '}
            <strong>
              {measurement.dt !== null ? `${measurement.dt.toFixed(3)}s` : '--'}
            </strong>
            {measurement.freqHz !== null && measurement.absDt !== null && measurement.absDt >= 0.01
              ? ` (${measurement.freqHz.toFixed(2)}Hz)`
              : ''}
          </span>
        </div>

        <div className="wf-m-group">
          <select
            className="wf-m-select mono"
            value={activeMeasureChannel?.name || ''}
            onChange={(e) => setMeasureChan(e.target.value)}
            aria-label="量測與邊緣跳轉通道"
          >
            {allChannels.map((ch) => (
              <option key={ch.name} value={ch.name}>
                {ch.name}
              </option>
            ))}
          </select>
          {activeMeasureChannel?.kind === 'num' ? (
            <span className="wf-m-stat mono">
              yA={typeof measurement.valA === 'number' ? measurement.valA.toFixed(2) : '--'} · yB=
              {typeof measurement.valB === 'number' ? measurement.valB.toFixed(2) : '--'} ·{' '}
              <strong>
                Δy={measurement.dy !== null ? `${measurement.dy >= 0 ? '+' : ''}${measurement.dy.toFixed(2)}` : '--'}
                {unitMapForUi[activeMeasureChannel.name] ? ` ${unitMapForUi[activeMeasureChannel.name]}` : ''}
              </strong>
              {measurement.slopePerSec !== null
                ? ` (${measurement.slopePerSec >= 0 ? '+' : ''}${measurement.slopePerSec.toFixed(2)}/s)`
                : ''}
            </span>
          ) : activeMeasureChannel?.kind === 'bool' ? (
            <span className="wf-m-stat mono">
              A={measurement.valA === null ? '--' : measurement.valA ? '1' : '0'} · B=
              {measurement.valB === null ? '--' : measurement.valB ? '1' : '0'}
              {measurement.highDutyPct !== null
                ? ` · Duty ${measurement.highDutyPct.toFixed(0)}% (↑${measurement.risingCount} ↓${measurement.fallingCount})`
                : ''}
            </span>
          ) : (
            <span className="wf-m-stat mono">
              A={measurement.valA !== null ? String(measurement.valA).split(' ')[0] : '--'} · B=
              {measurement.valB !== null ? String(measurement.valB).split(' ')[0] : '--'}
              {measurement.dt !== null ? ` · 切換 ${measurement.transitions} 次` : ''}
            </span>
          )}
        </div>

        <div className="wf-m-group">
          <select
            className="wf-m-select"
            value={edgeMode}
            onChange={(e) => setEdgeMode(e.target.value as EdgeMode)}
            aria-label="邊緣觸發類型"
          >
            <option value="any">邊緣: 全變化</option>
            <option value="rising">上升緣 ↑</option>
            <option value="falling">下降緣 ↓</option>
          </select>
          <button
            type="button"
            className="mini-btn"
            onClick={() => handleJumpEdge(-1)}
            disabled={activeData.length < 2 || !activeMeasureChannel}
            title="跳轉至上一筆邊緣變化並鎖定游標"
          >
            ◀ 上一緣
          </button>
          <button
            type="button"
            className="mini-btn"
            onClick={() => handleJumpEdge(1)}
            disabled={activeData.length < 2 || !activeMeasureChannel}
            title="跳轉至下一筆邊緣變化並鎖定游標"
          >
            下一緣 ▶
          </button>
          {edgeNote && <span className="wf-edge-note mono">{edgeNote}</span>}
        </div>
      </div>

      <div className="wf-canvas-wrap" ref={scrollWrapRef}>
        {visibleChannels.length === 0 ? (
          <div className="ld-empty">目前沒有符合篩選條件的訊號通道</div>
        ) : (
          <canvas
            ref={canvasRef}
            className="wf-canvas"
            onMouseMove={handleMouseMove}
            onMouseLeave={() => {
              setHoverX(null);
              setHoverIdx(null);
            }}
            onClick={handleClick}
            onDoubleClick={() => {
              setCursorA(null);
              setCursorB(null);
              setActiveCursor('A');
              setEdgeNote('');
            }}
          />
        )}
      </div>
    </div>
  );
};
