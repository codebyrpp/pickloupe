/// <reference lib="webworker" />
import exifr from 'exifr';
import { EXIF_PICK_FIELDS, isHeicExtension, normalizeExifData } from '@pickloupe/core';
import type { ImageSize, PhotoExif } from '@pickloupe/shared';

const SIZE_CONFIG: Record<ImageSize, { maxDim: number; quality: number }> = {
  thumb: { maxDim: 384, quality: 0.8 },
  preview: { maxDim: 1600, quality: 0.82 },
  full: { maxDim: 4096, quality: 0.92 },
};

export type WorkerJobRequest =
  | {
      id: number;
      type: 'exif';
      file: File;
    }
  | {
      id: number;
      type: 'render';
      file: File;
      extLower: string;
      size: ImageSize;
    };

export type WorkerJobResponse =
  | { id: number; ok: true; kind: 'exif'; exif: PhotoExif }
  | { id: number; ok: true; kind: 'render'; blob: Blob }
  | {
      id: number;
      ok: false;
      code: 'UNSUPPORTED_FORMAT' | 'DECODE_ERROR';
      message: string;
    };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (event: MessageEvent<WorkerJobRequest>) => {
  const req = event.data;

  if (req.type === 'exif') {
    try {
      const data = await exifr.parse(req.file, {
        tiff: true,
        exif: true,
        pick: [...EXIF_PICK_FIELDS],
      });
      const exif = normalizeExifData(data as Record<string, unknown> | null | undefined);
      ctx.postMessage({ id: req.id, ok: true, kind: 'exif', exif } satisfies WorkerJobResponse);
    } catch {
      ctx.postMessage({ id: req.id, ok: true, kind: 'exif', exif: {} } satisfies WorkerJobResponse);
    }
    return;
  }

  try {
    const cfg = SIZE_CONFIG[req.size];
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(req.file);
    } catch {
      const isHeic = isHeicExtension(req.extLower);
      ctx.postMessage({
        id: req.id,
        ok: false,
        code: isHeic ? 'UNSUPPORTED_FORMAT' : 'DECODE_ERROR',
        message: isHeic
          ? "This browser can't preview iPhone HEIC photos. You can still pick and export the original file, or use the desktop app for full previews."
          : 'Browser could not decode this image file.',
      } satisfies WorkerJobResponse);
      return;
    }

    const origW = bitmap.width;
    const origH = bitmap.height;
    const scale = Math.min(1, cfg.maxDim / Math.max(origW, origH, 1));
    const dstW = Math.max(1, Math.round(origW * scale));
    const dstH = Math.max(1, Math.round(origH * scale));

    const canvas = new OffscreenCanvas(dstW, dstH);
    const context = canvas.getContext('2d');
    if (!context) {
      bitmap.close();
      throw new Error('Could not initialize 2D OffscreenCanvas context');
    }
    context.drawImage(bitmap, 0, 0, dstW, dstH);
    bitmap.close();

    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: cfg.quality });
    ctx.postMessage({ id: req.id, ok: true, kind: 'render', blob } satisfies WorkerJobResponse);
  } catch (err) {
    const isHeic = isHeicExtension(req.extLower);
    ctx.postMessage({
      id: req.id,
      ok: false,
      code: isHeic ? 'UNSUPPORTED_FORMAT' : 'DECODE_ERROR',
      message: err instanceof Error ? err.message : String(err),
    } satisfies WorkerJobResponse);
  }
};
