import fs from 'node:fs/promises';
import path from 'node:path';
import exifr from 'exifr';
import {
  assembleScannedShoot,
  DEFAULT_BURST_WINDOW_MS,
  detectBurstGroups,
  DISPLAY_EXTENSIONS,
  EXIF_PICK_FIELDS,
  getExtensionLower,
  isDisplayExtension,
  isRawExtension,
  makePhotoId,
  normalizeExifData,
  RAW_EXTENSIONS,
  shouldIgnoreEntryName,
  type ScannedDisplayEntry,
  type ScannedRawEntry,
  type ScannedShoot,
} from '@pickloupe/core';
import type { PhotoExif } from '@pickloupe/shared';
import type { PhotoSource } from './types.js';

export { DISPLAY_EXTENSIONS, RAW_EXTENSIONS, makePhotoId, detectBurstGroups };

function toPosixRelative(rootDir: string, fullPath: string): string {
  return path.relative(rootDir, fullPath).split(path.sep).join('/');
}

async function readExifMetadata(filePath: string): Promise<PhotoExif> {
  try {
    const data = await exifr.parse(filePath, {
      tiff: true,
      exif: true,
      pick: [...EXIF_PICK_FIELDS],
    });
    return normalizeExifData(data as Record<string, unknown> | null | undefined);
  } catch {
    return {};
  }
}

export class LocalFolderSource implements PhotoSource {
  readonly kind = 'local' as const;
  readonly rootIdentifier: string;
  private readonly rootDir: string;
  private readonly burstWindowMs: number;

  constructor(folderPath: string, options?: { burstWindowMs?: number }) {
    this.rootDir = path.resolve(folderPath);
    this.rootIdentifier = this.rootDir;
    this.burstWindowMs = options?.burstWindowMs ?? DEFAULT_BURST_WINDOW_MS;
  }

  resolveAbsolutePath(relativePath: string): string {
    const normalized = path.normalize(relativePath.split('/').join(path.sep));
    const resolved = path.resolve(this.rootDir, normalized);
    const rootWithSep = this.rootDir.endsWith(path.sep) ? this.rootDir : this.rootDir + path.sep;
    const checkResolved = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    const checkRoot = process.platform === 'win32' ? rootWithSep.toLowerCase() : rootWithSep;
    if (
      checkResolved !==
        (process.platform === 'win32' ? this.rootDir.toLowerCase() : this.rootDir) &&
      !checkResolved.startsWith(checkRoot)
    ) {
      throw new Error('Path escapes shoot root folder');
    }
    return resolved;
  }

  async scan(): Promise<ScannedShoot> {
    const displayFiles: Array<{
      fullPath: string;
      relativePath: string;
      sizeBytes: number;
      mtimeMs: number;
    }> = [];
    const rawEntries: ScannedRawEntry[] = [];

    const walk = async (dir: string): Promise<void> => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (shouldIgnoreEntryName(entry.name)) {
          continue;
        }
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile()) {
          const ext = getExtensionLower(entry.name);
          if (!isDisplayExtension(ext) && !isRawExtension(ext)) {
            continue;
          }
          const stat = await fs.stat(fullPath);
          const relativePath = toPosixRelative(this.rootDir, fullPath);
          if (isDisplayExtension(ext)) {
            displayFiles.push({
              fullPath,
              relativePath,
              sizeBytes: stat.size,
              mtimeMs: Math.round(stat.mtimeMs),
            });
          } else if (isRawExtension(ext)) {
            rawEntries.push({
              relativePath,
              sizeBytes: stat.size,
            });
          }
        }
      }
    };

    await walk(this.rootDir);

    // Read EXIF in controlled concurrency batches so large shoots stay responsive
    const displayEntries: ScannedDisplayEntry[] = new Array(displayFiles.length);
    const concurrency = 12;
    let cursor = 0;

    const worker = async () => {
      while (cursor < displayFiles.length) {
        const index = cursor++;
        const file = displayFiles[index];
        const exif = await readExifMetadata(file.fullPath);
        displayEntries[index] = {
          relativePath: file.relativePath,
          sizeBytes: file.sizeBytes,
          mtimeMs: file.mtimeMs,
          exif,
        };
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, displayFiles.length) }, () =>
      worker()
    );
    await Promise.all(workers);

    return assembleScannedShoot(displayEntries, rawEntries, {
      burstWindowMs: this.burstWindowMs,
    });
  }
}
