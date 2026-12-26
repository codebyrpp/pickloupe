import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileImage,
  HelpCircle,
  Info,
  Layers,
  RotateCw,
  Undo2,
  X,
} from 'lucide-react';
import {
  computeFitSize,
  DEFAULT_TOGGLE_ZOOM,
  DEFAULT_ZOOM,
  formatExposureTime,
  isZoomed,
  panByPixels,
  zoomAtPoint,
  zoomStateToPixels,
  type BurstGroup,
  type PhotoCluster,
  type PhotoItem,
  type TriageStatus,
  type ZoomState,
} from '@pickloupe/shared';
import { useRuntime } from '../../runtime/RuntimeContext';
import { useProgressivePhoto } from '../../hooks/useProgressivePhoto';
import type { TriageFlash } from '../../hooks/usePickloupeSocket';
import { ZoomControls } from './ZoomControls';
import { ZoomMinimap } from './ZoomMinimap';

interface PhotoStageProps {
  sessionId: string;
  photo: PhotoItem | null;
  preloadPhotos: PhotoItem[];
  index: number;
  total: number;
  zoom: ZoomState;
  canUndo: boolean;
  showInfo: boolean;
  cluster: PhotoCluster | null;
  burstGroup: BurstGroup | null;
  isPinnedInCompare: boolean;
  triageFlash: TriageFlash | null;
  onPrev: () => void;
  onNext: () => void;
  onTriage: (status: TriageStatus) => void;
  onUndo: () => void;
  onRotate: () => void;
  onZoomChange: (zoom: ZoomState, immediate?: boolean) => void;
  onResetZoom: () => void;
  onToggleZoom: () => void;
  onToggleInfo: () => void;
  onTogglePinCompare: () => void;
  onCompareCluster: (clusterId: string) => void;
  onCompareBurst: (burstGroupId: string) => void;
  onClearFilter: () => void;
}

export function PhotoStage({
  sessionId,
  photo,
  preloadPhotos,
  index,
  total,
  zoom,
  canUndo,
  showInfo,
  cluster,
  burstGroup,
  isPinnedInCompare,
  triageFlash,
  onPrev,
  onNext,
  onTriage,
  onUndo,
  onRotate,
  onZoomChange,
  onResetZoom,
  onToggleZoom,
  onToggleInfo,
  onTogglePinCompare,
  onCompareCluster,
  onCompareBurst,
  onClearFilter,
}: PhotoStageProps) {
  const runtime = useRuntime();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [naturalSize, setNaturalSize] = useState<{ id: string; w: number; h: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [smoothTransition, setSmoothTransition] = useState(false);
  const smoothTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; startZoom: ZoomState } | null>(null);

  const zoomed = isZoomed(zoom);
  const { src: imageSrc, status: imageStatus, error: imageError } = useProgressivePhoto(
    sessionId,
    photo?.id ?? null,
    zoom.scale > 1.25
  );

  const rotation = photo?.rotation ?? 0;
  const activeNat = photo && naturalSize?.id === photo.id ? naturalSize : null;
  const { fitW, fitH, swapped } = activeNat
    ? computeFitSize(stageSize.w, stageSize.h, activeNat.w, activeNat.h, rotation)
    : { fitW: 0, fitH: 0, swapped: rotation === 90 || rotation === 270 };

  const { tx, ty } = zoomStateToPixels(zoom, fitW, fitH, stageSize.w, stageSize.h);

  // Refs for latest values inside non-passive wheel listener
  const latestRef = useRef({ zoom, fitW, fitH, viewW: stageSize.w, viewH: stageSize.h, onZoomChange });
  latestRef.current = { zoom, fitW, fitH, viewW: stageSize.w, viewH: stageSize.h, onZoomChange };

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

  // Measure inner stage container
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ w: rect.width, h: rect.height });
    };
    update();

    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [photo?.id]);

  // Non-passive wheel listener for smooth zoom-to-cursor & trackpad pinch
  useEffect(() => {
    const el = stageRef.current;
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
      const factor = Math.exp(-normDeltaY * sensitivity);
      const nextScale = cur.scale * factor;

      const rect = el.getBoundingClientRect();
      const pointerOffsetX = e.clientX - (rect.left + rect.width / 2);
      const pointerOffsetY = e.clientY - (rect.top + rect.height / 2);

      const next = zoomAtPoint(cur, nextScale, pointerOffsetX, pointerOffsetY, fw, fh, vw, vh);
      emit(next, false);
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [photo?.id]);

  useEffect(() => {
    if (!runtime.preloadPhoto) return;
    for (const p of preloadPhotos) {
      runtime.preloadPhoto(sessionId, p.id, 'preview');
    }
  }, [runtime, sessionId, preloadPhotos]);

  if (!photo) {
    return (
      <main
        className="flex flex-1 flex-col items-center justify-center p-8 text-center"
        style={{ backgroundColor: 'var(--bg-stage)' }}
      >
        <p className="mb-3 text-lg font-medium">No photos match this filter.</p>
        <button
          type="button"
          onClick={onClearFilter}
          className="rounded-lg border px-4 py-2 text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)]"
          style={{
            borderColor: 'var(--border-strong)',
            color: 'var(--ink-primary)',
          }}
        >
          Show all photos
        </button>
      </main>
    );
  }

  const exposure = formatExposureTime(photo.exif.exposureTime);
  const captureDate = photo.exif.dateTimeOriginal
    ? new Date(photo.exif.dateTimeOriginal).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  const flashVisible = triageFlash && triageFlash.status !== 'unreviewed';
  const flashStyle =
    triageFlash?.status === 'keep'
      ? { backgroundColor: 'var(--keep-bg)', color: 'var(--keep)', borderColor: 'var(--keep)', label: 'Kept' }
      : triageFlash?.status === 'maybe'
        ? { backgroundColor: 'var(--maybe-bg)', color: 'var(--maybe)', borderColor: 'var(--maybe)', label: 'Maybe' }
        : { backgroundColor: 'var(--reject-bg)', color: 'var(--reject)', borderColor: 'var(--reject)', label: 'Rejected' };

  const hasExactLayout = activeNat !== null && fitW > 0 && fitH > 0;
  const imgBoxW = swapped ? fitH : fitW;
  const imgBoxH = swapped ? fitW : fitH;

  return (
    <main
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-stage)' }}
    >
      {/* Top stage overlays: burst prompt & position */}
      <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex items-center justify-between px-4">
        <div className="pointer-events-auto flex items-center gap-2">
          <span
            className="tabular rounded-full px-2.5 py-1 text-xs font-medium"
            style={{
              backgroundColor: 'rgba(22, 21, 19, 0.78)',
              color: '#F2EDE6',
            }}
          >
            {index + 1} / {total}
          </span>
          {photo.companionRaw && (
            <span
              className="rounded-full px-2.5 py-1 text-xs font-medium"
              style={{
                backgroundColor: 'rgba(22, 21, 19, 0.78)',
                color: '#E5A95C',
              }}
              title={`Paired with ${photo.companionRaw.filename}`}
            >
              +{photo.companionRaw.extension.replace('.', '').toUpperCase()}
            </span>
          )}
        </div>

        {cluster ? (
          <button
            type="button"
            onClick={() => onCompareCluster(cluster.id)}
            className="pointer-events-auto flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'rgba(22, 21, 19, 0.86)',
              borderColor: 'var(--accent-warm)',
              color: 'var(--accent-warm)',
            }}
          >
            <Layers className="h-3.5 w-3.5" />
            {cluster.photoIds.length} similar shots — Compare
          </button>
        ) : burstGroup ? (
          <button
            type="button"
            onClick={() => onCompareBurst(burstGroup.id)}
            className="pointer-events-auto flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'rgba(22, 21, 19, 0.86)',
              borderColor: 'var(--accent-warm)',
              color: 'var(--accent-warm)',
            }}
          >
            <Layers className="h-3.5 w-3.5" />
            {burstGroup.photoIds.length} similar shots — Compare
          </button>
        ) : null}

        <div className="pointer-events-auto flex items-center gap-1.5">
          {photo.status !== 'unreviewed' && (
            <span
              className="rounded-full border px-2.5 py-1 text-xs font-semibold capitalize"
              style={{
                backgroundColor:
                  photo.status === 'keep'
                    ? 'var(--keep-bg)'
                    : photo.status === 'maybe'
                      ? 'var(--maybe-bg)'
                      : 'var(--reject-bg)',
                borderColor:
                  photo.status === 'keep'
                    ? 'var(--keep)'
                    : photo.status === 'maybe'
                      ? 'var(--maybe)'
                      : 'var(--reject)',
                color:
                  photo.status === 'keep'
                    ? 'var(--keep)'
                    : photo.status === 'maybe'
                      ? 'var(--maybe)'
                      : 'var(--reject)',
              }}
            >
              {photo.status === 'keep' ? 'Keep' : photo.status === 'maybe' ? 'Maybe' : 'Rejected'}
            </span>
          )}
        </div>
      </div>

      {/* Transient triage feedback pill */}
      {flashVisible && (
        <div
          key={triageFlash.seq}
          className="animate-triage-pill pointer-events-none absolute left-1/2 top-14 z-30 rounded-full border px-4 py-1 text-xs font-semibold"
          style={{
            backgroundColor: flashStyle.backgroundColor,
            color: flashStyle.color,
            borderColor: flashStyle.borderColor,
          }}
        >
          {flashStyle.label}
        </div>
      )}

      {/* Side navigation arrows */}
      <button
        type="button"
        disabled={index <= 0}
        onClick={onPrev}
        className="absolute left-3 top-1/2 z-10 -translate-y-1/2 rounded-full p-2 transition-opacity hover:opacity-100 disabled:opacity-0"
        style={{
          backgroundColor: 'rgba(22, 21, 19, 0.55)',
          color: '#F2EDE6',
          opacity: 0.72,
        }}
        aria-label="Previous photo"
      >
        <ChevronLeft className="h-6 w-6" />
      </button>

      <button
        type="button"
        disabled={index >= total - 1}
        onClick={onNext}
        className="absolute right-3 top-1/2 z-10 -translate-y-1/2 rounded-full p-2 transition-opacity hover:opacity-100 disabled:opacity-0"
        style={{
          backgroundColor: 'rgba(22, 21, 19, 0.55)',
          color: '#F2EDE6',
          opacity: 0.72,
        }}
        aria-label="Next photo"
      >
        <ChevronRight className="h-6 w-6" />
      </button>

      {/* Main image canvas */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden p-4 sm:p-6">
        <div
          ref={stageRef}
          className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
          style={{
            cursor: zoomed ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in',
            touchAction: zoomed ? 'none' : 'auto',
          }}
          onDoubleClick={(e) => {
            const el = stageRef.current;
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
              stageSize.w,
              stageSize.h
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
            const next = panByPixels(drag.startZoom, dx, dy, fitW, fitH, stageSize.w, stageSize.h);
            onZoomChange(next, false);
          }}
          onPointerUp={() => {
            if (!dragRef.current) return;
            const drag = dragRef.current;
            dragRef.current = null;
            setIsDragging(false);
            onZoomChange(latestRef.current.zoom, true);
            void drag;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
            setIsDragging(false);
          }}
        >
          {imageStatus === 'unsupported' ? (
            <div
              className="flex max-w-sm flex-col items-center gap-2 rounded-2xl border px-6 py-8 text-center"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--ink-secondary)',
              }}
            >
              <FileImage className="h-10 w-10 opacity-50" />
              <p className="text-sm font-semibold" style={{ color: 'var(--ink-primary)' }}>
                Preview not supported in this browser
              </p>
              <p className="text-xs leading-relaxed">
                {imageError ||
                  `${photo.extension.replace('.', '').toUpperCase() || 'This photo format'} can't be previewed in this browser. You can still pick and export the original file.`}
              </p>
            </div>
          ) : imageSrc && (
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
                src={imageSrc}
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
                        transform: `rotate(${rotation}deg)`,
                      }
                    : {
                        transform: `rotate(${rotation}deg)`,
                      }
                }
              />
            </div>
          )}

          {/* Corner navigator minimap (only while zoomed) */}
          <ZoomMinimap
            sessionId={sessionId}
            photoId={photo.id}
            rotation={rotation}
            zoom={zoom}
            fitW={fitW}
            fitH={fitH}
            viewW={stageSize.w}
            viewH={stageSize.h}
            onZoomChange={onZoomChange}
          />
        </div>
      </div>

      {/* Minimal toggleable EXIF bar */}
      {showInfo && (
        <div
          className="tabular flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t px-4 py-1.5 text-xs"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--ink-secondary)',
          }}
        >
          <span className="font-medium" style={{ color: 'var(--ink-primary)' }}>
            {photo.relativePath}
          </span>
          {captureDate && <span>{captureDate}</span>}
          {photo.exif.width && photo.exif.height && (
            <span>
              {photo.exif.width}×{photo.exif.height}
            </span>
          )}
          {(photo.exif.make || photo.exif.model) && (
            <span>{[photo.exif.make, photo.exif.model].filter(Boolean).join(' ')}</span>
          )}
          {photo.exif.lensModel && <span>{photo.exif.lensModel}</span>}
          {photo.exif.focalLength && <span>{Math.round(photo.exif.focalLength)}mm</span>}
          {photo.exif.fNumber && <span>f/{photo.exif.fNumber}</span>}
          {exposure && <span>{exposure}</span>}
          {photo.exif.iso && <span>ISO {photo.exif.iso}</span>}
        </div>
      )}

      {/* Triage action dock */}
      <div className="flex items-center justify-center px-4 pb-3 pt-1">
        <div
          className="flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border px-2 py-1.5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={() => onTriage('reject')}
            className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: photo.status === 'reject' ? 'var(--reject-bg)' : 'transparent',
              color: photo.status === 'reject' ? 'var(--reject)' : 'var(--ink-primary)',
            }}
            title="Reject (R or 3)"
          >
            <X className="h-4 w-4" style={{ color: 'var(--reject)' }} />
            Reject
            <kbd className="ml-0.5 hidden text-[10px] opacity-55 sm:inline">R</kbd>
          </button>

          <button
            type="button"
            onClick={() => onTriage('maybe')}
            className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: photo.status === 'maybe' ? 'var(--maybe-bg)' : 'transparent',
              color: photo.status === 'maybe' ? 'var(--maybe)' : 'var(--ink-primary)',
            }}
            title="Maybe (M or 2)"
          >
            <HelpCircle className="h-4 w-4" style={{ color: 'var(--maybe)' }} />
            Maybe
            <kbd className="ml-0.5 hidden text-[10px] opacity-55 sm:inline">M</kbd>
          </button>

          <button
            type="button"
            onClick={() => onTriage('keep')}
            className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: photo.status === 'keep' ? 'var(--keep-bg)' : 'transparent',
              color: photo.status === 'keep' ? 'var(--keep)' : 'var(--ink-primary)',
            }}
            title="Keep (K or 1)"
          >
            <Check className="h-4 w-4" style={{ color: 'var(--keep)' }} />
            Keep
            <kbd className="ml-0.5 hidden text-[10px] opacity-55 sm:inline">K</kbd>
          </button>

          <div
            className="mx-1 h-5 w-px"
            style={{ backgroundColor: 'var(--border-subtle)' }}
          />

          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            className="rounded-lg p-2 transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-35"
            style={{ color: 'var(--ink-secondary)' }}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="h-4 w-4" />
          </button>

          <ZoomControls
            zoom={zoom}
            onZoomChange={(next, immediate) => {
              if (immediate) triggerSmooth();
              onZoomChange(next, immediate);
            }}
            onResetZoom={() => {
              triggerSmooth();
              onResetZoom();
            }}
            onToggleZoom={() => {
              triggerSmooth();
              onToggleZoom();
            }}
          />

          <button
            type="button"
            onClick={onRotate}
            className="rounded-lg p-2 transition-colors hover:bg-[var(--bg-elevated)]"
            style={{ color: 'var(--ink-secondary)' }}
            title="Rotate 90° (Shift+R)"
          >
            <RotateCw className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onTogglePinCompare}
            className="rounded-lg p-2 transition-colors hover:bg-[var(--bg-elevated)]"
            style={{
              backgroundColor: isPinnedInCompare ? 'var(--accent-warm-soft)' : 'transparent',
              color: isPinnedInCompare ? 'var(--accent-warm)' : 'var(--ink-secondary)',
            }}
            title={isPinnedInCompare ? 'Remove from compare list' : 'Pin for side-by-side compare'}
          >
            <Columns2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onToggleInfo}
            className="rounded-lg p-2 transition-colors hover:bg-[var(--bg-elevated)]"
            style={{
              backgroundColor: showInfo ? 'var(--accent-warm-soft)' : 'transparent',
              color: showInfo ? 'var(--accent-warm)' : 'var(--ink-secondary)',
            }}
            title="Toggle photo info (I)"
          >
            <Info className="h-4 w-4" />
          </button>
        </div>
      </div>
    </main>
  );
}
