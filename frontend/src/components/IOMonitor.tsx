import React from 'react';
import { SceneState } from '../types/sceneState';

interface IOMonitorProps {
  state: SceneState | null;
}

export const IOMonitor: React.FC<IOMonitorProps> = ({ state }) => {
  if (!state) return null;
  const { plc } = state;

  return (
    <div className="tab-content">
      <div className="pane-subbar">
        <span className="pane-caption">POU: {plc.program_name}</span>
        <span className="pane-mono">ALM: {plc.alarm_code}</span>
      </div>

      <div className="rack-group">
        <div className="rack-label">DIGITAL INPUTS (DI · I_*)</div>
        <div className="rack-grid">
          {Object.entries(plc.inputs).map(([k, v]) => {
            const on = Boolean(v);
            return (
              <div key={k} className={`io-chip ${on ? 'di-on' : ''}`}>
                <span className="chip-led" />
                <span className="chip-tag">{k}</span>
                <span className="chip-bit">{on ? '1' : '0'}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="rack-group">
        <div className="rack-label">DIGITAL OUTPUTS (DO · Q_*)</div>
        <div className="rack-grid">
          {Object.entries(plc.outputs).map(([k, v]) => {
            const on = Boolean(v);
            return (
              <div key={k} className={`io-chip ${on ? 'do-on' : ''}`}>
                <span className="chip-led" />
                <span className="chip-tag">{k}</span>
                <span className="chip-bit">{on ? '1' : '0'}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
