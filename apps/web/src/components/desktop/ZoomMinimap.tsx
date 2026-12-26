import { useRef } from 'react';
import {
  computeMinimapRect,
  isZoomed,
  minimapPointToZoom,
  type RotationDegrees,
  type ZoomState,
} from '@pickloupe/shared';
import { usePhotoSrc } from '../../runtime/RuntimeContext';

interface ZoomMinimapProps {
  sessionId: string;
  photoId: string;
  rotation: RotationDegrees;
  zoom: ZoomState;
  fitW: number;
  fitH: number;
  viewW: number;
  viewH: number;
  onZoomChange: (zoom: ZoomState, immediate?: boolean) => void;
}

const MAX_W = 136;
const MAX_H = 96;

export function ZoomMinimap({
  sessionId,
  photoId,
  rotation,
  zoom,
  fitW,
  fitH,
  viewW,
  viewH,
  onZoomChange,
}: ZoomMinimapProps) {
  const draggingRef = useRef(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const thumb = usePhotoSrc(sessionId, photoId, 'thumb');

  if (!isZoomed(zoom) || fitW <= 0 || fitH <= 0 || viewW <= 0 || viewH <= 0) {
    return null;
  }

  const ratio = Math.min(MAX_W / fitW, MAX_H / fitH);
  const mapW = Math.max(24, Math.round(fitW * ratio));
  const mapH = Math.max(24, Math.round(fitH * ratio));
  const swapped = rotation === 90 || rotation === 270;
  const imgW = swapped ? mapH : mapW;
  const imgH = swapped ? mapW : mapH;

  const rect = computeMinimapRect(zoom, fitW, fitH, viewW, viewH);

  const jumpToPointer = (clientX: number, clientY: number, immediate: boolean) => {
    const el = boxRef.current;
    if (!el) return;
    const bounds = el.getBoundingClientRect();
    const u = (clientX - bounds.left) / bounds.width;
    const v = (clientY - bounds.top) / bounds.height;
    const next = minimapPointToZoom(zoom.scale, u, v, fitW, fitH, viewW, viewH);
    onZoomChange(next, immediate);
  };

  return (
    <div
      ref={boxRef}
      className="absolute bottom-3 right-3 z-20 cursor-crosshair overflow-hidden rounded-lg border shadow-xl select-none"
      style={{
        width: mapW,
        height: mapH,
        backgroundColor: 'rgba(22, 21, 19, 0.88)',
        borderColor: 'var(--border-strong)',
        touchAction: 'none',
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        draggingRef.current = true;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        jumpToPointer(e.clientX, e.clientY, true);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        e.stopPropagation();
        jumpToPointer(e.clientX, e.clientY, false);
      }}
      onPointerUp={(e) => {
        if (!draggingRef.current) return;
        e.stopPropagation();
        draggingRef.current = false;
        jumpToPointer(e.clientX, e.clientY, true);
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {thumb.src && (
        <img
          src={thumb.src}
          alt=""
          draggable={false}
          className="pointer-events-none absolute left-1/2 top-1/2 max-w-none opacity-85"
          style={{
            width: imgW,
            height: imgH,
            transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
          }}
        />
      )}

      {/* Dimmed mask outside active viewport rectangle */}
      <div
        className="pointer-events-none absolute rounded-[2px] border-2"
        style={{
          left: `${rect.left * 100}%`,
          top: `${rect.top * 100}%`,
          width: `${rect.width * 100}%`,
          height: `${rect.height * 100}%`,
          borderColor: 'var(--accent-warm)',
          boxShadow: '0 0 0 9999px rgba(10, 9, 8, 0.52)',
        }}
      />
    </div>
  );
}
