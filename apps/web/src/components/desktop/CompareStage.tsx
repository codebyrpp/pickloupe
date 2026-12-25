import { useEffect, useRef, useState } from 'react';
import { Award, Check, HelpCircle, X } from 'lucide-react';
import {
  computeFitSize,
  DEFAULT_TOGGLE_ZOOM,
  DEFAULT_ZOOM,
  isZoomed,
  panByPixels,
  zoomAtPoint,
  zoomStateToPixels,
  type PhotoItem,
  type TriageStatus,
  type ZoomState,
} from '@pickloupe/shared';
import { useProgressivePhoto } from '../../hooks/useProgressivePhoto';
import { ZoomControls } from './ZoomControls';

interface CompareStageProps {
  sessionId: string;
  photos: PhotoItem[];
  zoom: ZoomState;
  onZoomChange: (zoom: ZoomState, immediate?: boolean) => void;
  onResetZoom: () => void;
  onToggleZoom: () => void;
  onTriage: (photoId: string, status: TriageStatus) => void;
  onKeepWinner: (winnerId: string) => void;
  onRemovePhoto: (photoId: string) => void;
  onDone: () => void;
}

interface CompareTileProps {
  sessionId: string;
  photo: PhotoItem;
  zoom: ZoomState;
  showKeepWinner: boolean;
  onZoomChange: (zoom: ZoomState, immediate?: boolean) => void;
  onTriage: (photoId: string, status: TriageStatus) => void;
  onKeepWinner: (winnerId: string) => void;
  onRemovePhoto: (photoId: string) => void;
}

function CompareTile({
  sessionId,
  photo,
  zoom,
  showKeepWinner,
  onZoomChange,
  onTriage,
  onKeepWinner,
  onRemovePhoto,
}: CompareTileProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewSize, setViewSize] = useState({ w: 0, h: 0 });
  const [naturalSize, setNaturalSize] = useState<{ id: string; w: number; h: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [smoothTransition, setSmoothTransition] = useState(false);
  const smoothTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; startZoom: ZoomState } | null>(null);

  const zoomed = isZoomed(zoom);
  const { src } = useProgressivePhoto(sessionId, photo.id, zoom.scale > 1.25);

  const activeNat = naturalSize?.id === photo.id ? naturalSize : null;
  const { fitW, fitH, swapped } = activeNat
    ? computeFitSize(viewSize.w, viewSize.h, activeNat.w, activeNat.h, photo.rotation)
    : { fitW: 0, fitH: 0, swapped: photo.rotation === 90 || photo.rotation === 270 };

  const { tx, ty } = zoomStateToPixels(zoom, fitW, fitH, viewSize.w, viewSize.h);

  const latestRef = useRef({ zoom, fitW, fitH, viewW: viewSize.w, viewH: viewSize.h, onZoomChange });
  latestRef.current = { zoom, fitW, fitH, viewW: viewSize.w, viewH: viewSize.h, onZoomChange };

  const clearSmoothTimer = () => {
    if (smoothTimerRef.current !== null) {
      window.clearTimeout(smoothTimerRef.current);
      smoothTimerRef.current = null;
    }
  };

  const triggerSmooth = () => {
    clearSmoothTimer();
    setSmoothTransition(true);
    smoothTimerRef.current = window.setTimeout(() => {
      setSmoothTransition(false);
      smoothTimerRef.current = null;
    }, 180);
  };

  useEffect(() => clearSmoothTimer, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      setViewSize({ w: rect.width, h: rect.height });
    };
    update();

    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      clearSmoothTimer();
      setSmoothTransition(false);

      const { zoom: cur, fitW: fw, fitH: fh, viewW: vw, viewH: vh, onZoomChange: emit } =
        latestRef.current;

      const deltaMultiplier = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 300 : 1;
      const normDeltaY = e.deltaY * deltaMultiplier;
      if (normDeltaY === 0) return;

      const sensitivity = e.ctrlKey ? 0.012 : 0.0022;
      const nextScale = cur.scale * Math.exp(-normDeltaY * sensitivity);

      const rect = el.getBoundingClientRect();
      const pointerOffsetX = e.clientX - (rect.left + rect.width / 2);
      const pointerOffsetY = e.clientY - (rect.top + rect.height / 2);

      const next = zoomAtPoint(cur, nextScale, pointerOffsetX, pointerOffsetY, fw, fh, vw, vh);
      emit(next, false);
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  const borderColor =
    photo.status === 'keep'
      ? 'var(--keep)'
      : photo.status === 'maybe'
        ? 'var(--maybe)'
        : photo.status === 'reject'
          ? 'var(--reject)'
          : 'var(--border-subtle)';

  const hasExactLayout = activeNat !== null && fitW > 0 && fitH > 0;
  const imgBoxW = swapped ? fitH : fitW;
  const imgBoxH = swapped ? fitW : fitH;

  return (
    <div
      className="flex min-h-0 flex-col overflow-hidden rounded-xl border-2"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor,
      }}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <span className="truncate text-xs font-medium">{photo.filename}</span>
        <button
          type="button"
          onClick={() => onRemovePhoto(photo.id)}
          className="rounded p-1 transition-colors hover:bg-[var(--bg-elevated)]"
          style={{ color: 'var(--ink-muted)' }}
          title="Remove from compare"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden p-2" style={{ backgroundColor: 'var(--bg-canvas)' }}>
        <div
          ref={viewportRef}
          className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
          style={{
            cursor: zoomed ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in',
            touchAction: zoomed ? 'none' : 'auto',
          }}
          onDoubleClick={(e) => {
            const el = viewportRef.current;
            if (!el) return;
            triggerSmooth();
            if (zoomed) {
              onZoomChange(DEFAULT_ZOOM, true);
              return;
            }
            const rect = el.getBoundingClientRect();
            const offsetX = e.clientX - (rect.left + rect.width / 2);
            const offsetY = e.clientY - (rect.top + rect.height / 2);
            const next = zoomAtPoint(
              zoom,
              DEFAULT_TOGGLE_ZOOM,
              offsetX,
              offsetY,
              fitW,
              fitH,
              viewSize.w,
              viewSize.h
            );
            onZoomChange(next, true);
          }}
          onPointerDown={(e) => {
            if (!zoomed || e.button !== 0) return;
            clearSmoothTimer();
            setSmoothTransition(false);
            setIsDragging(true);
            dragRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              startZoom: zoom,
            };
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const drag = dragRef.current;
            if (!drag) return;
            const dx = e.clientX - drag.startX;
            const dy = e.clientY - drag.startY;
            const next = panByPixels(drag.startZoom, dx, dy, fitW, fitH, viewSize.w, viewSize.h);
            onZoomChange(next, false);
          }}
          onPointerUp={() => {
            if (!dragRef.current) return;
            dragRef.current = null;
            setIsDragging(false);
            onZoomChange(latestRef.current.zoom, true);
          }}
          onPointerCancel={() => {
            dragRef.current = null;
            setIsDragging(false);
          }}
        >
          {src && (
            <div
              className="relative flex shrink-0 items-center justify-center"
              style={
                hasExactLayout
                  ? {
                      width: fitW,
                      height: fitH,
                      transform: `translate(${tx}px, ${ty}px) scale(${zoom.scale})`,
                      transformOrigin: 'center center',
                      transition: smoothTransition
                        ? 'transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1)'
                        : 'none',
                      willChange: 'transform',
                    }
                  : {
                      maxWidth: '100%',
                      maxHeight: '100%',
                    }
              }
            >
              <img
                key={photo.id}
                src={src}
                alt={photo.filename}
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setNaturalSize({
                      id: photo.id,
                      w: img.naturalWidth,
                      h: img.naturalHeight,
                    });
                  }
                }}
                className={
                  hasExactLayout
                    ? 'pointer-events-none max-w-none select-none'
                    : 'pointer-events-none max-h-full max-w-full select-none object-contain'
                }
                style={
                  hasExactLayout
                    ? {
                        width: imgBoxW,
                        height: imgBoxH,
                        transform: `rotate(${photo.rotation}deg)`,
                      }
                    : {
                        transform: `rotate(${photo.rotation}deg)`,
                      }
                }
              />
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onTriage(photo.id, 'reject')}
            className="rounded-lg p-1.5 transition-colors"
            style={{
              backgroundColor: photo.status === 'reject' ? 'var(--reject-bg)' : 'var(--bg-elevated)',
              color: 'var(--reject)',
            }}
            title="Reject"
          >
            <X className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onTriage(photo.id, 'maybe')}
            className="rounded-lg p-1.5 transition-colors"
            style={{
              backgroundColor: photo.status === 'maybe' ? 'var(--maybe-bg)' : 'var(--bg-elevated)',
              color: 'var(--maybe)',
            }}
            title="Maybe"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onTriage(photo.id, 'keep')}
            className="rounded-lg p-1.5 transition-colors"
            style={{
              backgroundColor: photo.status === 'keep' ? 'var(--keep-bg)' : 'var(--bg-elevated)',
              color: 'var(--keep)',
            }}
            title="Keep"
          >
            <Check className="h-3.5 w-3.5" />
          </button>
        </div>

        {showKeepWinner && (
          <button
            type="button"
            onClick={() => onKeepWinner(photo.id)}
            className="flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--keep-bg)',
              color: 'var(--keep)',
            }}
            title="Keep this photo and reject the others"
          >
            <Award className="h-3.5 w-3.5" />
            Keep winner
          </button>
        )}
      </div>
    </div>
  );
}

export function CompareStage({
  sessionId,
  photos,
  zoom,
  onZoomChange,
  onResetZoom,
  onToggleZoom,
  onTriage,
  onKeepWinner,
  onRemovePhoto,
  onDone,
}: CompareStageProps) {
  const gridCols =
    photos.length <= 1
      ? 'grid-cols-1'
      : photos.length === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : photos.length === 3
          ? 'grid-cols-1 md:grid-cols-3'
          : 'grid-cols-2';

  return (
    <main
      className="flex min-h-0 flex-1 flex-col overflow-hidden p-4"
      style={{ backgroundColor: 'var(--bg-stage)' }}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">
            Comparing {photos.length} {photos.length === 1 ? 'photo' : 'photos'}
          </h2>
          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Scroll to zoom & drag to pan in sync across all photos. Shift-click thumbnails to add/remove (up to 4).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ZoomControls
            zoom={zoom}
            onZoomChange={onZoomChange}
            onResetZoom={onResetZoom}
            onToggleZoom={onToggleZoom}
          />
          <button
            type="button"
            onClick={onDone}
            className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors hover:bg-[var(--bg-elevated)]"
            style={{
              borderColor: 'var(--border-strong)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--ink-primary)',
            }}
          >
            Done comparing
          </button>
        </div>
      </div>

      <div className={`grid min-h-0 flex-1 gap-3 ${gridCols}`}>
        {photos.map((photo) => (
          <CompareTile
            key={photo.id}
            sessionId={sessionId}
            photo={photo}
            zoom={zoom}
            showKeepWinner={photos.length >= 2}
            onZoomChange={onZoomChange}
            onTriage={onTriage}
            onKeepWinner={onKeepWinner}
            onRemovePhoto={onRemovePhoto}
          />
        ))}
      </div>
    </main>
  );
}
