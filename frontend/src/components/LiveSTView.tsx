import React, { useEffect, useMemo, useState } from 'react';
import { SceneState, STCheckIssue } from '../types/sceneState';

interface LiveSTViewProps {
  state: SceneState | null;
  onReloaded: () => void;
}

/**
 * TIA-Portal-style Online ST Code Inspector + Inline Editor.
 * Shows live variable value badges directly alongside each line of running ST code.
 */
export const LiveSTView: React.FC<LiveSTViewProps> = ({ state, onReloaded }) => {
  const [code, setCode] = useState('');
  const [defaultCode, setDefaultCode] = useState('');
  const [editMode, setEditMode] = useState(false);
  const [issues, setIssues] = useState<STCheckIssue[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/st')
      .then((r) => r.json())
      .then((data) => {
        setCode(data.code || '');
        setDefaultCode(data.default_code || '');
      })
      .catch(() => {});
  }, [state?.plc.program_name]);

  const allValues = useMemo(() => {
    const map = new Map<string, { name: string; val: unknown; display: string }>();
    if (!state) return map;
    const addDict = (d: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(d)) {
        const enumLbl = state.plc.enum_labels?.[k];
        const disp = enumLbl
          ? enumLbl.split('#').pop() || String(v)
          : typeof v === 'boolean'
          ? v
            ? 'TRUE'
            : 'FALSE'
          : String(v);
        map.set(k.toLowerCase(), { name: k, val: v, display: disp });
      }
    };
    addDict(state.plc.inputs);
    addDict(state.plc.outputs);
    addDict(state.plc.internals);
    return map;
  }, [state]);

  const lines = useMemo(() => code.split(/\r?\n/), [code]);

  const handleCheck = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/st/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      setIssues(data.issues || []);
      setMsg(data.ok ? '靜態檢查通過 (0 errors)' : '發現語法錯誤');
    } catch (e) {
      setMsg(`檢查失敗：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleLoad = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/st/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, scan_ms: 10, reset_scene: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg(`載入失敗：${data.detail || res.statusText}`);
      } else {
        setMsg('已熱載入至 VirtualPLC');
        setEditMode(false);
        onReloaded();
      }
    } catch (e) {
      setMsg(`載入失敗：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="livest-workbench">
      <div className="livest-bar">
        <div className="livest-left">
          <span className={`online-dot ${editMode ? 'edit' : 'live'}`} />
          <span className="livest-mode">
            {editMode ? '離線編輯模式（修改後按熱載入）' : '線上即時監控模式（即時標註 ST 變數值）'}
          </span>
          {msg && <span className="livest-msg">{msg}</span>}
        </div>
        <div className="livest-actions">
          {editMode ? (
            <>
              <button className="mini-btn" onClick={() => setCode(defaultCode)}>還原範例</button>
              <button className="mini-btn" onClick={handleCheck} disabled={busy}>靜態檢查</button>
              <button className="mini-btn primary" onClick={handleLoad} disabled={busy}>熱載入</button>
              <button className="mini-btn" onClick={() => setEditMode(false)}>返回線上監控</button>
            </>
          ) : (
            <button className="mini-btn" onClick={() => setEditMode(true)}>編輯 ST 程式碼</button>
          )}
        </div>
      </div>

      {editMode ? (
        <div className="livest-edit-wrap">
          <textarea
            className="livest-textarea"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            spellCheck={false}
          />
          {issues.length > 0 && (
            <div className="livest-issues">
              {issues.map((it, i) => (
                <div key={i} className={`issue-item ${it.severity}`}>
                  [{it.severity.toUpperCase()}] L{it.line}: {it.msg}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="livest-code-scroll">
          {lines.map((line, idx) => {
            const stripped = line.replace(/\(\*[\s\S]*?\*\)/g, '');
            const tokens = stripped.match(/\b[A-Za-z_]\w*\b/g) || [];
            const seen = new Set<string>();
            const badges: Array<{ name: string; val: unknown; display: string }> = [];
            for (const tok of tokens) {
              const lower = tok.toLowerCase();
              if (seen.has(lower)) continue;
              const hit = allValues.get(lower);
              if (hit) {
                seen.add(lower);
                badges.push(hit);
              }
            }

            // Highlight active CASE branch if matching current enum state
            const curStateEnum = state?.plc.enum_labels?.state;
            const isActiveCase =
              curStateEnum && line.includes(curStateEnum) && line.trim().endsWith(':');

            return (
              <div key={idx} className={`st-line ${isActiveCase ? 'active-case' : ''}`}>
                <span className="st-lno">{idx + 1}</span>
                <span className="st-code">{line || ' '}</span>
                {badges.length > 0 && (
                  <span className="st-inline-vals">
                    {badges.slice(0, 5).map((b) => (
                      <span
                        key={b.name}
                        className={`st-val-pill ${
                          typeof b.val === 'boolean' ? (b.val ? 't' : 'f') : 'n'
                        }`}
                      >
                        {b.name}={b.display}
                      </span>
                    ))}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
