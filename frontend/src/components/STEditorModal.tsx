import React, { useEffect, useState } from 'react';
import { STCheckIssue } from '../types/sceneState';
import { IconClose } from './Icons';

interface STEditorModalProps {
  open: boolean;
  onClose: () => void;
  onLoaded: () => void;
}

export const STEditorModal: React.FC<STEditorModalProps> = ({ open, onClose, onLoaded }) => {
  const [code, setCode] = useState('');
  const [defaultCode, setDefaultCode] = useState('');
  const [scanMs, setScanMs] = useState(10);
  const [issues, setIssues] = useState<STCheckIssue[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [statusKind, setStatusKind] = useState<'ok' | 'err' | 'info'>('info');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStatusMsg(null);
    setIssues([]);
    fetch('/api/st')
      .then((r) => r.json())
      .then((data) => {
        setCode(data.code || '');
        setDefaultCode(data.default_code || '');
        setScanMs(data.scan_ms || 10);
      })
      .catch(() => {
        setStatusKind('err');
        setStatusMsg('無法讀取 ST 程式');
      });
  }, [open]);

  if (!open) return null;

  const handleCheck = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/st/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusKind('err');
        setStatusMsg(`檢查失敗：${data.detail || res.statusText}`);
      } else {
        setIssues(data.issues || []);
        setStatusKind(data.ok ? 'ok' : 'err');
        setStatusMsg(data.ok ? '靜態語法檢查通過（0 errors）' : '發現語法或檢查錯誤');
      }
    } catch (e) {
      setStatusKind('err');
      setStatusMsg(`連線錯誤：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleLoad = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/st/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, scan_ms: scanMs, reset_scene: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusKind('err');
        setStatusMsg(`載入失敗：${data.detail || res.statusText}`);
      } else {
        setStatusKind('ok');
        setStatusMsg('已熱載入至 VirtualPLC 並重置場景');
        onLoaded();
      }
    } catch (e) {
      setStatusKind('err');
      setStatusMsg(`連線錯誤：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="dialog dialog-wide" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <h3>IEC 61131-3 ST 程式編輯器</h3>
            <p className="dialog-sub">唯讀呼叫 PLC_ST_Auto 靜態檢查與 VirtualPLC 熱載入</p>
          </div>
          <button className="icon-close" onClick={onClose} aria-label="關閉">
            <IconClose size={16} />
          </button>
        </div>

        <textarea
          className="st-textarea"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          spellCheck={false}
        />

        {statusMsg && <div className={`dialog-notice ${statusKind}`}>{statusMsg}</div>}

        {issues.length > 0 && (
          <div className="issue-list">
            {issues.map((it, idx) => (
              <div key={idx} className={`issue-item ${it.severity}`}>
                [{it.severity.toUpperCase()}] L{it.line}: {it.msg}
              </div>
            ))}
          </div>
        )}

        <div className="dialog-foot">
          <div className="foot-left">
            <label className="field-inline">
              <span>Scan Cycle (ms)</span>
              <input
                type="number"
                min={1}
                max={200}
                value={scanMs}
                onChange={(e) => setScanMs(Number(e.target.value) || 10)}
                className="std-input num"
              />
            </label>
            <button
              className="dlg-btn"
              onClick={() => {
                setCode(defaultCode);
                setStatusKind('info');
                setStatusMsg('已還原預設分揀線示範 ST（尚未載入）');
              }}
            >
              還原預設範例
            </button>
          </div>

          <div className="foot-right">
            <button className="dlg-btn" onClick={handleCheck} disabled={busy}>
              靜態檢查
            </button>
            <button className="dlg-btn primary" onClick={handleLoad} disabled={busy}>
              熱載入至 VirtualPLC
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
