import React, { useEffect, useState } from 'react';

interface ScenarioRunnerTabProps {
  stCode: string;
  derivedSkeleton?: Record<string, unknown> | null;
  contextSignature?: string;
  onScenarioResult?: (payload: { result: any; stCode: string; signature: string }) => void;
}

export const ScenarioRunnerTab: React.FC<ScenarioRunnerTabProps> = ({
  stCode,
  derivedSkeleton,
  contextSignature = '',
  onScenarioResult,
}) => {
  const [scenarioText, setScenarioText] = useState(
    JSON.stringify(
      {
        name: '基本安全與啟動驗證',
        scan_ms: 100,
        steps: [
          { name: '健康待機', set: { estop_ok: true, overflow_ok: true, auto_on: true, level: 500 }, cycles: 5, expect: { pump: false } },
          { name: '低液位啟動泵浦', set: { level: 200 }, cycles: 3, expect: { pump: true } },
          { name: '急停立即停泵', set: { estop_ok: false }, cycles: 2, expect: { pump: false } },
        ],
      },
      null,
      2
    )
  );
  const [fastForward, setFastForward] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (derivedSkeleton && Object.keys(derivedSkeleton).length > 0) {
      setScenarioText(JSON.stringify(derivedSkeleton, null, 2));
    }
  }, [derivedSkeleton]);

  const runScenario = async () => {
    if (!stCode.trim()) {
      setErr('請先在「ST 程式與匯出」頁籤載入或產生 ST 程式。');
      return;
    }
    setErr('');
    setBusy(true);
    try {
      const parsed = JSON.parse(scenarioText);
      const r = await fetch('/api/scenario/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ st_code: stCode, scenario: parsed, fast_forward: fastForward }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '情境執行失敗');
      setResult(d);
      onScenarioResult?.({ result: d, stCode, signature: contextSignature });
    } catch (e: any) {
      setErr(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const cov = result?.coverage;
  const covPct = cov?.percent ?? cov?.pct;

  // Build compact step-based waveform tracks from scenario execution result
  const scenarioTracks = React.useMemo(() => {
    const steps: any[] = result?.steps || [];
    if (steps.length === 0) return [];
    const varNames = new Set<string>();
    for (const s of steps) {
      for (const k of Object.keys(s.set || {})) varNames.add(k);
      for (const c of s.checks || []) if (c.var) varNames.add(c.var);
    }
    const lastVal: Record<string, any> = {};
    const names = Array.from(varNames).slice(0, 12);
    return names.map((nm) => {
      const cells = steps.map((s) => {
        if (s.set && nm in s.set) lastVal[nm] = s.set[nm];
        const chk = (s.checks || []).find((c: any) => c.var === nm);
        if (chk && chk.actual !== undefined) lastVal[nm] = chk.actual;
        return { step: s.step || s.name || '', val: lastVal[nm] };
      });
      return { name: nm, cells };
    });
  }, [result]);

  return (
    <div className="spec-sections">
      <div className="adv-bar">
        <div>
          <strong>E4 / E6 / E7 · 情境測試、CASE 覆蓋率與長時程快轉驗證</strong>
          <span className="adv-meta">支援設備回授規則 (feedback)、逐週期不變式 (invariants) 與數小時快轉</span>
        </div>
        <div className="adv-actions">
          <label className="ld-toggle">
            <input type="checkbox" checked={fastForward} onChange={(e) => setFastForward(e.target.checked)} />
            <span>啟用快轉 (E6)</span>
          </label>
          <button className="spec-btn primary mini" disabled={busy} onClick={runScenario}>
            {busy ? '執行中...' : '執行情境測試'}
          </button>
        </div>
      </div>

      {err && <div className="spec-banner err">{err}</div>}

      <div className="adv-grid-2">
        <div>
          <textarea
            className="spec-code-editor"
            style={{ minHeight: 280 }}
            value={scenarioText}
            onChange={(e) => setScenarioText(e.target.value)}
          />
        </div>

        <div className="spec-card" style={{ overflow: 'auto', maxHeight: 330 }}>
          {!result ? (
            <div className="spec-muted">點擊「執行情境測試」檢視步驟 PASS/FAIL、CASE 覆蓋率與快轉效能。</div>
          ) : (
            <>
              <div className={`spec-banner ${result.ok ? 'ok' : 'err'}`} style={{ marginBottom: 8 }}>
                <strong>
                  {result.ok ? 'PASS' : 'FAIL'} · {result.passed} / {result.total} 步通過
                </strong>
                {covPct !== undefined && <span className="mono" style={{ marginLeft: 'auto' }}>CASE {covPct}%</span>}
              </div>

              {result.fast_forward && (
                <div className="rail-sub" style={{ marginBottom: 6 }}>
                  快轉統計：{JSON.stringify(result.fast_forward)}
                </div>
              )}

              {result.feedback && (
                <div className="rail-sub" style={{ marginBottom: 6 }}>
                  設備回授：{JSON.stringify(result.feedback)}
                </div>
              )}

              <div className="spec-issue-list">
                {(result.steps || []).map((s: any, i: number) => {
                  const ok = Boolean(s.passed ?? s.ok ?? s.pass);
                  return (
                    <div key={i} className={`spec-issue ${ok ? 'info' : 'error'}`}>
                      <span className="iss-badge">{ok ? 'PASS' : 'FAIL'}</span>
                      <span>
                        <strong>{s.step || s.name || `Step ${i + 1}`}</strong>
                        {s.t_ms !== undefined ? ` (${s.t_ms}ms)` : ''}
                        {s.error || s.detail ? ` — ${s.error || s.detail}` : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {scenarioTracks.length > 0 && (
        <div className="spec-card" style={{ marginTop: 10 }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 6 }}>
            情境步驟波形時序預覽（共 {result.steps.length} 步）
          </div>
          <div className="sc-wf-grid">
            {scenarioTracks.map((tr) => (
              <div key={tr.name} className="sc-wf-row">
                <span className="sc-wf-lbl mono">{tr.name}</span>
                <div className="sc-wf-cells">
                  {tr.cells.map((c, idx) => {
                    const isBool = typeof c.val === 'boolean';
                    const cls = isBool ? (c.val ? 'high' : 'low') : 'num';
                    return (
                      <span
                        key={idx}
                        className={`sc-wf-cell ${cls}`}
                        title={`${c.step}: ${String(c.val ?? '—')}`}
                      >
                        {isBool ? (c.val ? '1' : '0') : c.val === undefined ? '·' : String(c.val)}
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
