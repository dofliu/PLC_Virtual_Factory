import React, { useEffect, useState } from 'react';
import { HilStatusInfo } from '../types/sceneState';
import { IconClose } from './Icons';

interface AdapterModalProps {
  open: boolean;
  currentMode: 'direct' | 'http' | 'modbus_hil' | 'opcua_hil';
  hilStatus?: HilStatusInfo | null;
  onClose: () => void;
  onSwitched: () => void;
}

export const AdapterModal: React.FC<AdapterModalProps> = ({
  open,
  currentMode,
  hilStatus,
  onClose,
  onSwitched,
}) => {
  const [mode, setMode] = useState<'direct' | 'http' | 'modbus_hil' | 'opcua_hil'>(currentMode);
  const [httpUrl, setHttpUrl] = useState('http://127.0.0.1:8765');
  const [modbusHost, setModbusHost] = useState('127.0.0.1');
  const [modbusPort, setModbusPort] = useState(502);
  const [modbusUnitId, setModbusUnitId] = useState(1);
  const [opcuaEndpoint, setOpcuaEndpoint] = useState('opc.tcp://127.0.0.1:4840');
  const [opcuaNs, setOpcuaNs] = useState(3);
  const [opcuaSecurityPolicy, setOpcuaSecurityPolicy] = useState<'None' | 'Basic256Sha256' | 'Aes128Sha256RsaOaep' | 'Aes256Sha256RsaPss'>('None');
  const [opcuaSecurityMode, setOpcuaSecurityMode] = useState<'None' | 'Sign' | 'SignAndEncrypt'>('SignAndEncrypt');
  const [opcuaUsername, setOpcuaUsername] = useState('');
  const [opcuaPassword, setOpcuaPassword] = useState('');
  const [opcuaClientCert, setOpcuaClientCert] = useState('');
  const [opcuaClientKey, setOpcuaClientKey] = useState('');
  const [opcuaServerCert, setOpcuaServerCert] = useState('');
  const [showCertPaths, setShowCertPaths] = useState(false);
  const [hilMode, setHilMode] = useState<'control' | 'monitor'>('control');
  const [gwInfo, setGwInfo] = useState<{ running: boolean; host?: string; port?: number; cycles?: number; tag_count?: number } | null>(null);
  const [opcuaGwInfo, setOpcuaGwInfo] = useState<{
    running: boolean;
    endpoint_url?: string;
    namespace_index?: number;
    cycles?: number;
    tag_count?: number;
    security_policy?: string;
    security_mode?: string;
    auth_required?: boolean;
  } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [msgKind, setMsgKind] = useState<'ok' | 'err'>('ok');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode(currentMode);
    if (hilStatus) {
      if (hilStatus.protocol === 'opcua' && hilStatus.endpoint_url) {
        setOpcuaEndpoint(hilStatus.endpoint_url);
        setOpcuaNs(hilStatus.unit_id ?? 3);
        if (hilStatus.security_policy) {
          setOpcuaSecurityPolicy(hilStatus.security_policy as any);
        }
        if (hilStatus.security_mode) {
          setOpcuaSecurityMode(hilStatus.security_mode as any);
        }
        if (hilStatus.username !== undefined) {
          setOpcuaUsername(hilStatus.username || '');
        }
      } else {
        setModbusHost(hilStatus.host || '127.0.0.1');
        setModbusPort(hilStatus.port || 502);
        setModbusUnitId(hilStatus.unit_id ?? 1);
      }
      setHilMode(hilStatus.hil_mode || 'control');
    }
    fetch('/api/hil/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.test_gateway) {
          setGwInfo(d.test_gateway);
          if (d.test_gateway.running && d.test_gateway.port && !hilStatus) {
            setModbusHost(d.test_gateway.host || '127.0.0.1');
            setModbusPort(d.test_gateway.port);
          }
        }
        if (d?.opcua_gateway) {
          setOpcuaGwInfo(d.opcua_gateway);
          if (d.opcua_gateway.running && d.opcua_gateway.endpoint_url && !hilStatus) {
            setOpcuaEndpoint(d.opcua_gateway.endpoint_url);
            setOpcuaNs(d.opcua_gateway.namespace_index ?? 3);
          }
        }
      })
      .catch(() => {});
  }, [open, currentMode]);

  if (!open) return null;

  const startTestGateway = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/hil/test_gateway/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: '127.0.0.1', port: 0 }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsgKind('err');
        setMsg(`啟動測試閘道失敗：${data.detail || res.statusText}`);
      } else {
        setGwInfo(data.gateway);
        setModbusHost(data.gateway.host || '127.0.0.1');
        setModbusPort(data.gateway.port);
        setMode('modbus_hil');
        setMsgKind('ok');
        setMsg(`已啟動本機 VirtualPLC Modbus TCP 閘道 (${data.gateway.host}:${data.gateway.port})，可直接套用連線！`);
      }
    } catch (e) {
      setMsgKind('err');
      setMsg(`啟動錯誤：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const startOpcUaTestGateway = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/hil/opcua_gateway/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: '127.0.0.1',
          port: 0,
          security_policy: opcuaSecurityPolicy,
          security_mode: opcuaSecurityPolicy === 'None' ? 'None' : opcuaSecurityMode === 'None' ? 'SignAndEncrypt' : opcuaSecurityMode,
          username: opcuaUsername.trim(),
          password: opcuaPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsgKind('err');
        setMsg(`啟動 OPC UA 閘道失敗：${data.detail || res.statusText}`);
      } else {
        setOpcuaGwInfo(data.gateway);
        setOpcuaEndpoint(data.gateway.endpoint_url);
        setOpcuaNs(data.gateway.namespace_index ?? 3);
        setMode('opcua_hil');
        setMsgKind('ok');
        const secDesc = data.gateway.security_policy && data.gateway.security_policy !== 'None'
          ? ` · ${data.gateway.security_policy}/${data.gateway.security_mode}`
          : '';
        const authDesc = data.gateway.auth_required ? ' · 帳密驗證' : '';
        setMsg(`已啟動本機 VirtualPLC OPC UA 閘道 (${data.gateway.endpoint_url}${secDesc}${authDesc})，可直接套用連線！`);
      }
    } catch (e) {
      setMsgKind('err');
      setMsg(`啟動錯誤：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/adapter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          http_url: httpUrl,
          modbus_host: modbusHost,
          modbus_port: Number(modbusPort) || 502,
          modbus_unit_id: Number(modbusUnitId) || 1,
          opcua_endpoint: opcuaEndpoint,
          opcua_ns: Number(opcuaNs) || 3,
          opcua_security_policy: opcuaSecurityPolicy,
          opcua_security_mode: opcuaSecurityPolicy === 'None' ? 'None' : opcuaSecurityMode === 'None' ? 'SignAndEncrypt' : opcuaSecurityMode,
          opcua_username: opcuaUsername.trim(),
          opcua_password: opcuaPassword,
          opcua_client_cert: opcuaClientCert.trim(),
          opcua_client_key: opcuaClientKey.trim(),
          opcua_server_cert: opcuaServerCert.trim(),
          hil_mode: hilMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsgKind('err');
        setMsg(`切換失敗：${data.detail || res.statusText}`);
      } else {
        setMsgKind('ok');
        const label =
          mode === 'opcua_hil'
            ? `OPC UA HIL (${opcuaEndpoint} · ${hilMode === 'control' ? '雙向閉環' : '唯讀監聽'})`
            : mode === 'modbus_hil'
            ? `Modbus TCP HIL (${modbusHost}:${modbusPort} · ${hilMode === 'control' ? '雙向閉環' : '唯讀監聽'})`
            : mode.toUpperCase();
        setMsg(`已切換至 ${label}`);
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
      <div className="dialog" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <h3>PLCAdapter 與即時 HIL 連線設定</h3>
            <p className="dialog-sub">支援本機 VirtualPLC、HTTP API、即時 Modbus TCP 與 OPC UA 硬體在環 (HIL)</p>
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

          <label className={`radio-opt ${mode === 'modbus_hil' ? 'selected' : ''}`}>
            <input
              type="radio"
              name="adapter"
              checked={mode === 'modbus_hil'}
              onChange={() => setMode('modbus_hil')}
            />
            <div>
              <div className="opt-title">ModbusHilPLCAdapter（即時 Modbus TCP HIL 連線）</div>
              <div className="opt-desc">
                依 HIL 暫存器映射表即時讀寫 Coil (1000+/0+) 與 Holding Register，支援實機 S7-1200 MB_SERVER 或本機閘道測試。
              </div>
            </div>
          </label>

          {mode === 'modbus_hil' && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid #bae6fd',
                background: '#f0f9ff',
                color: '#0f172a',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                overflow: 'hidden',
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 0.8fr', gap: 8 }}>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>Modbus TCP Host</span>
                  <input
                    type="text"
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    value={modbusHost}
                    onChange={(e) => setModbusHost(e.target.value)}
                  />
                </label>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>Port</span>
                  <input
                    type="number"
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    value={modbusPort}
                    onChange={(e) => setModbusPort(Number(e.target.value))}
                  />
                </label>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>Unit ID</span>
                  <input
                    type="number"
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    value={modbusUnitId}
                    onChange={(e) => setModbusUnitId(Number(e.target.value))}
                  />
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 8 }}>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>安全原則 (Security Policy)</span>
                  <select
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    value={opcuaSecurityPolicy}
                    onChange={(e) => {
                      const val = e.target.value as typeof opcuaSecurityPolicy;
                      setOpcuaSecurityPolicy(val);
                      if (val !== 'None' && opcuaSecurityMode === 'None') {
                        setOpcuaSecurityMode('SignAndEncrypt');
                      }
                    }}
                  >
                    <option value="None">None（明文匿名/開發測試）</option>
                    <option value="Basic256Sha256">Basic256Sha256（S7-1200 / CODESYS 標準）</option>
                    <option value="Aes128Sha256RsaOaep">Aes128Sha256RsaOaep</option>
                    <option value="Aes256Sha256RsaPss">Aes256Sha256RsaPss</option>
                  </select>
                </label>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>訊息安全模式</span>
                  <select
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    disabled={opcuaSecurityPolicy === 'None'}
                    value={opcuaSecurityPolicy === 'None' ? 'None' : opcuaSecurityMode}
                    onChange={(e) => setOpcuaSecurityMode(e.target.value as typeof opcuaSecurityMode)}
                  >
                    {opcuaSecurityPolicy === 'None' ? (
                      <option value="None">None</option>
                    ) : (
                      <>
                        <option value="SignAndEncrypt">SignAndEncrypt（簽章＋加密）</option>
                        <option value="Sign">Sign（僅簽章）</option>
                      </>
                    )}
                  </select>
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>使用者名稱（選填，留空=Anonymous）</span>
                  <input
                    type="text"
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    placeholder="例：plc_operator"
                    value={opcuaUsername}
                    onChange={(e) => setOpcuaUsername(e.target.value)}
                  />
                </label>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>密碼（選填）</span>
                  <input
                    type="password"
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    placeholder="OPC UA 密碼"
                    value={opcuaPassword}
                    onChange={(e) => setOpcuaPassword(e.target.value)}
                  />
                </label>
              </div>

              {opcuaSecurityPolicy !== 'None' && (
                <div style={{ fontSize: 11, color: '#3730a3' }}>
                  <button
                    type="button"
                    style={{ background: 'none', border: 'none', padding: 0, color: '#4338ca', cursor: 'pointer', fontWeight: 600, fontSize: 11 }}
                    onClick={() => setShowCertPaths((v) => !v)}
                  >
                    {showCertPaths ? '▾ 隱藏自訂 X.509 憑證路徑' : '▸ 指定自訂 X.509 憑證路徑（留空將自動產生本機自簽憑證）'}
                  </button>
                  {showCertPaths && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, marginTop: 6 }}>
                      <input
                        type="text"
                        className="std-input"
                        placeholder="Client Cert (.pem/.der)"
                        value={opcuaClientCert}
                        onChange={(e) => setOpcuaClientCert(e.target.value)}
                      />
                      <input
                        type="text"
                        className="std-input"
                        placeholder="Client Key (.pem)"
                        value={opcuaClientKey}
                        onChange={(e) => setOpcuaClientKey(e.target.value)}
                      />
                      <input
                        type="text"
                        className="std-input"
                        placeholder="Server Cert (選填)"
                        value={opcuaServerCert}
                        onChange={(e) => setOpcuaServerCert(e.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 12, flexWrap: 'wrap' }}>
                <span style={{ color: '#475569', fontWeight: 600 }}>HIL 同步模式：</span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: '#0f172a' }}>
                  <input
                    type="radio"
                    name="hilMode"
                    checked={hilMode === 'control'}
                    onChange={() => setHilMode('control')}
                  />
                  <span>雙向閉環接管 (Control)</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: '#0f172a' }}>
                  <input
                    type="radio"
                    name="hilMode"
                    checked={hilMode === 'monitor'}
                    onChange={() => setHilMode('monitor')}
                  />
                  <span>唯讀監聽比對 (Monitor)</span>
                </label>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="dlg-btn" onClick={startTestGateway} disabled={busy}>
                  啟動本機測試 Modbus PLC 閘道
                </button>
                {gwInfo?.running && (
                  <span style={{ fontSize: 11, color: '#0369a1', fontWeight: 600 }}>
                    閘道運行中：{gwInfo.host}:{gwInfo.port}（{gwInfo.tag_count} 點）
                  </span>
                )}
              </div>

              {hilStatus && hilStatus.protocol !== 'opcua' && (
                <div
                  style={{
                    fontSize: 11,
                    padding: '6px 8px',
                    borderRadius: 6,
                    background: hilStatus.connected ? '#ecfdf5' : '#fef2f2',
                    border: `1px solid ${hilStatus.connected ? '#a7f3d0' : '#fecaca'}`,
                    color: hilStatus.connected ? '#065f46' : '#991b1b',
                    fontWeight: 600,
                    lineHeight: 1.55,
                  }}
                >
                  <div>
                    狀態：{hilStatus.connected ? '已連線' : '未連線'} · RTT {hilStatus.rtt_ms} ms
                    {typeof hilStatus.rtt_avg_ms === 'number' && hilStatus.rtt_avg_ms > 0
                      ? ` (min ${hilStatus.rtt_min_ms ?? 0} / avg ${hilStatus.rtt_avg_ms} / max ${hilStatus.rtt_max_ms ?? 0} ms)`
                      : ''}
                  </div>
                  <div>
                    封包：TX {hilStatus.tx_packets} / RX {hilStatus.rx_packets} · 狀態鏡像 (HR 2000+)：
                    {hilStatus.telemetry_synced
                      ? `同步中 (state=${hilStatus.remote_state_raw ?? 0}, alarm=${hilStatus.remote_alarm_code ?? 0}, cyc=${hilStatus.remote_cycle_count ?? 0})`
                      : '未偵測（相容標準從站）'}
                    {hilStatus.hil_mode === 'monitor' && ` · 輸出差異數 ${hilStatus.mismatch_count}`}
                  </div>
                  <div>
                    安全連線：{hilStatus.security_policy && hilStatus.security_policy !== 'None'
                      ? `${hilStatus.security_policy} (${hilStatus.security_mode})`
                      : 'None（明文）'}
                    {' · '}驗證：{hilStatus.auth_mode === 'username' ? `帳號 (${hilStatus.username || 'user'})` : 'Anonymous'}
                  </div>
                  {hilStatus.last_error && <div>錯誤：{hilStatus.last_error}</div>}
                </div>
              )}
            </div>
          )}

          <label className={`radio-opt ${mode === 'opcua_hil' ? 'selected' : ''}`}>
            <input
              type="radio"
              name="adapter"
              checked={mode === 'opcua_hil'}
              onChange={() => setMode('opcua_hil')}
            />
            <div>
              <div className="opt-title">OpcUaHilPLCAdapter（即時 OPC UA HIL 連線）</div>
              <div className="opt-desc">
                依標準 NodeID（ns=3;s="&lt;scene&gt;"."&lt;tag&gt;"）雙向讀寫 S7-1200 / CODESYS OPC UA Server 或本機測試閘道。
              </div>
            </div>
          </label>

          {mode === 'opcua_hil' && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid #c7d2fe',
                background: '#eef2ff',
                color: '#0f172a',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                overflow: 'hidden',
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '3fr 0.8fr', gap: 8 }}>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>OPC UA Endpoint URL</span>
                  <input
                    type="text"
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    value={opcuaEndpoint}
                    onChange={(e) => setOpcuaEndpoint(e.target.value)}
                  />
                </label>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>Namespace</span>
                  <input
                    type="number"
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    value={opcuaNs}
                    onChange={(e) => setOpcuaNs(Number(e.target.value))}
                  />
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 8 }}>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>安全原則 (Security Policy)</span>
                  <select
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    value={opcuaSecurityPolicy}
                    onChange={(e) => {
                      const val = e.target.value as typeof opcuaSecurityPolicy;
                      setOpcuaSecurityPolicy(val);
                      if (val !== 'None' && opcuaSecurityMode === 'None') {
                        setOpcuaSecurityMode('SignAndEncrypt');
                      }
                    }}
                  >
                    <option value="None">None（明文匿名/開發測試）</option>
                    <option value="Basic256Sha256">Basic256Sha256（S7-1200 / CODESYS 標準）</option>
                    <option value="Aes128Sha256RsaOaep">Aes128Sha256RsaOaep</option>
                    <option value="Aes256Sha256RsaPss">Aes256Sha256RsaPss</option>
                  </select>
                </label>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>訊息安全模式</span>
                  <select
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    disabled={opcuaSecurityPolicy === 'None'}
                    value={opcuaSecurityPolicy === 'None' ? 'None' : opcuaSecurityMode}
                    onChange={(e) => setOpcuaSecurityMode(e.target.value as typeof opcuaSecurityMode)}
                  >
                    {opcuaSecurityPolicy === 'None' ? (
                      <option value="None">None</option>
                    ) : (
                      <>
                        <option value="SignAndEncrypt">SignAndEncrypt（簽章＋加密）</option>
                        <option value="Sign">Sign（僅簽章）</option>
                      </>
                    )}
                  </select>
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>使用者名稱（選填，留空=Anonymous）</span>
                  <input
                    type="text"
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    placeholder="例：plc_operator"
                    value={opcuaUsername}
                    onChange={(e) => setOpcuaUsername(e.target.value)}
                  />
                </label>
                <label className="field-stack" style={{ minWidth: 0 }}>
                  <span>密碼（選填）</span>
                  <input
                    type="password"
                    className="std-input"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                    placeholder="OPC UA 密碼"
                    value={opcuaPassword}
                    onChange={(e) => setOpcuaPassword(e.target.value)}
                  />
                </label>
              </div>

              {opcuaSecurityPolicy !== 'None' && (
                <div style={{ fontSize: 11, color: '#3730a3' }}>
                  <button
                    type="button"
                    style={{ background: 'none', border: 'none', padding: 0, color: '#4338ca', cursor: 'pointer', fontWeight: 600, fontSize: 11 }}
                    onClick={() => setShowCertPaths((v) => !v)}
                  >
                    {showCertPaths ? '▾ 隱藏自訂 X.509 憑證路徑' : '▸ 指定自訂 X.509 憑證路徑（留空將自動產生本機自簽憑證）'}
                  </button>
                  {showCertPaths && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, marginTop: 6 }}>
                      <input
                        type="text"
                        className="std-input"
                        placeholder="Client Cert (.pem/.der)"
                        value={opcuaClientCert}
                        onChange={(e) => setOpcuaClientCert(e.target.value)}
                      />
                      <input
                        type="text"
                        className="std-input"
                        placeholder="Client Key (.pem)"
                        value={opcuaClientKey}
                        onChange={(e) => setOpcuaClientKey(e.target.value)}
                      />
                      <input
                        type="text"
                        className="std-input"
                        placeholder="Server Cert (選填)"
                        value={opcuaServerCert}
                        onChange={(e) => setOpcuaServerCert(e.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 12, flexWrap: 'wrap' }}>
                <span style={{ color: '#475569', fontWeight: 600 }}>HIL 同步模式：</span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: '#0f172a' }}>
                  <input
                    type="radio"
                    name="opcuaHilMode"
                    checked={hilMode === 'control'}
                    onChange={() => setHilMode('control')}
                  />
                  <span>雙向閉環接管 (Control)</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: '#0f172a' }}>
                  <input
                    type="radio"
                    name="opcuaHilMode"
                    checked={hilMode === 'monitor'}
                    onChange={() => setHilMode('monitor')}
                  />
                  <span>唯讀監聽比對 (Monitor)</span>
                </label>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="dlg-btn" onClick={startOpcUaTestGateway} disabled={busy}>
                  啟動本機測試 OPC UA PLC 閘道
                </button>
                {opcuaGwInfo?.running && (
                  <span style={{ fontSize: 11, color: '#4338ca', fontWeight: 600 }}>
                    閘道運行中：{opcuaGwInfo.endpoint_url}（{opcuaGwInfo.tag_count} 點 · ns={opcuaGwInfo.namespace_index}）
                  </span>
                )}
              </div>

              {hilStatus && hilStatus.protocol === 'opcua' && (
                <div
                  style={{
                    fontSize: 11,
                    padding: '6px 8px',
                    borderRadius: 6,
                    background: hilStatus.connected ? '#ecfdf5' : '#fef2f2',
                    border: `1px solid ${hilStatus.connected ? '#a7f3d0' : '#fecaca'}`,
                    color: hilStatus.connected ? '#065f46' : '#991b1b',
                    fontWeight: 600,
                    lineHeight: 1.55,
                  }}
                >
                  <div>
                    狀態：{hilStatus.connected ? '已連線' : '未連線'} · RTT {hilStatus.rtt_ms} ms
                    {typeof hilStatus.rtt_avg_ms === 'number' && hilStatus.rtt_avg_ms > 0
                      ? ` (min ${hilStatus.rtt_min_ms ?? 0} / avg ${hilStatus.rtt_avg_ms} / max ${hilStatus.rtt_max_ms ?? 0} ms)`
                      : ''}
                  </div>
                  <div>
                    封包：TX {hilStatus.tx_packets} / RX {hilStatus.rx_packets} · 狀態鏡像：
                    {hilStatus.telemetry_synced
                      ? `同步中 (state=${hilStatus.remote_state_raw ?? 0}, alarm=${hilStatus.remote_alarm_code ?? 0}, cyc=${hilStatus.remote_cycle_count ?? 0})`
                      : '未偵測（相容標準 OPC UA Server）'}
                    {hilStatus.hil_mode === 'monitor' && ` · 輸出差異數 ${hilStatus.mismatch_count}`}
                  </div>
                  <div>
                    安全連線：{hilStatus.security_policy && hilStatus.security_policy !== 'None'
                      ? `${hilStatus.security_policy} (${hilStatus.security_mode})`
                      : 'None（明文）'}
                    {' · '}驗證：{hilStatus.auth_mode === 'username' ? `帳號 (${hilStatus.username || 'user'})` : 'Anonymous'}
                  </div>
                  {hilStatus.last_error && <div>錯誤：{hilStatus.last_error}</div>}
                </div>
              )}
            </div>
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
