import React, { useState } from 'react';

interface ImportBackTabProps {
  baselineST: string;
  controlSpec: Record<string, any> | null;
  unitName?: string;
  onApplySTToEditor: (code: string) => void;
}

export const ImportBackTab: React.FC<ImportBackTabProps> = ({
  baselineST,
  controlSpec,
  unitName,
  onApplySTToEditor,
}) => {
  const [importedCode, setImportedCode] = useState(baselineST || '');
  const [note, setNote] = useState('');
  const [result, setResult] = useState<any>(null);
  const [hilInfo, setHilInfo] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImportedCode(String(reader.result || ''));
    reader.readAsText(file, 'utf-8');
  };

  const runAudit = async () => {
    setErr('');
    setBusy(true);
    try {
      const r = await fetch('/api/spec/import_back', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseline_st: baselineST,
          imported_code: importedCode,
          control_spec: controlSpec,
          unit_name: unitName,
          engineer_note: note,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '反向驗收失敗');
      setResult(d);
    } catch (e: any) {
      setErr(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const downloadMarkdown = () => {
    if (!result?.report_markdown) return;
    const blob = new Blob([result.report_markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `import_back_audit_${unitName || 'plc'}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const loadHilMap = async () => {
    setErr('');
    try {
      const r = await fetch('/api/hil/tag_map');
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '無法讀取 HIL 點位表');
      setHilInfo(d);
    } catch (e: any) {
      setErr(e.message || String(e));
    }
  };

  const downloadHilCsv = () => {
    if (!hilInfo?.csv) return;
    const blob = new Blob([hilInfo.csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hil_opcua_modbus_${hilInfo.scene_id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="spec-sections">
      <div className="adv-bar">
        <div>
          <strong>TIA / 現場 IDE 修改版反向匯入驗收（Import-Back Audit）</strong>
          <span className="adv-meta">
            現場在 TIA Portal 修完通訊 / 參數後直接貼回比對，1 秒確認有無誤翻急停極性或偏離簽核規格（免重跑 AI！）
          </span>
        </div>
        <div className="adv-actions">
          <label className="spec-btn mini" style={{ display: 'inline-flex', alignItems: 'center' }}>
            上傳 .st / .scl
            <input
              type="file"
              accept=".st,.scl,.txt"
              style={{ display: 'none' }}
              onChange={(e) => handleFileUpload(e.target.files?.[0])}
            />
          </label>
          <button className="spec-btn primary mini" disabled={busy || !importedCode.trim()} onClick={runAudit}>
            {busy ? '比對稽核中...' : '執行反向驗收'}
          </button>
          <button className="spec-btn mini" onClick={loadHilMap}>
            OPC UA / Modbus 點位表
          </button>
        </div>
      </div>

      {err && <div className="spec-banner err">{err}</div>}

      <div className="adv-grid-2">
        <div>
          <input
            className="spec-qa-input"
            style={{ width: '100%', marginBottom: 6 }}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="現場修改備註（例：現場微調填充逾時為 600s、加入 Modbus 心跳）..."
          />
          <textarea
            className="spec-code-editor"
            style={{ minHeight: 250 }}
            value={importedCode}
            onChange={(e) => setImportedCode(e.target.value)}
            placeholder="貼上在 TIA Portal / CODESYS 修改後的 .st 或 .scl 程式碼..."
          />
        </div>

        <div className="spec-card" style={{ overflow: 'auto', maxHeight: 330 }}>
          {!result ? (
            <div className="spec-muted">
              貼上或上傳現場修改後的程式碼，點擊「執行反向驗收」立即產生差異 Diff 與簽核規格稽核報告。
            </div>
          ) : (
            <>
              <div
                className={`spec-banner ${
                  result.verdict === 'pass' ? 'ok' : result.verdict === 'warn' ? 'busy' : 'err'
                }`}
                style={{ marginBottom: 8 }}
              >
                <strong>{result.verdict.toUpperCase()}</strong>
                <span>{result.verdict_label}</span>
              </div>

              <div className="adv-actions" style={{ marginBottom: 8 }}>
                <span className="src-pill doc">+{result.diff.added} 行</span>
                <span className="src-pill tbd">-{result.diff.removed} 行</span>
                <button className="mini-btn" onClick={downloadMarkdown}>
                  下載 Markdown 報告
                </button>
                {result.verdict !== 'blocked' && (
                  <button
                    className="mini-btn primary"
                    onClick={() => onApplySTToEditor(result.normalized_st)}
                  >
                    採納更新至 ST 欄
                  </button>
                )}
              </div>

              {result.notes?.length > 0 && (
                <div className="spec-issue info" style={{ marginBottom: 6 }}>
                  {result.notes.join(' / ')}
                </div>
              )}

              {result.check?.issues?.length > 0 && (
                <div className="spec-issue-list" style={{ marginBottom: 8 }}>
                  {result.check.issues.map((i: any, idx: number) => (
                    <div key={idx} className={`spec-issue ${i.severity}`}>
                      <span className="iss-badge">{i.source}</span>
                      <span className="mono">L{i.line}</span>
                      <span>{i.msg}</span>
                    </div>
                  ))}
                </div>
              )}

              <pre className="spec-pre" style={{ maxHeight: 165 }}>
                {result.diff.lines.length > 0 ? result.diff.lines.join('\n') : '（與基準版內容完全相同，無差異）'}
              </pre>
            </>
          )}
        </div>
      </div>

      {hilInfo && (
        <div className="spec-card" style={{ marginTop: 12 }}>
          <div className="adv-bar" style={{ marginBottom: 6 }}>
            <div>
              <strong>HIL 軟硬體聯調暫存器表（{hilInfo.scene_id} · {hilInfo.count} 點）</strong>
              <span className="adv-meta">支援真實 S7-1200 OPC UA Server / Modbus TCP 驅動本 3D 工廠</span>
            </div>
            <button className="spec-btn primary mini" onClick={downloadHilCsv}>
              下載 CSV
            </button>
          </div>
          <div className="spec-table-wrap" style={{ maxHeight: 180, overflow: 'auto' }}>
            <table className="spec-table">
              <thead>
                <tr>
                  <th>PLC Tag</th>
                  <th>方向</th>
                  <th>型別</th>
                  <th>S7 位址</th>
                  <th>Modbus 位址</th>
                  <th>OPC UA Node ID</th>
                </tr>
              </thead>
              <tbody>
                {(hilInfo.rows || []).slice(0, 20).map((r: any, idx: number) => (
                  <tr key={idx}>
                    <td className="mono">{r.plc_tag}</td>
                    <td>{r.direction === 'plant_to_plc' ? '3D → PLC' : 'PLC → 3D'}</td>
                    <td>{r.data_type}</td>
                    <td className="mono">{r.plc_address}</td>
                    <td className="mono">{r.modbus_address}</td>
                    <td className="mono">{r.opcua_node_id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
