import React, { useEffect, useRef, useState } from 'react';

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
  currentST?: string;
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
    or_branches: [
      [
        { tag: 'I_EStopOk', negated: false },
        { tag: 'I_StopOk', negated: false },
        { tag: 'Q_MotorRun', negated: false },
      ],
    ],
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

export const LadderBuilderTab: React.FC<LadderBuilderTabProps> = ({ currentST, onCompiledST }) => {
  const [programName, setProgramName] = useState('MotorStarterLD');
  const [rungs, setRungs] = useState<LDRung[]>(PRESET_MOTOR_START_STOP);
  const [compiled, setCompiled] = useState<any>(null);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [skippedNotes, setSkippedNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [customScenes, setCustomScenes] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedScene, setSelectedScene] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetch('/api/scenes')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.scenes)) {
          const list = d.scenes
            .filter((s: any) => s.is_custom)
            .map((s: any) => ({ id: s.id, name: s.name }));
          setCustomScenes(list);
          if (list.length > 0) setSelectedScene((prev) => prev || list[0].id);
        }
      })
      .catch(() => {});
  }, []);

  const compileNow = async () => {
    setErr('');
    setInfo('');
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

  const importFromST = async () => {
    const src = (currentST || '').trim();
    if (!src) {
      setErr('目前「ST 程式與匯出」頁籤內沒有可供匯入的 ST 程式碼');
      return;
    }
    setErr('');
    setInfo('');
    setSkippedNotes([]);
    setBusy(true);
    try {
      const r = await fetch('/api/ladder/extract_editable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ st_code: src, max_rungs: 100 }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || d.detail || '無法解析 ST 為階梯圖');
      if (Array.isArray(d.rungs) && d.rungs.length > 0) {
        setProgramName(d.program_name || programName);
        setRungs(d.rungs);
        setInfo(`已從 ST 反向匯入 ${d.rungs.length} 條可編輯 Rung（略過 ${d.skipped_count || 0} 條複雜敘述）`);
      } else {
        setErr('此 ST 程式多為複雜 CASE / 比較賦值，無法無損轉為簡易接點線圈 Rung');
      }
      setSkippedNotes(Array.isArray(d.skipped_reasons) ? d.skipped_reasons : []);
    } catch (e: any) {
      setErr(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const loadFromProject = async () => {
    if (!selectedScene) return;
    setErr('');
    setInfo('');
    setSkippedNotes([]);
    setBusy(true);
    try {
      const r = await fetch(`/api/ladder/project/${encodeURIComponent(selectedScene)}`);
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.detail || d.error || '讀取專案 LD 失敗');
      if (Array.isArray(d.rungs) && d.rungs.length > 0) {
        setProgramName(d.program_name || selectedScene);
        setRungs(d.rungs);
        setInfo(
          d.source === 'project_ld'
            ? `已載入 ${selectedScene}/program.ld.json（共 ${d.rungs.length} Rungs）`
            : `尚未建立 .ld.json，已從 ${selectedScene}/program.st 反向抽取 ${d.rungs.length} Rungs（略過 ${d.skipped_count || 0} 條）`
        );
      } else {
        setErr('此專案的 program.st 無法轉為簡易接點線圈 Rung');
      }
      setSkippedNotes(Array.isArray(d.skipped_reasons) ? d.skipped_reasons : []);
    } catch (e: any) {
      setErr(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveToProject = async (applyToScene: boolean) => {
    if (!selectedScene) return;
    setErr('');
    setInfo('');
    setBusy(true);
    try {
      const r = await fetch(`/api/ladder/project/${encodeURIComponent(selectedScene)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          program_name: programName,
          rungs,
          profile: 'siemens-s7-1200',
          apply_to_scene: applyToScene,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '儲存失敗');
      setCompiled(d);
      setInfo(
        d.applied_st
          ? `已儲存 ${selectedScene}/program.ld.json 並同步編譯更新 program.st（熱載入 VirtualPLC）`
          : `已儲存 ${selectedScene}/program.ld.json（與現有 program.st 並存保留）`
      );
    } catch (e: any) {
      setErr(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const exportLdJson = () => {
    const payload = {
      schema_version: 1,
      program_name: programName,
      rungs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${programName || 'ladder'}.ld.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importLdJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed?.rungs)) throw new Error('檔案缺少 rungs 陣列');
      setProgramName(String(parsed.program_name || programName));
      setRungs(parsed.rungs);
      setInfo(`已匯入 ${file.name}（${parsed.rungs.length} Rungs）`);
      setErr('');
    } catch (ex: any) {
      setErr(`匯入 .ld.json 失敗：${ex.message || ex}`);
    } finally {
      e.target.value = '';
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

  const addOrBranch = (rIdx: number, selfLatch: boolean) => {
    const next = [...rungs];
    const r = next[rIdx];
    let branch: LDContact[];
    if (selfLatch && r.kind === 'coil' && r.target) {
      branch = r.contacts.map((c) => ({ ...c }));
      const startIdx = branch.findIndex((c) => !c.negated && /start/i.test(c.tag));
      if (startIdx >= 0) {
        branch[startIdx] = { tag: r.target, negated: false };
      } else if (branch.length > 0) {
        branch[branch.length - 1] = { tag: r.target, negated: false };
      } else {
        branch = [{ tag: r.target, negated: false }];
      }
    } else {
      branch = [{ tag: r.target.startsWith('Q_') ? r.target : 'I_Aux', negated: false }];
    }
    next[rIdx] = { ...r, or_branches: [...r.or_branches, branch] };
    setRungs(next);
  };

  const removeOrBranch = (rIdx: number, bIdx: number) => {
    const next = [...rungs];
    next[rIdx] = {
      ...next[rIdx],
      or_branches: next[rIdx].or_branches.filter((_, i) => i !== bIdx),
    };
    setRungs(next);
  };

  const addOrContact = (rIdx: number, bIdx: number) => {
    const next = [...rungs];
    const brs = next[rIdx].or_branches.map((br, i) =>
      i === bIdx ? [...br, { tag: 'I_Permissive', negated: false }] : br
    );
    next[rIdx] = { ...next[rIdx], or_branches: brs };
    setRungs(next);
  };

  const updateOrContact = (rIdx: number, bIdx: number, cIdx: number, patch: Partial<LDContact>) => {
    const next = [...rungs];
    const brs = next[rIdx].or_branches.map((br, i) =>
      i === bIdx ? br.map((c, j) => (j === cIdx ? { ...c, ...patch } : c)) : br
    );
    next[rIdx] = { ...next[rIdx], or_branches: brs };
    setRungs(next);
  };

  const removeOrContact = (rIdx: number, bIdx: number, cIdx: number) => {
    const next = [...rungs];
    const brs = next[rIdx].or_branches.map((br, i) =>
      i === bIdx ? br.filter((_, j) => j !== cIdx) : br
    );
    next[rIdx] = { ...next[rIdx], or_branches: brs };
    setRungs(next);
  };

  return (
    <div className="spec-sections">
      <div className="adv-bar">
        <div>
          <strong>LD ↔ ST 雙向階梯圖編輯器（確定性編譯 + `.ld.json` 並存）</strong>
          <span className="adv-meta">
            支援 NO/NC 串聯、並聯 OR 自保持分支與 TON/CTU；可與 ST 反向抽取並持久化保存於產線套件
          </span>
        </div>
        <div className="adv-actions" style={{ flexWrap: 'wrap' }}>
          <input
            className="spec-cell-input"
            style={{ width: 126 }}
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
          <button className="spec-btn mini" onClick={importFromST} disabled={busy || !currentST?.trim()}>
            從 ST 匯入
          </button>
          <button className="spec-btn mini" onClick={exportLdJson}>
            匯出 .ld.json
          </button>
          <button className="spec-btn mini" onClick={() => fileInputRef.current?.click()}>
            匯入 .ld.json
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.ld.json"
            style={{ display: 'none' }}
            onChange={importLdJsonFile}
          />
          <button className="spec-btn primary mini" disabled={busy} onClick={compileNow}>
            {busy ? '處理中...' : '編譯為 ST 並驗證'}
          </button>
        </div>
      </div>

      {customScenes.length > 0 && (
        <div className="ld-proj-bar">
          <span className="ld-proj-lbl">專案並存（program.ld.json ↔ program.st）：</span>
          <select
            className="spec-select"
            style={{ height: 26, fontSize: 11.5, maxWidth: 260 }}
            value={selectedScene}
            onChange={(e) => setSelectedScene(e.target.value)}
          >
            {customScenes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.id})
              </option>
            ))}
          </select>
          <button className="spec-btn mini" disabled={busy} onClick={loadFromProject}>
            載入專案 LD
          </button>
          <button className="spec-btn mini" disabled={busy} onClick={() => saveToProject(false)}>
            僅存 .ld.json
          </button>
          <button className="spec-btn primary mini" disabled={busy} onClick={() => saveToProject(true)}>
            存檔並覆寫 ST 套用
          </button>
        </div>
      )}

      {err && <div className="spec-banner err">{err}</div>}
      {info && <div className="spec-banner ok">{info}</div>}
      {skippedNotes.length > 0 && (
        <div className="ld-skip-box">
          <strong>以下 ST 敘述超出簡易接點/線圈模型（未寫入編輯器，避免失真）：</strong>
          <ul>
            {skippedNotes.slice(0, 6).map((n, i) => (
              <li key={i} className="mono">
                {n}
              </li>
            ))}
          </ul>
        </div>
      )}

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
                type="button"
                className="mini-btn"
                onClick={() => addOrBranch(rIdx, false)}
                title="新增一組並聯 OR 接點分支"
              >
                + OR 分支
              </button>
              {r.kind === 'coil' && (
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => addOrBranch(rIdx, true)}
                  title="複製主幹並以輸出線圈取代啟動接點建立自保持迴路"
                >
                  + 自保持
                </button>
              )}
              <button
                className="mini-btn"
                onClick={() => setRungs(rungs.filter((_, i) => i !== rIdx))}
                disabled={rungs.length <= 1}
              >
                刪除
              </button>
            </div>

            <div className="ld-build-rail">
              <div className="ld-build-branches">
                <div className="ld-build-contacts">
                  <span className="ld-br-tag">主幹</span>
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
                    + AND
                  </button>
                </div>

                {r.or_branches.map((br, bIdx) => (
                  <div key={bIdx} className="ld-build-contacts or-row">
                    <span className="ld-br-tag or">OR {bIdx + 1}</span>
                    {br.map((c, cIdx) => (
                      <div key={cIdx} className={`ld-edit-chip ${c.negated ? 'nc' : ''}`}>
                        <button
                          type="button"
                          className="ld-neg-btn"
                          onClick={() => updateOrContact(rIdx, bIdx, cIdx, { negated: !c.negated })}
                          title="切換 NO / NC"
                        >
                          {c.negated ? '┤/├' : '┤ ├'}
                        </button>
                        <input
                          className="ld-tag-inp"
                          value={c.tag}
                          onChange={(e) => updateOrContact(rIdx, bIdx, cIdx, { tag: e.target.value })}
                        />
                        <button
                          type="button"
                          className="ld-del-x"
                          onClick={() => removeOrContact(rIdx, bIdx, cIdx)}
                          title="移除接點"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <button type="button" className="mini-btn" onClick={() => addOrContact(rIdx, bIdx)}>
                      + AND
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => removeOrBranch(rIdx, bIdx)}
                      title="刪除此 OR 分支"
                    >
                      刪分支
                    </button>
                  </div>
                ))}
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
                  {r.fb_type === 'CTU' && (
                    <input
                      className="spec-cell-input"
                      style={{ width: 85 }}
                      value={r.reset_tag}
                      onChange={(e) => updateRung(rIdx, { reset_tag: e.target.value })}
                      placeholder="復歸接點"
                    />
                  )}
                </div>
              )}
            </div>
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
