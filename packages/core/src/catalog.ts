import type { BurstGroup, CompanionRaw, PhotoExif, PhotoItem } from '@pickloupe/shared';
import { sha1Hex } from './sha1.js';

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

export const IGNORED_NAMES = new Set(['@eaDir', 'Thumbs.db', 'desktop.ini', '__MACOSX']);
export const DEFAULT_BURST_WINDOW_MS = 3000;

export const EXIF_PICK_FIELDS = [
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
] as const;

export interface ScannedDisplayEntry {
  relativePath: string;
  sizeBytes: number;
  mtimeMs: number;
  exif: PhotoExif;
}

export interface ScannedRawEntry {
  relativePath: string;
  sizeBytes: number;
}

export interface ScannedShoot {
  photos: Omit<PhotoItem, 'status' | 'rotation'>[];
  subfolders: string[];
  burstGroups: BurstGroup[];
}

export function makePhotoId(relativePath: string): string {
  return sha1Hex(relativePath).slice(0, 16);
}

export function getExtension(filename: string): string {
  const lastDot = filename.lastIndexOf('.');
  if (lastDot <= 0) return '';
  return filename.slice(lastDot);
}

export function getExtensionLower(filename: string): string {
  return getExtension(filename).toLowerCase();
}

export function splitSubfolderAndFilename(relativePath: string): {
  subfolder: string;
  filename: string;
} {
  const lastSlash = relativePath.lastIndexOf('/');
  if (lastSlash === -1) {
    return { subfolder: '', filename: relativePath };
  }
  return {
    subfolder: relativePath.slice(0, lastSlash),
    filename: relativePath.slice(lastSlash + 1),
  };
}

export function pairKey(subfolder: string, filename: string): string {
  const ext = getExtension(filename);
  const stem = filename.slice(0, filename.length - ext.length).toLowerCase();
  return `${subfolder.toLowerCase()}::${stem}`;
}

export function shouldIgnoreEntryName(name: string): boolean {
  return name.startsWith('.') || IGNORED_NAMES.has(name);
}

export function isDisplayExtension(extLower: string): boolean {
  return DISPLAY_EXTENSIONS.has(extLower);
}

export function isRawExtension(extLower: string): boolean {
  return RAW_EXTENSIONS.has(extLower);
}

export function isHeicExtension(extLower: string): boolean {
  return extLower === '.heic' || extLower === '.heif';
}

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function naturalCompare(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

export function normalizeExifData(data: Record<string, unknown> | null | undefined): PhotoExif {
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

  const width =
    typeof data.ExifImageWidth === 'number' ? data.ExifImageWidth : data.ImageWidth;
  const height =
    typeof data.ExifImageHeight === 'number' ? data.ExifImageHeight : data.ImageHeight;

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
      const groupId = sha1Hex(current.map((p) => p.id).join(',')).slice(0, 12);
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

export function assembleScannedShoot(
  displayEntries: ScannedDisplayEntry[],
  rawEntries: ScannedRawEntry[],
  options?: { burstWindowMs?: number }
): ScannedShoot {
  const rawMap = new Map<string, CompanionRaw>();
  for (const raw of rawEntries) {
    const { subfolder, filename } = splitSubfolderAndFilename(raw.relativePath);
    const ext = getExtensionLower(filename);
    if (!RAW_EXTENSIONS.has(ext)) continue;
    const key = pairKey(subfolder, filename);
    if (!rawMap.has(key)) {
      rawMap.set(key, {
        filename,
        relativePath: raw.relativePath,
        extension: ext,
        sizeBytes: raw.sizeBytes,
      });
    }
  }

  const photos: Omit<PhotoItem, 'status' | 'rotation'>[] = displayEntries.map((entry) => {
    const { subfolder, filename } = splitSubfolderAndFilename(entry.relativePath);
    const ext = getExtensionLower(filename);
    const key = pairKey(subfolder, filename);
    return {
      id: makePhotoId(entry.relativePath),
      filename,
      relativePath: entry.relativePath,
      subfolder,
      extension: ext,
      sizeBytes: entry.sizeBytes,
      mtimeMs: entry.mtimeMs,
      exif: entry.exif,
      companionRaw: rawMap.get(key),
    };
  });

  photos.sort((a, b) => {
    const aTime = a.exif.captureMs ?? a.mtimeMs;
    const bTime = b.exif.captureMs ?? b.mtimeMs;
    if (aTime !== bTime) return aTime - bTime;
    return naturalCompare(a.relativePath, b.relativePath);
  });

  const subfolderSet = new Set<string>();
  for (const p of photos) {
    subfolderSet.add(p.subfolder);
  }
  const subfolders = Array.from(subfolderSet).sort(naturalCompare);

  const burstGroups = detectBurstGroups(photos, options?.burstWindowMs ?? DEFAULT_BURST_WINDOW_MS);

  return {
    photos,
    subfolders,
    burstGroups,
  };
}
