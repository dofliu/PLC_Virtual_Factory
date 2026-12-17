import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SceneState } from '../types/sceneState';
import { DEVICE_BY_ID, findDeviceByTag } from '../config/deviceBindings';

interface WatchTableProps {
  state: SceneState | null;
  selectedDeviceId: string | null;
  selectedTag: string | null;
  onSelectDevice: (deviceId: string | null, tag?: string | null) => void;
}

type SectionFilter = 'all' | 'input' | 'output' | 'local';

interface WatchRow {
  name: string;
  section: 'input' | 'output' | 'local';
  type: string;
  value: unknown;
  displayValue: string;
  isBool: boolean;
  boolVal: boolean;
}

export const WatchTable: React.FC<WatchTableProps> = ({
  state,
  selectedDeviceId,
  selectedTag,
  onSelectDevice,
}) => {
  const [filter, setFilter] = useState<SectionFilter>('all');
  const [query, setQuery] = useState('');
  const prevValuesRef = useRef<Record<string, string>>({});
  const changedAtRef = useRef<Record<string, number>>({});

  const selectedDevice = selectedDeviceId ? DEVICE_BY_ID.get(selectedDeviceId) : undefined;
  const boundVarSet = useMemo(() => {
    const set = new Set<string>();
    if (selectedDevice) {
      for (const t of selectedDevice.tags) set.add(t.toLowerCase());
      for (const v of selectedDevice.internals) set.add(v.toLowerCase());
    }
    if (selectedTag) set.add(selectedTag.toLowerCase());
    return set;
  }, [selectedDevice, selectedTag]);

  const rows: WatchRow[] = useMemo(() => {
    if (!state) return [];
    const { inputs, outputs, internals, var_types, enum_labels } = state.plc;
    const out: WatchRow[] = [];

    const pushGroup = (dict: Record<string, unknown>, section: 'input' | 'output' | 'local') => {
      for (const [name, val] of Object.entries(dict)) {
        const isBool = typeof val === 'boolean';
        const enumLbl = enum_labels?.[name];
        const displayValue = enumLbl
          ? `${enumLbl} (${String(val)})`
          : isBool
          ? val
            ? 'TRUE'
            : 'FALSE'
          : String(val);
        out.push({
          name,
          section,
          type: var_types?.[name] || (isBool ? 'BOOL' : typeof val === 'number' ? 'INT' : 'VAR'),
          value: val,
          displayValue,
          isBool,
          boolVal: Boolean(val),
        });
      }
    };

    pushGroup(internals, 'local');
    pushGroup(outputs, 'output');
    pushGroup(inputs, 'input');
    return out;
  }, [state]);

  useEffect(() => {
    const now = Date.now();
    const prev = prevValuesRef.current;
    for (const r of rows) {
      if (prev[r.name] !== undefined && prev[r.name] !== r.displayValue) {
        changedAtRef.current[r.name] = now;
      }
      prev[r.name] = r.displayValue;
    }
  }, [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter !== 'all' && r.section !== filter) return false;
      if (q && !r.name.toLowerCase().includes(q) && !r.type.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, filter, query]);

  const timers = state?.plc.timers ?? [];
  const now = Date.now();

  return (
    <div className="watch-workbench">
      {/* Left: Filterable Online Watch Table (clickable to highlight device in 3D/2D) */}
      <div className="watch-vars-pane">
        <div className="watch-toolbar">
          <div className="filter-pills">
            {([
              ['all', '全部變數'],
              ['local', '內部狀態 / 計數'],
              ['output', 'VAR_OUTPUT'],
              ['input', 'VAR_INPUT'],
            ] as Array<[SectionFilter, string]>).map(([id, label]) => (
              <button
                key={id}
                className={`f-pill ${filter === id ? 'active' : ''}`}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="watch-search"
            placeholder="篩選變數名稱..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="watch-table-wrap">
          <table className="watch-table">
            <thead>
              <tr>
                <th>變數名稱（點擊定位設備）</th>
                <th>區段</th>
                <th>型別</th>
                <th>即時數值</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const recentlyChanged = now - (changedAtRef.current[r.name] ?? 0) < 900;
                const isBound = boundVarSet.has(r.name.toLowerCase());
                return (
                  <tr
                    key={r.name}
                    className={`watch-click-row ${isBound ? 'row-selected' : ''} ${recentlyChanged ? 'row-flash' : ''}`}
                    onClick={() => {
                      const dev = findDeviceByTag(r.name);
                      onSelectDevice(dev ? dev.id : null, r.name);
                    }}
                  >
                    <td className="mono bold">{r.name}</td>
                    <td>
                      <span className={`sec-pill ${r.section}`}>
                        {r.section === 'input' ? 'IN' : r.section === 'output' ? 'OUT' : 'VAR'}
                      </span>
                    </td>
                    <td className="mono dim">{r.type}</td>
                    <td className="mono">
                      {r.isBool ? (
                        <span className={`bool-pill ${r.boolVal ? 't' : 'f'}`}>
                          {r.displayValue}
                        </span>
                      ) : (
                        <span className="num-val">{r.displayValue}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Right: Live Timer Function Blocks (TON ET / PT Progress Bars) */}
      <div className="watch-timers-pane">
        <div className="wiring-col-head">
          <span>計時器功能塊 (TON / FB)</span>
          <span className="col-sub">ET / PT 即時進度</span>
        </div>

        <div className="timer-cards">
          {timers.length === 0 ? (
            <div className="empty-hint">目前未偵測到作用中的計時器（HTTP 模式不提供 FB 內部 ET）</div>
          ) : (
            timers.map((t) => {
              const pct = t.pt_ms > 0 ? Math.min(100, Math.round((t.et_ms / t.pt_ms) * 100)) : 0;
              const isBoundTimer = selectedDevice?.timers.includes(t.name) ?? false;
              return (
                <div
                  key={t.name}
                  className={`timer-card ${t.in_sig ? 'active' : ''} ${t.q ? 'done' : ''} ${isBoundTimer ? 'selected' : ''}`}
                >
                  <div className="timer-top">
                    <span className="mono bold">{t.name}</span>
                    <span className="timer-badges">
                      <span className={`tb ${t.in_sig ? 'on' : ''}`}>IN:{t.in_sig ? '1' : '0'}</span>
                      <span className={`tb ${t.q ? 'q-on' : ''}`}>Q:{t.q ? '1' : '0'}</span>
                    </span>
                  </div>
                  <div className="timer-bar-bg">
                    <div className="timer-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="timer-foot mono">
                    <span>ET: {t.et_ms} ms</span>
                    <span>PT: {t.pt_ms} ms ({pct}%)</span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
