import React from 'react';
import { FaultStatus } from '../types/sceneState';

interface FaultPanelProps {
  faults: FaultStatus[];
  onToggleFault: (faultId: string, active: boolean) => void;
  onClearAll: () => void;
}

export const FaultPanel: React.FC<FaultPanelProps> = ({ faults, onToggleFault, onClearAll }) => {
  const activeCount = faults.filter((f) => f.active).length;

  return (
    <div className="tab-content">
      <div className="pane-subbar">
        <span className="pane-caption">
          {activeCount > 0 ? `作用中故障：${activeCount} 項` : '點擊切換模擬現場異常'}
        </span>
        {activeCount > 0 && (
          <button className="text-action danger" onClick={onClearAll}>
            全部排除
          </button>
        )}
      </div>

      <div className="fault-stack">
        {faults.map((f) => (
          <button
            key={f.id}
            className={`fault-switch-row ${f.active ? 'is-fault' : ''}`}
            onClick={() => onToggleFault(f.id, !f.active)}
          >
            <div className="fault-meta">
              <div className="fault-title">{f.label}</div>
              <div className="fault-sub">{f.description}</div>
            </div>
            <div className={`rocker ${f.active ? 'on' : 'off'}`}>
              <span className="rocker-knob" />
            </div>
          </button>
        ))}
      </div>
    </div>
  );
};
