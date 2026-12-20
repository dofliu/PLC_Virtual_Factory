import React, { useEffect, useState } from 'react';

interface SceneItem {
  id: string;
  name: string;
  is_custom?: boolean;
}

interface VersionEntry {
  version_id: string;
  version_num?: number;
  timestamp?: string;
  instruction?: string;
  scope?: string;
  changed_files?: string[];
}

interface RefineSceneCardProps {
  scenes: SceneItem[];
  activeSceneId?: string;
  provider: string;
  model?: string;
  onRefined: (sceneId: string) => void;
}

export const RefineSceneCard: React.FC<RefineSceneCardProps> = ({
  scenes,
  activeSceneId,
  provider,
  model,
  onRefined,
}) => {
  const customScenes = scenes.filter((s) => Boolean(s.is_custom));
  const [targetId, setTargetId] = useState<string>('');
  const [scope, setScope] = useState<'auto' | '3d' | 'physics' | 'logic' | 'full'>('auto');
  const [instruction, setInstruction] = useState('');
  const [versions, setVersions] = useState<VersionEntry[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [logs, setLogs] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!targetId && customScenes.length > 0) {
      const preferred = customScenes.find((s) => s.id === activeSceneId) || customScenes[0];
      setTargetId(preferred.id);
    }
  }, [customScenes.length, activeSceneId]);

  const fetchVersions = async (sid: string) => {
    if (!sid) return;
    try {
      const r = await fetch(`/api/custom_cell/${encodeURIComponent(sid)}/versions`);
      if (!r.ok) return;
      const d = await r.json();
      setVersions(Array.isArray(d?.versions) ? d.versions : []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (targetId) fetchVersions(targetId);
  }, [targetId]);

  useEffect(() => {
    if (!jobId) return;
    let alive = true;
    const t = window.setInterval(async () => {
      try {
        const r = await fetch(`/api/ai/jobs/${jobId}`);
        if (!r.ok) return;
        const d = await r.json();
        const job = d?.job;
        if (!job || !alive) return;
        setProgress(job.progress ?? 0);
        setLogs(job.logs ?? []);
        if (job.status === 'completed') {
          window.clearInterval(t);
          setJobId(null);
          setInstruction('');
          setNotice(
            `修訂完成（範圍 ${job.result?.scope?.toUpperCase()} · 已備份 ${job.result?.backup_version_id} · 更新 ${(job.result?.changed_files || []).join(', ')}）`
          );
          fetchVersions(targetId);
          onRefined(targetId);
        } else if (job.status === 'failed') {
          window.clearInterval(t);
          setJobId(null);
          setError(job.error || '增量修訂失敗');
        }
      } catch {
        // ignore transient
      }
    }, 1500);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [jobId, targetId, onRefined]);

  const startRefine = async () => {
    if (!targetId || !instruction.trim()) return;
    setError('');
    setNotice('');
    setLogs([]);
    setProgress(5);
    try {
      const r = await fetch('/api/ai/custom_scene/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scene_id: targetId,
          instruction: instruction.trim(),
          scope,
          provider,
          model: model || undefined,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '無法啟動增量修訂');
      setJobId(d.job_id);
    } catch (e: any) {
      setError(e.message || String(e));
    }
  };

  const handleRollback = async (verId: string) => {
    if (!targetId) return;
    setError('');
    setNotice('');
    try {
      const r = await fetch(`/api/custom_cell/${encodeURIComponent(targetId)}/rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version_id: verId }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '還原失敗');
      setNotice(`已還原至快照 ${verId}`);
      onRefined(targetId);
    } catch (e: any) {
      setError(e.message || String(e));
    }
  };

  if (customScenes.length === 0) return null;

  return (
    <div className="refine-card">
      <div className="refine-hdr">
        <div>
          <strong>模式 C+ · 增量修訂既有產線（保留原架構 · 自動備份快照）</strong>
          <div className="refine-sub">
            針對已建立的 3D 產線直接下指令「加站 / 加感測器 / 改邏輯 / 調 3D」，自動判斷影響範圍並保留還原點。
          </div>
        </div>
      </div>

      <div className="refine-row">
        <select className="std-input" value={targetId} onChange={(e) => setTargetId(e.target.value)} disabled={!!jobId}>
          {customScenes.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.id})
            </option>
          ))}
        </select>

        <select
          className="std-input"
          value={scope}
          onChange={(e) => setScope(e.target.value as any)}
          disabled={!!jobId}
          style={{ maxWidth: 190 }}
        >
          <option value="auto">自動判斷影響範圍</option>
          <option value="3d">僅改 3D 外觀/護欄</option>
          <option value="physics">僅改物理參數/故障</option>
          <option value="logic">僅改 ST 運作邏輯</option>
          <option value="full">全四件套擴充(加站/加點位)</option>
        </select>
      </div>

      <div className="refine-row">
        <input
          className="std-input"
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          disabled={!!jobId}
          placeholder="例：將護欄改為高可見度安全黃並加上機台銘牌 / 加一站視覺檢測感測器..."
        />
        <button className="dlg-btn primary" disabled={!!jobId || !instruction.trim()} onClick={startRefine}>
          {jobId ? `修訂中 ${progress}%` : '開始增量修訂'}
        </button>
      </div>

      {error && <div className="refine-msg err">{error}</div>}
      {notice && <div className="refine-msg ok">{notice}</div>}
      {logs.length > 0 && <pre className="refine-log">{logs.slice(-5).join('\n')}</pre>}

      {versions.length > 0 && (
        <div className="refine-versions">
          <div className="refine-ver-title">歷史快照（點擊一鍵還原）：</div>
          {versions.slice(0, 4).map((v) => (
            <div key={v.version_id} className="refine-ver-item">
              <span className="mono">{v.version_id}</span>
              <span className="refine-ver-scope">{v.scope}</span>
              <span className="refine-ver-inst">{v.instruction}</span>
              <button type="button" className="mini-btn" disabled={!!jobId} onClick={() => handleRollback(v.version_id)}>
                還原
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
