import React, { useEffect, useState } from 'react';
import { WiringBindingRow } from '../types/sceneState';
import { IconClose } from './Icons';

interface WiringTableModalProps {
  open: boolean;
  onClose: () => void;
}

export const WiringTableModal: React.FC<WiringTableModalProps> = ({ open, onClose }) => {
  const [rows, setRows] = useState<WiringBindingRow[]>([]);

  useEffect(() => {
    if (!open) return;
    fetch('/api/wiring')
      .then((r) => r.json())
      .then((data) => setRows(data.bindings || []))
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="dialog dialog-wide" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <h3>I/O 接線映射表 (Wiring Mapping Table)</h3>
            <p className="dialog-sub">Plant 實體訊號 ↔ PLC Tag 宣告式映射（含 Fail-Safe NC 極性與即時綁定狀態）</p>
          </div>
          <button className="icon-close" onClick={onClose} aria-label="關閉">
            <IconClose size={16} />
          </button>
        </div>

        <div className="table-scroll">
          <table className="std-table">
            <thead>
              <tr>
                <th>PLC Tag</th>
                <th>位址</th>
                <th>方向</th>
                <th>接點</th>
                <th>虛擬工廠訊號</th>
                <th>狀態</th>
                <th>說明</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.direction}-${r.plc_tag}`}>
                  <td className="mono bold">{r.plc_tag}</td>
                  <td className="mono dim">{r.address}</td>
                  <td>
                    <span className={`badge ${r.direction === 'plant_to_plc' ? 'in' : 'out'}`}>
                      {r.direction === 'plant_to_plc' ? 'IN' : 'OUT'}
                    </span>
                  </td>
                  <td className="mono">{r.contact}{r.invert ? ' (反相)' : ''}</td>
                  <td className="mono dim">{r.plant_signal}</td>
                  <td>
                    <span className={`badge ${r.bound_status}`}>
                      {r.bound_status === 'ok' ? 'OK' : r.bound_status}
                    </span>
                  </td>
                  <td>{r.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
