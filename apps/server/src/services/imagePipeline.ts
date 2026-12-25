import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import heicConvert from 'heic-convert';
import type { PhotoItem } from '@pickloupe/shared';

// Prevent Windows file descriptor caching so Move exports never fail with EBUSY/EPERM.
sharp.cache(false);

export type ImageSize = 'thumb' | 'preview' | 'full';

const SIZE_CONFIG: Record<ImageSize, { maxDim: number; quality: number }> = {
  thumb: { maxDim: 320, quality: 75 },
  preview: { maxDim: 1600, quality: 82 },
  full: { maxDim: 4096, quality: 92 },
};

const HEIC_EXTS = new Set(['.heic', '.heif']);

export class ImagePipeline {
  private readonly cacheDir: string;
  private readonly inFlight = new Map<string, Promise<Buffer>>();

  constructor(cacheDir: string) {
    this.cacheDir = cacheDir;
  }

  async renderImage(
    sessionId: string,
    photo: Pick<PhotoItem, 'id' | 'extension' | 'mtimeMs'>,
    sourcePath: string,
    size: ImageSize
  ): Promise<Buffer> {
    const cacheFile = path.join(
      this.cacheDir,
      sessionId,
      size,
      `${photo.id}_${photo.mtimeMs}.jpg`
    );

    try {
      return await fs.readFile(cacheFile);
    } catch {
      // Cache miss — generate below
    }

    const existingPromise = this.inFlight.get(cacheFile);
    if (existingPromise) {
      return existingPromise;
    }

    const task = this.generateAndCache(sourcePath, photo.extension, size, cacheFile).finally(() => {
      this.inFlight.delete(cacheFile);
    });
    this.inFlight.set(cacheFile, task);
    return task;
  }

  private async generateAndCache(
    sourcePath: string,
    extension: string,
    size: ImageSize,
    cacheFile: string
  ): Promise<Buffer> {
    const cfg = SIZE_CONFIG[size];
    let buffer: Buffer;

    try {
      buffer = await this.encodeWithSharp(sourcePath, cfg.maxDim, cfg.quality);
    } catch (err) {
      if (HEIC_EXTS.has(extension.toLowerCase())) {
        const rawInput = await fs.readFile(sourcePath);
        const converted = await heicConvert({
          buffer: rawInput,
          format: 'JPEG',
          quality: 0.92,
        });
        const heicBuffer = Buffer.isBuffer(converted)
          ? converted
          : Buffer.from(new Uint8Array(converted));
        buffer = await this.encodeWithSharp(heicBuffer, cfg.maxDim, cfg.quality);
      } else {
        throw err;
      }
    }

    try {
      await fs.mkdir(path.dirname(cacheFile), { recursive: true });
      const tmp = `${cacheFile}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmp, buffer);
      await fs.rename(tmp, cacheFile);
    } catch {
      // Best-effort cache write; return rendered buffer even if disk write fails
    }

    return buffer;
  }

  private async encodeWithSharp(
    input: string | Buffer,
    maxDim: number,
    quality: number
  ): Promise<Buffer> {
    return sharp(input)
      .rotate()
      .resize({
        width: maxDim,
        height: maxDim,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality, mozjpeg: false })
      .toBuffer();
  }

  async clearSessionCache(sessionId: string): Promise<void> {
    const dir = path.join(this.cacheDir, sessionId);
    await fs.rm(dir, { recursive: true, force: true });
  }
}
