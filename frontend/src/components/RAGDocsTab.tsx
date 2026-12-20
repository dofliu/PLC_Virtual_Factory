import React, { useEffect, useState } from 'react';

interface RAGDoc {
  name: string;
  chunks: number;
  sample?: boolean;
}

interface RAGHit {
  score: number;
  source: string;
  text: string;
}

interface RAGDocsTabProps {
  onApplyContext?: (ctx: string) => void;
}

export const RAGDocsTab: React.FC<RAGDocsTabProps> = ({ onApplyContext }) => {
  const [docs, setDocs] = useState<RAGDoc[]>([]);
  const [chunkCount, setChunkCount] = useState(0);
  const [docName, setDocName] = useState('custom_sop.md');
  const [docText, setDocText] = useState('');
  const [query, setQuery] = useState('急停與堵料處理規定');
  const [sampleQueries, setSampleQueries] = useState<string[]>([]);
  const [hits, setHits] = useState<RAGHit[]>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const refresh = async () => {
    try {
      const r = await fetch('/api/rag/status');
      const d = await r.json();
      setDocs(d.docs || []);
      setChunkCount(d.chunk_count || 0);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const loadSample = async () => {
    setErr('');
    try {
      const r = await fetch('/api/rag/sample', { method: 'POST' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '載入範例 SOP 失敗');
      setDocs(d.docs || []);
      setChunkCount(d.chunk_count || 0);
      setSampleQueries(
        (d.queries || []).map((q: any) => (typeof q === 'string' ? q : q.q || q.query || '')).filter(Boolean)
      );
      setMsg(`已載入範例廠內 SOP（新增 ${d.added} 份文件 · 共 ${d.chunk_count} 個切片）`);
    } catch (e: any) {
      setErr(e.message || String(e));
    }
  };

  const addDoc = async () => {
    if (!docText.trim()) return;
    setErr('');
    try {
      const r = await fetch('/api/rag/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: docName.trim() || 'custom_sop.md', text: docText }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '加入文件失敗');
      setDocs(d.docs || []);
      setChunkCount(d.chunk_count || 0);
      setDocText('');
      setMsg(`已加入「${docName}」（${d.added_chunks} 切片）`);
    } catch (e: any) {
      setErr(e.message || String(e));
    }
  };

  const doSearch = async (qOverride?: string) => {
    const q = (qOverride ?? query).trim();
    if (!q) return;
    if (qOverride !== undefined) setQuery(qOverride);
    setErr('');
    try {
      const r = await fetch('/api/rag/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, k: 4 }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || '檢索失敗');
      setHits(d.hits || []);
    } catch (e: any) {
      setErr(e.message || String(e));
    }
  };

  const clearAll = async () => {
    await fetch('/api/rag/clear', { method: 'POST' });
    setDocs([]);
    setChunkCount(0);
    setHits([]);
    setMsg('已清空文件索引');
  };

  return (
    <div className="spec-sections">
      <div className="adv-bar">
        <div>
          <strong>E9 · 廠內 SOP / 規範 RAG 文件中心</strong>
          <span className="adv-meta">
            已索引 {docs.length} 份文件 · {chunkCount} 個檢索切片（TF-IDF 向量檢索）
          </span>
        </div>
        <div className="adv-actions">
          <button className="spec-btn primary mini" onClick={loadSample}>
            載入廠內範例 SOP
          </button>
          <button className="spec-btn mini" onClick={clearAll} disabled={docs.length === 0}>
            清空索引
          </button>
        </div>
      </div>

      {msg && <div className="spec-banner ok">{msg}</div>}
      {err && <div className="spec-banner err">{err}</div>}

      {docs.length > 0 && (
        <div className="adv-chip-row">
          {docs.map((d) => (
            <span key={d.name} className="adv-doc-chip">
              {d.sample ? '[STD] ' : ''}
              {d.name} ({d.chunks})
            </span>
          ))}
        </div>
      )}

      <div className="adv-grid-2">
        <div className="spec-card">
          <strong>1. 檢索廠內規範</strong>
          <div className="adv-row" style={{ marginTop: 6 }}>
            <input
              className="spec-qa-input"
              style={{ flex: 1 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="輸入查詢關鍵字（例：急停、堵料、4-20mA）..."
            />
            <button className="spec-btn primary mini" onClick={() => doSearch()}>
              檢索
            </button>
          </div>
          {sampleQueries.length > 0 && (
            <div className="adv-chip-row" style={{ marginTop: 6 }}>
              {sampleQueries.slice(0, 6).map((sq) => (
                <button key={sq} className="mini-btn" onClick={() => doSearch(sq)}>
                  {sq}
                </button>
              ))}
            </div>
          )}
          <div className="spec-issue-list" style={{ marginTop: 8 }}>
            {hits.map((h, i) => (
              <div key={i} className="spec-card" style={{ marginBottom: 4, padding: '7px 9px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                  <strong className="mono">{h.source || `Hit ${i + 1}`}</strong>
                  <span className="src-pill doc">score {h.score}</span>
                </div>
                <div style={{ fontSize: 11.5, marginTop: 4, whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>
                  {h.text.slice(0, 280)}
                </div>
              </div>
            ))}
          </div>
          {hits.length > 0 && onApplyContext && (
            <button
              className="spec-btn mini"
              style={{ marginTop: 6 }}
              onClick={() => onApplyContext(hits.map((h) => `[${h.source}]\n${h.text}`).join('\n\n'))}
            >
              將檢索結果附入客戶需求欄
            </button>
          )}
        </div>

        <div className="spec-card">
          <strong>2. 新增自訂 SOP / 設備規範</strong>
          <input
            className="spec-qa-input"
            style={{ width: '100%', marginTop: 6 }}
            value={docName}
            onChange={(e) => setDocName(e.target.value)}
            placeholder="文件名稱（例：SOP-CV-03.md）"
          />
          <textarea
            className="spec-req-input"
            style={{ width: '100%', marginTop: 6, minHeight: 130 }}
            value={docText}
            onChange={(e) => setDocText(e.target.value)}
            placeholder="貼上廠內操作標準、互鎖規定、命名規範或客戶規格摘要..."
          />
          <button className="spec-btn primary mini" style={{ marginTop: 6 }} onClick={addDoc} disabled={!docText.trim()}>
            加入 RAG 索引
          </button>
        </div>
      </div>
    </div>
  );
};
