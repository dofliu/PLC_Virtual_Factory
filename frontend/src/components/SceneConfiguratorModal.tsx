import React, { useEffect, useRef, useState } from 'react';
import { RackModuleSpec, SceneCatalogItem, SceneState } from '../types/sceneState';
import { RefineSceneCard } from './RefineSceneCard';
import { IconClose } from './Icons';

interface SceneConfiguratorModalProps {
  open: boolean;
  state: SceneState | null;
  onClose: () => void;
  onApplied: () => void;
  onScenesChanged?: () => void;
}

type ConfigTab = 'modeA' | 'modeB' | 'modeC';
type ModeCKind = 'ai_freebuild' | 'template_fast';

interface AIProviderInfo {
  id: string;
  label: string;
  env_var: string;
  has_env_key: boolean;
  live_fetched?: boolean;
  default_model: string;
  models: string[];
}

interface AIJobState {
  job_id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  stage: string;
  progress: number;
  message: string;
  provider: string;
  model: string | null;
  logs: string[];
  result: {
    scene_id: string;
    scene_name: string;
    provider: string;
    model: string;
    elapsed_s: number;
    verification: {
      st_errors: number;
      wiring_count: number;
      rack_modules: string[];
      closed_loop_ticks: number;
      seen_states: string[];
      js_bytes: number;
      repairs: { stage1: number; stage2: number; stage3: number };
    };
  } | null;
  error: string | null;
}

const EXPANSION_OPTIONS: Array<{ model: string; role: RackModuleSpec['role']; label: string }> = [
  { model: '', role: 'di', label: '（空插槽）' },
  { model: 'SM 1221 DI8', role: 'di', label: 'SM 1221 DI8（8 點數位輸入）' },
  { model: 'SM 1221 DI16', role: 'di', label: 'SM 1221 DI16（16 點數位輸入）' },
  { model: 'SM 1222 DQ8', role: 'dq', label: 'SM 1222 DQ8（8 點數位輸出）' },
  { model: 'SM 1222 DQ16', role: 'dq', label: 'SM 1222 DQ16（16 點數位輸出）' },
  { model: 'SM 1223 DI8/DQ8', role: 'di_dq', label: 'SM 1223 DI8/DQ8（混和 I/O）' },
  { model: 'SM 1231 AI4', role: 'ai', label: 'SM 1231 AI4（4 通道類比輸入）' },
  { model: 'SM 1232 AQ2', role: 'aq', label: 'SM 1232 AQ2（2 通道類比輸出）' },
  { model: 'SM 1234 AI4/AQ2', role: 'ai_aq', label: 'SM 1234 AI4/AQ2（類比混和）' },
];

export const SceneConfiguratorModal: React.FC<SceneConfiguratorModalProps> = ({
  open,
  state,
  onClose,
  onApplied,
  onScenesChanged,
}) => {
  const [tab, setTab] = useState<ConfigTab>('modeC');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);

  // Mode A state: Template + ST Auto-Wiring
  const [aSceneId, setASceneId] = useState<string>('auto');
  const [aCode, setACode] = useState('');
  const [aResult, setAResult] = useState<any>(null);

  // Mode B state: Layout Sliders + S7-1200 Rack Slots
  const [bLayout, setBLayout] = useState<Record<string, number>>({});
  const [slot2Model, setSlot2Model] = useState('');
  const [slot3Model, setSlot3Model] = useState('');

  // Mode C state: AI Free-Build (Template-Free) + Fast Template Match
  const [cKind, setCKind] = useState<ModeCKind>('ai_freebuild');
  const [cReq, setCReq] = useState(
    '四工位旋轉分度盤自動鑽孔與攻牙工作站：分度盤每 90 度旋轉定位，1號站自動進料夾緊、2號站垂直主軸鑽孔、3號站攻牙檢知、4號站氣缸頂出成品；含主軸過載與分度盤卡阻故障保護，搭配 SM 1221 DI8 與 SM 1231 AI4 類比主軸轉速/扭矩回饋。'
  );
  const [cTemplateReq, setCTemplateReq] = useState(
    '高速輸送帶金屬分揀線，長度 5.0 公尺，速度 0.9 m/s，氣缸推桿在 2.4 公尺處，每 2 秒進料一次，並掛載 SM 1221 DI8 擴充輸入模組。'
  );
  const [cResult, setCResult] = useState<any>(null);

  // AI Free-Build Provider / Model / Job State
  const [providers, setProviders] = useState<AIProviderInfo[]>([]);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [aiProvider, setAiProvider] = useState<string>('anthropic');
  const [aiModelSelect, setAiModelSelect] = useState<string>(''); // '' => provider default
  const [aiCustomModel, setAiCustomModel] = useState<string>('');
  const [showAdvancedKey, setShowAdvancedKey] = useState(false);
  const [aiApiKey, setAiApiKey] = useState('');
  const [aiBaseUrl, setAiBaseUrl] = useState('');
  const [showCustomSt, setShowCustomSt] = useState(false);
  const [aiUserSt, setAiUserSt] = useState('');
  const [aiRackConfig, setAiRackConfig] = useState<Record<string, any> | null>(null);
  const [aiRackSummary, setAiRackSummary] = useState<string>('');
  const [aiTagsCsv, setAiTagsCsv] = useState<string>('');
  const [plcAutoExamples, setPlcAutoExamples] = useState<Array<{ id: string; name: string; rack_modules: any[] }>>([]);
  const [aiJob, setAiJob] = useState<AIJobState | null>(null);
  const [customScenes, setCustomScenes] = useState<SceneCatalogItem[]>([]);

  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const refreshCustomScenes = () => {
    fetch('/api/scenes')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.scenes)) {
          setCustomScenes(d.scenes.filter((s: SceneCatalogItem) => s.is_custom));
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    return () => stopPolling();
  }, []);

  const fetchProviders = (forceRefresh = false) => {
    if (forceRefresh) setRefreshingModels(true);
    fetch(`/api/ai/providers${forceRefresh ? '?refresh=true' : ''}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.providers) && d.providers.length > 0) {
          setProviders(d.providers);
          setAiProvider((prev) => {
            const exists = d.providers.find((p: AIProviderInfo) => p.id === prev);
            if (exists && exists.has_env_key) return prev;
            const firstWithKey = d.providers.find((p: AIProviderInfo) => p.has_env_key);
            return firstWithKey ? firstWithKey.id : d.providers[0].id;
          });
          if (forceRefresh) {
            setNotice({ kind: 'ok', text: '已從各供應商 API 即時重新抓取最新可用模型清單！' });
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (forceRefresh) setRefreshingModels(false);
      });
  };

  useEffect(() => {
    if (!open || !state) return;
    setNotice(null);
    setAResult(null);
    setCResult(null);

    const layoutNums: Record<string, number> = {};
    for (const [k, v] of Object.entries(state.layout || {})) {
      if (typeof v === 'number') layoutNums[k] = v;
    }
    setBLayout(layoutNums);

    const mods = state.rack_modules || [];
    setSlot2Model(mods.find((m) => m.slot === 2)?.model || '');
    setSlot3Model(mods.find((m) => m.slot === 3)?.model || '');

    fetch('/api/st')
      .then((r) => r.json())
      .then((d) => setACode(d.code || ''))
      .catch(() => {});

    fetchProviders(false);
    refreshCustomScenes();
    fetch('/api/plc_st_auto/examples')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.examples)) setPlcAutoExamples(d.examples);
      })
      .catch(() => {});
  }, [open, state?.scene_id]);

  if (!open || !state) return null;

  const activeProviderInfo = providers.find((p) => p.id === aiProvider);

  const buildRackFromSlots = (): RackModuleSpec[] => {
    const out: RackModuleSpec[] = [
      { slot: 1, model: 'CPU 1214C DC/DC/DC', role: 'cpu', label: 'CPU 1214C (14DI / 10DQ)' },
    ];
    for (const [slotNum, mName] of [
      [2, slot2Model],
      [3, slot3Model],
    ] as Array<[number, string]>) {
      if (!mName) continue;
      const opt = EXPANSION_OPTIONS.find((o) => o.model === mName);
      if (opt) {
        out.push({ slot: slotNum, model: opt.model, role: opt.role, label: opt.label });
      }
    }
    return out;
  };

  // Mode A: Infer wiring from ST
  const handleInferA = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/wiring/infer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: aCode,
          scene_id: aSceneId === 'auto' ? null : aSceneId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: 'err', text: `解析失敗：${data.detail || res.statusText}` });
      } else {
        setAResult(data);
        setNotice({
          kind: 'ok',
          text: `已自動推薦場景「${data.recommended_scene_name}」，接線匹配 ${data.matched_count}/${data.total_count} 點，並自動配置 ${data.recommended_rack.length} 顆 S7-1200 模組`,
        });
      }
    } catch (e) {
      setNotice({ kind: 'err', text: String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleDeployA = async () => {
    if (!aResult) return;
    setBusy(true);
    try {
      const res = await fetch('/api/config/deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scene_id: aResult.recommended_scene_id,
          rack_modules: aResult.recommended_rack,
          wiring_map: aResult.wiring_map,
          code: aCode,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        setNotice({ kind: 'err', text: d.detail || '部署失敗' });
      } else {
        setNotice({ kind: 'ok', text: '已套用自動接線與機架設定並熱載入 ST 程式' });
        onApplied();
      }
    } finally {
      setBusy(false);
    }
  };

  // Mode B: Apply parametric layout & S7-1200 rack live
  const handleApplyB = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/layout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          layout: bLayout,
          rack_modules: buildRackFromSlots(),
        }),
      });
      if (!res.ok) {
        setNotice({ kind: 'err', text: '套用配置失敗' });
      } else {
        setNotice({ kind: 'ok', text: '已即時更新產線參數與 S7-1200 擴充機架！' });
        onApplied();
      }
    } finally {
      setBusy(false);
    }
  };

  // Mode C (Fast Template): Requirement -> Auto Generate Config
  const handleGenerateC = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/config/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requirement: cTemplateReq }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: 'err', text: data.detail || '生成失敗' });
      } else {
        setCResult(data);
        setNotice({
          kind: 'ok',
          text: `已自動生成「${data.scene_name}」宣告式產線與 ${data.rack_modules.length} 顆 PLC 模組設定`,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeployC = async () => {
    if (!cResult) return;
    setBusy(true);
    try {
      const res = await fetch('/api/config/deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scene_id: cResult.scene_id,
          layout: cResult.layout,
          rack_modules: cResult.rack_modules,
          wiring_map: cResult.wiring_map,
          code: cResult.st_code,
        }),
      });
      if (res.ok) {
        setNotice({ kind: 'ok', text: '已部署自動生成的產線、機架與 ST 程式！' });
        onApplied();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleLoadPlcStAutoExample = async (exampleId: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/plc_st_auto/examples/${exampleId}`);
      const data = await res.json();
      if (!res.ok || !data.bundle) {
        setNotice({ kind: 'err', text: data.detail || '載入 PLC_ST_Auto 範例失敗' });
        return;
      }
      const b = data.bundle;
      setAiRackConfig(b.rack_config);
      setAiUserSt(b.st_code || '');
      setAiTagsCsv(b.tags_csv || '');
      setShowCustomSt(true);
      setCReq(
        `${b.name}：依據 PLC_ST_Auto 匯入的 ST 程式、rack.json 機架與真實類比量程建立完整 3D 數位孿生工廠（含類比上溢/下溢故障注入測試）。`
      );
      const mods = (b.rack_modules || []).map((m: any) => m.model).join(' + ');
      const chs = (b.analog_channels || []).map((c: any) => `${c.address} (${c.range})`).join(' · ');
      setAiRackSummary(`${mods}${chs ? ` ｜ 類比：${chs}` : ''}`);
      setNotice({
        kind: 'ok',
        text: `已唯讀匯入 PLC_ST_Auto 套件「${b.name}」（鎖定 ST 與 rack.json，不修改原檔），直接點擊開始生成 3D 產線即可！`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUploadRackJson = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      const res = await fetch('/api/plc_st_auto/parse_rack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rack_config: raw }),
      });
      const d = await res.json();
      if (!res.ok) {
        setNotice({ kind: 'err', text: d.detail || 'rack.json 解析失敗' });
        return;
      }
      setAiRackConfig(raw);
      const mods = (d.rack_modules || []).map((m: any) => m.model).join(' + ');
      const chs = (d.analog_channels || []).map((c: any) => `${c.address} (${c.range})`).join(' · ');
      setAiRackSummary(`${mods}${chs ? ` ｜ 類比：${chs}` : ''}`);
      setNotice({ kind: 'ok', text: `已驗證並鎖定 PLC_ST_Auto rack.json：${d.name}` });
    } catch (e) {
      setNotice({ kind: 'err', text: `JSON 讀取失敗：${String(e)}` });
    }
  };

  const handleUploadStFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    setAiUserSt(await file.text());
    setShowCustomSt(true);
    setNotice({ kind: 'ok', text: `已匯入 ST 程式：${file.name}（將原封不動鎖定使用）` });
  };

  // Mode C (AI Free-Build): Full 4-Piece Closed-Loop Scene Generation
  const handleStartAIFreeBuild = async () => {
    stopPolling();
    setNotice(null);
    setAiJob(null);
    setBusy(true);

    const chosenModel =
      aiModelSelect === '__custom__' ? aiCustomModel.trim() || null : aiModelSelect || null;

    try {
      const res = await fetch('/api/ai/custom_scene/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requirement: cReq,
          provider: aiProvider,
          model: chosenModel,
          st_code: aiUserSt.trim() ? aiUserSt : null,
          rack_config: aiRackConfig,
          tags_csv: aiTagsCsv.trim() ? aiTagsCsv : null,
          api_key: aiApiKey.trim() || null,
          base_url: aiBaseUrl.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBusy(false);
        setNotice({ kind: 'err', text: data.detail || '啟動 AI 自由建廠失敗' });
        return;
      }

      const jobId: string = data.job_id;
      setAiJob(data.job);

      pollTimerRef.current = window.setInterval(async () => {
        try {
          const jr = await fetch(`/api/ai/jobs/${jobId}`);
          if (!jr.ok) return;
          const jd = await jr.json();
          const job: AIJobState = jd.job;
          setAiJob(job);
          if (job.status === 'completed') {
            stopPolling();
            setBusy(false);
            refreshCustomScenes();
            onScenesChanged?.();
            setNotice({
              kind: 'ok',
              text: `全新無樣板產線「${job.result?.scene_name}」已通過 250-tick 閉環與 3D 語法驗證！點擊下方按鈕即可進入 3D 工廠。`,
            });
          } else if (job.status === 'failed') {
            stopPolling();
            setBusy(false);
            setNotice({ kind: 'err', text: job.error || '生成失敗' });
          }
        } catch {
          // ignore transient poll errors
        }
      }, 1000);
    } catch (e) {
      setBusy(false);
      setNotice({ kind: 'err', text: String(e) });
    }
  };

  const handleSwitchToScene = async (sceneId: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/scene/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scene_id: sceneId }),
      });
      if (!res.ok) {
        const d = await res.json();
        setNotice({ kind: 'err', text: d.detail || '切換場景失敗' });
      } else {
        onApplied();
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCustomScene = async (sceneId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/custom_cell/${sceneId}`, { method: 'DELETE' });
      if (res.ok) {
        refreshCustomScenes();
        onScenesChanged?.();
        if (state.scene_id === sceneId) onApplied();
        setNotice({ kind: 'info', text: `已刪除自訂產線 ${sceneId}` });
      }
    } finally {
      setBusy(false);
    }
  };

  const isRunningJob = aiJob?.status === 'running' || aiJob?.status === 'queued';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="dialog dialog-wide" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <h3>產線與控制櫃配置中心（三種模式並存）</h3>
            <p className="dialog-sub">
              支援 ST 自動接線、積木參數微調，以及全新無樣板「AI 自由建廠」完整四件套即時熱載入
            </p>
          </div>
          <button className="icon-close" onClick={onClose} aria-label="關閉">
            <IconClose size={16} />
          </button>
        </div>

        <div className="cfg-tabs">
          <button className={`cfg-tab ${tab === 'modeA' ? 'active' : ''}`} onClick={() => setTab('modeA')}>
            模式 A · 模板 + ST 自動接線
          </button>
          <button className={`cfg-tab ${tab === 'modeB' ? 'active' : ''}`} onClick={() => setTab('modeB')}>
            模式 B · 積木參數與 S7-1200 機架
          </button>
          <button className={`cfg-tab ${tab === 'modeC' ? 'active' : ''}`} onClick={() => setTab('modeC')}>
            模式 C · AI 自由建廠 / 需求一鍵生成
          </button>
        </div>

        {notice && <div className={`dialog-notice ${notice.kind}`}>{notice.text}</div>}

        {/* ===== MODE A ===== */}
        {tab === 'modeA' && (
          <div className="cfg-pane">
            <div className="cfg-row">
              <label className="field-inline">
                <span>目標產線模板：</span>
                <select className="std-input" value={aSceneId} onChange={(e) => setASceneId(e.target.value)}>
                  <option value="auto">自動依 ST 程式語意偵測（推薦）</option>
                  <option value="conveyor_sorting">CELL-01 · 輸送帶分揀線</option>
                  <option value="tank_level">CELL-02 · 工業製程液位槽 (AI/AQ)</option>
                  <option value="gantry_pick_place">CELL-03 · 三軸龍門取放工作站</option>
                </select>
              </label>
              <button className="dlg-btn primary" onClick={handleInferA} disabled={busy}>
                自動解析接線與機架
              </button>
            </div>

            <textarea
              className="st-textarea"
              style={{ height: 190 }}
              value={aCode}
              onChange={(e) => setACode(e.target.value)}
              placeholder="貼上來自 PLC_ST_Auto 的 IEC 61131-3 ST 程式碼..."
              spellCheck={false}
            />

            {aResult && (
              <div className="cfg-preview">
                <div className="cfg-preview-head">
                  <strong>
                    推薦場景：{aResult.recommended_scene_name} · 匹配 {aResult.matched_count}/{aResult.total_count} 點
                  </strong>
                  <span>
                    推薦機架：{aResult.recommended_rack.map((m: any) => m.model).join(' + ')}
                  </span>
                </div>
                <div className="diag-chips">
                  {aResult.diagnostics.map((d: any) => (
                    <span key={d.plant_signal} className={`diag-chip ${d.matched ? 'ok' : 'miss'}`}>
                      {d.plc_tag} → {d.plant_signal} ({d.confidence}%)
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="dialog-foot">
              <span className="dim">會自動比對變數名、註解與 %IX/%QX 位址並推斷 NC 常閉接點</span>
              <button className="dlg-btn primary" onClick={handleDeployA} disabled={!aResult || busy}>
                套用接線與機架並載入
              </button>
            </div>
          </div>
        )}

        {/* ===== MODE B ===== */}
        {tab === 'modeB' && (
          <div className="cfg-pane">
            <div className="cfg-grid-2">
              <div className="cfg-box">
                <div className="cfg-box-title">
                  物理設備積木參數（{state.scene_name}）
                </div>
                {state.scene_id === 'conveyor_sorting' ? (
                  <div className="param-list">
                    <label className="param-row">
                      <span>主輸送帶長度 ({bLayout.belt_length_m ?? 4.0} m)</span>
                      <input
                        type="range"
                        min={3.0}
                        max={5.5}
                        step={0.2}
                        value={bLayout.belt_length_m ?? 4.0}
                        onChange={(e) => {
                          const len = parseFloat(e.target.value);
                          setBLayout({
                            ...bLayout,
                            belt_length_m: len,
                            exit_pe_x: Number((len - 0.45).toFixed(2)),
                          });
                        }}
                      />
                    </label>
                    <label className="param-row">
                      <span>輸送帶線速 ({bLayout.belt_speed_mps ?? 0.65} m/s)</span>
                      <input
                        type="range"
                        min={0.3}
                        max={1.2}
                        step={0.05}
                        value={bLayout.belt_speed_mps ?? 0.65}
                        onChange={(e) => setBLayout({ ...bLayout, belt_speed_mps: parseFloat(e.target.value) })}
                      />
                    </label>
                    <label className="param-row">
                      <span>氣缸與分揀光電位置 x ({bLayout.pusher_x ?? 2.0} m)</span>
                      <input
                        type="range"
                        min={1.4}
                        max={3.2}
                        step={0.1}
                        value={bLayout.pusher_x ?? 2.0}
                        onChange={(e) => {
                          const px = parseFloat(e.target.value);
                          setBLayout({
                            ...bLayout,
                            pusher_x: px,
                            sort_pe_x: px,
                            metal_sens_x: Number(Math.max(0.7, px - 0.25).toFixed(2)),
                          });
                        }}
                      />
                    </label>
                    <label className="param-row">
                      <span>進料光電 PE1 位置 x ({bLayout.entry_pe_x ?? 0.45} m)</span>
                      <input
                        type="range"
                        min={0.3}
                        max={1.0}
                        step={0.05}
                        value={bLayout.entry_pe_x ?? 0.45}
                        onChange={(e) => setBLayout({ ...bLayout, entry_pe_x: parseFloat(e.target.value) })}
                      />
                    </label>
                  </div>
                ) : state.scene_id === 'tank_level' ? (
                  <div className="param-list">
                    <label className="param-row">
                      <span>高液位浮球上限 ({bLayout.high_setpoint_pct ?? 80}%)</span>
                      <input
                        type="range"
                        min={60}
                        max={92}
                        step={1}
                        value={bLayout.high_setpoint_pct ?? 80}
                        onChange={(e) => setBLayout({ ...bLayout, high_setpoint_pct: parseFloat(e.target.value) })}
                      />
                    </label>
                    <label className="param-row">
                      <span>低液位浮球下限 ({bLayout.low_setpoint_pct ?? 25}%)</span>
                      <input
                        type="range"
                        min={10}
                        max={45}
                        step={1}
                        value={bLayout.low_setpoint_pct ?? 25}
                        onChange={(e) => setBLayout({ ...bLayout, low_setpoint_pct: parseFloat(e.target.value) })}
                      />
                    </label>
                    <label className="param-row">
                      <span>進水幫浦速率 ({bLayout.inlet_rate_pct_s ?? 12} %/s)</span>
                      <input
                        type="range"
                        min={5}
                        max={24}
                        step={1}
                        value={bLayout.inlet_rate_pct_s ?? 12}
                        onChange={(e) => setBLayout({ ...bLayout, inlet_rate_pct_s: parseFloat(e.target.value) })}
                      />
                    </label>
                    <label className="param-row">
                      <span>排水最大速率 ({bLayout.drain_rate_pct_s ?? 14} %/s)</span>
                      <input
                        type="range"
                        min={5}
                        max={24}
                        step={1}
                        value={bLayout.drain_rate_pct_s ?? 14}
                        onChange={(e) => setBLayout({ ...bLayout, drain_rate_pct_s: parseFloat(e.target.value) })}
                      />
                    </label>
                  </div>
                ) : (
                  <div className="param-list">
                    <p className="dim" style={{ margin: '4px 0' }}>
                      目前為動態外掛產線，可透過右側自由調整 S7-1200 擴充機架，或至「模式 C」生成新版本。
                    </p>
                  </div>
                )}
              </div>

              <div className="cfg-box">
                <div className="cfg-box-title">S7-1200 DIN 導軌擴充機架配置</div>
                <div className="param-list">
                  <label className="field-stack">
                    <span>Slot 1（主控制器 CPU）</span>
                    <input className="std-input" value="CPU 1214C DC/DC/DC (14DI / 10DQ)" disabled />
                  </label>
                  <label className="field-stack">
                    <span>Slot 2（擴充模組 #1）</span>
                    <select className="std-input" value={slot2Model} onChange={(e) => setSlot2Model(e.target.value)}>
                      {EXPANSION_OPTIONS.map((o) => (
                        <option key={`s2-${o.model}`} value={o.model}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field-stack">
                    <span>Slot 3（擴充模組 #2）</span>
                    <select className="std-input" value={slot3Model} onChange={(e) => setSlot3Model(e.target.value)}>
                      {EXPANSION_OPTIONS.map((o) => (
                        <option key={`s3-${o.model}`} value={o.model}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            </div>

            <div className="dialog-foot">
              <span className="dim">掛載擴充模組後，左下角 S7-1200 實景機架會即時動態渲染對應模組</span>
              <button className="dlg-btn primary" onClick={handleApplyB} disabled={busy}>
                即時套用至產線與機架
              </button>
            </div>
          </div>
        )}

        {/* ===== MODE C ===== */}
        {tab === 'modeC' && (
          <div className="cfg-pane">
            {/* Sub-mode Toggle */}
            <div className="ai-submode-bar">
              <button
                className={`ai-submode-btn ${cKind === 'ai_freebuild' ? 'active' : ''}`}
                onClick={() => setCKind('ai_freebuild')}
                disabled={isRunningJob}
              >
                AI 自由建廠（無樣板全新產線 · 四件套即時生成）
              </button>
              <button
                className={`ai-submode-btn ${cKind === 'template_fast' ? 'active' : ''}`}
                onClick={() => setCKind('template_fast')}
                disabled={isRunningJob}
              >
                樣板參數快速配置（既有分揀線 / 液位槽）
              </button>
            </div>

            {cKind === 'ai_freebuild' ? (
              <>
                {/* LLM Provider & Model Row */}
                <div className="ai-provider-bar">
                  <label className="ai-field">
                    <span>LLM 供應商</span>
                    <select
                      className="std-input"
                      value={aiProvider}
                      disabled={isRunningJob}
                      onChange={(e) => {
                        setAiProvider(e.target.value);
                        setAiModelSelect('');
                        setAiCustomModel('');
                      }}
                    >
                      {(providers.length > 0
                        ? providers
                        : [
                            { id: 'anthropic', label: 'Anthropic Claude', env_var: 'ANTHROPIC_API_KEY', has_env_key: false, default_model: 'claude-sonnet-4-6', models: [] },
                            { id: 'openai', label: 'OpenAI', env_var: 'OPENAI_API_KEY', has_env_key: false, default_model: 'gpt-5.4', models: [] },
                            { id: 'gemini', label: 'Google Gemini', env_var: 'GEMINI_API_KEY', has_env_key: false, default_model: 'gemini-2.5-pro', models: [] },
                          ]
                      ).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="ai-field">
                    <span>
                      模型選擇（{activeProviderInfo?.live_fetched ? '已從 API 即時抓取最新模型' : '留預設即可'}）
                    </span>
                    <select
                      className="std-input"
                      value={aiModelSelect}
                      disabled={isRunningJob}
                      onChange={(e) => setAiModelSelect(e.target.value)}
                    >
                      <option value="">
                        最新預設（{activeProviderInfo?.default_model || 'Auto'}）
                      </option>
                      {(activeProviderInfo?.models || []).map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                      <option value="__custom__">自訂模型名稱...</option>
                    </select>
                  </label>

                  {aiModelSelect === '__custom__' && (
                    <label className="ai-field">
                      <span>自訂模型 ID</span>
                      <input
                        className="std-input"
                        value={aiCustomModel}
                        disabled={isRunningJob}
                        onChange={(e) => setAiCustomModel(e.target.value)}
                        placeholder="例：claude-sonnet-4-20250514"
                      />
                    </label>
                  )}

                  <div className="ai-key-status">
                    <span className={`key-badge ${activeProviderInfo?.has_env_key || aiApiKey.trim() ? 'ok' : 'warn'}`}>
                      {aiApiKey.trim()
                        ? '使用手動輸入 Key'
                        : activeProviderInfo?.has_env_key
                        ? `已偵測 ${activeProviderInfo.env_var}`
                        : `未偵測 ${activeProviderInfo?.env_var || 'API KEY'}`}
                    </span>
                    <button
                      type="button"
                      className="mini-btn"
                      disabled={refreshingModels || isRunningJob}
                      onClick={() => fetchProviders(true)}
                      title="即時向 Anthropic / OpenAI / Gemini API 查詢最新可用模型"
                    >
                      {refreshingModels ? '抓取中...' : '抓取最新模型'}
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => setShowAdvancedKey((v) => !v)}
                    >
                      {showAdvancedKey ? '隱藏 Key' : '自訂 Key'}
                    </button>
                  </div>
                </div>

                {showAdvancedKey && (
                  <div className="ai-adv-row">
                    <input
                      className="std-input"
                      type="password"
                      value={aiApiKey}
                      onChange={(e) => setAiApiKey(e.target.value)}
                      placeholder={`選填：覆寫 ${activeProviderInfo?.env_var || 'API_KEY'}（留空使用環境變數）`}
                    />
                    <input
                      className="std-input"
                      value={aiBaseUrl}
                      onChange={(e) => setAiBaseUrl(e.target.value)}
                      placeholder="選填：自訂 Base URL（如代理或本地相容端點）"
                    />
                  </div>
                )}

                {/* PLC_ST_Auto Official Project Importer (Recommended Primary Flow) */}
                <div className="ai-provider-bar" style={{ background: '#eef6ff', borderColor: '#bfdbfe' }}>
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: '#1e3a8a', marginBottom: 4 }}>
                      從 PLC_ST_Auto 匯入已驗證專案（推薦 · 100% 鎖定原 ST 與 rack.json 機架/量程）
                    </div>
                    {aiRackSummary ? (
                      <div style={{ fontSize: 11, color: '#166534', fontFamily: 'var(--mono)' }}>
                        已鎖定機架：{aiRackSummary}
                      </div>
                    ) : (
                      <div style={{ fontSize: 11, color: '#475569' }}>
                        可一鍵載入 PLC_ST_Auto 官方範例，或直接上傳你在 PLC_ST_Auto 匯出的 rack.json 與 .st 檔案
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    {plcAutoExamples.map((ex) => (
                      <button
                        key={ex.id}
                        type="button"
                        className="mini-btn primary"
                        disabled={busy || isRunningJob}
                        onClick={() => handleLoadPlcStAutoExample(ex.id)}
                      >
                        匯入範例：{ex.id}
                      </button>
                    ))}
                    <label className="mini-btn" style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
                      上傳 rack.json
                      <input type="file" accept=".json" hidden onChange={handleUploadRackJson} />
                    </label>
                    <label className="mini-btn" style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
                      上傳 .st
                      <input type="file" accept=".st,.txt" hidden onChange={handleUploadStFile} />
                    </label>
                    {(aiRackConfig || aiUserSt.trim()) && (
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => {
                          setAiRackConfig(null);
                          setAiRackSummary('');
                          setAiUserSt('');
                          setAiTagsCsv('');
                        }}
                      >
                        清除匯入
                      </button>
                    )}
                  </div>
                </div>

                {/* Preset Inspiration Chips */}
                <div className="preset-chips">
                  <button
                    className="f-pill"
                    disabled={isRunningJob}
                    onClick={() =>
                      setCReq(
                        '四工位旋轉分度盤自動鑽孔與攻牙工作站：分度盤每 90 度旋轉定位，1號站自動進料夾緊、2號站垂直主軸鑽孔、3號站攻牙檢知、4號站氣缸頂出成品；含主軸過載與分度盤卡阻故障保護，搭配 SM 1221 DI8 與 SM 1231 AI4 類比主軸轉速/扭矩回饋。'
                      )
                    }
                  >
                    靈感 1：四工位旋轉分度盤鑽孔站
                  </button>
                  <button
                    className="f-pill"
                    disabled={isRunningJob}
                    onClick={() =>
                      setCReq(
                        '液壓熱壓成型沖床與安全光柵工作站：進料機械推桿將金屬胚料送入下模、安全光柵確認無人闖入後雙缸液壓上模下壓保壓 2 秒並加熱至 180°C、開模後頂針頂出成品；含油壓過載、模具超溫與安全光柵遮斷保護，搭配 SM 1231 AI4 溫度/壓力類比回饋。'
                      )
                    }
                  >
                    靈感 2：液壓熱壓沖床 + 安全光柵
                  </button>
                  <button
                    className="f-pill"
                    disabled={isRunningJob}
                    onClick={() =>
                      setCReq(
                        '雙層立體自動倉儲堆垛機 (AS/RS)：包含 2×3 料架、水平行走穿梭台車、垂直升降桅桿與伸縮貨叉，將入庫口料箱依序存入 6 個儲位；含升降卡阻、貨叉未縮回互鎖與儲位滿載檢知，搭配 SM 1221 DI8 與 SM 1231 AI4 位置編碼器。'
                      )
                    }
                  >
                    靈感 3：立體倉儲堆垛機 (AS/RS)
                  </button>
                </div>

                <textarea
                  className="req-textarea"
                  value={cReq}
                  disabled={isRunningJob}
                  onChange={(e) => setCReq(e.target.value)}
                  placeholder="請描述你想打造的全新工業產線（機構動作、工站流程、感測器/類比量、故障模式與 S7-1200 擴充需求）..."
                />

                <div className="cfg-row">
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => setShowCustomSt((v) => !v)}
                    disabled={isRunningJob}
                  >
                    {showCustomSt ? '隱藏自訂 ST 貼上區' : '+ 貼上現有 ST 程式（選填，留空則 AI 自動編寫）'}
                  </button>
                  <button
                    className="dlg-btn primary"
                    onClick={handleStartAIFreeBuild}
                    disabled={busy || isRunningJob}
                  >
                    {isRunningJob ? `AI 建廠驗證中 (${aiJob?.progress ?? 0}%)...` : '開始 AI 四件套生成與閉環驗證'}
                  </button>
                </div>

                {showCustomSt && (
                  <textarea
                    className="st-textarea"
                    style={{ height: 115 }}
                    value={aiUserSt}
                    disabled={isRunningJob}
                    onChange={(e) => setAiUserSt(e.target.value)}
                    placeholder="選填：貼上你在 PLC_ST_Auto 寫好的 ST 程式碼，AI 將 100% 依此 ST 的 I/O 生成物理模型與 3D 產線..."
                    spellCheck={false}
                  />
                )}

                {/* Live Build Progress & Self-Repair Log */}
                {aiJob && (
                  <div className="ai-job-box">
                    <div className="ai-job-head">
                      <strong>
                        {aiJob.status === 'completed'
                          ? `建廠完成：${aiJob.result?.scene_name}`
                          : aiJob.status === 'failed'
                          ? '建廠流程中止'
                          : aiJob.message}
                      </strong>
                      <span className="mono">{aiJob.progress}%</span>
                    </div>
                    <div className="ai-progress-track">
                      <div
                        className={`ai-progress-fill ${aiJob.status}`}
                        style={{ width: `${Math.max(4, aiJob.progress)}%` }}
                      />
                    </div>
                    <div className="ai-log-list">
                      {aiJob.logs.map((line, i) => (
                        <div key={i} className="ai-log-line">
                          {line}
                        </div>
                      ))}
                    </div>

                    {aiJob.status === 'completed' && aiJob.result && (
                      <div className="ai-result-footer">
                        <div className="diag-chips">
                          <span className="diag-chip ok">ST 靜態檢查 0 錯誤</span>
                          <span className="diag-chip ok">
                            接線 {aiJob.result.verification.wiring_count} 點 100% 綁定
                          </span>
                          <span className="diag-chip ok">
                            {aiJob.result.verification.closed_loop_ticks}-tick 閉環通過
                          </span>
                          <span className="diag-chip ok">
                            3D 外掛 ({Math.round(aiJob.result.verification.js_bytes / 1024)} KB) 語法通過
                          </span>
                          <span className="diag-chip ok">
                            耗時 {aiJob.result.elapsed_s}s · {aiJob.result.model}
                          </span>
                        </div>
                        <button
                          className="dlg-btn primary"
                          onClick={() => handleSwitchToScene(aiJob.result!.scene_id)}
                        >
                          立即切換進入此 3D 產線
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Mode C+ Incremental Scene Refinement & Version Rollback */}
                <RefineSceneCard
                  scenes={customScenes}
                  activeSceneId={state?.scene_id}
                  provider={aiProvider}
                  model={aiModelSelect === '__custom__' ? aiCustomModel.trim() : aiModelSelect || undefined}
                  onRefined={(sid) => {
                    onScenesChanged?.();
                    handleSwitchToScene(sid);
                  }}
                />

                {/* Saved AI Custom Scenes Management Strip */}
                {customScenes.length > 0 && (
                  <div className="ai-saved-list">
                    <div className="ai-saved-title">已上架的 AI 自訂產線（持久化保存於 custom_scenes/）</div>
                    <div className="ai-saved-items">
                      {customScenes.map((sc) => (
                        <div key={sc.id} className="ai-saved-item">
                          <div>
                            <strong>{sc.name}</strong>
                            <span className="ai-saved-meta">{sc.created_by || sc.id}</span>
                          </div>
                          <div className="ai-saved-actions">
                            <button
                              className="mini-btn primary"
                              onClick={() => handleSwitchToScene(sc.id)}
                              disabled={busy}
                            >
                              切換進入
                            </button>
                            <button
                              className="mini-btn"
                              onClick={() => handleDeleteCustomScene(sc.id)}
                              disabled={busy}
                            >
                              刪除
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="preset-chips">
                  <button
                    className="f-pill"
                    onClick={() =>
                      setCTemplateReq(
                        '高速輸送帶金屬分揀線，長度 5.0 公尺，速度 0.9 m/s，氣缸推桿在 2.4 公尺處，每 2 秒進料一次，並掛載 SM 1221 DI8 擴充輸入模組。'
                      )
                    }
                  >
                    範例 1：高速 5m 分揀線 + SM 1221
                  </button>
                  <button
                    className="f-pill"
                    onClick={() =>
                      setCTemplateReq(
                        '工業液位槽控制系統：高液位上限 85%、低液位下限 20%、進水速率 16%/s，攪拌後比例閥排水。'
                      )
                    }
                  >
                    範例 2：工業液位槽 + SM 1231/1232 類比機架
                  </button>
                </div>

                <textarea
                  className="req-textarea"
                  value={cTemplateReq}
                  onChange={(e) => setCTemplateReq(e.target.value)}
                  placeholder="描述既有樣板（分揀線/液位槽）的尺寸、速度、液位上下限與擴充模組..."
                />

                <div className="cfg-row">
                  <span className="dim">免 LLM 離線規則解析 → 秒速生成既有樣板參數與機架</span>
                  <button className="dlg-btn primary" onClick={handleGenerateC} disabled={busy}>
                    自動生成樣板配置
                  </button>
                </div>

                {cResult && (
                  <div className="cfg-preview">
                    <div className="cfg-preview-head">
                      <strong>生成目標：{cResult.scene_name}</strong>
                      <span>機架：{cResult.rack_modules.map((m: any) => m.model).join(' + ')}</span>
                    </div>
                    <ul className="note-list">
                      {cResult.notes.map((n: string, i: number) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="dialog-foot">
                  <span className="dim">部署後隨時可切回「模式 B」手動微調任何數值與模組</span>
                  <button className="dlg-btn primary" onClick={handleDeployC} disabled={!cResult || busy}>
                    一鍵部署至虛擬工廠
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
