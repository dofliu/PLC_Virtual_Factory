import React, { useEffect, useState } from 'react';
import { useFactorySocket } from './hooks/useFactorySocket';
import { setDynamicDeviceBindings } from './config/deviceBindings';
import { TopToolbar, StudioMode } from './components/TopToolbar';
import { SpecStudioView } from './components/SpecStudioView';
import { SceneViewport } from './components/SceneViewport';
import { ControlPanel } from './components/ControlPanel';
import { FaultPanel } from './components/FaultPanel';
import { BottomWorkbench } from './components/BottomWorkbench';
import { STEditorModal } from './components/STEditorModal';
import { WiringTableModal } from './components/WiringTableModal';
import { AdapterModal } from './components/AdapterModal';
import { SceneConfiguratorModal } from './components/SceneConfiguratorModal';

export const App: React.FC = () => {
  const { state, connected, sendOperator, sendFault, sendSim, refreshState } = useFactorySocket();
  const [studioMode, setStudioMode] = useState<StudioMode>('commission');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('3d');
  const [dockOpen, setDockOpen] = useState(true);
  const [wbOpen, setWbOpen] = useState(true);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);

  const [configOpen, setConfigOpen] = useState(false);
  const [stOpen, setStOpen] = useState(false);
  const [wiringOpen, setWiringOpen] = useState(false);
  const [adapterOpen, setAdapterOpen] = useState(false);
  const [scenesVersion, setScenesVersion] = useState(0);

  useEffect(() => {
    setDynamicDeviceBindings(state?.custom_meta?.device_bindings ?? null);
  }, [state?.scene_id, state?.custom_meta?.device_bindings]);

  const activeFaultCount = (state?.faults ?? []).filter((f) => f.active).length;

  const handleSelectDevice = (deviceId: string | null, tag: string | null = null) => {
    setSelectedDeviceId(deviceId);
    setSelectedTag(tag);
    if (deviceId && !wbOpen) {
      setWbOpen(true);
    }
  };

  const handleSwitchScene = async (sceneId: string) => {
    setSelectedDeviceId(null);
    setSelectedTag(null);
    await fetch('/api/scene/switch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene_id: sceneId }),
    });
    await refreshState();
  };

  return (
    <div className="studio-shell">
      <TopToolbar
        studioMode={studioMode}
        onStudioModeChange={setStudioMode}
        state={state}
        connected={connected}
        viewMode={viewMode}
        dockOpen={dockOpen}
        scenesVersion={scenesVersion}
        onToggleDock={() => setDockOpen((v) => !v)}
        onViewModeChange={setViewMode}
        onSwitchScene={handleSwitchScene}
        onOpenConfigurator={() => setConfigOpen(true)}
        onSim={sendSim}
        onOpenST={() => setStOpen(true)}
        onOpenWiring={() => setWiringOpen(true)}
        onOpenAdapter={() => setAdapterOpen(true)}
      />

      {studioMode === 'spec' ? (
        <SpecStudioView
          onNotifyScenesChanged={() => setScenesVersion((v) => v + 1)}
          onLaunch3DCommissioning={async (sceneId) => {
            await handleSwitchScene(sceneId);
            setStudioMode('commission');
          }}
        />
      ) : (
      <div className="studio-body">
        <main className={`studio-main ${dockOpen ? 'with-dock' : 'full-stage'}`}>
          <section className="stage-pane">
            <SceneViewport
              state={state}
              viewMode={viewMode}
              selectedDeviceId={selectedDeviceId}
              focusRequestTick={focusTick}
              onItemClick={(itemId) => sendOperator('toggle_item_jam', { item_id: itemId })}
              onDeviceClick={(devId) => handleSelectDevice(devId, null)}
            />
          </section>

          {dockOpen && (
            <aside className="console-dock">
              <ControlPanel
                sceneId={state?.scene_id}
                customMeta={state?.custom_meta}
                panel={state?.panel}
                selectedDeviceId={selectedDeviceId}
                onSelectDevice={(devId, tag) => handleSelectDevice(devId, tag)}
                onOperator={sendOperator}
              />

              <div className="diag-panel">
                <div className="fault-card-header">
                  <span>故障注入 (Fault Injection)</span>
                  {activeFaultCount > 0 && <span className="tab-count">{activeFaultCount}</span>}
                </div>
                <div className="dock-body">
                  <FaultPanel
                    faults={state?.faults ?? []}
                    onToggleFault={sendFault}
                    onClearAll={() => sendOperator('clear_all_faults')}
                  />
                </div>
              </div>
            </aside>
          )}
        </main>

        <BottomWorkbench
          state={state}
          open={wbOpen}
          selectedDeviceId={selectedDeviceId}
          selectedTag={selectedTag}
          onSelectDevice={handleSelectDevice}
          onFocusSelectedDevice={() => setFocusTick((n) => n + 1)}
          onToggleOpen={() => setWbOpen((v) => !v)}
          onReloaded={refreshState}
        />
      </div>
      )}

      <SceneConfiguratorModal
        open={configOpen}
        state={state}
        onClose={() => setConfigOpen(false)}
        onApplied={() => {
          setSelectedDeviceId(null);
          setSelectedTag(null);
          setScenesVersion((v) => v + 1);
          refreshState();
        }}
        onScenesChanged={() => setScenesVersion((v) => v + 1)}
      />
      <STEditorModal open={stOpen} onClose={() => setStOpen(false)} onLoaded={refreshState} />
      <WiringTableModal open={wiringOpen} onClose={() => setWiringOpen(false)} />
      <AdapterModal
        open={adapterOpen}
        currentMode={state?.sim.adapter_mode ?? 'direct'}
        hilStatus={state?.sim.hil_status}
        onClose={() => setAdapterOpen(false)}
        onSwitched={refreshState}
      />
    </div>
  );
};
