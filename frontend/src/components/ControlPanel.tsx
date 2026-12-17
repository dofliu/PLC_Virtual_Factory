import React from 'react';
import { CustomSceneMeta, OperatorPanelState } from '../types/sceneState';
import { getDeviceById } from '../config/deviceBindings';

interface ControlPanelProps {
  sceneId?: string;
  customMeta?: CustomSceneMeta;
  panel: OperatorPanelState | undefined;
  selectedDeviceId: string | null;
  onSelectDevice: (deviceId: string, tag: string) => void;
  onOperator: (action: string, payload?: Record<string, unknown>) => void;
}

/**
 * Ultra-compact single-row Industrial Pushbutton Enclosure (OP-01).
 * Leaves generous vertical room below for all Fault Injection switches.
 */
export const ControlPanel: React.FC<ControlPanelProps> = ({
  sceneId = 'conveyor_sorting',
  customMeta,
  panel,
  selectedDeviceId,
  onSelectDevice,
  onOperator,
}) => {
  const isTank = sceneId === 'tank_level';
  const isGantry = sceneId === 'gantry_pick_place';
  const isAiCustom = Boolean(customMeta?.is_custom_generated);
  const customActions = customMeta?.quick_actions || [];
  const estop = panel?.estop_latched ?? false;
  const autoFeed = panel?.auto_feed ?? true;
  const interval = panel?.feed_interval_s ?? 2.8;
  const highlightedBtn = getDeviceById(selectedDeviceId)?.panelButton;

  return (
    <div className="enclosure-box compact">
      <div className="enclosure-top">
        <span className="enclosure-screw" />
        <span className="enclosure-plate">OP-01 · 現場電控盤</span>
        <span className="enclosure-screw" />
      </div>

      {/* Single horizontal row of all 4 circular hardware pushbuttons */}
      <div className="hw-row-4">
        <div className={`hw-station ${highlightedBtn === 'start' ? 'is-focused' : ''}`}>
          <button
            className={`round-pb sm pb-start ${panel?.start_pb ? 'is-down' : ''}`}
            onClick={() => {
              onOperator('start_pulse', { duration_s: 0.18 });
              onSelectDevice('pb_start', 'I_StartPB');
            }}
            aria-label="START 啟動"
            title="START 啟動 (I_StartPB, NO)"
          >
            <span className="pb-cap">I</span>
          </button>
          <span className="legend-tag">START</span>
        </div>

        <div className={`hw-station ${highlightedBtn === 'stop' ? 'is-focused' : ''}`}>
          <button
            className={`round-pb sm pb-stop ${panel?.stop_pb_pressed ? 'is-down' : ''}`}
            onClick={() => {
              onOperator('stop_pulse', { duration_s: 0.18 });
              onSelectDevice('pb_stop', 'I_StopOk');
            }}
            aria-label="STOP 停止"
            title="STOP 停止 (I_StopOk, NC)"
          >
            <span className="pb-cap">O</span>
          </button>
          <span className="legend-tag">STOP</span>
        </div>

        <div className={`hw-station ${highlightedBtn === 'reset' ? 'is-focused' : ''}`}>
          <button
            className={`round-pb sm pb-reset ${panel?.reset_pb ? 'is-down' : ''}`}
            onClick={() => {
              onOperator('reset_pulse', { duration_s: 0.18 });
              onSelectDevice('pb_reset', 'I_ResetPB');
            }}
            aria-label="RESET 復歸"
            title="RESET 警報復歸 (I_ResetPB, NO)"
          >
            <span className="pb-cap">R</span>
          </button>
          <span className="legend-tag">RESET</span>
        </div>

        <div className={`hw-station ${highlightedBtn === 'estop' ? 'is-focused' : ''}`}>
          <div className={`estop-shroud sm ${estop ? 'latched' : ''}`}>
            <button
              className={`estop-mushroom sm ${estop ? 'latched' : ''}`}
              onClick={() => {
                onOperator('estop_toggle');
                onSelectDevice('pb_estop', 'I_EStopOk');
              }}
              title={estop ? '點擊旋轉釋放急停 (I_EStopOk)' : '緊急停止自鎖型 (I_EStopOk, NC)'}
              aria-label="E-STOP 急停"
            >
              <span>STOP</span>
            </button>
          </div>
          <span className={`legend-tag ${estop ? 'legend-alarm' : ''}`}>
            {estop ? '鎖定' : 'E-STOP'}
          </span>
        </div>
      </div>

      <div className="feeder-bar compact">
        {!isTank && !isGantry && !isAiCustom && (
          <div className="feeder-top">
            <label className="mini-toggle">
              <input
                type="checkbox"
                checked={autoFeed}
                onChange={(e) => onOperator('set_auto_feed', { enabled: e.target.checked })}
              />
              <span className="toggle-track" />
              <span className="toggle-text">自動供料</span>
            </label>
            <span className="feeder-rate">{interval.toFixed(1)}s</span>
            <input
              type="range"
              min={1.2}
              max={5.0}
              step={0.2}
              value={interval}
              onChange={(e) =>
                onOperator('set_feed_interval', { interval_s: parseFloat(e.target.value) })
              }
              className="feeder-slider"
            />
          </div>
        )}

        {isAiCustom ? (
          customActions.length > 0 && (
            <div className="manual-feed-row">
              {customActions.slice(0, 2).map((act, idx) => (
                <button
                  key={`${act.action}-${idx}`}
                  className={`feed-btn ${act.style === 'plastic' || idx === 1 ? 'feed-plastic' : 'feed-metal'}`}
                  onClick={() => onOperator(act.action)}
                >
                  <span
                    className={`swatch ${act.style === 'plastic' || idx === 1 ? 'swatch-plastic' : 'swatch-metal'}`}
                  />
                  <span>{act.label}</span>
                </button>
              ))}
            </div>
          )
        ) : (
          <div className="manual-feed-row">
            <button
              className="feed-btn feed-metal"
              onClick={() => onOperator('spawn_item', { kind: 'metal' })}
            >
              <span className="swatch swatch-metal" />
              <span>{isTank ? '+15% 手動補水' : isGantry ? '+ 補充進料件' : '+ 金屬 Fe'}</span>
            </button>
            <button
              className="feed-btn feed-plastic"
              onClick={() =>
                isGantry
                  ? onOperator('clear_pallet')
                  : onOperator('spawn_item', { kind: 'plastic' })
              }
            >
              <span className="swatch swatch-plastic" />
              <span>{isTank ? '-15% 手動洩水' : isGantry ? '清空 2×2 棧板' : '+ 塑膠 PL'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
