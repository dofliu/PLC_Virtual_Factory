import { useCallback, useEffect, useRef, useState } from 'react';
import { SceneState } from '../types/sceneState';

export interface FactorySocketApi {
  state: SceneState | null;
  connected: boolean;
  sendOperator: (action: string, payload?: Record<string, unknown>) => void;
  sendFault: (faultId: string, active: boolean) => void;
  sendSim: (cmd: 'start' | 'pause' | 'step' | 'reset' | 'speed', extra?: Record<string, unknown>) => void;
  refreshState: () => Promise<void>;
}

export function useFactorySocket(): FactorySocketApi {
  const [state, setState] = useState<SceneState | null>(null);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<number | null>(null);

  const refreshState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (res.ok) {
        const data = (await res.json()) as SceneState;
        setState(data);
      }
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    let active = true;

    const connect = () => {
      if (!active) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        setConnected(true);
      };

      ws.onmessage = (ev) => {
        if (!active) return;
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'state' && msg.data) {
            setState(msg.data as SceneState);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setConnected(false);
        reconnectTimer.current = window.setTimeout(connect, 1200);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    refreshState();
    connect();

    return () => {
      active = false;
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
      }
      wsRef.current?.close();
    };
  }, [refreshState]);

  const sendJson = useCallback(
    (payload: Record<string, unknown>, fallbackUrl?: string, fallbackBody?: Record<string, unknown>) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
        return;
      }
      if (fallbackUrl) {
        fetch(fallbackUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(fallbackBody || {}),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data) setState(data as SceneState);
          })
          .catch(() => {});
      }
    },
    []
  );

  const sendOperator = useCallback(
    (action: string, payload: Record<string, unknown> = {}) => {
      sendJson({ type: 'operator', action, payload }, '/api/operator', { action, payload });
    },
    [sendJson]
  );

  const sendFault = useCallback(
    (faultId: string, active: boolean) => {
      sendJson({ type: 'fault', fault_id: faultId, active }, '/api/fault', { fault_id: faultId, active });
    },
    [sendJson]
  );

  const sendSim = useCallback(
    (cmd: 'start' | 'pause' | 'step' | 'reset' | 'speed', extra: Record<string, unknown> = {}) => {
      sendJson({ type: 'sim', cmd, ...extra }, `/api/sim/${cmd}`, extra);
    },
    [sendJson]
  );

  return { state, connected, sendOperator, sendFault, sendSim, refreshState };
}
