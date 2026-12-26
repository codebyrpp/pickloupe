import { useEffect, useRef, useState } from 'react';
import { Award, Check, ChevronLeft, ChevronRight, FileImage, HelpCircle, X } from 'lucide-react';
import {
  computeFitSize,
  DEFAULT_TOGGLE_ZOOM,
  DEFAULT_ZOOM,
  isZoomed,
  panByPixels,
  zoomAtPoint,
  zoomStateToPixels,
  type PhotoCluster,
  type PhotoItem,
  type TriageStatus,
  type ZoomState,
} from '@pickloupe/shared';
import { usePhotoSrc } from '../../runtime/RuntimeContext';
import { useProgressivePhoto } from '../../hooks/useProgressivePhoto';
import { ZoomControls } from './ZoomControls';

function ClusterStripThumb({
  sessionId,
  photo,
}: {
  sessionId: string;
  photo: PhotoItem;
}) {
  const thumb = usePhotoSrc(sessionId, photo.id, 'thumb');
  if (thumb.status === 'unsupported') {
    return (
      <div
        className="flex h-full w-full items-center justify-center"
        style={{ color: 'var(--ink-muted)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <FileImage className="h-3.5 w-3.5 opacity-60" />
      </div>
    );
  }
  if (!thumb.src) return null;
  return (
    <img
      src={thumb.src}
      alt={photo.filename}
      loading="lazy"
      className="h-full w-full object-cover"
      style={{ transform: `rotate(${photo.rotation}deg)` }}
    />
  );
}

interface CompareStageProps {
  sessionId: string;
  photos: PhotoItem[];
  cluster: PhotoCluster | null;
  clusterPhotos: PhotoItem[];
  zoom: ZoomState;
  onZoomChange: (zoom: ZoomState, immediate?: boolean) => void;
  onResetZoom: () => void;
  onToggleZoom: () => void;
  onTriage: (photoId: string, status: TriageStatus) => void;
  onKeepWinner: (winnerId: string, scope: 'visible' | 'cluster') => void;
  onSelectCompareIds: (photoIds: string[]) => void;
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
  const { src, status: imageStatus } = useProgressivePhoto(sessionId, photo.id, zoom.scale > 1.25);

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
          {imageStatus === 'unsupported' ? (
            <div
              className="flex flex-col items-center gap-1.5 p-4 text-center text-xs"
              style={{ color: 'var(--ink-muted)' }}
            >
              <FileImage className="h-7 w-7 opacity-50" />
              <span>Unsupported format ({photo.extension.replace('.', '').toUpperCase()})</span>
            </div>
          ) : src && (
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
  cluster,
  clusterPhotos,
  zoom,
  onZoomChange,
  onResetZoom,
  onToggleZoom,
  onTriage,
  onKeepWinner,
  onSelectCompareIds,
  onRemovePhoto,
  onDone,
}: CompareStageProps) {
  const [rejectScope, setRejectScope] = useState<'visible' | 'cluster'>('cluster');
  const hasOverflowCluster = Boolean(cluster && clusterPhotos.length > 4);
  const visibleIdSet = new Set(photos.map((p) => p.id));

  const pageSize = 4;
  const totalPages = hasOverflowCluster ? Math.ceil(clusterPhotos.length / pageSize) : 1;
  const firstVisibleClusterIdx = hasOverflowCluster
    ? Math.max(0, clusterPhotos.findIndex((p) => visibleIdSet.has(p.id)))
    : 0;
  const currentPage = Math.floor(firstVisibleClusterIdx / pageSize);

  const goToPage = (pageIdx: number) => {
    const clamped = Math.max(0, Math.min(totalPages - 1, pageIdx));
    const slice = clusterPhotos.slice(clamped * pageSize, clamped * pageSize + pageSize);
    if (slice.length > 0) {
      onSelectCompareIds(slice.map((p) => p.id));
    }
  };

  const toggleClusterMember = (photoId: string) => {
    const current = photos.map((p) => p.id);
    if (visibleIdSet.has(photoId)) {
      if (current.length <= 1) return;
      onSelectCompareIds(current.filter((id) => id !== photoId));
    } else if (current.length < 4) {
      onSelectCompareIds([...current, photoId]);
    } else {
      onSelectCompareIds([...current.slice(0, 3), photoId]);
    }
  };

  const effectiveScope: 'visible' | 'cluster' =
    cluster && clusterPhotos.length > photos.length ? rejectScope : 'visible';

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
            {cluster
              ? `Comparing ${photos.length} of ${clusterPhotos.length} similar shots`
              : `Comparing ${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}`}
          </h2>
          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Scroll to zoom & drag to pan in sync across all photos. Shift-click thumbnails to add/remove (up to 4).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {cluster && clusterPhotos.length > photos.length && (
            <div
              className="flex items-center gap-1 rounded-lg border p-0.5 text-[11px]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              title="Choose which photos are rejected when you click Keep winner"
            >
              <button
                type="button"
                onClick={() => setRejectScope('visible')}
                className="rounded-md px-2 py-1 font-medium transition-colors"
                style={{
                  backgroundColor: effectiveScope === 'visible' ? 'var(--bg-elevated)' : 'transparent',
                  color: effectiveScope === 'visible' ? 'var(--accent-warm)' : 'var(--ink-secondary)',
                }}
              >
                Reject visible ({photos.length - 1})
              </button>
              <button
                type="button"
                onClick={() => setRejectScope('cluster')}
                className="rounded-md px-2 py-1 font-medium transition-colors"
                style={{
                  backgroundColor: effectiveScope === 'cluster' ? 'var(--bg-elevated)' : 'transparent',
                  color: effectiveScope === 'cluster' ? 'var(--accent-warm)' : 'var(--ink-secondary)',
                }}
              >
                Reject group ({clusterPhotos.length - 1})
              </button>
            </div>
          )}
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

      {/* Cluster strip / pager when comparing a group with >4 photos */}
      {hasOverflowCluster && (
        <div
          className="mb-3 flex items-center gap-2 rounded-xl border px-2.5 py-1.5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            disabled={currentPage <= 0}
            onClick={() => goToPage(currentPage - 1)}
            className="shrink-0 rounded-lg p-1.5 transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-30"
            aria-label="Previous 4 shots"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <div className="quiet-scroll flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
            {clusterPhotos.map((cp) => {
              const isVisible = visibleIdSet.has(cp.id);
              const statusColor =
                cp.status === 'keep'
                  ? 'var(--keep)'
                  : cp.status === 'maybe'
                    ? 'var(--maybe)'
                    : cp.status === 'reject'
                      ? 'var(--reject)'
                      : 'transparent';
              return (
                <button
                  key={cp.id}
                  type="button"
                  onClick={() => toggleClusterMember(cp.id)}
                  className="relative h-11 w-11 shrink-0 overflow-hidden rounded-md border-2 transition-opacity"
                  style={{
                    borderColor: isVisible ? 'var(--accent-warm)' : 'transparent',
                    opacity: isVisible ? 1 : cp.status === 'reject' ? 0.45 : 0.72,
                    backgroundColor: 'var(--bg-canvas)',
                  }}
                  title={`${cp.filename}${isVisible ? ' (visible — click to hide)' : ' (click to swap in)'}`}
                >
                  <ClusterStripThumb sessionId={sessionId} photo={cp} />
                  {statusColor !== 'transparent' && (
                    <span
                      className="absolute inset-x-0 bottom-0 h-1"
                      style={{ backgroundColor: statusColor }}
                    />
                  )}
                </button>
              );
            })}
          </div>

          <span className="tabular shrink-0 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            {currentPage * pageSize + 1}–{Math.min((currentPage + 1) * pageSize, clusterPhotos.length)} of{' '}
            {clusterPhotos.length}
          </span>

          <button
            type="button"
            disabled={currentPage >= totalPages - 1}
            onClick={() => goToPage(currentPage + 1)}
            className="shrink-0 rounded-lg p-1.5 transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-30"
            aria-label="Next 4 shots"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}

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
            onKeepWinner={(winnerId) => onKeepWinner(winnerId, effectiveScope)}
            onRemovePhoto={onRemovePhoto}
          />
        ))}
      </div>
    </main>
  );
}
