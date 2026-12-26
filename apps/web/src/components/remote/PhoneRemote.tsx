import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileImage,
  HelpCircle,
  Layers,
  Minus,
  Plus,
  RefreshCw,
  RotateCw,
  Undo2,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  computeFitSize,
  DEFAULT_TOGGLE_ZOOM,
  DEFAULT_ZOOM,
  getFilteredPhotos,
  isZoomed,
  MAX_ZOOM,
  MIN_ZOOM,
  panByPixels,
  stepZoom,
  zoomAtPoint,
  zoomStateToPixels,
  type PhotoItem,
  type TriageStatus,
  type ZoomState,
} from '@pickloupe/shared';
import { usePhotoSrc, useRuntime } from '../../runtime/RuntimeContext';
import { useProgressivePhoto } from '../../hooks/useProgressivePhoto';
import { useThrottledZoom } from '../../hooks/useThrottledZoom';

function RemoteCompareThumb({
  sessionId,
  photo,
  token,
}: {
  sessionId: string;
  photo: PhotoItem;
  token: string | null;
}) {
  const thumb = usePhotoSrc(sessionId, photo.id, 'thumb', token);
  if (thumb.status === 'unsupported') {
    return <FileImage className="h-7 w-7 opacity-50" style={{ color: 'var(--ink-muted)' }} />;
  }
  if (!thumb.src) return null;
  return (
    <img
      src={thumb.src}
      alt={photo.filename}
      className="max-h-full max-w-full rounded-lg object-contain"
      style={{ transform: `rotate(${photo.rotation}deg)` }}
    />
  );
}

const SWIPE_X_THRESHOLD = 75;
const SWIPE_Y_THRESHOLD = 65;

function readInitialToken(): string | null {
  const params = new URLSearchParams(window.location.search);
  const urlToken = params.get('token');
  if (urlToken) {
    try {
      sessionStorage.setItem('pickloupe_remote_token', urlToken);
    } catch {
      // ignore storage errors
    }
    return urlToken;
  }
  try {
    return sessionStorage.getItem('pickloupe_remote_token');
  } catch {
    return null;
  }
}

export function PhoneRemote() {
  const runtime = useRuntime();
  const [token] = useState<string | null>(() => readInitialToken());
  const { connectionState, session, view, send, updateLocalZoom, reconnectNow } =
    runtime.useSessionState({
      role: 'phone',
      token,
      enabled: runtime.capabilities.pairingTransport === 'webrtc' ? true : Boolean(token),
    });
  const { setZoom, resetZoom, toggleZoom } = useThrottledZoom({
    zoom: view.zoom,
    updateLocalZoom,
    send,
  });

  const [drag, setDrag] = useState({ x: 0, y: 0, active: false });
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [exitAnim, setExitAnim] = useState<'keep' | 'reject' | 'maybe' | null>(null);
  const [zoomMode, setZoomMode] = useState(false);

  // Zoom viewport measurement & natural image size
  const zoomViewportRef = useRef<HTMLDivElement | null>(null);
  const [zoomViewSize, setZoomViewSize] = useState({ w: 0, h: 0 });
  const [naturalSize, setNaturalSize] = useState<{ id: string; w: number; h: number } | null>(null);
  const [smoothZoom, setSmoothZoom] = useState(false);
  const smoothTimerRef = useRef<number | null>(null);

  // Multi-touch pointer state for pinch-to-zoom, drag-to-pan, and double-tap
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureMovedRef = useRef(false);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const liveZoomRef = useRef<ZoomState>(view.zoom);
  liveZoomRef.current = view.zoom;

  const filteredPhotos = useMemo(() => {
    if (!session) return [];
    return getFilteredPhotos(session.photos, view.filter, view.subfolder);
  }, [session, view.filter, view.subfolder]);

  const activeIndex = useMemo(
    () => filteredPhotos.findIndex((p) => p.id === view.activePhotoId),
    [filteredPhotos, view.activePhotoId]
  );

  const activePhoto: PhotoItem | null = useMemo(() => {
    if (activeIndex >= 0) return filteredPhotos[activeIndex];
    if (!session || !view.activePhotoId) return null;
    return session.photos.find((p) => p.id === view.activePhotoId) ?? null;
  }, [activeIndex, filteredPhotos, session, view.activePhotoId]);

  const activeCluster = useMemo(() => {
    if (!session || !activePhoto) return null;
    return session.clusters.find((c) => c.photoIds.includes(activePhoto.id)) ?? null;
  }, [session, activePhoto]);

  const burstGroup = useMemo(() => {
    if (!session || activeCluster || !activePhoto?.burstGroupId) return null;
    return session.burstGroups.find((g) => g.id === activePhoto.burstGroupId) ?? null;
  }, [session, activeCluster, activePhoto]);

  const comparePhotos = useMemo(() => {
    if (!session || !view.compareMode) return [];
    const byId = new Map(session.photos.map((p) => [p.id, p]));
    return view.comparePhotoIds.map((id) => byId.get(id)).filter((p): p is PhotoItem => Boolean(p));
  }, [session, view.compareMode, view.comparePhotoIds]);

  const zoomed = isZoomed(view.zoom);
  const { src: activeCardSrc, status: activeCardStatus } = useProgressivePhoto(
    session?.id ?? '',
    activePhoto?.id ?? null,
    Boolean(session && activePhoto && (zoomMode || view.zoom.scale > 1.25)),
    token
  );

  const rotation = activePhoto?.rotation ?? 0;
  const activeNat = activePhoto && naturalSize?.id === activePhoto.id ? naturalSize : null;
  const { fitW, fitH, swapped } = activeNat
    ? computeFitSize(zoomViewSize.w, zoomViewSize.h, activeNat.w, activeNat.h, rotation)
    : { fitW: 0, fitH: 0, swapped: rotation === 90 || rotation === 270 };
  const { tx, ty } = zoomStateToPixels(view.zoom, fitW, fitH, zoomViewSize.w, zoomViewSize.h);

  const clearSmoothTimer = () => {
    if (smoothTimerRef.current !== null) {
      window.clearTimeout(smoothTimerRef.current);
      smoothTimerRef.current = null;
    }
  };

  const triggerSmooth = () => {
    clearSmoothTimer();
    setSmoothZoom(true);
    smoothTimerRef.current = window.setTimeout(() => {
      setSmoothZoom(false);
      smoothTimerRef.current = null;
    }, 180);
  };

  useEffect(() => clearSmoothTimer, []);

  // Auto-exit zoom mode on photo switch or compare mode change
  useEffect(() => {
    setZoomMode(false);
    pointersRef.current.clear();
  }, [activePhoto?.id, view.compareMode]);

  // Measure card preview viewport when active
  useEffect(() => {
    const el = zoomViewportRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      setZoomViewSize({ w: rect.width, h: rect.height });
    };
    update();

    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [activePhoto?.id, zoomMode]);

  // Preload next 2 previews for instant swiping
  useEffect(() => {
    if (!session || activeIndex < 0 || !runtime.preloadPhoto) return;
    if (runtime.capabilities.pairingTransport === 'lan-ws' && !token) return;
    for (let offset = 1; offset <= 2; offset++) {
      const next = filteredPhotos[activeIndex + offset];
      if (next) {
        runtime.preloadPhoto(session.id, next.id, 'preview', token);
      }
    }
  }, [runtime, session, token, filteredPhotos, activeIndex]);

  const buzz = () => {
    try {
      navigator.vibrate?.(12);
    } catch {
      // ignore unsupported vibrate
    }
  };

  const triggerTriage = (photoId: string, status: TriageStatus, animate = false) => {
    buzz();
    setZoomMode(false);
    pointersRef.current.clear();
    if (animate && (status === 'keep' || status === 'reject' || status === 'maybe')) {
      setExitAnim(status);
      window.setTimeout(() => {
        send({ type: 'triage', photoId, status, advance: true });
        setExitAnim(null);
        setDrag({ x: 0, y: 0, active: false });
      }, 150);
    } else {
      send({ type: 'triage', photoId, status, advance: !view.compareMode });
    }
  };

  const handleStepZoom = (direction: 'in' | 'out') => {
    buzz();
    triggerSmooth();
    const nextScale = stepZoom(view.zoom.scale, direction);
    if (nextScale <= MIN_ZOOM + 0.01) {
      resetZoom();
    } else {
      setZoom({ scale: nextScale, x: view.zoom.x, y: view.zoom.y }, true);
    }
  };

  const handleToggleZoomButton = () => {
    buzz();
    if (view.compareMode) {
      triggerSmooth();
      toggleZoom();
      return;
    }
    if (zoomMode) {
      setZoomMode(false);
      pointersRef.current.clear();
      triggerSmooth();
      resetZoom();
    } else {
      setDrag({ x: 0, y: 0, active: false });
      dragStartRef.current = null;
      setZoomMode(true);
      if (!isZoomed(view.zoom)) {
        triggerSmooth();
        setZoom({ scale: DEFAULT_TOGGLE_ZOOM, x: 0, y: 0 }, true);
      }
    }
  };

  if (
    (runtime.capabilities.pairingTransport !== 'webrtc' && !token) ||
    connectionState === 'unauthorized' ||
    connectionState === 'expired'
  ) {
    return (
      <div className="remote-shell flex flex-col items-center justify-center p-8 text-center">
        <WifiOff className="mb-4 h-10 w-10" style={{ color: 'var(--reject)' }} />
        <h1 className="mb-2 text-lg font-semibold">Pairing link expired or invalid</h1>
        <p className="max-w-xs text-sm" style={{ color: 'var(--ink-secondary)' }}>
          Open PickLoupe on your computer, click Pair phone, and scan the new QR code.
        </p>
      </div>
    );
  }

  if (connectionState === 'failed') {
    return (
      <div className="remote-shell flex flex-col items-center justify-center p-8 text-center">
        <WifiOff className="mb-4 h-10 w-10" style={{ color: 'var(--reject)' }} />
        <h1 className="mb-2 text-lg font-semibold">Direct connection failed</h1>
        <p className="mb-5 max-w-xs text-sm" style={{ color: 'var(--ink-secondary)' }}>
          This network may be blocking direct connections between your devices. Try joining the same Wi-Fi network, or use the PickLoupe desktop app.
        </p>
        <button
          type="button"
          onClick={reconnectNow}
          className="rounded-xl px-5 py-2.5 text-sm font-semibold"
          style={{ backgroundColor: 'var(--accent-warm)', color: 'var(--accent-ink)' }}
        >
          Retry connection
        </button>
      </div>
    );
  }

  if (connectionState === 'replaced') {
    return (
      <div className="remote-shell flex flex-col items-center justify-center p-8 text-center">
        <RefreshCw className="mb-4 h-10 w-10" style={{ color: 'var(--accent-warm)' }} />
        <h1 className="mb-2 text-lg font-semibold">Connected on another device</h1>
        <p className="mb-5 max-w-xs text-sm" style={{ color: 'var(--ink-secondary)' }}>
          Only one phone can control PickLoupe at a time. Tap below to take control back.
        </p>
        <button
          type="button"
          onClick={reconnectNow}
          className="rounded-xl px-5 py-2.5 text-sm font-semibold"
          style={{ backgroundColor: 'var(--accent-warm)', color: 'var(--accent-ink)' }}
        >
          Reconnect
        </button>
      </div>
    );
  }

  const intent: 'keep' | 'reject' | 'maybe' | null =
    zoomMode
      ? null
      : (exitAnim ??
        (drag.x > SWIPE_X_THRESHOLD
          ? 'keep'
          : drag.x < -SWIPE_X_THRESHOLD
            ? 'reject'
            : drag.y < -SWIPE_Y_THRESHOLD && Math.abs(drag.y) > Math.abs(drag.x)
              ? 'maybe'
              : null));

  const dragStrength = Math.min(
    1,
    Math.max(Math.abs(drag.x) / SWIPE_X_THRESHOLD, Math.max(0, -drag.y) / SWIPE_Y_THRESHOLD)
  );

  const cardTransform = zoomMode
    ? 'translate(0px, 0px)'
    : exitAnim
      ? exitAnim === 'keep'
        ? 'translate(120%, -12%) rotate(14deg)'
        : exitAnim === 'reject'
          ? 'translate(-120%, -12%) rotate(-14deg)'
          : 'translate(0%, -120%) scale(0.9)'
      : `translate(${drag.x}px, ${drag.y}px) rotate(${drag.x * 0.045}deg)`;

  const statusColor =
    connectionState === 'connected'
      ? 'var(--keep)'
      : connectionState === 'reconnecting' || connectionState === 'connecting'
        ? 'var(--maybe)'
        : 'var(--reject)';

  const hasExactLayout = activeNat !== null && fitW > 0 && fitH > 0;
  const imgBoxW = swapped ? fitH : fitW;
  const imgBoxH = swapped ? fitW : fitH;
  const zoomHighlight = zoomMode || (view.compareMode && zoomed);

  return (
    <div
      className="remote-shell flex flex-col"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-primary)' }}
    >
      {/* Top status bar */}
      <header
        className="flex shrink-0 items-center justify-between border-b px-4 py-2.5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: statusColor }}
          />
          <span className="truncate text-sm font-semibold">
            {session ? session.name : 'PickLoupe Remote'}
          </span>
        </div>

        {session && (
          <div className="tabular flex shrink-0 items-center gap-2 text-xs font-medium">
            <span style={{ color: 'var(--keep)' }}>
              {session.counts.keep}
              {view.targetCount ? ` / ${view.targetCount}` : ''} kept
            </span>
            {activeIndex >= 0 && (
              <span style={{ color: 'var(--ink-muted)' }}>
                {activeIndex + 1}/{filteredPhotos.length}
              </span>
            )}
          </div>
        )}
      </header>

      {/* Utility controls */}
      {session && (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 px-4 pt-2.5">
          <button
            type="button"
            onClick={handleToggleZoomButton}
            className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium"
            style={{
              borderColor: zoomHighlight ? 'var(--accent-warm)' : 'var(--border-subtle)',
              backgroundColor: zoomHighlight ? 'var(--accent-warm-soft)' : 'var(--bg-surface)',
              color: zoomHighlight ? 'var(--accent-warm)' : 'var(--ink-primary)',
            }}
          >
            {zoomHighlight ? (
              <ZoomOut className="h-3.5 w-3.5" />
            ) : (
              <ZoomIn className="h-3.5 w-3.5" />
            )}
            {view.compareMode
              ? zoomed
                ? 'Fit compare'
                : 'Zoom compare'
              : zoomMode
                ? 'Done zoom'
                : 'Zoom'}
          </button>

          {/* Compact compare zoom level controls while zoomed */}
          {view.compareMode && zoomed && (
            <div
              className="flex items-center gap-1 rounded-full border px-1.5 py-0.5"
              style={{
                borderColor: 'var(--accent-warm)',
                backgroundColor: 'var(--accent-warm-soft)',
              }}
            >
              <button
                type="button"
                disabled={view.zoom.scale <= MIN_ZOOM + 0.01}
                onClick={() => handleStepZoom('out')}
                className="rounded-full p-1 disabled:opacity-35"
                style={{ color: 'var(--accent-warm)' }}
                aria-label="Zoom out"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span
                className="tabular min-w-[38px] text-center text-xs font-semibold"
                style={{ color: 'var(--accent-warm)' }}
              >
                {Math.round(view.zoom.scale * 100)}%
              </span>
              <button
                type="button"
                disabled={view.zoom.scale >= MAX_ZOOM - 0.01}
                onClick={() => handleStepZoom('in')}
                className="rounded-full p-1 disabled:opacity-35"
                style={{ color: 'var(--accent-warm)' }}
                aria-label="Zoom in"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {view.compareMode ? (
            <button
              type="button"
              onClick={() => {
                buzz();
                send({ type: 'set_compare', enabled: false });
              }}
              className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium"
              style={{
                borderColor: 'var(--accent-warm)',
                backgroundColor: 'var(--accent-warm-soft)',
                color: 'var(--accent-warm)',
              }}
            >
              <Columns2 className="h-3.5 w-3.5" />
              Exit compare
            </button>
          ) : activeCluster ? (
            <button
              type="button"
              onClick={() => {
                buzz();
                send({ type: 'compare_cluster', clusterId: activeCluster.id });
              }}
              className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium"
              style={{
                borderColor: 'var(--accent-warm)',
                backgroundColor: 'var(--accent-warm-soft)',
                color: 'var(--accent-warm)',
              }}
            >
              <Layers className="h-3.5 w-3.5" />
              Compare {activeCluster.photoIds.length}
            </button>
          ) : burstGroup ? (
            <button
              type="button"
              onClick={() => {
                buzz();
                send({ type: 'compare_burst', burstGroupId: burstGroup.id });
              }}
              className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium"
              style={{
                borderColor: 'var(--accent-warm)',
                backgroundColor: 'var(--accent-warm-soft)',
                color: 'var(--accent-warm)',
              }}
            >
              <Layers className="h-3.5 w-3.5" />
              Compare {burstGroup.photoIds.length}
            </button>
          ) : null}

          {activePhoto && !view.compareMode && (
            <button
              type="button"
              onClick={() => {
                buzz();
                send({ type: 'rotate', photoId: activePhoto.id, delta: 90 });
              }}
              className="flex items-center justify-center rounded-full border p-1.5"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--ink-secondary)',
              }}
              aria-label="Rotate photo"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Main area */}
      {!session ? (
        <main className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <p className="mb-1.5 text-base font-semibold">Waiting for a shoot</p>
          <p className="max-w-xs text-sm" style={{ color: 'var(--ink-secondary)' }}>
            Open a photo folder on your computer and photos will appear here right away.
          </p>
        </main>
      ) : view.compareMode && comparePhotos.length > 0 ? (
        <main className="grid min-h-0 flex-1 grid-cols-2 gap-2.5 overflow-y-auto p-3">
          {comparePhotos.map((p) => {
            const borderColor =
              p.status === 'keep'
                ? 'var(--keep)'
                : p.status === 'maybe'
                  ? 'var(--maybe)'
                  : p.status === 'reject'
                    ? 'var(--reject)'
                    : 'var(--border-subtle)';
            return (
              <div
                key={p.id}
                className="flex flex-col overflow-hidden rounded-2xl border-2"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor }}
              >
                <div className="relative flex min-h-[120px] flex-1 items-center justify-center p-1.5">
                  <RemoteCompareThumb sessionId={session.id} photo={p} token={token} />
                </div>
                <div className="grid grid-cols-3 gap-1 p-1.5">
                  <button
                    type="button"
                    onClick={() => triggerTriage(p.id, 'reject')}
                    className="flex items-center justify-center rounded-xl py-2"
                    style={{ backgroundColor: 'var(--reject-bg)', color: 'var(--reject)' }}
                    aria-label="Reject"
                  >
                    <X className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerTriage(p.id, 'maybe')}
                    className="flex items-center justify-center rounded-xl py-2"
                    style={{ backgroundColor: 'var(--maybe-bg)', color: 'var(--maybe)' }}
                    aria-label="Maybe"
                  >
                    <HelpCircle className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerTriage(p.id, 'keep')}
                    className="flex items-center justify-center rounded-xl py-2"
                    style={{ backgroundColor: 'var(--keep-bg)', color: 'var(--keep)' }}
                    aria-label="Keep"
                  >
                    <Check className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </main>
      ) : !activePhoto ? (
        <main className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <p className="mb-3 text-base font-semibold">All done in this view!</p>
          <button
            type="button"
            onClick={() => send({ type: 'set_filter', filter: 'all', subfolder: null })}
            className="rounded-xl border px-4 py-2 text-sm font-medium"
            style={{
              borderColor: 'var(--border-strong)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--ink-primary)',
            }}
          >
            Show all photos
          </button>
        </main>
      ) : (
        <main className="relative flex min-h-0 flex-1 flex-col items-center justify-center px-4 py-3">
          {/* Swipeable card / Live Zoom & Pan trackpad */}
          <div
            className="relative flex h-full w-full max-w-sm flex-col overflow-hidden rounded-3xl border shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor:
                zoomMode
                  ? 'var(--accent-warm)'
                  : intent === 'keep'
                    ? 'var(--keep)'
                    : intent === 'reject'
                      ? 'var(--reject)'
                      : intent === 'maybe'
                        ? 'var(--maybe)'
                        : 'var(--border-subtle)',
              transform: cardTransform,
              transition: drag.active ? 'none' : 'transform 180ms ease-out, border-color 150ms',
              touchAction: 'none',
            }}
            onPointerDown={(e) => {
              if (exitAnim || zoomMode) return;
              dragStartRef.current = { x: e.clientX, y: e.clientY };
              setDrag({ x: 0, y: 0, active: true });
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (zoomMode || !dragStartRef.current || exitAnim) return;
              setDrag({
                x: e.clientX - dragStartRef.current.x,
                y: e.clientY - dragStartRef.current.y,
                active: true,
              });
            }}
            onPointerUp={() => {
              if (zoomMode || !dragStartRef.current) return;
              dragStartRef.current = null;
              if (drag.x > SWIPE_X_THRESHOLD) {
                triggerTriage(activePhoto.id, 'keep', true);
              } else if (drag.x < -SWIPE_X_THRESHOLD) {
                triggerTriage(activePhoto.id, 'reject', true);
              } else if (drag.y < -SWIPE_Y_THRESHOLD && Math.abs(drag.y) > Math.abs(drag.x)) {
                triggerTriage(activePhoto.id, 'maybe', true);
              } else {
                setDrag({ x: 0, y: 0, active: false });
              }
            }}
            onPointerCancel={() => {
              if (zoomMode) return;
              dragStartRef.current = null;
              setDrag({ x: 0, y: 0, active: false });
            }}
          >
            {/* Preview image */}
            <div
              ref={zoomViewportRef}
              className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2"
              style={{
                backgroundColor: 'var(--bg-stage)',
                touchAction: 'none',
              }}
              onPointerDown={(e) => {
                if (!zoomMode) return;
                e.stopPropagation();
                clearSmoothTimer();
                setSmoothZoom(false);
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
                if (pointersRef.current.size === 1) {
                  gestureMovedRef.current = false;
                  downPosRef.current = { x: e.clientX, y: e.clientY };
                } else {
                  gestureMovedRef.current = true;
                  lastTapRef.current = null;
                }
              }}
              onPointerMove={(e) => {
                if (!zoomMode) return;
                const pointers = pointersRef.current;
                const prev = pointers.get(e.pointerId);
                if (!prev) return;
                e.stopPropagation();

                const curr = { x: e.clientX, y: e.clientY };

                if (pointers.size === 1) {
                  const dx = curr.x - prev.x;
                  const dy = curr.y - prev.y;
                  if (downPosRef.current) {
                    const distFromDown = Math.hypot(
                      curr.x - downPosRef.current.x,
                      curr.y - downPosRef.current.y
                    );
                    if (distFromDown > 8) {
                      gestureMovedRef.current = true;
                    }
                  }
                  pointers.set(e.pointerId, curr);
                  const next = panByPixels(
                    liveZoomRef.current,
                    dx,
                    dy,
                    fitW,
                    fitH,
                    zoomViewSize.w,
                    zoomViewSize.h
                  );
                  liveZoomRef.current = next;
                  setZoom(next, false);
                } else if (pointers.size >= 2) {
                  const entries = Array.from(pointers.entries());
                  const other = entries.find(([id]) => id !== e.pointerId)?.[1];
                  if (!other) {
                    pointers.set(e.pointerId, curr);
                    return;
                  }

                  const prevDist = Math.hypot(prev.x - other.x, prev.y - other.y);
                  const currDist = Math.hypot(curr.x - other.x, curr.y - other.y);

                  const prevMidX = (prev.x + other.x) / 2;
                  const prevMidY = (prev.y + other.y) / 2;
                  const currMidX = (curr.x + other.x) / 2;
                  const currMidY = (curr.y + other.y) / 2;

                  pointers.set(e.pointerId, curr);
                  if (prevDist < 8) return;

                  const rect = e.currentTarget.getBoundingClientRect();
                  const anchorX = prevMidX - (rect.left + rect.width / 2);
                  const anchorY = prevMidY - (rect.top + rect.height / 2);
                  const ratio = currDist / prevDist;

                  const curZoom = liveZoomRef.current;
                  const scaled = zoomAtPoint(
                    curZoom,
                    curZoom.scale * ratio,
                    anchorX,
                    anchorY,
                    fitW,
                    fitH,
                    zoomViewSize.w,
                    zoomViewSize.h
                  );
                  const panned = panByPixels(
                    scaled,
                    currMidX - prevMidX,
                    currMidY - prevMidY,
                    fitW,
                    fitH,
                    zoomViewSize.w,
                    zoomViewSize.h
                  );
                  liveZoomRef.current = panned;
                  setZoom(panned, false);
                }
              }}
              onPointerUp={(e) => {
                if (!zoomMode) return;
                e.stopPropagation();
                const wasSingle = pointersRef.current.size === 1;
                pointersRef.current.delete(e.pointerId);

                if (wasSingle && !gestureMovedRef.current) {
                  const now = performance.now();
                  const lastTap = lastTapRef.current;
                  if (
                    lastTap &&
                    now - lastTap.time < 280 &&
                    Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 24
                  ) {
                    lastTapRef.current = null;
                    buzz();
                    triggerSmooth();
                    if (isZoomed(liveZoomRef.current)) {
                      liveZoomRef.current = DEFAULT_ZOOM;
                      setZoom(DEFAULT_ZOOM, true);
                    } else {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const offsetX = e.clientX - (rect.left + rect.width / 2);
                      const offsetY = e.clientY - (rect.top + rect.height / 2);
                      const next = zoomAtPoint(
                        liveZoomRef.current,
                        DEFAULT_TOGGLE_ZOOM,
                        offsetX,
                        offsetY,
                        fitW,
                        fitH,
                        zoomViewSize.w,
                        zoomViewSize.h
                      );
                      liveZoomRef.current = next;
                      setZoom(next, true);
                    }
                  } else {
                    lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
                  }
                } else if (pointersRef.current.size === 0) {
                  setZoom(liveZoomRef.current, true);
                }
              }}
              onPointerCancel={(e) => {
                if (!zoomMode) return;
                pointersRef.current.delete(e.pointerId);
              }}
            >
              {activeCardStatus === 'unsupported' ? (
                <div className="flex flex-col items-center gap-2 p-6 text-center text-xs" style={{ color: 'var(--ink-muted)' }}>
                  <FileImage className="h-9 w-9 opacity-50" />
                  <span>Preview unsupported ({activePhoto.extension.replace('.', '').toUpperCase()})</span>
                </div>
              ) : activeCardSrc && (
                <div
                  className="relative flex shrink-0 items-center justify-center"
                  style={
                    zoomMode && hasExactLayout
                      ? {
                          width: fitW,
                          height: fitH,
                          transform: `translate(${tx}px, ${ty}px) scale(${view.zoom.scale})`,
                          transformOrigin: 'center center',
                          transition: smoothZoom
                            ? 'transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1)'
                            : 'none',
                          willChange: 'transform',
                        }
                      : {
                          width: '100%',
                          height: '100%',
                        }
                  }
                >
                  <img
                    key={activePhoto.id}
                    src={activeCardSrc}
                    alt={activePhoto.filename}
                    draggable={false}
                    onLoad={(e) => {
                      const img = e.currentTarget;
                      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        setNaturalSize({
                          id: activePhoto.id,
                          w: img.naturalWidth,
                          h: img.naturalHeight,
                        });
                      }
                    }}
                    className={
                      zoomMode && hasExactLayout
                        ? 'pointer-events-none max-w-none rounded-2xl select-none'
                        : 'pointer-events-none max-h-full max-w-full rounded-2xl object-contain select-none'
                    }
                    style={
                      zoomMode && hasExactLayout
                        ? {
                            width: imgBoxW,
                            height: imgBoxH,
                            transform: `rotate(${rotation}deg)`,
                          }
                        : {
                            transform: `rotate(${rotation}deg)`,
                          }
                    }
                  />
                </div>
              )}

              {/* Live zoom badge */}
              {zoomMode && (
                <div
                  className="tabular pointer-events-none absolute right-3 top-3 rounded-full border px-2.5 py-1 text-xs font-semibold"
                  style={{
                    backgroundColor: 'rgba(22, 21, 19, 0.82)',
                    borderColor: 'var(--accent-warm)',
                    color: 'var(--accent-warm)',
                  }}
                >
                  {zoomed ? `${Math.round(view.zoom.scale * 100)}%` : 'Fit'}
                </div>
              )}

              {/* Live swipe intent overlay */}
              {intent && (
                <div
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                  style={{
                    backgroundColor:
                      intent === 'keep'
                        ? 'rgba(74, 222, 128, 0.22)'
                        : intent === 'reject'
                          ? 'rgba(248, 113, 113, 0.22)'
                          : 'rgba(251, 191, 36, 0.22)',
                    opacity: exitAnim ? 1 : dragStrength,
                  }}
                >
                  <span
                    className="rounded-full border-2 px-5 py-2 text-lg font-bold tracking-wide"
                    style={{
                      backgroundColor: 'rgba(22, 21, 19, 0.86)',
                      borderColor:
                        intent === 'keep'
                          ? 'var(--keep)'
                          : intent === 'reject'
                            ? 'var(--reject)'
                            : 'var(--maybe)',
                      color:
                        intent === 'keep'
                          ? 'var(--keep)'
                          : intent === 'reject'
                            ? 'var(--reject)'
                            : 'var(--maybe)',
                    }}
                  >
                    {intent === 'keep' ? 'Keep' : intent === 'reject' ? 'Reject' : 'Maybe'}
                  </span>
                </div>
              )}
            </div>

            {/* Card footer */}
            {zoomMode ? (
              <div
                className="flex items-center justify-between gap-2 border-t px-3 py-2"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <span className="truncate text-[11px]" style={{ color: 'var(--ink-secondary)' }}>
                  Pinch & drag · mirrors on screen
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={view.zoom.scale <= MIN_ZOOM + 0.01}
                    onClick={() => handleStepZoom('out')}
                    className="rounded-lg border p-1.5 disabled:opacity-35"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-elevated)',
                      color: 'var(--ink-primary)',
                    }}
                    aria-label="Zoom out"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      buzz();
                      triggerSmooth();
                      resetZoom();
                    }}
                    className="rounded-lg border px-2 py-1 text-[11px] font-semibold"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-elevated)',
                      color: 'var(--ink-primary)',
                    }}
                  >
                    Fit
                  </button>
                  <button
                    type="button"
                    disabled={view.zoom.scale >= MAX_ZOOM - 0.01}
                    onClick={() => handleStepZoom('in')}
                    className="rounded-lg border p-1.5 disabled:opacity-35"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-elevated)',
                      color: 'var(--ink-primary)',
                    }}
                    aria-label="Zoom in"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 px-4 py-2.5">
                <span className="truncate text-xs font-medium">{activePhoto.filename}</span>
                <span
                  className="shrink-0 text-[11px] font-medium"
                  style={{
                    color:
                      activePhoto.status === 'keep'
                        ? 'var(--keep)'
                        : activePhoto.status === 'maybe'
                          ? 'var(--maybe)'
                          : activePhoto.status === 'reject'
                            ? 'var(--reject)'
                            : 'var(--ink-muted)',
                  }}
                >
                  {activePhoto.status === 'unreviewed'
                    ? 'Swipe → Keep · ↑ Maybe · ← Reject'
                    : activePhoto.status === 'keep'
                      ? 'Kept'
                      : activePhoto.status === 'maybe'
                        ? 'Maybe'
                        : 'Rejected'}
                </span>
              </div>
            )}
          </div>
        </main>
      )}

      {/* Bottom thumb buttons */}
      {session && !view.compareMode && (
        <footer className="shrink-0 px-4 pb-4 pt-1">
          <div className="mx-auto flex max-w-sm flex-col gap-2.5">
            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                disabled={!activePhoto}
                onClick={() => activePhoto && triggerTriage(activePhoto.id, 'reject', true)}
                className="flex flex-col items-center justify-center gap-1 rounded-2xl border py-3.5 text-xs font-semibold active:scale-95 disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--reject-bg)',
                  borderColor: 'var(--reject)',
                  color: 'var(--reject)',
                }}
              >
                <X className="h-6 w-6" />
                Reject
              </button>

              <button
                type="button"
                disabled={!activePhoto}
                onClick={() => activePhoto && triggerTriage(activePhoto.id, 'maybe', true)}
                className="flex flex-col items-center justify-center gap-1 rounded-2xl border py-3.5 text-xs font-semibold active:scale-95 disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--maybe-bg)',
                  borderColor: 'var(--maybe)',
                  color: 'var(--maybe)',
                }}
              >
                <HelpCircle className="h-6 w-6" />
                Maybe
              </button>

              <button
                type="button"
                disabled={!activePhoto}
                onClick={() => activePhoto && triggerTriage(activePhoto.id, 'keep', true)}
                className="flex flex-col items-center justify-center gap-1 rounded-2xl border py-3.5 text-xs font-semibold active:scale-95 disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--keep-bg)',
                  borderColor: 'var(--keep)',
                  color: 'var(--keep)',
                }}
              >
                <Check className="h-6 w-6" />
                Keep
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  buzz();
                  setZoomMode(false);
                  pointersRef.current.clear();
                  send({ type: 'navigate', direction: 'prev' });
                }}
                className="flex items-center justify-center gap-1 rounded-xl border py-2 text-xs font-medium active:scale-95"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--ink-secondary)',
                }}
              >
                <ChevronLeft className="h-4 w-4" />
                Prev
              </button>

              <button
                type="button"
                disabled={!view.canUndo}
                onClick={() => {
                  buzz();
                  setZoomMode(false);
                  pointersRef.current.clear();
                  send({ type: 'undo' });
                }}
                className="flex items-center justify-center gap-1 rounded-xl border py-2 text-xs font-medium active:scale-95 disabled:opacity-35"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--ink-primary)',
                }}
              >
                <Undo2 className="h-3.5 w-3.5" />
                Undo
              </button>

              <button
                type="button"
                onClick={() => {
                  buzz();
                  setZoomMode(false);
                  pointersRef.current.clear();
                  send({ type: 'navigate', direction: 'next' });
                }}
                className="flex items-center justify-center gap-1 rounded-xl border py-2 text-xs font-medium active:scale-95"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--ink-secondary)',
                }}
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
