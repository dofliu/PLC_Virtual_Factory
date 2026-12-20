import React, { useEffect, useMemo, useState } from 'react';
import { SceneState } from '../types/sceneState';
import { findDeviceByTag } from '../config/deviceBindings';

interface LadderNode {
  kind: 'contact' | 'series' | 'parallel' | 'not' | 'cmp' | 'const' | 'expr';
  negated?: boolean;
  tag?: string;
  items?: LadderNode[];
  child?: LadderNode;
  op?: string;
  left?: string;
  right?: string;
  value?: boolean;
  label?: string;
}

interface LadderRung {
  id: number;
  line: number;
  kind: 'coil' | 'fb' | 'move';
  coil_type?: 'OUT' | 'S' | 'R';
  target?: string;
  value?: string;
  fb_type?: string;
  instance?: string;
  preset?: string | null;
  params?: Record<string, string>;
  condition: LadderNode;
  comment: string;
}

interface LiveLadderViewProps {
  state: SceneState | null;
  selectedTag: string | null;
  onSelectDevice: (deviceId: string | null, tag?: string | null) => void;
}

function lookupRawValue(name: string, state: SceneState | null): any {
  if (!state || !name) return undefined;
  const { inputs, outputs, internals, timers, enum_labels } = state.plc;

  // Handle dotted timer/FB members like tonAux.Q or tonAux.ET
  if (name.includes('.')) {
    const [inst, mem] = name.split('.', 2);
    const t = timers?.find((x) => x.name.toLowerCase() === inst.toLowerCase());
    if (t) {
      const m = mem.toUpperCase();
      if (m === 'Q') return Boolean(t.q);
      if (m === 'IN') return Boolean(t.in_sig);
      if (m === 'ET') return t.et_ms;
      if (m === 'PT') return t.pt_ms;
    }
  }

  // Case-insensitive lookup across PLC snapshot
  const low = name.toLowerCase();
  for (const dict of [inputs, outputs, internals]) {
    if (name in dict) return dict[name];
    const hit = Object.keys(dict).find((k) => k.toLowerCase() === low);
    if (hit) return dict[hit];
  }
  if (enum_labels && name in enum_labels) return enum_labels[name];
  return undefined;
}

function parseLiteralOrLookup(token: string, state: SceneState | null): any {
  const s = token.trim();
  if (/^true$/i.test(s)) return true;
  if (/^false$/i.test(s)) return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s.includes('#')) {
    // Enum literal E_State#RUN -> compare against suffix or full label
    return s;
  }
  return lookupRawValue(s, state);
}

function evalNode(node: LadderNode | undefined, state: SceneState | null): boolean {
  if (!node) return true;
  switch (node.kind) {
    case 'const':
      return Boolean(node.value);
    case 'contact': {
      const val = Boolean(lookupRawValue(node.tag || '', state));
      return node.negated ? !val : val;
    }
    case 'not':
      return !evalNode(node.child, state);
    case 'series':
      return (node.items || []).every((x) => evalNode(x, state));
    case 'parallel':
      return (node.items || []).some((x) => evalNode(x, state));
    case 'cmp': {
      const lv = parseLiteralOrLookup(node.left || '', state);
      const rv = parseLiteralOrLookup(node.right || '', state);
      if (lv === undefined || rv === undefined) return false;
      // Handle enum comparison cleanly via enum_labels
      const leftEnum = state?.plc.enum_labels?.[node.left || ''];
      if (typeof rv === 'string' && rv.includes('#') && leftEnum) {
        const lShort = leftEnum.split('#').pop()?.toUpperCase();
        const rShort = rv.split('#').pop()?.toUpperCase();
        return node.op === '=' ? lShort === rShort : node.op === '<>' ? lShort !== rShort : false;
      }
      if (node.op === '=') return lv == rv;
      if (node.op === '<>') return lv != rv;
      if (typeof lv === 'number' && typeof rv === 'number') {
        if (node.op === '<') return lv < rv;
        if (node.op === '<=') return lv <= rv;
        if (node.op === '>') return lv > rv;
        if (node.op === '>=') return lv >= rv;
      }
      return false;
    }
    default:
      return false;
  }
}

export const LiveLadderView: React.FC<LiveLadderViewProps> = ({
  state,
  selectedTag,
  onSelectDevice,
}) => {
  const [programName, setProgramName] = useState('Main');
  const [rungs, setRungs] = useState<LadderRung[]>([]);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [onlyLive, setOnlyLive] = useState(false);

  const loadLadder = async () => {
    try {
      const r = await fetch('/api/ladder?max_rungs=80');
      const d = await r.json();
      if (d.ok) {
        setProgramName(d.program_name || 'Main');
        setRungs(d.rungs || []);
        setError('');
      } else {
        setError(d.error || '無法解析階梯圖');
      }
    } catch (e: any) {
      setError(e.message || '讀取階梯圖失敗');
    }
  };

  useEffect(() => {
    loadLadder();
  }, [state?.scene_id, state?.sim.plc_cycles === 0]);

  const handleTagClick = (tag: string | undefined) => {
    if (!tag) return;
    const baseTag = tag.split('.')[0];
    const dev = findDeviceByTag(baseTag);
    if (dev) {
      onSelectDevice(dev.id, baseTag);
    }
  };

  const renderCondition = (node: LadderNode, railOn: boolean, keyPrefix: string): React.ReactNode => {
    const isOn = railOn && evalNode(node, state);
    if (node.kind === 'series') {
      return (
        <div className="ld-series" key={keyPrefix}>
          {(node.items || []).map((child, idx) => (
            <React.Fragment key={`${keyPrefix}-s${idx}`}>
              {idx > 0 && <span className={`ld-wire ${railOn && evalNode(node.items![idx - 1], state) ? 'on' : ''}`} />}
              {renderCondition(child, railOn, `${keyPrefix}-s${idx}`)}
            </React.Fragment>
          ))}
        </div>
      );
    }
    if (node.kind === 'parallel') {
      const items = (node.items || []).slice(0, 5);
      return (
        <div className="ld-parallel" key={keyPrefix}>
          {items.map((child, idx) => {
            const bOn = railOn && evalNode(child, state);
            return (
              <div className={`ld-branch ${bOn ? 'on' : ''}`} key={`${keyPrefix}-p${idx}`}>
                {renderCondition(child, railOn, `${keyPrefix}-p${idx}`)}
              </div>
            );
          })}
          {(node.items?.length ?? 0) > 5 && (
            <div className="ld-more">+{(node.items?.length ?? 0) - 5} 分支</div>
          )}
        </div>
      );
    }
    if (node.kind === 'contact') {
      const rawVal = Boolean(lookupRawValue(node.tag || '', state));
      const focused = selectedTag && node.tag?.toLowerCase().startsWith(selectedTag.toLowerCase());
      return (
        <button
          key={keyPrefix}
          type="button"
          className={`ld-contact ${isOn ? 'on' : ''} ${focused ? 'focus' : ''}`}
          onClick={() => handleTagClick(node.tag)}
          title={`${node.tag} = ${rawVal ? 'TRUE' : 'FALSE'}（點擊定位上方設備）`}
        >
          <span className="ld-tag">{node.tag}</span>
          <span className="ld-sym">{node.negated ? '┤/├' : '┤ ├'}</span>
        </button>
      );
    }
    if (node.kind === 'cmp') {
      return (
        <button
          key={keyPrefix}
          type="button"
          className={`ld-box cmp ${isOn ? 'on' : ''}`}
          onClick={() => handleTagClick(node.left)}
          title={`${node.label}`}
        >
          <span>{node.label}</span>
        </button>
      );
    }
    if (node.kind === 'const') {
      return (
        <span key={keyPrefix} className={`ld-const ${isOn ? 'on' : ''}`}>
          {node.label}
        </span>
      );
    }
    return (
      <span key={keyPrefix} className={`ld-box expr ${isOn ? 'on' : ''}`} title={node.label}>
        {node.label}
      </span>
    );
  };

  const filteredRungs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rungs.filter((r) => {
      if (q) {
        const hay = `${r.target || ''} ${r.instance || ''} ${r.comment || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (onlyLive) {
        const condOn = evalNode(r.condition, state);
        const tgtOn = r.kind === 'coil' && r.target ? Boolean(lookupRawValue(r.target, state)) : false;
        const tmr = r.kind === 'fb' && r.instance ? state?.plc.timers.find((t) => t.name === r.instance) : null;
        return condOn || tgtOn || Boolean(tmr?.in_sig) || Boolean(tmr?.q);
      }
      return true;
    });
  }, [rungs, search, onlyLive, state]);

  return (
    <div className="ld-shell">
      <div className="ld-toolbar">
        <div className="ld-title">
          <strong>{programName}</strong>
          <span className="ld-count">
            {filteredRungs.length} / {rungs.length} Rungs (AST 確定性轉繪)
          </span>
        </div>
        <div className="ld-controls">
          <input
            className="ld-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="篩選點位 / 計時器..."
          />
          <label className="ld-toggle">
            <input type="checkbox" checked={onlyLive} onChange={(e) => setOnlyLive(e.target.checked)} />
            <span>只看通電亮燈</span>
          </label>
          <button type="button" className="mini-btn" onClick={loadLadder}>
            重繪
          </button>
        </div>
      </div>

      {error ? (
        <div className="ld-empty err">{error}</div>
      ) : filteredRungs.length === 0 ? (
        <div className="ld-empty">目前沒有符合條件或通電中的 Rung</div>
      ) : (
        <div className="ld-list">
          {filteredRungs.map((r) => {
            const condOn = evalNode(r.condition, state);
            const tmr = r.kind === 'fb' && r.instance ? state?.plc.timers.find((t) => t.name === r.instance) : null;
            const outVal = r.kind === 'coil' && r.target ? Boolean(lookupRawValue(r.target, state)) : false;
            const energized = r.kind === 'coil' ? (r.coil_type === 'OUT' ? outVal : condOn) : Boolean(tmr?.q || condOn);
            return (
              <div key={r.id} className={`ld-rung ${energized ? 'active' : ''}`}>
                <div className="ld-rung-num" title={`ST 第 ${r.line} 行`}>
                  R{String(r.id).padStart(2, '0')}
                </div>
                <div className="ld-rail left" />
                <div className="ld-flow">
                  <div className="ld-cond-wrap">{renderCondition(r.condition, true, `r${r.id}`)}</div>
                  <span className={`ld-stretch ${condOn ? 'on' : ''}`} />
                  {r.kind === 'coil' ? (
                    <button
                      type="button"
                      className={`ld-coil ${outVal ? 'on' : ''}`}
                      onClick={() => handleTagClick(r.target)}
                      title={`${r.target} = ${outVal ? 'TRUE' : 'FALSE'}`}
                    >
                      <span className="ld-tag">{r.target}</span>
                      <span className="ld-sym">
                        {r.coil_type === 'S' ? '( S )' : r.coil_type === 'R' ? '( R )' : '(   )'}
                      </span>
                    </button>
                  ) : r.kind === 'fb' ? (
                    <div className={`ld-fb ${tmr?.q ? 'q-on' : tmr?.in_sig ? 'in-on' : ''}`}>
                      <div className="ld-fb-hdr">
                        <span>{r.fb_type}</span>
                        <strong>{r.instance}</strong>
                      </div>
                      <div className="ld-fb-body">
                        {tmr ? (
                          <span>
                            ET {tmr.et_ms} / {tmr.pt_ms}ms · Q={tmr.q ? '1' : '0'}
                          </span>
                        ) : (
                          <span>{r.preset ? `PT=${r.preset}` : r.comment.slice(0, 26)}</span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className={`ld-fb move ${condOn ? 'in-on' : ''}`}>
                      <div className="ld-fb-hdr">
                        <span>MOVE</span>
                        <strong>{r.target}</strong>
                      </div>
                      <div className="ld-fb-body">← {r.value}</div>
                    </div>
                  )}
                </div>
                <div className="ld-rail right" />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
