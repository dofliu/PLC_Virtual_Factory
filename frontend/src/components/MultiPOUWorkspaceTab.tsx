import React, { useEffect, useState } from 'react';

interface WSExample {
  id: string;
  name: string;
}

interface POUEntry {
  kind: string;
  name: string;
  code: string;
  scenario?: any;
}

interface MultiPOUWorkspaceTabProps {
  onMergedST: (merged: string) => void;
  externalWorkspace?: { label: string; pous: POUEntry[]; warnings?: string[] } | null;
}

export const MultiPOUWorkspaceTab: React.FC<MultiPOUWorkspaceTabProps> = ({
  onMergedST,
  externalWorkspace,
}) => {
  const [examples, setExamples] = useState<WSExample[]>([]);
  const [pous, setPous] = useState<POUEntry[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [results, setResults] = useState<any[]>([]);
  const [merged, setMerged] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    fetch('/api/workspace/examples')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => Array.isArray(d?.examples) && setExamples(d.examples))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!externalWorkspace || !Array.isArray(externalWorkspace.pous) || externalWorkspace.pous.length === 0) return;
    setPous(externalWorkspace.pous);
    setActiveIdx(0);
    setResults([]);
    setMerged('');
    setErr('');
    const warnNote = externalWorkspace.warnings?.length ? `（提示 ${externalWorkspace.warnings.length} 項）` : '';
    setMsg(`已自控制規格轉入「${externalWorkspace.label}」（${externalWorkspace.pous.length} 個 POU）${warnNote}`);
  }, [externalWorkspace]);

  const loadEx = async (id: string) => {
    if (!id) return;
    setErr('');
    setMsg('');
    setResults([]);
    setMerged('');
    try {
      const r = await fetch(`/api/workspace/example/${encodeURIComponent(id)}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '載入失敗');
      const ws = d.workspace || {};
      const list: POUEntry[] = (ws.pous || []).map((p: any) => ({
        kind: p.kind || 'PROGRAM',
        name: p.name || 'POU',
        code: p.code || '',
        scenario: p.scenario,
      }));
      setPous(list);
      setActiveIdx(0);
      setMsg(`已載入工作區範例「${id}」（${list.length} 個 POU）`);
    } catch (e: any) {
      setErr(e.message || String(e));
    }
  };

  const verifyAndMerge = async () => {
    if (pous.length === 0) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const r = await fetch('/api/workspace/verify_merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pous, profile: 'iec' }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '驗證合併失敗');
      setResults(d.results || []);
      if (d.ok && d.merged_st) {
        setMerged(d.merged_st);
        setMsg(`全部 ${pous.length} 個 POU 逐一驗證並合併完成（共 ${d.merged_st.split('\n').length} 行）`);
      } else {
        setErr(d.merge_error || '部分 POU 驗證未通過，請檢視結果列表');
      }
    } catch (e: any) {
      setErr(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const cur = pous[activeIdx];

  return (
    <div className="spec-sections">
      <div className="adv-bar">
        <div>
          <strong>E8b · 多 POU 工作區（TYPE / FUNCTION_BLOCK / PROGRAM 逐一驗證合併）</strong>
        </div>
        <div className="adv-actions">
          <select className="spec-select" defaultValue="" onChange={(e) => e.target.value && loadEx(e.target.value)}>
            <option value="">載入工作區範例...</option>
            {examples.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.name}
              </option>
            ))}
          </select>
          <button className="spec-btn primary mini" disabled={busy || pous.length === 0} onClick={verifyAndMerge}>
            {busy ? '驗證中...' : '逐一驗證並合併'}
          </button>
          {merged && (
            <button className="spec-btn mini" onClick={() => onMergedST(merged)}>
              送入 ST 與匯出
            </button>
          )}
        </div>
      </div>

      {msg && <div className="spec-banner ok">{msg}</div>}
      {err && <div className="spec-banner err">{err}</div>}

      {pous.length === 0 ? (
        <div className="spec-empty">
          請從右上角選單載入 <strong>儲槽轉送站 (tank)</strong> 或 <strong>四柱同步升降平台 (lift4)</strong> 體驗多 POU 驗證與合併。
        </div>
      ) : (
        <>
          <div className="adv-chip-row">
            {pous.map((p, i) => {
              const res = results[i];
              return (
                <button
                  key={`${p.name}-${i}`}
                  className={`mini-btn ${i === activeIdx ? 'primary' : ''}`}
                  onClick={() => setActiveIdx(i)}
                >
                  {res ? (res.ok ? '[OK] ' : '[ERR] ') : ''}
                  {p.kind} · {p.name}
                </button>
              );
            })}
          </div>
          {cur && (
            <textarea
              className="spec-code-editor"
              style={{ marginTop: 8, minHeight: 240 }}
              value={cur.code}
              onChange={(e) => {
                const next = [...pous];
                next[activeIdx] = { ...next[activeIdx], code: e.target.value };
                setPous(next);
              }}
            />
          )}
        </>
      )}
    </div>
  );
};
