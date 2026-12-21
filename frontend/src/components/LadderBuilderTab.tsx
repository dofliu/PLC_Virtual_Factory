import React, { useState } from 'react';

interface LDContact {
  tag: string;
  negated: boolean;
}

interface LDRung {
  id: number;
  comment: string;
  kind: 'coil' | 'fb';
  fb_type: 'TON' | 'TOF' | 'TP' | 'CTU' | 'R_TRIG' | 'F_TRIG';
  coil_type: 'OUT' | 'S' | 'R';
  target: string;
  preset: string;
  reset_tag: string;
  contacts: LDContact[];
  or_branches: LDContact[][];
}

interface LadderBuilderTabProps {
  onCompiledST: (stCode: string) => void;
}

const PRESET_MOTOR_START_STOP: LDRung[] = [
  {
    id: 1,
    comment: '啟停自保持安全迴路 (急停 NC + 停止 NC)',
    kind: 'coil',
    fb_type: 'TON',
    coil_type: 'OUT',
    target: 'Q_MotorRun',
    preset: 'T#2s',
    reset_tag: '',
    contacts: [
      { tag: 'I_EStopOk', negated: false },
      { tag: 'I_StopOk', negated: false },
      { tag: 'I_StartPB', negated: false },
    ],
    or_branches: [[{ tag: 'I_EStopOk', negated: false }, { tag: 'I_StopOk', negated: false }, { tag: 'Q_MotorRun', negated: false }]],
  },
  {
    id: 2,
    comment: '馬達運轉 2 秒後啟動冷卻風扇延時',
    kind: 'fb',
    fb_type: 'TON',
    coil_type: 'OUT',
    target: 'tmrFanDelay',
    preset: 'T#2s',
    reset_tag: '',
    contacts: [{ tag: 'Q_MotorRun', negated: false }],
    or_branches: [],
  },
  {
    id: 3,
    comment: '延時到達開啟冷卻風扇與運轉綠燈',
    kind: 'coil',
    fb_type: 'TON',
    coil_type: 'OUT',
    target: 'Q_CoolFan',
    preset: 'T#2s',
    reset_tag: '',
    contacts: [{ tag: 'tmrFanDelay.Q', negated: false }],
    or_branches: [],
  },
  {
    id: 4,
    comment: '急停觸發 (NC 斷開) 亮紅燈警報',
    kind: 'coil',
    fb_type: 'TON',
    coil_type: 'OUT',
    target: 'Q_AlarmRed',
    preset: 'T#2s',
    reset_tag: '',
    contacts: [{ tag: 'I_EStopOk', negated: true }],
    or_branches: [],
  },
];

export const LadderBuilderTab: React.FC<LadderBuilderTabProps> = ({ onCompiledST }) => {
  const [programName, setProgramName] = useState('MotorStarterLD');
  const [rungs, setRungs] = useState<LDRung[]>(PRESET_MOTOR_START_STOP);
  const [compiled, setCompiled] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const compileNow = async () => {
    setErr('');
    setBusy(true);
    try {
      const r = await fetch('/api/ladder/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          program_name: programName,
          rungs,
          profile: 'siemens-s7-1200',
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '編譯失敗');
      setCompiled(d);
    } catch (e: any) {
      setErr(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const addRung = (kind: 'coil' | 'fb') => {
    const nextId = rungs.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    setRungs([
      ...rungs,
      {
        id: nextId,
        comment: kind === 'fb' ? '新增延時/計數 Rung' : '新增邏輯輸出 Rung',
        kind,
        fb_type: 'TON',
        coil_type: 'OUT',
        target: kind === 'fb' ? `tmrStep${nextId}` : `Q_Out${nextId}`,
        preset: 'T#3s',
        reset_tag: 'I_ResetPB',
        contacts: [{ tag: 'I_StartPB', negated: false }],
        or_branches: [],
      },
    ]);
  };

  const updateRung = (idx: number, patch: Partial<LDRung>) => {
    const next = [...rungs];
    next[idx] = { ...next[idx], ...patch };
    setRungs(next);
  };

  const addContact = (idx: number) => {
    const next = [...rungs];
    next[idx] = {
      ...next[idx],
      contacts: [...next[idx].contacts, { tag: 'I_Sensor', negated: false }],
    };
    setRungs(next);
  };

  const updateContact = (rIdx: number, cIdx: number, patch: Partial<LDContact>) => {
    const next = [...rungs];
    const cs = [...next[rIdx].contacts];
    cs[cIdx] = { ...cs[cIdx], ...patch };
    next[rIdx] = { ...next[rIdx], contacts: cs };
    setRungs(next);
  };

  const removeContact = (rIdx: number, cIdx: number) => {
    const next = [...rungs];
    next[rIdx] = {
      ...next[rIdx],
      contacts: next[rIdx].contacts.filter((_, i) => i !== cIdx),
    };
    setRungs(next);
  };

  return (
    <div className="spec-sections">
      <div className="adv-bar">
        <div>
          <strong>LD → ST 視覺化階梯圖編譯器（100% 確定性無損轉 ST）</strong>
          <span className="adv-meta">
            透過積木式編輯 NO/NC 接點、並聯自保持與 TON/CTU，直接編譯並通過 PLC_ST_Auto 檢查
          </span>
        </div>
        <div className="adv-actions">
          <input
            className="spec-cell-input"
            style={{ width: 130 }}
            value={programName}
            onChange={(e) => setProgramName(e.target.value)}
            placeholder="PROGRAM 名稱"
          />
          <button className="spec-btn mini" onClick={() => addRung('coil')}>
            + 線圈 Rung
          </button>
          <button className="spec-btn mini" onClick={() => addRung('fb')}>
            + TON/CTU Rung
          </button>
          <button className="spec-btn primary mini" disabled={busy} onClick={compileNow}>
            {busy ? '編譯中...' : '編譯為 ST 並驗證'}
          </button>
        </div>
      </div>

      {err && <div className="spec-banner err">{err}</div>}

      <div className="ld-build-list">
        {rungs.map((r, rIdx) => (
          <div key={r.id} className="ld-build-card">
            <div className="ld-build-top">
              <span className="spec-qa-id">R{String(rIdx + 1).padStart(2, '0')}</span>
              <input
                className="spec-qa-input"
                style={{ flex: 1, height: 25 }}
                value={r.comment}
                onChange={(e) => updateRung(rIdx, { comment: e.target.value })}
                placeholder="Rung 註解說明..."
              />
              <button
                className="mini-btn"
                onClick={() => setRungs(rungs.filter((_, i) => i !== rIdx))}
                disabled={rungs.length <= 1}
              >
                刪除
              </button>
            </div>

            <div className="ld-build-rail">
              <div className="ld-build-contacts">
                {r.contacts.map((c, cIdx) => (
                  <div key={cIdx} className={`ld-edit-chip ${c.negated ? 'nc' : ''}`}>
                    <button
                      type="button"
                      className="ld-neg-btn"
                      onClick={() => updateContact(rIdx, cIdx, { negated: !c.negated })}
                      title="切換 NO (常開) / NC (常閉)"
                    >
                      {c.negated ? '┤/├' : '┤ ├'}
                    </button>
                    <input
                      className="ld-tag-inp"
                      value={c.tag}
                      onChange={(e) => updateContact(rIdx, cIdx, { tag: e.target.value })}
                    />
                    <button
                      type="button"
                      className="ld-del-x"
                      onClick={() => removeContact(rIdx, cIdx)}
                      title="移除接點"
                    >
                      ×
                    </button>
                  </div>
                ))}
                <button type="button" className="mini-btn" onClick={() => addContact(rIdx)}>
                  + AND 接點
                </button>
              </div>

              <span className="ld-build-arrow">──►</span>

              {r.kind === 'coil' ? (
                <div className="ld-build-target">
                  <select
                    className="spec-cell-sel"
                    value={r.coil_type}
                    onChange={(e) => updateRung(rIdx, { coil_type: e.target.value as any })}
                  >
                    <option value="OUT">( ) OUT</option>
                    <option value="S">(S) SET</option>
                    <option value="R">(R) RESET</option>
                  </select>
                  <input
                    className="spec-cell-input"
                    style={{ width: 120 }}
                    value={r.target}
                    onChange={(e) => updateRung(rIdx, { target: e.target.value })}
                  />
                </div>
              ) : (
                <div className="ld-build-target">
                  <select
                    className="spec-cell-sel"
                    value={r.fb_type}
                    onChange={(e) => updateRung(rIdx, { fb_type: e.target.value as any })}
                  >
                    <option value="TON">TON</option>
                    <option value="TOF">TOF</option>
                    <option value="TP">TP</option>
                    <option value="CTU">CTU</option>
                    <option value="R_TRIG">R_TRIG</option>
                  </select>
                  <input
                    className="spec-cell-input"
                    style={{ width: 105 }}
                    value={r.target}
                    onChange={(e) => updateRung(rIdx, { target: e.target.value })}
                    placeholder="實例名"
                  />
                  <input
                    className="spec-cell-input"
                    style={{ width: 70 }}
                    value={r.preset}
                    onChange={(e) => updateRung(rIdx, { preset: e.target.value })}
                    placeholder="PT/PV"
                  />
                </div>
              )}
            </div>
            {r.or_branches.length > 0 && (
              <div className="rail-sub" style={{ marginTop: 3 }}>
                已包含 {r.or_branches.length} 組並聯 OR 自保持分支（例如：<code>{r.or_branches[0].map((b) => (b.negated ? `NOT ${b.tag}` : b.tag)).join(' AND ')}</code>）
              </div>
            )}
          </div>
        ))}
      </div>

      {compiled && (
        <div className="spec-card" style={{ marginTop: 10 }}>
          <div className={`spec-banner ${compiled.ok ? 'ok' : 'err'}`} style={{ marginBottom: 8 }}>
            <strong>{compiled.ok ? '編譯與靜態檢查通過' : `有 ${compiled.error_count} 個錯誤`}</strong>
            <span>
              共 {compiled.rung_count} Rungs · 警告 {compiled.warning_count} 項
            </span>
            {compiled.ok && (
              <button
                className="spec-btn primary mini"
                style={{ marginLeft: 'auto' }}
                onClick={() => onCompiledST(compiled.st_code)}
              >
                送入 ST 程式與匯出
              </button>
            )}
          </div>
          <pre className="spec-pre" style={{ maxHeight: 220 }}>
            {compiled.st_code}
          </pre>
        </div>
      )}
    </div>
  );
};
