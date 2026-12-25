import { describe, expect, it } from 'vitest';
import {
  computeFitSize,
  computeMinimapRect,
  DEFAULT_ZOOM,
  isZoomed,
  MAX_ZOOM,
  MIN_ZOOM,
  minimapPointToZoom,
  normalizeZoomState,
  panByPixels,
  stepZoom,
  zoomAtPoint,
  zoomStateToPixels,
} from '@pickloupe/shared';

describe('shared zoom math', () => {
  it('normalizes, clamps, handles NaN, and snaps near-fit zoom to DEFAULT_ZOOM', () => {
    expect(normalizeZoomState({ scale: 1.005, x: 0.4, y: -0.3 })).toEqual(DEFAULT_ZOOM);
    expect(normalizeZoomState({ scale: 0.2, x: 0.2, y: 0.2 })).toEqual(DEFAULT_ZOOM);
    expect(normalizeZoomState({ scale: 99, x: 5, y: -5 })).toEqual({
      scale: MAX_ZOOM,
      x: 0.5,
      y: -0.5,
    });
    expect(normalizeZoomState({ scale: Number.NaN, x: Number.POSITIVE_INFINITY, y: 0 })).toEqual(
      DEFAULT_ZOOM
    );
    expect(normalizeZoomState({ scale: 2, x: Number.NaN, y: Number.NEGATIVE_INFINITY })).toEqual({
      scale: 2,
      x: 0,
      y: 0,
    });
    expect(isZoomed(DEFAULT_ZOOM)).toBe(false);
    expect(isZoomed({ scale: 1.5, x: 0, y: 0 })).toBe(true);
  });

  it('computes fit sizes for landscape, portrait, and rotated photos', () => {
    // 1000x500 landscape in 800x600 viewport -> limited by width -> 800x400
    expect(computeFitSize(800, 600, 1000, 500, 0)).toEqual({
      fitW: 800,
      fitH: 400,
      swapped: false,
    });

    // Same photo rotated 90deg becomes 500x1000 portrait -> limited by height -> 300x600
    expect(computeFitSize(800, 600, 1000, 500, 90)).toEqual({
      fitW: 300,
      fitH: 600,
      swapped: true,
    });

    expect(computeFitSize(800, 600, 1000, 500, 270)).toEqual({
      fitW: 300,
      fitH: 600,
      swapped: true,
    });

    expect(computeFitSize(800, 600, 600, 1200, 180)).toEqual({
      fitW: 300,
      fitH: 600,
      swapped: false,
    });
  });

  it('zoomAtPoint keeps cursor focal point stationary and clamps to edges', () => {
    const viewW = 1000;
    const viewH = 600;
    const { fitW, fitH } = computeFitSize(viewW, viewH, 1600, 800, 0); // 1000x500

    // Zoom to 3x at point (200, 50) relative to viewport center
    const pointerX = 200;
    const pointerY = 50;
    const next = zoomAtPoint(DEFAULT_ZOOM, 3, pointerX, pointerY, fitW, fitH, viewW, viewH);
    const px = zoomStateToPixels(next, fitW, fitH, viewW, viewH);

    // At Fit (1x), image point under cursor is (200, 50).
    // At 3x, that point should still map to viewport offset (200, 50).
    expect(200 * 3 + px.tx).toBeCloseTo(pointerX, 4);
    expect(50 * 3 + px.ty).toBeCloseTo(pointerY, 4);

    // Zooming at extreme corner must clamp within bounds so no blank edge is exposed
    const corner = zoomAtPoint(DEFAULT_ZOOM, 2, 490, 240, fitW, fitH, viewW, viewH);
    const cornerPx = zoomStateToPixels(corner, fitW, fitH, viewW, viewH);
    expect(Math.abs(cornerPx.tx)).toBeLessThanOrEqual(cornerPx.maxTx + 0.001);
    expect(Math.abs(cornerPx.ty)).toBeLessThanOrEqual(cornerPx.maxTy + 0.001);

    // Zooming back down to <= 1.01 snaps to DEFAULT_ZOOM
    expect(zoomAtPoint(next, 1, 100, -50, fitW, fitH, viewW, viewH)).toEqual(DEFAULT_ZOOM);
  });

  it('panByPixels clamps drag distance so the photo cannot be dragged off-screen', () => {
    const viewW = 800;
    const viewH = 600;
    const { fitW, fitH } = computeFitSize(viewW, viewH, 800, 600, 0); // 800x600
    const start = { scale: 2, x: 0, y: 0 };

    // Scaled is 1600x1200 -> maxTx = 400, maxTy = 300
    const pannedFar = panByPixels(start, 9999, -9999, fitW, fitH, viewW, viewH);
    const px = zoomStateToPixels(pannedFar, fitW, fitH, viewW, viewH);
    expect(px.tx).toBeCloseTo(400, 4);
    expect(px.ty).toBeCloseTo(-300, 4);
  });

  it('computeMinimapRect and minimapPointToZoom round-trip accurately', () => {
    const viewW = 1000;
    const viewH = 600;
    const { fitW, fitH } = computeFitSize(viewW, viewH, 1000, 600, 0); // 1000x600

    // Fit state returns full rect
    expect(computeMinimapRect(DEFAULT_ZOOM, fitW, fitH, viewW, viewH)).toEqual({
      left: 0,
      top: 0,
      width: 1,
      height: 1,
    });

    // At 2x zoom centered at (0.3, 0.7) -> visible rect is 0.5 x 0.5 centered at (0.3, 0.7)
    const zoomed = minimapPointToZoom(2, 0.3, 0.7, fitW, fitH, viewW, viewH);
    const rect = computeMinimapRect(zoomed, fitW, fitH, viewW, viewH);

    expect(rect.width).toBeCloseTo(0.5, 4);
    expect(rect.height).toBeCloseTo(0.5, 4);
    expect(rect.left + rect.width / 2).toBeCloseTo(0.3, 4);
    expect(rect.top + rect.height / 2).toBeCloseTo(0.7, 4);
  });

  it('stepZoom moves cleanly across discrete steps within bounds', () => {
    expect(stepZoom(1, 'out')).toBe(MIN_ZOOM);
    expect(stepZoom(1, 'in')).toBe(1.25);
    expect(stepZoom(1.25, 'in')).toBe(1.5);
    expect(stepZoom(1.99, 'in')).toBe(2.5);
    expect(stepZoom(2.0, 'out')).toBe(1.5);
    expect(stepZoom(5, 'in')).toBe(MAX_ZOOM);
    expect(stepZoom(5, 'out')).toBe(4);
  });
});
