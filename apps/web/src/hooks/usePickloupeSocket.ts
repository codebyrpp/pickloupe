import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_ZOOM,
  isZoomed,
  normalizeZoomState,
  type ActiveViewState,
  type ClusteringStatus,
  type SessionData,
  type TriageStatus,
  type WsClientMessage,
  type WsServerMessage,
  type ZoomState,
} from '@pickloupe/shared';

export type ConnectionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'unauthorized'
  | 'replaced'
  | 'failed'
  | 'expired';

export interface TriageFlash {
  photoId: string;
  status: TriageStatus;
  seq: number;
}

interface UsePickloupeSocketOptions {
  role: 'desktop' | 'phone';
  token?: string | null;
  enabled?: boolean;
}

const DEFAULT_VIEW: ActiveViewState = {
  sessionId: null,
  activePhotoId: null,
  filter: 'all',
  subfolder: null,
  zoomEnabled: false,
  zoom: { ...DEFAULT_ZOOM },
  compareMode: false,
  comparePhotoIds: [],
  compareClusterId: null,
  clusterStackMode: false,
  phoneConnected: false,
  targetCount: null,
  canUndo: false,
};

export function usePickloupeSocket({ role, token, enabled = true }: UsePickloupeSocketOptions) {
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [session, setSession] = useState<SessionData | null>(null);
  const [view, setView] = useState<ActiveViewState>(DEFAULT_VIEW);
  const [clusteringStatus, setClusteringStatus] = useState<ClusteringStatus | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [triageFlash, setTriageFlash] = useState<TriageFlash | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const flashSeqRef = useRef(0);
  const disposedRef = useRef(false);

  const updateLocalZoom = useCallback((zoom: ZoomState) => {
    const norm = normalizeZoomState(zoom);
    setView((prev) => ({
      ...prev,
      zoom: norm,
      zoomEnabled: isZoomed(norm),
    }));
  }, []);

  const send = useCallback((msg: WsClientMessage) => {
    if (msg.type === 'set_zoom_state') {
      const norm = normalizeZoomState(msg);
      setView((prev) => ({
        ...prev,
        zoom: norm,
        zoomEnabled: isZoomed(norm),
      }));
    }
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    disposedRef.current = false;

    const clearTimer = () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };

    const connect = () => {
      if (disposedRef.current) return;
      clearTimer();

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams({ role });
      if (role === 'phone' && token) {
        params.set('token', token);
      }
      const wsUrl = `${protocol}//${window.location.host}/ws?${params.toString()}`;

      setConnectionState(attemptRef.current === 0 ? 'connecting' : 'reconnecting');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        attemptRef.current = 0;
        setConnectionState('connected');
        setLastError(null);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as WsServerMessage;
          switch (msg.type) {
            case 'state_sync':
              setView(msg.view);
              setSession(msg.session);
              setClusteringStatus(msg.session?.clustering ?? null);
              break;
            case 'view_update':
              setView(msg.view);
              setSession((prev) =>
                prev
                  ? {
                      ...prev,
                      targetCount: msg.view.targetCount,
                      canUndo: msg.view.canUndo,
                    }
                  : prev
              );
              break;
            case 'photo_updated':
              setSession((prev) => {
                if (!prev) return prev;
                const photos = prev.photos.map((p) =>
                  p.id === msg.photoId
                    ? { ...p, status: msg.status, rotation: msg.rotation }
                    : p
                );
                return {
                  ...prev,
                  photos,
                  counts: msg.counts,
                  canUndo: msg.canUndo,
                };
              });
              setView((prev) => ({ ...prev, canUndo: msg.canUndo }));
              if (msg.status !== 'unreviewed') {
                flashSeqRef.current += 1;
                setTriageFlash({
                  photoId: msg.photoId,
                  status: msg.status,
                  seq: flashSeqRef.current,
                });
              }
              break;
            case 'photos_updated': {
              const updateMap = new Map(msg.updates.map((u) => [u.photoId, u]));
              setSession((prev) => {
                if (!prev) return prev;
                const photos = prev.photos.map((p) => {
                  const u = updateMap.get(p.id);
                  return u ? { ...p, status: u.status, rotation: u.rotation } : p;
                });
                return {
                  ...prev,
                  photos,
                  counts: msg.counts,
                  canUndo: msg.canUndo,
                };
              });
              setView((prev) => ({ ...prev, canUndo: msg.canUndo }));
              if (msg.flash) {
                flashSeqRef.current += 1;
                setTriageFlash({
                  photoId: msg.flash.photoId,
                  status: msg.flash.status,
                  seq: flashSeqRef.current,
                });
              }
              break;
            }
            case 'clustering_status':
              setClusteringStatus(msg.status);
              setSession((prev) => (prev ? { ...prev, clustering: msg.status } : prev));
              break;
            case 'clusters_updated':
              setClusteringStatus(msg.status);
              setSession((prev) =>
                prev
                  ? {
                      ...prev,
                      clusters: msg.clusters,
                      clustering: msg.status,
                    }
                  : prev
              );
              break;
            case 'phone_status':
              setView((prev) => ({ ...prev, phoneConnected: msg.connected }));
              break;
            case 'error':
              setLastError(msg.message);
              break;
            case 'pong':
              break;
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = (event) => {
        if (disposedRef.current) return;
        if (event.code === 4001) {
          setConnectionState('unauthorized');
          return;
        }
        if (event.code === 4002) {
          setConnectionState('replaced');
          return;
        }
        attemptRef.current += 1;
        const delay = Math.min(1000 * Math.pow(1.5, Math.min(attemptRef.current, 6)), 6000);
        setConnectionState('reconnecting');
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        // close event handles reconnect
      };
    };

    connect();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const ws = wsRef.current;
        if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
          attemptRef.current = 0;
          connect();
        }
      }
    };

    const pingInterval = window.setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'ping' }));
      }
    }, 20000);

    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      disposedRef.current = true;
      clearTimer();
      window.clearInterval(pingInterval);
      document.removeEventListener('visibilitychange', handleVisibility);
      wsRef.current?.close();
    };
  }, [role, token, enabled]);

  const reconnectNow = useCallback(() => {
    attemptRef.current = 0;
    wsRef.current?.close();
  }, []);

  return {
    connectionState,
    session,
    view,
    clusteringStatus,
    lastError,
    triageFlash,
    send,
    updateLocalZoom,
    reconnectNow,
    setSession,
    setView,
  };
}
