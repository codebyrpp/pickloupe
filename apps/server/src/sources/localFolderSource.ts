import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import exifr from 'exifr';
import type { BurstGroup, CompanionRaw, PhotoExif, PhotoItem } from '@pickloupe/shared';
import type { PhotoSource, ScannedShoot } from './types.js';

export const DISPLAY_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.heic',
  '.heif',
]);

export const RAW_EXTENSIONS = new Set([
  '.cr2',
  '.cr3',
  '.nef',
  '.arw',
  '.dng',
  '.raf',
  '.orf',
  '.rw2',
  '.pef',
  '.srw',
]);

const IGNORED_NAMES = new Set(['@eaDir', 'Thumbs.db', 'desktop.ini', '__MACOSX']);
const DEFAULT_BURST_WINDOW_MS = 3000;

export function makePhotoId(relativePath: string): string {
  return crypto.createHash('sha1').update(relativePath).digest('hex').slice(0, 16);
}

function toPosixRelative(rootDir: string, fullPath: string): string {
  return path.relative(rootDir, fullPath).split(path.sep).join('/');
}

function splitSubfolderAndFilename(relativePath: string): { subfolder: string; filename: string } {
  const lastSlash = relativePath.lastIndexOf('/');
  if (lastSlash === -1) {
    return { subfolder: '', filename: relativePath };
  }
  return {
    subfolder: relativePath.slice(0, lastSlash),
    filename: relativePath.slice(lastSlash + 1),
  };
}

function pairKey(subfolder: string, filename: string): string {
  const ext = path.extname(filename);
  const stem = filename.slice(0, filename.length - ext.length).toLowerCase();
  return `${subfolder.toLowerCase()}::${stem}`;
}

async function readExifMetadata(filePath: string): Promise<PhotoExif> {
  try {
    const data = await exifr.parse(filePath, {
      tiff: true,
      exif: true,
      pick: [
        'Orientation',
        'DateTimeOriginal',
        'CreateDate',
        'Make',
        'Model',
        'LensModel',
        'ISO',
        'FNumber',
        'ExposureTime',
        'FocalLength',
        'ExifImageWidth',
        'ExifImageHeight',
        'ImageWidth',
        'ImageHeight',
      ],
    });

    if (!data) return {};

    const rawDate = data.DateTimeOriginal ?? data.CreateDate;
    let dateTimeOriginal: string | undefined;
    let captureMs: number | undefined;
    if (rawDate instanceof Date && !Number.isNaN(rawDate.getTime())) {
      dateTimeOriginal = rawDate.toISOString();
      captureMs = rawDate.getTime();
    } else if (typeof rawDate === 'string') {
      const normalized = rawDate.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3');
      const parsed = Date.parse(normalized);
      if (!Number.isNaN(parsed)) {
        dateTimeOriginal = new Date(parsed).toISOString();
        captureMs = parsed;
      }
    }

    const width = typeof data.ExifImageWidth === 'number' ? data.ExifImageWidth : data.ImageWidth;
    const height = typeof data.ExifImageHeight === 'number' ? data.ExifImageHeight : data.ImageHeight;

    return {
      dateTimeOriginal,
      captureMs,
      orientation: typeof data.Orientation === 'number' ? data.Orientation : undefined,
      make: typeof data.Make === 'string' ? data.Make.trim() : undefined,
      model: typeof data.Model === 'string' ? data.Model.trim() : undefined,
      lensModel: typeof data.LensModel === 'string' ? data.LensModel.trim() : undefined,
      iso: typeof data.ISO === 'number' ? data.ISO : undefined,
      fNumber: typeof data.FNumber === 'number' ? data.FNumber : undefined,
      exposureTime: typeof data.ExposureTime === 'number' ? data.ExposureTime : undefined,
      focalLength: typeof data.FocalLength === 'number' ? data.FocalLength : undefined,
      width: typeof width === 'number' ? width : undefined,
      height: typeof height === 'number' ? height : undefined,
    };
  } catch {
    return {};
  }
}

export function detectBurstGroups(
  photos: Omit<PhotoItem, 'status' | 'rotation'>[],
  windowMs = DEFAULT_BURST_WINDOW_MS
): BurstGroup[] {
  const groups: BurstGroup[] = [];
  let current: Omit<PhotoItem, 'status' | 'rotation'>[] = [];

  const flush = () => {
    if (current.length >= 2) {
      const startMs = current[0].exif.captureMs!;
      const endMs = current[current.length - 1].exif.captureMs!;
      const groupId = crypto
        .createHash('sha1')
        .update(current.map((p) => p.id).join(','))
        .digest('hex')
        .slice(0, 12);
      for (const p of current) {
        p.burstGroupId = groupId;
      }
      groups.push({
        id: groupId,
        subfolder: current[0].subfolder,
        photoIds: current.map((p) => p.id),
        startMs,
        endMs,
      });
    }
    current = [];
  };

  for (const photo of photos) {
    const captureMs = photo.exif.captureMs;
    if (typeof captureMs !== 'number' || !Number.isFinite(captureMs)) {
      flush();
      continue;
    }

    if (current.length === 0) {
      current.push(photo);
      continue;
    }

    const prev = current[current.length - 1];
    const prevMs = prev.exif.captureMs!;
    const sameFolder = photo.subfolder === prev.subfolder;
    const withinWindow = captureMs - prevMs >= 0 && captureMs - prevMs <= windowMs;

    if (sameFolder && withinWindow) {
      current.push(photo);
    } else {
      flush();
      current.push(photo);
    }
  }
  flush();

  return groups;
}

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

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
    if (checkResolved !== (process.platform === 'win32' ? this.rootDir.toLowerCase() : this.rootDir) && !checkResolved.startsWith(checkRoot)) {
      throw new Error('Path escapes shoot root folder');
    }
    return resolved;
  }

  async scan(): Promise<ScannedShoot> {
    const displayFiles: { fullPath: string; relativePath: string; subfolder: string; filename: string; ext: string; sizeBytes: number; mtimeMs: number }[] = [];
    const rawMap = new Map<string, CompanionRaw>();

    const walk = async (dir: string): Promise<void> => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || IGNORED_NAMES.has(entry.name)) {
          continue;
        }
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (!DISPLAY_EXTENSIONS.has(ext) && !RAW_EXTENSIONS.has(ext)) {
            continue;
          }
          const stat = await fs.stat(fullPath);
          const relativePath = toPosixRelative(this.rootDir, fullPath);
          const { subfolder, filename } = splitSubfolderAndFilename(relativePath);
          if (DISPLAY_EXTENSIONS.has(ext)) {
            displayFiles.push({
              fullPath,
              relativePath,
              subfolder,
              filename,
              ext,
              sizeBytes: stat.size,
              mtimeMs: Math.round(stat.mtimeMs),
            });
          } else if (RAW_EXTENSIONS.has(ext)) {
            const key = pairKey(subfolder, filename);
            if (!rawMap.has(key)) {
              rawMap.set(key, {
                filename,
                relativePath,
                extension: ext,
                sizeBytes: stat.size,
              });
            }
          }
        }
      }
    };

    await walk(this.rootDir);

    // Read EXIF in controlled concurrency batches so large shoots stay responsive
    const photos: Omit<PhotoItem, 'status' | 'rotation'>[] = new Array(displayFiles.length);
    const concurrency = 12;
    let cursor = 0;

    const worker = async () => {
      while (cursor < displayFiles.length) {
        const index = cursor++;
        const file = displayFiles[index];
        const exif = await readExifMetadata(file.fullPath);
        const key = pairKey(file.subfolder, file.filename);
        const companionRaw = rawMap.get(key);
        photos[index] = {
          id: makePhotoId(file.relativePath),
          filename: file.filename,
          relativePath: file.relativePath,
          subfolder: file.subfolder,
          extension: file.ext,
          sizeBytes: file.sizeBytes,
          mtimeMs: file.mtimeMs,
          exif,
          companionRaw,
        };
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, displayFiles.length) }, () => worker());
    await Promise.all(workers);

    photos.sort((a, b) => {
      const aTime = a.exif.captureMs ?? a.mtimeMs;
      const bTime = b.exif.captureMs ?? b.mtimeMs;
      if (aTime !== bTime) return aTime - bTime;
      return naturalCollator.compare(a.relativePath, b.relativePath);
    });

    const subfolderSet = new Set<string>();
    for (const p of photos) {
      subfolderSet.add(p.subfolder);
    }
    const subfolders = Array.from(subfolderSet).sort((a, b) => naturalCollator.compare(a, b));

    const burstGroups = detectBurstGroups(photos, this.burstWindowMs);

    return {
      photos,
      subfolders,
      burstGroups,
    };
  }
}
