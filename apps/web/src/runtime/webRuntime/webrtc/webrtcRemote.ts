import { useCallback, useEffect, useRef, useState } from 'react';
import { createDefaultViewState } from '@pickloupe/core';
import {
  DEFAULT_APP_SETTINGS,
  isZoomed,
  normalizeZoomState,
  type ActiveViewState,
  type ImageSize,
  type RuntimeCapabilities,
  type SessionData,
  type WsClientMessage,
  type WsServerMessage,
  type ZoomState,
} from '@pickloupe/shared';
import type { ConnectionState, TriageFlash } from '../../../hooks/usePickloupeSocket';
import type { PhotoSrcResult, PickloupeRuntime, RuntimeSessionState } from '../../types';
import { ObjectUrlCache } from '../objectUrlCache';
import {
  decodeMediaChunk,
  extractSdpFingerprints,
  P2P_CONNECT_TIMEOUT_MS,
  resolveIceServers,
  resolveSignalingBaseUrl,
  signEnvelope,
  toSignalingWsUrl,
  verifyEnvelope,
  type MediaChannelControlMessage,
} from './protocol';

function readWebRtcParams(): { roomId: string | null; secret: string | null } {
  const params = new URLSearchParams(window.location.search);
  const roomId = params.get('room');
  let secret: string | null = null;
  const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  const hashParams = new URLSearchParams(hash);
  const urlSecret = hashParams.get('k');

  if (urlSecret && roomId) {
    secret = urlSecret;
    try {
      sessionStorage.setItem(`pickloupe_rtc_k_${roomId}`, urlSecret);
    } catch {
      // ignore
    }
  } else if (roomId) {
    try {
      secret = sessionStorage.getItem(`pickloupe_rtc_k_${roomId}`);
    } catch {
      secret = null;
    }
  }
  return { roomId, secret };
}

interface PendingMediaTransfer {
  reqId: number;
  expectedBytes: number;
  expectedChunks: number;
  mime: string;
  chunks: Map<number, Uint8Array>;
  resolve: (res: PhotoSrcResult) => void;
  key: string;
}

export function createWebRtcRemoteRuntime(): PickloupeRuntime {
  const signalingUrl = resolveSignalingBaseUrl();
  const { roomId, secret } = readWebRtcParams();
  const urlCache = new ObjectUrlCache(120);

  let controlChannel: RTCDataChannel | null = null;
  let mediaChannel: RTCDataChannel | null = null;
  let nextReqId = 1;
  const pendingTransfers = new Map<number, PendingMediaTransfer>();
  const keyToReqId = new Map<string, number>();

  const capabilities: RuntimeCapabilities = {
    runtime: 'web',
    canPickNativeFolder: false,
    canBrowseServerFs: false,
    canPasteFolderPath: false,
    canRevealFolder: false,
    supportedExportModes: [],
    supportsClustering: false,
    supportsSettings: false,
    pairingTransport: 'webrtc',
  };

  const maybeFinalizeTransfer = (t: PendingMediaTransfer) => {
    if (!t.expectedChunks || t.chunks.size < t.expectedChunks) return;
    const combined = new Uint8Array(t.expectedBytes);
    let offset = 0;
    for (let i = 0; i < t.expectedChunks; i++) {
      const c = t.chunks.get(i);
      if (!c) return;
      combined.set(c, offset);
      offset += c.byteLength;
    }
    pendingTransfers.delete(t.reqId);
    keyToReqId.delete(t.key);
    const blob = new Blob([combined], { type: t.mime || 'image/jpeg' });
    const url = urlCache.set(t.key, blob);
    t.resolve({ src: url, status: 'ready' });
  };

  const getPhotoSrc = (
    sessionId: string,
    photoId: string,
    size: ImageSize
  ): Promise<PhotoSrcResult> => {
    const key = `${sessionId}:${photoId}:${size}`;
    const cached = urlCache.get(key);
    if (cached) {
      return Promise.resolve({ src: cached, status: 'ready' });
    }

    if (!mediaChannel || mediaChannel.readyState !== 'open') {
      return Promise.resolve({ src: null, status: 'loading' });
    }

    const existingReqId = keyToReqId.get(key);
    if (existingReqId !== undefined) {
      const pending = pendingTransfers.get(existingReqId);
      if (pending) {
        return new Promise((resolve) => {
          const prev = pending.resolve;
          pending.resolve = (res) => {
            prev(res);
            resolve(res);
          };
        });
      }
    }

    const reqId = nextReqId++;
    keyToReqId.set(key, reqId);
    return new Promise((resolve) => {
      pendingTransfers.set(reqId, {
        reqId,
        expectedBytes: 0,
        expectedChunks: 0,
        mime: 'image/jpeg',
        chunks: new Map(),
        resolve,
        key,
      });

      mediaChannel!.send(
        JSON.stringify({
          type: 'media_req',
          reqId,
          sessionId,
          photoId,
          size,
        } satisfies MediaChannelControlMessage)
      );
    });
  };

  const useSessionState = (): RuntimeSessionState => {
    const [connectionState, setConnectionState] = useState<ConnectionState>(
      roomId && secret ? 'connecting' : 'unauthorized'
    );
    const [session, setSessionState] = useState<SessionData | null>(null);
    const [view, setViewState] = useState<ActiveViewState>(() => createDefaultViewState());
    const [lastError, setLastError] = useState<string | null>(null);
    const [triageFlash, setTriageFlash] = useState<TriageFlash | null>(null);
    const [reconnectTick, setReconnectTick] = useState(0);
    const flashSeqRef = useRef(0);

    const updateLocalZoom = useCallback((zoom: ZoomState) => {
      const norm = normalizeZoomState(zoom);
      setViewState((prev) => ({ ...prev, zoom: norm, zoomEnabled: isZoomed(norm) }));
    }, []);

    const send = useCallback((msg: WsClientMessage) => {
      if (msg.type === 'set_zoom_state') {
        const norm = normalizeZoomState(msg);
        setViewState((prev) => ({ ...prev, zoom: norm, zoomEnabled: isZoomed(norm) }));
      }
      if (controlChannel?.readyState === 'open') {
        controlChannel.send(JSON.stringify(msg));
      }
    }, []);

    useEffect(() => {
      if (!roomId || !secret) {
        setConnectionState('unauthorized');
        return;
      }

      let disposed = false;
      let ws: WebSocket | null = null;
      let pc: RTCPeerConnection | null = null;
      let nonce: string | null = null;
      let timeoutId: number | null = null;

      const clearTimeoutSafe = () => {
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
          timeoutId = null;
        }
      };

      const fail = (message: string, state: ConnectionState = 'reconnecting') => {
        if (disposed) return;
        clearTimeoutSafe();
        setLastError(message);
        setConnectionState(state);
      };

      setConnectionState(reconnectTick === 0 ? 'connecting' : 'reconnecting');

      const wsUrl = toSignalingWsUrl(signalingUrl, roomId, 'phone');
      ws = new WebSocket(wsUrl);

      timeoutId = window.setTimeout(() => {
        if (!disposed && controlChannel?.readyState !== 'open') {
          fail(
            "Couldn't connect directly to your computer. This network may be blocking direct connections.",
            'failed'
          );
        }
      }, P2P_CONNECT_TIMEOUT_MS);

      ws.onmessage = async (event) => {
        if (disposed) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === 'auth_challenge' && typeof msg.nonce === 'string') {
          nonce = msg.nonce;
          const sig = await signEnvelope(secret, `auth:${nonce}`);
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'auth_response', sig }));
          }
          return;
        }

        if (msg.type === 'offer' && typeof msg.sdp === 'string' && typeof msg.sig === 'string') {
          if (!nonce) return;
          const fp = extractSdpFingerprints(msg.sdp);
          const ok = await verifyEnvelope(secret, `offer:${nonce}:${fp}`, msg.sig);
          if (!ok) {
            fail('Pairing signature check failed.', 'unauthorized');
            return;
          }

          pc = new RTCPeerConnection({ iceServers: resolveIceServers() });
          pc.onicecandidate = (e) => {
            if (e.candidate && ws?.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ice', candidate: e.candidate }));
            }
          };
          pc.oniceconnectionstatechange = () => {
            if (pc?.iceConnectionState === 'failed') {
              fail(
                "Couldn't connect directly to your computer. This network may be blocking direct connections.",
                'failed'
              );
            }
          };

          pc.ondatachannel = (ev) => {
            const ch = ev.channel;
            if (ch.label === 'control') {
              controlChannel = ch;
              ch.onopen = () => {
                clearTimeoutSafe();
                setConnectionState('connected');
                setLastError(null);
                if (mediaChannel?.readyState === 'open' && ws?.readyState === WebSocket.OPEN) {
                  ws.close();
                }
              };
              ch.onclose = () => {
                if (!disposed) setConnectionState('reconnecting');
              };
              ch.onmessage = (e) => {
                try {
                  const sMsg = JSON.parse(String(e.data)) as WsServerMessage;
                  switch (sMsg.type) {
                    case 'state_sync':
                      setViewState(sMsg.view);
                      setSessionState(sMsg.session);
                      break;
                    case 'view_update':
                      setViewState(sMsg.view);
                      setSessionState((prev) =>
                        prev
                          ? {
                              ...prev,
                              targetCount: sMsg.view.targetCount,
                              canUndo: sMsg.view.canUndo,
                            }
                          : prev
                      );
                      break;
                    case 'photo_updated':
                      setSessionState((prev) => {
                        if (!prev) return prev;
                        return {
                          ...prev,
                          photos: prev.photos.map((p) =>
                            p.id === sMsg.photoId
                              ? { ...p, status: sMsg.status, rotation: sMsg.rotation }
                              : p
                          ),
                          counts: sMsg.counts,
                          canUndo: sMsg.canUndo,
                        };
                      });
                      setViewState((prev) => ({ ...prev, canUndo: sMsg.canUndo }));
                      if (sMsg.status !== 'unreviewed') {
                        flashSeqRef.current += 1;
                        setTriageFlash({
                          photoId: sMsg.photoId,
                          status: sMsg.status,
                          seq: flashSeqRef.current,
                        });
                      }
                      break;
                    case 'photos_updated': {
                      const map = new Map(sMsg.updates.map((u) => [u.photoId, u]));
                      setSessionState((prev) => {
                        if (!prev) return prev;
                        return {
                          ...prev,
                          photos: prev.photos.map((p) => {
                            const u = map.get(p.id);
                            return u ? { ...p, status: u.status, rotation: u.rotation } : p;
                          }),
                          counts: sMsg.counts,
                          canUndo: sMsg.canUndo,
                        };
                      });
                      setViewState((prev) => ({ ...prev, canUndo: sMsg.canUndo }));
                      break;
                    }
                    case 'error':
                      setLastError(sMsg.message);
                      break;
                    default:
                      break;
                  }
                } catch {
                  // ignore
                }
              };
            } else if (ch.label === 'media') {
              mediaChannel = ch;
              ch.binaryType = 'arraybuffer';
              ch.onopen = () => {
                if (controlChannel?.readyState === 'open' && ws?.readyState === WebSocket.OPEN) {
                  ws.close();
                }
              };
              ch.onmessage = (e) => {
                if (typeof e.data === 'string') {
                  try {
                    const meta = JSON.parse(e.data) as MediaChannelControlMessage;
                    if (meta.type === 'media_meta') {
                      const t = pendingTransfers.get(meta.reqId);
                      if (!t) return;
                      if (!meta.ok) {
                        pendingTransfers.delete(meta.reqId);
                        keyToReqId.delete(t.key);
                        t.resolve({
                          src: null,
                          status: meta.code === 'UNSUPPORTED_FORMAT' ? 'unsupported' : 'error',
                          error: meta.message,
                        });
                        return;
                      }
                      t.expectedBytes = meta.totalBytes;
                      t.expectedChunks = meta.totalChunks;
                      t.mime = meta.mime;
                      maybeFinalizeTransfer(t);
                    }
                  } catch {
                    // ignore
                  }
                } else if (e.data instanceof ArrayBuffer) {
                  const { reqId, chunkIndex, payload } = decodeMediaChunk(e.data);
                  const t = pendingTransfers.get(reqId);
                  if (!t) return;
                  t.chunks.set(chunkIndex, payload);
                  maybeFinalizeTransfer(t);
                }
              };
            }
          };

          await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          const ansFp = extractSdpFingerprints(answer.sdp);
          const ansSig = await signEnvelope(secret, `answer:${nonce}:${ansFp}`);
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'answer', sdp: answer.sdp, sig: ansSig }));
          }
          return;
        }

        if (msg.type === 'ice' && msg.candidate && pc) {
          try {
            await pc.addIceCandidate(msg.candidate as RTCIceCandidateInit);
          } catch {
            // ignore
          }
        }
      };

      ws.onclose = (event) => {
        if (disposed) return;
        if (event.code === 4001) {
          setConnectionState('unauthorized');
        } else if (event.code === 4004) {
          setConnectionState('expired');
        } else if (event.code === 4002) {
          setConnectionState('replaced');
        }
      };

      return () => {
        disposed = true;
        clearTimeoutSafe();
        ws?.close();
        pc?.close();
        controlChannel = null;
        mediaChannel = null;
      };
    }, [reconnectTick]);

    return {
      connectionState,
      session,
      view,
      clusteringStatus: null,
      lastError,
      triageFlash,
      send,
      updateLocalZoom,
      reconnectNow: () => setReconnectTick((n) => n + 1),
      setSession: (next) => setSessionState(next),
      setView: (next) => setViewState(next),
    };
  };

  return {
    capabilities,
    useSessionState,
    getPhotoSrc,
    preloadPhoto: (sessionId, photoId, size) => {
      void getPhotoSrc(sessionId, photoId, size);
    },
    listSessions: async () => [],
    openSessionFolder: async () => {
      throw new Error('Not available on phone remote');
    },
    closeSession: async () => {},
    deleteSession: async () => {},
    executeExport: async () => {
      throw new Error('Not available on phone remote');
    },
    fetchSettings: async () => DEFAULT_APP_SETTINGS,
    updateSettings: async () => DEFAULT_APP_SETTINGS,
    fetchPairing: async () => {
      throw new Error('Not available on phone remote');
    },
    regeneratePairing: async () => {
      throw new Error('Not available on phone remote');
    },
  };
}
