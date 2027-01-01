import React, { useEffect, useMemo, useState } from 'react';
import { RAGDocsTab } from './RAGDocsTab';
import { ScenarioRunnerTab } from './ScenarioRunnerTab';
import { MultiPOUWorkspaceTab } from './MultiPOUWorkspaceTab';
import { ImportBackTab } from './ImportBackTab';
import { LadderBuilderTab } from './LadderBuilderTab';

interface SpecIO {
  name: string;
  type: string;
  direction: string;
  address?: string;
  comment?: string;
  contact?: string;
  active?: string;
  fail_state?: string;
  safety?: string;
  role?: string;
}

interface SpecSetpoint {
  name: string;
  value: number | string | null;
  unit?: string;
  hysteresis?: number | string | null;
  source?: string;
  comment?: string;
}

interface SpecTimeout {
  name: string;
  seconds: number | string | null;
  source?: string;
  comment?: string;
}

interface SpecSequence {
  name: string;
  steps: string[];
}

interface SpecInterlock {
  name: string;
  expr: string;
  source?: string;
}

interface SpecSafety {
  name: string;
  description: string;
  responsibility: string;
  io: string[];
}

interface SpecQuestion {
  id: string;
  question: string;
  answer?: string;
}

interface SpecUnit {
  name: string;
  description?: string;
  io: SpecIO[];
  setpoints: SpecSetpoint[];
  timeouts: SpecTimeout[];
  sequences: SpecSequence[];
  interlocks: SpecInterlock[];
  safety_functions: SpecSafety[];
  open_questions: SpecQuestion[];
}

interface ControlSpec {
  spec_version: number;
  project: string;
  units: SpecUnit[];
  signoff?: { by?: string; date?: string; hash?: string };
}

interface SpecIssue {
  severity: string;
  unit?: string;
  item?: string;
  msg: string;
  line?: number;
  source?: string;
  feedback?: boolean;
}

interface ProviderInfo {
  id: string;
  label: string;
  default_model: string;
  models: string[];
  has_env_key: boolean;
}

interface SpecExampleItem {
  id: string;
  source: string;
  project: string;
  unit_count: number;
  has_st: boolean;
}

interface RackSuggestion {
  name?: string;
  cpu?: string | { model?: string; analog?: Record<string, unknown> };
  slots?: Record<string, string | { model?: string; analog?: Record<string, unknown> }>;
  io_summary?: { DI: number; DQ: number; AI: number; AQ: number };
}

interface SpecStudioViewProps {
  onLaunch3DCommissioning: (sceneId: string) => void;
  onNotifyScenesChanged: () => void;
}

type SpecTab = 'io' | 'params' | 'logic' | 'safety' | 'qa' | 'st' | 'artifacts' | 'rag' | 'scenario' | 'workspace' | 'ld_builder' | 'import_back' | 'json';

const EXPORT_FORMATS = [
  { id: 'scl', label: 'Siemens SCL' },
  { id: 'plcopen', label: 'PLCopen XML' },
  { id: 'l5x', label: 'Rockwell L5X' },
  { id: 'gx', label: 'Mitsubishi GX' },
  { id: 'sysmac', label: 'Omron Sysmac' },
  { id: 'st', label: 'IEC ST' },
];

export const SpecStudioView: React.FC<SpecStudioViewProps> = ({
  onLaunch3DCommissioning,
  onNotifyScenesChanged,
}) => {
  const [coreMeta, setCoreMeta] = useState<{ upstream_short_commit?: string; source_mode?: string } | null>(null);
  const [examples, setExamples] = useState<SpecExampleItem[]>([]);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [provider, setProvider] = useState('openai');
  const [model, setModel] = useState('');

  const [requirement, setRequirement] = useState(
    '小型恆溫水塔供水系統：含低液位啟動泵浦、高液位停止、液位傳送器 0-1000 (0.1%)、急停按鈕(NC 安全繼電器)、溢流浮球(NC)、高/低液位警報與供水逾時保護。'
  );
  const [spec, setSpec] = useState<ControlSpec | null>(null);
  const [specJsonText, setSpecJsonText] = useState('');
  const [stCode, setStCode] = useState('');
  const [tab, setTab] = useState<SpecTab>('io');

  // Validation & metadata
  const [specHash, setSpecHash] = useState('');
  const [percent, setPercent] = useState(0);
  const [filled, setFilled] = useState(0);
  const [total, setTotal] = useState(0);
  const [specIssues, setSpecIssues] = useState<SpecIssue[]>([]);
  const [signoffState, setSignoffState] = useState<'unsigned' | 'valid' | 'stale'>('unsigned');
  const [signoffMsg, setSignoffMsg] = useState('規格尚未簽核');
  const [rackSuggestion, setRackSuggestion] = useState<RackSuggestion | null>(null);
  const [revertedItems, setRevertedItems] = useState<Array<{ unit?: string; item?: string; field?: string; llm_value?: unknown; reason?: string }>>([]);
  const [specPlan, setSpecPlan] = useState<{ external_inputs?: string[]; rack_notes?: string[] } | null>(null);
  const [planStale, setPlanStale] = useState(false);
  const [analogScales, setAnalogScales] = useState<Record<string, { raw_min: number; raw_max: number; eng_min: number; eng_max: number; unit: string }>>({});
  const [externalWorkspace, setExternalWorkspace] = useState<{ label: string; pous: Array<{ kind: string; name: string; code: string }>; warnings?: string[] } | null>(null);
  const [timeScalePlan, setTimeScalePlan] = useState<{ time_scale: number; estimated_cycle_s: number; reason: string } | null>(null);
  const [programIssues, setProgramIssues] = useState<SpecIssue[]>([]);
  const [programOk, setProgramOk] = useState<boolean | null>(null);
  const [scenarioCheck, setScenarioCheck] = useState<{ result: any; stCode: string; signature: string } | null>(null);

  // Sign-off inputs
  const [signerName, setSignerName] = useState('');

  // Q&A answers + refinement instruction
  const [qaAnswers, setQaAnswers] = useState<Record<string, string>>({});
  const [refineInstruction, setRefineInstruction] = useState('');

  // Derived artifacts (E14)
  const [artifacts, setArtifacts] = useState<{
    tags_csv?: string;
    prompt_block?: string;
    scenario_skeleton?: Record<string, unknown>;
    safety_assumptions?: Array<{ category: string; point: string; detail: string }>;
  } | null>(null);

  // Busy & status
  const [busy, setBusy] = useState(false);
  const [busyMsg, setBusyMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // 3D Commissioning job state
  const [buildJobId, setBuildJobId] = useState<string | null>(null);
  const [buildProgress, setBuildProgress] = useState(0);
  const [buildLogs, setBuildLogs] = useState<string[]>([]);

  const activeProvider = useMemo(() => providers.find((p) => p.id === provider), [providers, provider]);
  const [unitIdx, setUnitIdx] = useState(0);
  const unit = spec?.units?.[unitIdx] ?? spec?.units?.[0] ?? null;

  useEffect(() => {
    fetch('/api/core/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.core && setCoreMeta(d.core))
      .catch(() => {});

    fetch('/api/spec/examples')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => Array.isArray(d?.examples) && setExamples(d.examples))
      .catch(() => {});

    fetch('/api/ai/providers')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.providers) && d.providers.length > 0) {
          setProviders(d.providers);
          const preferred = d.providers.find((p: ProviderInfo) => p.has_env_key) || d.providers[0];
          setProvider(preferred.id);
          setModel(preferred.default_model);
        }
      })
      .catch(() => {});

    // Auto-load the built-in water_tank spec example for immediate exploration
    loadExample('water_tank');
  }, []);

  // Poll 3D Commissioning build job
  useEffect(() => {
    if (!buildJobId) return;
    let alive = true;
    const timer = window.setInterval(async () => {
      try {
        const r = await fetch(`/api/ai/jobs/${buildJobId}`);
        if (!r.ok) return;
        const data = await r.json();
        const job = data?.job;
        if (!job || !alive) return;
        setBuildProgress(job.progress ?? 0);
        setBuildLogs(job.logs ?? []);
        if (job.status === 'completed' && job.result?.scene_id) {
          window.clearInterval(timer);
          setBuildJobId(null);
          setBusy(false);
          setBusyMsg('');
          setSuccessMsg(`3D 虛擬試車環境已上架：${job.result.scene_name}`);
          onNotifyScenesChanged();
          onLaunch3DCommissioning(job.result.scene_id);
        } else if (job.status === 'failed') {
          window.clearInterval(timer);
          setBuildJobId(null);
          setBusy(false);
          setBusyMsg('');
          setErrorMsg(job.error || '3D 建廠失敗');
        }
      } catch {
        // Keep polling transiently
      }
    }, 1500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [buildJobId, onLaunch3DCommissioning, onNotifyScenesChanged]);

  const applyCheckPayload = (d: any) => {
    if (d.spec) {
      setSpec(d.spec);
      setSpecJsonText(JSON.stringify(d.spec, null, 2));
      setUnitIdx((prev) => (prev < (d.spec.units?.length ?? 0) ? prev : 0));
      const ans: Record<string, string> = {};
      for (const u of d.spec.units ?? []) {
        for (const q of u.open_questions ?? []) {
          ans[q.id] = q.answer ?? '';
        }
      }
      setQaAnswers(ans);
    }
    setSpecHash(d.spec_hash ?? '');
    setPercent(d.percent ?? 0);
    setFilled(d.filled ?? 0);
    setTotal(d.total ?? 0);
    setSpecIssues(d.issues ?? []);
    setSignoffState(d.signoff_state ?? 'unsigned');
    setSignoffMsg(d.signoff_message ?? '規格尚未簽核');
    setRackSuggestion(d.recommended_rack ?? null);
    setRevertedItems(Array.isArray(d.reverted) ? d.reverted : []);
    setSpecPlan(d.plan ?? d.spec?.plan ?? null);
    setPlanStale(Boolean(d.plan_stale));
    setAnalogScales(d.analog_scales && typeof d.analog_scales === 'object' ? d.analog_scales : {});
    setTimeScalePlan(d.time_scale_plan ?? null);
  };

  const runSpecCheck = async (targetSpec: ControlSpec) => {
    setErrorMsg('');
    try {
      const r = await fetch('/api/spec/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spec: targetSpec }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '規格檢查失敗');
      applyCheckPayload(d);
    } catch (e: any) {
      setErrorMsg(e.message || String(e));
    }
  };

  const loadExample = async (exampleId: string) => {
    if (!exampleId) return;
    setErrorMsg('');
    setSuccessMsg('');
    setProgramIssues([]);
    setProgramOk(null);
    setArtifacts(null);
    try {
      const r = await fetch(`/api/spec/example/${encodeURIComponent(exampleId)}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '載入範例失敗');
      if (typeof d.spec?.requirement === 'string' && d.spec.requirement.trim()) {
        setRequirement(d.spec.requirement);
      } else if (typeof d.spec?.project === 'string' && d.spec.project.trim()) {
        const desc = d.spec?.units?.[0]?.description ? `：${d.spec.units[0].description}` : '';
        setRequirement(`${d.spec.project}${desc}`);
      }
      setStCode(d.st_code || '');
      await runSpecCheck(d.spec);
      if (d.st_code) {
        await checkProgramWithSpec(d.spec, d.st_code);
      }
      setSuccessMsg(`已載入範例規格：${d.spec?.project || exampleId}`);
    } catch (e: any) {
      setErrorMsg(e.message || String(e));
    }
  };

  const handleDraftSpec = async () => {
    setBusy(true);
    setBusyMsg('AI 正在拆解需求並建立控制規格草稿（未指定數值將標為 TBD）...');
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const r = await fetch('/api/spec/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requirement, provider, model: model || undefined }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || 'AI 規格草稿產生失敗');
      applyCheckPayload(d);
      setStCode('');
      setProgramIssues([]);
      setProgramOk(null);
      setScenarioCheck(null);
      setTab('qa');
      const retryNote = Array.isArray(d.retries) && d.retries.length > 0 ? ` · 自動重試 ${d.retries.length} 次` : '';
      setSuccessMsg(`已產生規格草稿（完整度 ${d.percent}% · 耗時 ${d.elapsed_s}s${retryNote}）`);
    } catch (e: any) {
      setErrorMsg(e.message || String(e));
    } finally {
      setBusy(false);
      setBusyMsg('');
    }
  };

  const handleRefineSpec = async (useLlm = true) => {
    if (!spec) return;
    setBusy(true);
    setBusyMsg(useLlm ? '正在套用回答 / 修改指示並 AI 重整控制規格...' : '正在以確定性規則將 Q&A 回答寫回規格...');
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const r = await fetch('/api/spec/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spec,
          answers: qaAnswers,
          instruction: refineInstruction,
          provider,
          model: model || undefined,
          use_llm: useLlm,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '規格重整失敗');
      applyCheckPayload(d);
      setRefineInstruction('');
      const rvCount = Array.isArray(d.reverted) ? d.reverted.length : 0;
      const retryNote = Array.isArray(d.retries) && d.retries.length > 0 ? ` · 自動重試 ${d.retries.length} 次` : '';
      setSuccessMsg(
        `規格已更新（完整度 ${d.percent}% · 耗時 ${d.elapsed_s}s${rvCount > 0 ? ` · 攔截 ${rvCount} 項無來源數值` : ''}${retryNote}）`
      );
    } catch (e: any) {
      setErrorMsg(e.message || String(e));
    } finally {
      setBusy(false);
      setBusyMsg('');
    }
  };

  const handleSignSpec = async () => {
    if (!spec) return;
    if (!signerName.trim()) {
      setErrorMsg('請先輸入簽核人姓名');
      return;
    }
    setErrorMsg('');
    try {
      const r = await fetch('/api/spec/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spec, by: signerName.trim() }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '簽核失敗');
      applyCheckPayload(d);
      setSuccessMsg(`規格已簽核鎖定（雜湊 ${d.spec_hash}）`);
    } catch (e: any) {
      setErrorMsg(e.message || String(e));
    }
  };

  const checkProgramWithSpec = async (targetSpec: ControlSpec, code: string) => {
    const r = await fetch('/api/spec/check_program', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ spec: targetSpec, st_code: code, unit_name: targetSpec.units?.[unitIdx]?.name || targetSpec.units?.[0]?.name }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || '程式一致性檢查失敗');
    setProgramOk(d.ok);
    setProgramIssues(d.issues ?? []);
    return d;
  };

  const handleGenerateST = async () => {
    if (!spec) return;
    setBusy(true);
    setBusyMsg('正在依控制規格產生 ST 並執行靜態/安全/極性三重檢查...');
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const r = await fetch('/api/spec/generate_st', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spec,
          unit_name: unit?.name,
          provider,
          model: model || undefined,
          profile: 'siemens-s7-1200',
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '依規格產生 ST 失敗');
      setStCode(d.st_code || '');
      setProgramOk(Boolean(d.check?.ok));
      setProgramIssues(d.check?.issues ?? []);
      setTab('st');
      const retryNote = Array.isArray(d.retries) && d.retries.length > 0 ? ` · 自動重試 ${d.retries.length} 次` : '';
      setSuccessMsg(
        d.check?.ok
          ? `ST 產生並通過三重檢查（自動修復 ${d.repairs} 次${retryNote}）`
          : `ST 已產生，但仍有 ${d.check?.error_count ?? 0} 個錯誤待修正${retryNote}`
      );
    } catch (e: any) {
      setErrorMsg(e.message || String(e));
    } finally {
      setBusy(false);
      setBusyMsg('');
    }
  };

  const handleCheckSTOnly = async () => {
    if (!spec || !stCode.trim()) return;
    setErrorMsg('');
    try {
      const d = await checkProgramWithSpec(spec, stCode);
      setTab('st');
      setSuccessMsg(d.ok ? 'ST 與控制規格一致性檢查通過 (0 錯誤)' : `發現 ${d.error_count} 個錯誤、${d.warning_count} 個警告`);
    } catch (e: any) {
      setErrorMsg(e.message || String(e));
    }
  };

  const handleDeriveArtifacts = async () => {
    if (!spec) return;
    setErrorMsg('');
    try {
      const r = await fetch('/api/spec/artifacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spec, unit_name: unit?.name }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '衍生資產失敗');
      setArtifacts(d);
      setTab('artifacts');
    } catch (e: any) {
      setErrorMsg(e.message || String(e));
    }
  };

  const handleReplanRack = async () => {
    if (!spec) return;
    setErrorMsg('');
    try {
      const r = await fetch('/api/spec/replan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spec }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '重算機架失敗');
      applyCheckPayload(d);
      setSuccessMsg((d.replan_notes || []).join('；') || '已依最新 I/O 重新規劃 S7-1200 機架');
    } catch (e: any) {
      setErrorMsg(e.message || String(e));
    }
  };

  const handleSpecToWorkspace = async () => {
    if (!spec) return;
    setErrorMsg('');
    try {
      const r = await fetch('/api/spec/to_workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spec, program: 'Main' }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '轉換多 POU 工作區失敗');
      setExternalWorkspace({
        label: spec.project || 'Spec',
        pous: Array.isArray(d.pous) ? d.pous : [],
        warnings: Array.isArray(d.warnings) ? d.warnings : [],
      });
      setTab('workspace');
      setSuccessMsg(`已依控制規格建立 ${(d.pous || []).length} 個 POU 骨架`);
    } catch (e: any) {
      setErrorMsg(e.message || String(e));
    }
  };

  const handleExport = async (fmt: string) => {
    if (!stCode.trim()) {
      setErrorMsg('請先產生或貼入 ST 程式再執行匯出');
      return;
    }
    setErrorMsg('');
    try {
      const r = await fetch('/api/export/bundle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ st_code: stCode, format: fmt, control_spec: spec, unit_name: unit?.name }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '匯出失敗');
      const blob = new Blob([d.content], { type: d.mime || 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = d.filename;
      a.click();
      URL.revokeObjectURL(url);
      setSuccessMsg(`已匯出 ${d.filename}（${d.size_bytes} bytes）`);
    } catch (e: any) {
      setErrorMsg(e.message || String(e));
    }
  };

  const handleLaunch3D = async () => {
    if (!spec) return;
    setBusy(true);
    setBusyMsg('正在將控制規格、ST 與機架交給 3D 虛擬試車四階段建廠管線...');
    setErrorMsg('');
    setSuccessMsg('');
    setBuildProgress(5);
    setBuildLogs(['[  5%] 啟動整合式 3D 虛擬試車建置任務...']);
    try {
      const r = await fetch('/api/ai/custom_scene/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requirement: `${spec.project}\n${unit?.description || ''}\n${requirement}`.trim(),
          provider,
          model: model || undefined,
          st_code: spec.units.length <= 1 && stCode.trim() ? stCode.trim() : undefined,
          control_spec: spec,
          rack_config: rackSuggestion ? { name: rackSuggestion.name, cpu: rackSuggestion.cpu, slots: rackSuggestion.slots } : undefined,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '無法啟動 3D 建廠任務');
      setBuildJobId(d.job_id);
    } catch (e: any) {
      setBusy(false);
      setBusyMsg('');
      setErrorMsg(e.message || String(e));
    }
  };

  const updateUnit = (updater: (u: SpecUnit) => SpecUnit) => {
    if (!spec || !unit) return;
    const nextSpec: ControlSpec = {
      ...spec,
      units: spec.units.map((u, idx) => (idx === unitIdx ? updater(u) : u)),
    };
    setSpec(nextSpec);
    setSpecJsonText(JSON.stringify(nextSpec, null, 2));
    if (signoffState === 'valid') {
      setSignoffState('stale');
      setSignoffMsg('規格已修改，原簽核雜湊已失效，請重新簽核');
    }
  };

  const applyJsonText = () => {
    try {
      const parsed = JSON.parse(specJsonText) as ControlSpec;
      runSpecCheck(parsed);
      setSuccessMsg('已套用 JSON 並重新執行完整度檢查');
    } catch (e: any) {
      setErrorMsg(`JSON 格式錯誤：${e.message}`);
    }
  };

  return (
    <div className="spec-studio">
      {/* Top Intake Bar */}
      <div className="spec-intake-bar">
        <div className="spec-intake-row">
          <div className="spec-title-block">
            <div className="spec-kicker">
              PLC_ST_AUTO CORE · {coreMeta?.upstream_short_commit ?? 'loading'} ({coreMeta?.source_mode ?? 'vendored'}) · E13+E14+E15
            </div>
            <h2 className="spec-heading">控制規格定義、AI 訪談與工程設計中心</h2>
          </div>

          <div className="spec-intake-tools">
            <select
              className="spec-select"
              defaultValue=""
              onChange={(e) => e.target.value && loadExample(e.target.value)}
              aria-label="載入範例規格"
            >
              <option value="">載入範例規格...</option>
              {examples.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  [{ex.source === 'custom_scene' ? '3D' : 'STD'}] {ex.project}
                </option>
              ))}
            </select>

            <select
              className="spec-select"
              value={provider}
              onChange={(e) => {
                const p = providers.find((x) => x.id === e.target.value);
                setProvider(e.target.value);
                setModel(p?.default_model || '');
              }}
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} {p.has_env_key ? '(OK)' : '(無金鑰)'}
                </option>
              ))}
            </select>

            <select className="spec-select" value={model} onChange={(e) => setModel(e.target.value)}>
              {(activeProvider?.models ?? []).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="spec-req-row">
          <textarea
            className="spec-req-input"
            rows={2}
            value={requirement}
            onChange={(e) => setRequirement(e.target.value)}
            placeholder="輸入客戶建廠或產線需求（例如：2×3 立體倉儲堆垛機、閃蒸式地熱發電廠、四工位鑽孔站）..."
          />
          <button className="spec-btn primary" disabled={busy || !requirement.trim()} onClick={handleDraftSpec}>
            AI 產生規格草稿
          </button>
        </div>

        {(errorMsg || successMsg || busyMsg) && (
          <div className={`spec-banner ${errorMsg ? 'err' : busyMsg ? 'busy' : 'ok'}`}>
            {busyMsg && <span className="spec-spinner" />}
            <span>{errorMsg || busyMsg || successMsg}</span>
            {buildJobId && <span className="spec-prog-badge">{buildProgress}%</span>}
          </div>
        )}
      </div>

      {/* Main Split Workspace */}
      <div className="spec-body">
        <div className="spec-main">
          {spec && spec.units.length > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>控制單元 ({spec.units.length})：</span>
              {spec.units.map((u, idx) => (
                <button
                  key={u.name}
                  className={`spec-btn mini ${idx === unitIdx ? 'primary' : ''}`}
                  onClick={() => setUnitIdx(idx)}
                >
                  {u.name} ({u.io?.length ?? 0} IO)
                </button>
              ))}
            </div>
          )}
          <div className="spec-tabs">
            {(
              [
                ['io', `I/O 與極性 (${unit?.io?.length ?? 0})`],
                ['params', `設定值與逾時 (${(unit?.setpoints?.length ?? 0) + (unit?.timeouts?.length ?? 0)})`],
                ['logic', `順序與互鎖 (${unit?.interlocks?.length ?? 0})`],
                ['safety', `安全責任 (${unit?.safety_functions?.length ?? 0})`],
                ['qa', `待確認問題 (${unit?.open_questions?.length ?? 0})`],
                ['st', 'ST 程式與匯出'],
                ['artifacts', '派生資產 (E14)'],
                ['scenario', '情境與覆蓋率'],
                ['rag', 'SOP 文件 RAG'],
                ['workspace', '多 POU 工作區'],
                ['ld_builder', 'LD → ST 階梯圖'],
                ['import_back', '反向驗收 (TIA)'],
                ['json', '規格 JSON'],
              ] as Array<[SpecTab, string]>
            ).map(([k, lbl]) => (
              <button key={k} className={`spec-tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
                {lbl}
              </button>
            ))}
          </div>

          <div className="spec-panel">
            {tab === 'rag' ? (
              <RAGDocsTab
                onApplyContext={(ctx) => {
                  setRequirement((prev) => `${prev}\n\n【參考廠內 SOP】\n${ctx}`.trim());
                  setSuccessMsg('已將 SOP 檢索結果附入客戶需求欄，可直接點選「AI 產生規格草稿」');
                }}
              />
            ) : tab === 'scenario' ? (
              <ScenarioRunnerTab
                stCode={stCode}
                derivedSkeleton={artifacts?.scenario_skeleton ?? null}
                contextSignature={`${specHash}:${JSON.stringify(analogScales)}`}
                onScenarioResult={(payload) => setScenarioCheck(payload)}
              />
            ) : tab === 'workspace' ? (
              <MultiPOUWorkspaceTab
                externalWorkspace={externalWorkspace}
                onMergedST={(merged) => {
                  setStCode(merged);
                  setTab('st');
                  setSuccessMsg('已將多 POU 合併後程式送入 ST 編輯與匯出頁籤');
                }}
              />
            ) : tab === 'ld_builder' ? (
              <LadderBuilderTab
                currentST={stCode}
                onCompiledST={(code) => {
                  setStCode(code);
                  setTab('st');
                  setSuccessMsg('已將視覺化階梯圖確定性編譯為 ST 並載入編輯器！');
                }}
              />
            ) : tab === 'import_back' ? (
              <ImportBackTab
                baselineST={stCode}
                controlSpec={spec}
                unitName={unit?.name}
                onApplySTToEditor={(code) => {
                  setStCode(code);
                  setTab('st');
                  setSuccessMsg('已採納現場修改版 ST 至編輯器（無需重跑 AI）');
                }}
              />
            ) : !unit ? (
              <div className="spec-empty">請先載入範例規格，或輸入客戶需求點選「AI 產生規格草稿」。</div>
            ) : tab === 'io' ? (
              <div className="spec-table-wrap">
                <table className="spec-table">
                  <thead>
                    <tr>
                      <th>名稱</th>
                      <th>型別</th>
                      <th>方向</th>
                      <th>位址</th>
                      <th>接點</th>
                      <th>TRUE 代表</th>
                      <th>斷線值</th>
                      <th>安全層級</th>
                      <th>說明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unit.io.map((r, i) => (
                      <tr key={i}>
                        <td className="mono">{r.name}</td>
                        <td>{r.type}</td>
                        <td>{r.direction}</td>
                        <td className="mono">{r.address || '—'}</td>
                        <td>
                          <select
                            className={`spec-cell-sel ${r.contact === 'NC' ? 'nc' : ''}`}
                            value={r.contact || ''}
                            onChange={(e) =>
                              updateUnit((u) => {
                                const io = [...u.io];
                                io[i] = { ...io[i], contact: e.target.value };
                                return { ...u, io };
                              })
                            }
                          >
                            <option value="">—</option>
                            <option value="NO">NO</option>
                            <option value="NC">NC</option>
                          </select>
                        </td>
                        <td>{r.active || '—'}</td>
                        <td className="mono">{r.fail_state || '—'}</td>
                        <td>
                          <select
                            className="spec-cell-sel"
                            value={r.safety || 'none'}
                            onChange={(e) =>
                              updateUnit((u) => {
                                const io = [...u.io];
                                io[i] = { ...io[i], safety: e.target.value };
                                return { ...u, io };
                              })
                            }
                          >
                            <option value="none">none</option>
                            <option value="backup">backup</option>
                            <option value="hardwired">hardwired</option>
                          </select>
                        </td>
                        <td>{r.comment || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : tab === 'params' ? (
              <div className="spec-sections">
                <h4>設定值 (Setpoints)</h4>
                <table className="spec-table">
                  <thead>
                    <tr>
                      <th>常數名稱</th>
                      <th>數值</th>
                      <th>單位</th>
                      <th>回差</th>
                      <th>來源</th>
                      <th>說明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unit.setpoints.map((s, i) => (
                      <tr key={i}>
                        <td className="mono">{s.name}</td>
                        <td>
                          <input
                            className="spec-cell-input"
                            type="number"
                            value={typeof s.value === 'number' ? s.value : ''}
                            placeholder="TBD"
                            onChange={(e) =>
                              updateUnit((u) => {
                                const sp = [...u.setpoints];
                                const val = e.target.value === '' ? null : Number(e.target.value);
                                sp[i] = { ...sp[i], value: val, source: val === null ? 'tbd' : 'user' };
                                return { ...u, setpoints: sp };
                              })
                            }
                          />
                        </td>
                        <td>{s.unit || '—'}</td>
                        <td>{typeof s.hysteresis === 'number' ? s.hysteresis : s.hysteresis || '—'}</td>
                        <td>
                          <span className={`src-pill ${s.source || 'tbd'}`}>{s.source || 'tbd'}</span>
                        </td>
                        <td>{s.comment || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <h4 style={{ marginTop: 18 }}>逾時設定 (Timeouts)</h4>
                <table className="spec-table">
                  <thead>
                    <tr>
                      <th>逾時名稱</th>
                      <th>秒數 (s)</th>
                      <th>來源</th>
                      <th>說明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unit.timeouts.map((t, i) => (
                      <tr key={i}>
                        <td className="mono">{t.name}</td>
                        <td>
                          <input
                            className="spec-cell-input"
                            type="number"
                            value={typeof t.seconds === 'number' ? t.seconds : ''}
                            placeholder="TBD"
                            onChange={(e) =>
                              updateUnit((u) => {
                                const to = [...u.timeouts];
                                const val = e.target.value === '' ? null : Number(e.target.value);
                                to[i] = { ...to[i], seconds: val, source: val === null ? 'tbd' : 'user' };
                                return { ...u, timeouts: to };
                              })
                            }
                          />
                        </td>
                        <td>
                          <span className={`src-pill ${t.source || 'tbd'}`}>{t.source || 'tbd'}</span>
                        </td>
                        <td>{t.comment || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : tab === 'logic' ? (
              <div className="spec-sections">
                <h4>啟停與自動順序 (Sequences)</h4>
                {unit.sequences.map((seq, i) => (
                  <div key={i} className="spec-card">
                    <strong>{seq.name}</strong>
                    <ol className="spec-seq-list">
                      {seq.steps.map((st, idx) => (
                        <li key={idx}>{st}</li>
                      ))}
                    </ol>
                  </div>
                ))}

                <h4 style={{ marginTop: 16 }}>硬互鎖條件 (Interlocks — 每掃描週期成立)</h4>
                <table className="spec-table">
                  <thead>
                    <tr>
                      <th>名稱</th>
                      <th>ST 布林運算式</th>
                      <th>來源</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unit.interlocks.map((il, i) => (
                      <tr key={i}>
                        <td>{il.name}</td>
                        <td className="mono">{il.expr}</td>
                        <td>
                          <span className={`src-pill ${il.source || 'tbd'}`}>{il.source || 'tbd'}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : tab === 'safety' ? (
              <div className="spec-sections">
                <div className="spec-warn-box">
                  本工具產生之 PLC 程式為非安全等級（Non-Safety-Rated）。急停、光柵與超速/超溫跳脫必須由認證安全繼電器或安全 PLC 實作，主控 PLC 僅為功能層備援。
                </div>
                <table className="spec-table">
                  <thead>
                    <tr>
                      <th>安全功能</th>
                      <th>責任歸屬</th>
                      <th>關聯 I/O</th>
                      <th>說明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unit.safety_functions.map((sf, i) => (
                      <tr key={i}>
                        <td>
                          <strong>{sf.name}</strong>
                        </td>
                        <td>
                          <span className={`src-pill ${sf.responsibility === 'plc_backup' ? 'doc' : 'user'}`}>
                            {sf.responsibility}
                          </span>
                        </td>
                        <td className="mono">{(sf.io || []).join(', ')}</td>
                        <td>{sf.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : tab === 'qa' ? (
              <div className="spec-sections">
                {revertedItems.length > 0 && (
                  <div className="spec-warn-box" style={{ marginBottom: 12 }}>
                    <strong>E15 確定性防幻覺把關：已將 {revertedItems.length} 項缺少需求原文引述 (quote) 的 AI 推測值改回 TBD</strong>
                    <ul style={{ margin: '6px 0 0 18px', fontSize: 12 }}>
                      {revertedItems.slice(0, 8).map((rv, idx) => (
                        <li key={idx}>
                          <span className="mono">{rv.item}</span> ({rv.field}={String(rv.llm_value)}) — {rv.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {specPlan?.external_inputs && specPlan.external_inputs.length > 0 && (
                  <div className="spec-card" style={{ marginBottom: 12 }}>
                    <strong>需由製程 / 專業工程師提供（不在控制系統自動範圍內）</strong>
                    <ul style={{ margin: '6px 0 0 18px', fontSize: 12 }}>
                      {specPlan.external_inputs.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <h4>待確認問題清單 (Open Questions)</h4>
                {unit.open_questions.length === 0 ? (
                  <p className="spec-muted">目前無待確認問題。</p>
                ) : (
                  unit.open_questions.map((q) => (
                    <div key={q.id} className="spec-qa-card">
                      <div className="spec-qa-q">
                        <span className="spec-qa-id">{q.id}</span>
                        <span>{q.question}</span>
                      </div>
                      <input
                        className="spec-qa-input"
                        value={qaAnswers[q.id] ?? ''}
                        onChange={(e) => setQaAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                        placeholder="輸入業主確認之數值、極性或條件..."
                      />
                    </div>
                  ))
                )}

                <h4 style={{ marginTop: 14 }}>增量修訂指示（加站 / 加感測器 / 改邏輯）</h4>
                <textarea
                  className="spec-req-input"
                  rows={2}
                  value={refineInstruction}
                  onChange={(e) => setRefineInstruction(e.target.value)}
                  placeholder="例：新增一組出口流量計 AI、將逾時改為 30 秒、增加超壓洩壓互鎖..."
                />
                <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="spec-btn" disabled={busy} onClick={() => handleRefineSpec(false)}>
                    快速寫回 Q&A 回答（確定性 / 免呼叫 AI）
                  </button>
                  <button className="spec-btn primary" disabled={busy} onClick={() => handleRefineSpec(true)}>
                    套用回答並 AI 重整規格
                  </button>
                </div>
              </div>
            ) : tab === 'st' ? (
              <div className="spec-sections">
                <div className="spec-st-toolbar">
                  <button className="spec-btn primary" disabled={busy} onClick={handleGenerateST}>
                    依規格產生 ST（含自修）
                  </button>
                  <button className="spec-btn" disabled={!stCode.trim()} onClick={handleCheckSTOnly}>
                    檢查 ST 與規格一致性
                  </button>
                  <div className="spec-export-row">
                    {EXPORT_FORMATS.map((f) => (
                      <button
                        key={f.id}
                        className="spec-btn mini"
                        disabled={!stCode.trim()}
                        onClick={() => handleExport(f.id)}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {programOk !== null && (
                  <div className={`spec-banner ${programOk ? 'ok' : 'err'}`} style={{ marginBottom: 8 }}>
                    {programOk
                      ? `靜態 + 安全 + 規格一致性檢查通過（警告 ${programIssues.filter((i) => i.severity === 'warning').length} 項）`
                      : `未通過：共 ${programIssues.filter((i) => i.severity === 'error').length} 個錯誤`}
                  </div>
                )}

                {(() => {
                  const curSig = `${specHash}:${JSON.stringify(analogScales)}`;
                  if (!scenarioCheck) {
                    return (
                      <div className="rail-sub" style={{ marginBottom: 8 }}>
                        情境測試狀態：<span className="src-pill doc">尚未執行</span>（匯出前可至「情境與覆蓋率」頁籤驗證）
                      </div>
                    );
                  }
                  const isStale = scenarioCheck.stCode !== stCode || scenarioCheck.signature !== curSig;
                  if (isStale) {
                    return (
                      <div className="rail-sub" style={{ marginBottom: 8, color: '#b45309' }}>
                        情境測試狀態：<span className="src-pill tbd">已過期</span>（ST 程式或規格/機架量程已變更，建議重新執行）
                      </div>
                    );
                  }
                  const ok = Boolean(scenarioCheck.result?.ok);
                  const passed = Number(scenarioCheck.result?.passed ?? 0);
                  const totalSteps = Number(scenarioCheck.result?.total ?? 0);
                  return (
                    <div className="rail-sub" style={{ marginBottom: 8 }}>
                      情境測試狀態：
                      <span className={`src-pill ${ok ? 'user' : 'tbd'}`}>
                        {ok ? `通過 (${passed}/${totalSteps})` : `未通過 (${passed}/${totalSteps})`}
                      </span>
                    </div>
                  );
                })()}

                <textarea
                  className="spec-code-editor"
                  value={stCode}
                  onChange={(e) => setStCode(e.target.value)}
                  placeholder="點選「依規格產生 ST」或直接貼上 ST 程式碼..."
                />

                {programIssues.length > 0 && (
                  <div className="spec-issue-list">
                    {programIssues.map((iss, idx) => (
                      <div key={idx} className={`spec-issue ${iss.severity}`}>
                        <span className="iss-badge">{iss.source || iss.severity}</span>
                        {iss.feedback && <span className="iss-badge" style={{ background: '#fef3c7', color: '#92400e', borderColor: '#f59e0b' }}>建議修正</span>}
                        <span className="mono">L{iss.line ?? 0}</span>
                        <span>{iss.msg}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : tab === 'artifacts' ? (
              <div className="spec-sections">
                {!artifacts ? (
                  <div className="spec-empty">
                    <button className="spec-btn primary" onClick={handleDeriveArtifacts}>
                      立即由規格衍生 E14 驗證資產
                    </button>
                  </div>
                ) : (
                  <>
                    <h4>1. 極性點位表 CSV</h4>
                    <pre className="spec-pre">{artifacts.tags_csv}</pre>
                    <h4>2. 安全責任與極性檢核卡</h4>
                    <div className="spec-issue-list">
                      {(artifacts.safety_assumptions || []).map((a, i) => (
                        <div key={i} className="spec-issue info">
                          <span className="iss-badge">{a.category}</span>
                          <span>{a.detail}</span>
                        </div>
                      ))}
                    </div>
                    <h4>3. 自動衍生情境骨架與逐週期不變式 (JSON)</h4>
                    <pre className="spec-pre">{JSON.stringify(artifacts.scenario_skeleton, null, 2)}</pre>
                    <h4>4. Authoritative Prompt 區塊</h4>
                    <pre className="spec-pre">{artifacts.prompt_block}</pre>
                  </>
                )}
              </div>
            ) : (
              <div className="spec-sections">
                <div style={{ marginBottom: 8 }}>
                  <button className="spec-btn primary" onClick={applyJsonText}>
                    套用 JSON 並重新檢查
                  </button>
                </div>
                <textarea
                  className="spec-code-editor"
                  value={specJsonText}
                  onChange={(e) => setSpecJsonText(e.target.value)}
                />
              </div>
            )}
          </div>
        </div>

        {/* Right Inspector Rail */}
        <aside className="spec-rail">
          <div className="spec-rail-card">
            <div className="rail-hdr">
              <span>規格完整度</span>
              <strong className={percent >= 100 ? 'ok-txt' : 'warn-txt'}>{percent.toFixed(0)}%</strong>
            </div>
            <div className="spec-progress-track">
              <div className="spec-progress-fill" style={{ width: `${Math.min(100, percent)}%` }} />
            </div>
            <div className="rail-sub">
              已填寫 {filled} / {total} 欄位 · 雜湊 <span className="mono">{specHash || '—'}</span>
            </div>
            <button
              className="spec-btn full"
              style={{ marginTop: 8 }}
              disabled={!spec}
              onClick={() => spec && runSpecCheck(spec)}
            >
              重新檢查完整度
            </button>

            <div className="spec-issue-scroll">
              {specIssues.map((iss, i) => (
                <div key={i} className={`spec-issue ${iss.severity}`}>
                  <span className="iss-badge">{iss.severity}</span>
                  <span>
                    {iss.item ? <strong>{iss.item}: </strong> : null}
                    {iss.msg}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="spec-rail-card">
            <div className="rail-hdr">
              <span>建議 S7-1200 機架</span>
              {rackSuggestion?.io_summary && (
                <span className="mono rail-io">
                  DI{rackSuggestion.io_summary.DI}/DQ{rackSuggestion.io_summary.DQ}/AI{rackSuggestion.io_summary.AI}/AQ
                  {rackSuggestion.io_summary.AQ}
                </span>
              )}
            </div>
            {rackSuggestion ? (
              <div className="rack-rec-list">
                <div className="rack-rec-item cpu">
                  Slot 1 · {typeof rackSuggestion.cpu === 'string' ? rackSuggestion.cpu : rackSuggestion.cpu?.model || 'CPU 1214C'}
                </div>
                {Object.entries(rackSuggestion.slots || {}).map(([slot, mod]) => (
                  <div key={slot} className="rack-rec-item">
                    Slot {slot} · {typeof mod === 'string' ? mod : (mod as any)?.model || JSON.stringify(mod)}
                  </div>
                ))}
              </div>
            ) : (
              <div className="rail-sub">載入規格後自動計算</div>
            )}
            {Object.keys(analogScales).length > 0 && (
              <div className="rail-sub" style={{ marginTop: 6, fontSize: 11 }}>
                類比工程換算：
                {Object.entries(analogScales)
                  .slice(0, 3)
                  .map(([addr, sc]) => `${addr} (${sc.eng_min}~${sc.eng_max}${sc.unit})`)
                  .join(' · ')}
              </div>
            )}
            {planStale && (
              <div className="rail-sub" style={{ marginTop: 6, color: '#b45309', fontWeight: 600 }}>
                ⚠ I/O 已異動，機架建議需重新規劃
              </div>
            )}
            <button
              className="spec-btn full"
              style={{ marginTop: 6 }}
              disabled={!spec}
              onClick={handleReplanRack}
            >
              {planStale ? '重新規劃機架 (含 20% 預留)' : '重算 S7-1200 機架'}
            </button>
          </div>

          <div className="spec-rail-card">
            <div className="rail-hdr">
              <span>規格簽核 (Hash Lock)</span>
              <span className={`src-pill ${signoffState === 'valid' ? 'user' : signoffState === 'stale' ? 'tbd' : 'doc'}`}>
                {signoffState}
              </span>
            </div>
            <div className="rail-sub" style={{ marginBottom: 6 }}>
              {signoffMsg}
            </div>
            <div className="sign-row">
              <input
                className="spec-cell-input"
                style={{ flex: 1 }}
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                placeholder="簽核人姓名"
              />
              <button className="spec-btn" disabled={!spec} onClick={handleSignSpec}>
                簽核
              </button>
            </div>
          </div>

          <div className="spec-rail-card action-card">
            {timeScalePlan && timeScalePlan.time_scale > 1 && (
              <div className="rail-sub" style={{ marginBottom: 6, color: '#0f5ea8', fontWeight: 600 }}>
                ⏱ 時間縮放協調：{timeScalePlan.reason}
              </div>
            )}
            <button className="spec-btn full" disabled={!spec} onClick={handleDeriveArtifacts}>
              產生 E14 派生資產（點位/情境/假設）
            </button>
            <button className="spec-btn full" disabled={!spec} onClick={handleSpecToWorkspace}>
              轉為多 POU 工作區骨架 (E16)
            </button>
            <button className="spec-btn primary full" disabled={busy || !spec} onClick={handleLaunch3D}>
              帶規格進入 3D 虛擬試車
            </button>
            {buildLogs.length > 0 && (
              <pre className="spec-build-log">{buildLogs.slice(-6).join('\n')}</pre>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
