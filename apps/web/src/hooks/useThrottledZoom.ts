import { useCallback, useEffect, useRef } from 'react';
import {
  DEFAULT_TOGGLE_ZOOM,
  DEFAULT_ZOOM,
  isZoomed,
  normalizeZoomState,
  type WsClientMessage,
  type ZoomState,
} from '@pickloupe/shared';

const THROTTLE_MS = 40;

interface UseThrottledZoomOptions {
  zoom: ZoomState;
  updateLocalZoom: (zoom: ZoomState) => void;
  send: (msg: WsClientMessage) => void;
}

export function useThrottledZoom({
  zoom,
  updateLocalZoom,
  send,
}: UseThrottledZoomOptions) {
  const lastSentAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const pendingRef = useRef<ZoomState | null>(null);
  const zoomRef = useRef<ZoomState>(zoom);
  zoomRef.current = zoom;

  const clearPending = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingRef.current = null;
  }, []);

  useEffect(() => clearPending, [clearPending]);

  const flush = useCallback(() => {
    const next = pendingRef.current;
    timerRef.current = null;
    pendingRef.current = null;
    if (!next) return;
    lastSentAtRef.current = performance.now();
    send({ type: 'set_zoom_state', scale: next.scale, x: next.x, y: next.y });
  }, [send]);

  const setZoom = useCallback(
    (next: ZoomState, immediate = false) => {
      const norm = normalizeZoomState(next);
      zoomRef.current = norm;
      updateLocalZoom(norm);

      if (immediate) {
        clearPending();
        lastSentAtRef.current = performance.now();
        send({ type: 'set_zoom_state', scale: norm.scale, x: norm.x, y: norm.y });
        return;
      }

      const now = performance.now();
      const elapsed = now - lastSentAtRef.current;
      if (elapsed >= THROTTLE_MS) {
        clearPending();
        lastSentAtRef.current = now;
        send({ type: 'set_zoom_state', scale: norm.scale, x: norm.x, y: norm.y });
      } else {
        pendingRef.current = norm;
        if (timerRef.current === null) {
          timerRef.current = window.setTimeout(flush, THROTTLE_MS - elapsed);
        }
      }
    },
    [clearPending, flush, send, updateLocalZoom]
  );

  const resetZoom = useCallback(() => {
    setZoom(DEFAULT_ZOOM, true);
  }, [setZoom]);

  const toggleZoom = useCallback(() => {
    const cur = zoomRef.current;
    setZoom(isZoomed(cur) ? DEFAULT_ZOOM : { scale: DEFAULT_TOGGLE_ZOOM, x: 0, y: 0 }, true);
  }, [setZoom]);

  return { setZoom, resetZoom, toggleZoom };
}
