import React, { useState } from 'react';
import { IconClose } from './Icons';

interface AdapterModalProps {
  open: boolean;
  currentMode: 'direct' | 'http';
  onClose: () => void;
  onSwitched: () => void;
}

export const AdapterModal: React.FC<AdapterModalProps> = ({
  open,
  currentMode,
  onClose,
  onSwitched,
}) => {
  const [mode, setMode] = useState<'direct' | 'http'>(currentMode);
  const [httpUrl, setHttpUrl] = useState('http://127.0.0.1:8765');
  const [msg, setMsg] = useState<string | null>(null);
  const [msgKind, setMsgKind] = useState<'ok' | 'err'>('ok');
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const apply = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/adapter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, http_url: httpUrl }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsgKind('err');
        setMsg(`切換失敗：${data.detail || res.statusText}`);
      } else {
        setMsgKind('ok');
        setMsg(`已切換至 ${mode.toUpperCase()} Adapter`);
        onSwitched();
      }
    } catch (e) {
      setMsgKind('err');
      setMsg(`連線錯誤：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <h3>唯讀 PLCAdapter 連線設定</h3>
            <p className="dialog-sub">支援本機唯讀 import 與 HTTP API 雙模式對接 PLC_ST_Auto</p>
          </div>
          <button className="icon-close" onClick={onClose} aria-label="關閉">
            <IconClose size={16} />
          </button>
        </div>

        <div className="radio-stack">
          <label className={`radio-opt ${mode === 'direct' ? 'selected' : ''}`}>
            <input
              type="radio"
              name="adapter"
              checked={mode === 'direct'}
              onChange={() => setMode('direct')}
            />
            <div>
              <div className="opt-title">DirectPLCAdapter（預設）</div>
              <div className="opt-desc">唯讀載入本機 PLC_ST_Auto 的 VirtualPLC，低延遲同步閉環。</div>
            </div>
          </label>

          <label className={`radio-opt ${mode === 'http' ? 'selected' : ''}`}>
            <input
              type="radio"
              name="adapter"
              checked={mode === 'http'}
              onChange={() => setMode('http')}
            />
            <div>
              <div className="opt-title">HttpPLCAdapter（遠端 / 跨程序）</div>
              <div className="opt-desc">對接 python -m plc_st serve 提供的 /api/sim/* 介面。</div>
            </div>
          </label>

          {mode === 'http' && (
            <label className="field-stack">
              <span>PLC_ST_Auto HTTP Base URL</span>
              <input
                type="text"
                className="std-input"
                value={httpUrl}
                onChange={(e) => setHttpUrl(e.target.value)}
              />
            </label>
          )}
        </div>

        {msg && <div className={`dialog-notice ${msgKind}`}>{msg}</div>}

        <div className="dialog-foot">
          <span />
          <div className="foot-right">
            <button className="dlg-btn" onClick={onClose}>取消</button>
            <button className="dlg-btn primary" onClick={apply} disabled={busy}>套用設定</button>
          </div>
        </div>
      </div>
    </div>
  );
};
