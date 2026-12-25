export interface ZoomState {
  scale: number;
  x: number;
  y: number;
}

export const DEFAULT_ZOOM: ZoomState = { scale: 1, x: 0, y: 0 };
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5;
export const DEFAULT_TOGGLE_ZOOM = 2;
export const ZOOM_STEPS: readonly number[] = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5];

const FIT_EPSILON = 0.01;
const STEP_EPSILON = 0.02;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function isZoomed(zoom: ZoomState): boolean {
  return zoom.scale > MIN_ZOOM + FIT_EPSILON;
}

export function normalizeZoomState(zoom: Partial<ZoomState>): ZoomState {
  const rawScale = typeof zoom.scale === 'number' && Number.isFinite(zoom.scale) ? zoom.scale : MIN_ZOOM;
  const scale = clamp(rawScale, MIN_ZOOM, MAX_ZOOM);

  if (scale <= MIN_ZOOM + FIT_EPSILON) {
    return { scale: MIN_ZOOM, x: 0, y: 0 };
  }

  const rawX = typeof zoom.x === 'number' && Number.isFinite(zoom.x) ? zoom.x : 0;
  const rawY = typeof zoom.y === 'number' && Number.isFinite(zoom.y) ? zoom.y : 0;

  return {
    scale,
    x: clamp(rawX, -0.5, 0.5),
    y: clamp(rawY, -0.5, 0.5),
  };
}

export interface FitSizeResult {
  fitW: number;
  fitH: number;
  swapped: boolean;
}

export function computeFitSize(
  viewW: number,
  viewH: number,
  natW: number,
  natH: number,
  rotation: number
): FitSizeResult {
  const normalizedRot = ((rotation % 360) + 360) % 360;
  const swapped = normalizedRot === 90 || normalizedRot === 270;

  if (viewW <= 0 || viewH <= 0 || natW <= 0 || natH <= 0) {
    return { fitW: 0, fitH: 0, swapped };
  }

  const effW = swapped ? natH : natW;
  const effH = swapped ? natW : natH;
  const ratio = Math.min(viewW / effW, viewH / effH);

  return {
    fitW: effW * ratio,
    fitH: effH * ratio,
    swapped,
  };
}

export interface ZoomPixelsResult {
  tx: number;
  ty: number;
  maxTx: number;
  maxTy: number;
  clampedZoom: ZoomState;
}

export function zoomStateToPixels(
  zoom: ZoomState,
  fitW: number,
  fitH: number,
  viewW: number,
  viewH: number
): ZoomPixelsResult {
  const norm = normalizeZoomState(zoom);
  const scaledW = fitW * norm.scale;
  const scaledH = fitH * norm.scale;
  const maxTx = Math.max(0, (scaledW - viewW) / 2);
  const maxTy = Math.max(0, (scaledH - viewH) / 2);

  if (!isZoomed(norm) || scaledW <= 0 || scaledH <= 0) {
    return {
      tx: 0,
      ty: 0,
      maxTx: 0,
      maxTy: 0,
      clampedZoom: { scale: MIN_ZOOM, x: 0, y: 0 },
    };
  }

  const tx = clamp(norm.x * scaledW, -maxTx, maxTx);
  const ty = clamp(norm.y * scaledH, -maxTy, maxTy);

  return {
    tx,
    ty,
    maxTx,
    maxTy,
    clampedZoom: normalizeZoomState({
      scale: norm.scale,
      x: maxTx > 0 ? tx / scaledW : 0,
      y: maxTy > 0 ? ty / scaledH : 0,
    }),
  };
}

/**
 * Zoom to `nextScale` while keeping the image point under
 * `(pointerOffsetX, pointerOffsetY)` (relative to viewport center) stationary.
 */
export function zoomAtPoint(
  current: ZoomState,
  nextScale: number,
  pointerOffsetX: number,
  pointerOffsetY: number,
  fitW: number,
  fitH: number,
  viewW: number,
  viewH: number
): ZoomState {
  const clampedScale = clamp(
    Number.isFinite(nextScale) ? nextScale : MIN_ZOOM,
    MIN_ZOOM,
    MAX_ZOOM
  );

  if (clampedScale <= MIN_ZOOM + FIT_EPSILON) {
    return { scale: MIN_ZOOM, x: 0, y: 0 };
  }

  if (fitW <= 0 || fitH <= 0 || viewW <= 0 || viewH <= 0) {
    return normalizeZoomState({ scale: clampedScale, x: current.x, y: current.y });
  }

  const cur = zoomStateToPixels(current, fitW, fitH, viewW, viewH);
  const curScale = cur.clampedZoom.scale;

  // Point on the unscaled fitted image under the cursor (relative to image center)
  const imgX = (pointerOffsetX - cur.tx) / curScale;
  const imgY = (pointerOffsetY - cur.ty) / curScale;

  // Translation needed at the new scale so the same image point stays under the cursor
  const rawTx = pointerOffsetX - imgX * clampedScale;
  const rawTy = pointerOffsetY - imgY * clampedScale;

  const nextScaledW = fitW * clampedScale;
  const nextScaledH = fitH * clampedScale;
  const maxTx = Math.max(0, (nextScaledW - viewW) / 2);
  const maxTy = Math.max(0, (nextScaledH - viewH) / 2);

  const tx = clamp(rawTx, -maxTx, maxTx);
  const ty = clamp(rawTy, -maxTy, maxTy);

  return normalizeZoomState({
    scale: clampedScale,
    x: maxTx > 0 ? tx / nextScaledW : 0,
    y: maxTy > 0 ? ty / nextScaledH : 0,
  });
}

export function panByPixels(
  current: ZoomState,
  dx: number,
  dy: number,
  fitW: number,
  fitH: number,
  viewW: number,
  viewH: number
): ZoomState {
  if (!isZoomed(current) || fitW <= 0 || fitH <= 0 || viewW <= 0 || viewH <= 0) {
    return normalizeZoomState(current);
  }

  const cur = zoomStateToPixels(current, fitW, fitH, viewW, viewH);
  const scaledW = fitW * cur.clampedZoom.scale;
  const scaledH = fitH * cur.clampedZoom.scale;

  const tx = clamp(cur.tx + dx, -cur.maxTx, cur.maxTx);
  const ty = clamp(cur.ty + dy, -cur.maxTy, cur.maxTy);

  return normalizeZoomState({
    scale: cur.clampedZoom.scale,
    x: cur.maxTx > 0 ? tx / scaledW : 0,
    y: cur.maxTy > 0 ? ty / scaledH : 0,
  });
}

export interface MinimapRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Returns the visible viewport rectangle in normalized `[0, 1]` coordinates
 * relative to the rotated image bounds.
 */
export function computeMinimapRect(
  zoom: ZoomState,
  fitW: number,
  fitH: number,
  viewW: number,
  viewH: number
): MinimapRect {
  if (!isZoomed(zoom) || fitW <= 0 || fitH <= 0 || viewW <= 0 || viewH <= 0) {
    return { left: 0, top: 0, width: 1, height: 1 };
  }

  const { tx, ty, clampedZoom } = zoomStateToPixels(zoom, fitW, fitH, viewW, viewH);
  const scaledW = fitW * clampedZoom.scale;
  const scaledH = fitH * clampedZoom.scale;

  const visibleW = Math.min(1, viewW / scaledW);
  const visibleH = Math.min(1, viewH / scaledH);

  // Center of viewport on the scaled image in [0, 1]
  const centerU = 0.5 - tx / scaledW;
  const centerV = 0.5 - ty / scaledH;

  const left = clamp(centerU - visibleW / 2, 0, 1 - visibleW);
  const top = clamp(centerV - visibleH / 2, 0, 1 - visibleH);

  return { left, top, width: visibleW, height: visibleH };
}

/**
 * Maps a normalized point `(u, v)` in `[0, 1]` on the minimap image
 * to a clamped `ZoomState` centered on that point at `scale`.
 */
export function minimapPointToZoom(
  scale: number,
  u: number,
  v: number,
  fitW: number,
  fitH: number,
  viewW: number,
  viewH: number
): ZoomState {
  const clampedScale = clamp(Number.isFinite(scale) ? scale : MIN_ZOOM, MIN_ZOOM, MAX_ZOOM);
  if (clampedScale <= MIN_ZOOM + FIT_EPSILON || fitW <= 0 || fitH <= 0 || viewW <= 0 || viewH <= 0) {
    return { scale: MIN_ZOOM, x: 0, y: 0 };
  }

  const cu = clamp(Number.isFinite(u) ? u : 0.5, 0, 1);
  const cv = clamp(Number.isFinite(v) ? v : 0.5, 0, 1);

  const scaledW = fitW * clampedScale;
  const scaledH = fitH * clampedScale;
  const maxTx = Math.max(0, (scaledW - viewW) / 2);
  const maxTy = Math.max(0, (scaledH - viewH) / 2);

  const rawTx = (0.5 - cu) * scaledW;
  const rawTy = (0.5 - cv) * scaledH;

  const tx = clamp(rawTx, -maxTx, maxTx);
  const ty = clamp(rawTy, -maxTy, maxTy);

  return normalizeZoomState({
    scale: clampedScale,
    x: maxTx > 0 ? tx / scaledW : 0,
    y: maxTy > 0 ? ty / scaledH : 0,
  });
}

export function stepZoom(currentScale: number, direction: 'in' | 'out'): number {
  const scale = clamp(Number.isFinite(currentScale) ? currentScale : MIN_ZOOM, MIN_ZOOM, MAX_ZOOM);
  if (direction === 'in') {
    for (const step of ZOOM_STEPS) {
      if (step > scale + STEP_EPSILON) {
        return step;
      }
    }
    return MAX_ZOOM;
  }

  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
    const step = ZOOM_STEPS[i];
    if (step < scale - STEP_EPSILON) {
      return step;
    }
  }
  return MIN_ZOOM;
}
