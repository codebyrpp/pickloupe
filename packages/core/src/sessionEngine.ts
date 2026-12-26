import {
  computeCounts,
  normalizeRotation,
  type ClusteringStatus,
  type PhotoItem,
  type RotationDegrees,
  type SessionData,
  type ShootCounts,
  type TriageStatus,
} from '@pickloupe/shared';
import type { ScannedShoot } from './catalog.js';

export const MAX_UNDO_STACK = 200;

export interface UndoPhotoChange {
  photoId: string;
  prevStatus: TriageStatus;
  prevRotation: RotationDegrees;
}

export interface LegacyUndoEntry {
  photoId: string;
  prevStatus: TriageStatus;
  prevRotation: RotationDegrees;
  prevActivePhotoId: string | null;
}

export interface CompoundUndoEntry {
  changes: UndoPhotoChange[];
  prevActivePhotoId: string | null;
}

export type UndoEntry = LegacyUndoEntry | CompoundUndoEntry;

export function isCompoundUndoEntry(entry: UndoEntry): entry is CompoundUndoEntry {
  return 'changes' in entry && Array.isArray(entry.changes);
}

export function createInitialClusteringStatus(total = 0): ClusteringStatus {
  return {
    addonState: 'not_installed',
    phase: 'idle',
    completed: 0,
    total,
    sensitivity: 'strict',
  };
}

export interface PersistedSession {
  id: string;
  name: string;
  folderPath: string;
  targetCount: number | null;
  lastOpenedAt: string;
  lastActivePhotoId: string | null;
  decisions: Record<string, TriageStatus>;
  rotations: Record<string, RotationDegrees>;
  undoStack: UndoEntry[];
  totalPhotos: number;
  counts: ShootCounts;
}

export interface SessionIndexEntry {
  id: string;
  name: string;
  folderPath: string;
  targetCount: number | null;
  lastOpenedAt: string;
  totalPhotos: number;
  counts: ShootCounts;
}

export interface LoadedSessionState {
  data: SessionData;
  persisted: PersistedSession;
}

export function hydrateSession(params: {
  id: string;
  name: string;
  folderPath: string;
  scanned: ScannedShoot;
  existing: PersistedSession | null;
  nowIso?: string;
}): LoadedSessionState {
  const { id, name, folderPath, scanned, existing, nowIso = new Date().toISOString() } = params;

  const decisions: Record<string, TriageStatus> = existing?.decisions
    ? { ...existing.decisions }
    : {};
  const rotations: Record<string, RotationDegrees> = existing?.rotations
    ? { ...existing.rotations }
    : {};
  const undoStack: UndoEntry[] = existing?.undoStack ? [...existing.undoStack] : [];

  const photos: PhotoItem[] = scanned.photos.map((p) => ({
    ...p,
    status: decisions[p.id] ?? 'unreviewed',
    rotation: normalizeRotation(rotations[p.id] ?? 0),
  }));

  const counts = computeCounts(photos);
  const validIds = new Set(photos.map((p) => p.id));
  const lastActivePhotoId =
    existing?.lastActivePhotoId && validIds.has(existing.lastActivePhotoId)
      ? existing.lastActivePhotoId
      : photos[0]?.id ?? null;

  const persisted: PersistedSession = {
    id,
    name,
    folderPath,
    targetCount: existing?.targetCount ?? null,
    lastOpenedAt: nowIso,
    lastActivePhotoId,
    decisions,
    rotations,
    undoStack,
    totalPhotos: photos.length,
    counts,
  };

  const data: SessionData = {
    id: persisted.id,
    name: persisted.name,
    folderPath: persisted.folderPath,
    targetCount: persisted.targetCount,
    lastOpenedAt: persisted.lastOpenedAt,
    lastActivePhotoId: persisted.lastActivePhotoId,
    subfolders: scanned.subfolders,
    photos,
    burstGroups: scanned.burstGroups,
    clusters: [],
    clustering: createInitialClusteringStatus(photos.length),
    counts,
    canUndo: persisted.undoStack.length > 0,
  };

  return { data, persisted };
}

export function syncPersistedSnapshot(loaded: LoadedSessionState): PersistedSession {
  const counts = computeCounts(loaded.data.photos);
  loaded.persisted.counts = counts;
  loaded.persisted.totalPhotos = loaded.data.photos.length;
  loaded.persisted.lastActivePhotoId = loaded.data.lastActivePhotoId;
  loaded.persisted.targetCount = loaded.data.targetCount;
  loaded.data.counts = counts;
  loaded.data.canUndo = loaded.persisted.undoStack.length > 0;
  return loaded.persisted;
}

export function clonePersistedSession(persisted: PersistedSession): PersistedSession {
  return {
    id: persisted.id,
    name: persisted.name,
    folderPath: persisted.folderPath,
    targetCount: persisted.targetCount,
    lastOpenedAt: persisted.lastOpenedAt,
    lastActivePhotoId: persisted.lastActivePhotoId,
    decisions: { ...persisted.decisions },
    rotations: { ...persisted.rotations },
    undoStack: persisted.undoStack.map((entry) =>
      isCompoundUndoEntry(entry)
        ? {
            prevActivePhotoId: entry.prevActivePhotoId,
            changes: entry.changes.map((c) => ({ ...c })),
          }
        : { ...entry }
    ),
    totalPhotos: persisted.totalPhotos,
    counts: { ...persisted.counts },
  };
}

export function toIndexEntry(persisted: PersistedSession): SessionIndexEntry {
  return {
    id: persisted.id,
    name: persisted.name,
    folderPath: persisted.folderPath,
    targetCount: persisted.targetCount,
    lastOpenedAt: persisted.lastOpenedAt,
    totalPhotos: persisted.totalPhotos,
    counts: { ...persisted.counts },
  };
}

export function recordTriage(
  loaded: LoadedSessionState,
  photoId: string,
  status: TriageStatus,
  prevActivePhotoId: string | null
): PhotoItem | null {
  const photo = loaded.data.photos.find((p) => p.id === photoId);
  if (!photo) return null;

  if (photo.status !== status) {
    loaded.persisted.undoStack.push({
      photoId,
      prevStatus: photo.status,
      prevRotation: photo.rotation,
      prevActivePhotoId,
    });
    if (loaded.persisted.undoStack.length > MAX_UNDO_STACK) {
      loaded.persisted.undoStack.shift();
    }
  }

  photo.status = status;
  loaded.persisted.decisions[photoId] = status;
  loaded.data.counts = computeCounts(loaded.data.photos);
  loaded.data.canUndo = loaded.persisted.undoStack.length > 0;
  return photo;
}

export function recordRotation(
  loaded: LoadedSessionState,
  photoId: string,
  delta: 90 | -90,
  prevActivePhotoId: string | null
): PhotoItem | null {
  const photo = loaded.data.photos.find((p) => p.id === photoId);
  if (!photo) return null;

  const nextRotation = normalizeRotation(photo.rotation + delta);
  loaded.persisted.undoStack.push({
    photoId,
    prevStatus: photo.status,
    prevRotation: photo.rotation,
    prevActivePhotoId,
  });
  if (loaded.persisted.undoStack.length > MAX_UNDO_STACK) {
    loaded.persisted.undoStack.shift();
  }

  photo.rotation = nextRotation;
  loaded.persisted.rotations[photoId] = nextRotation;
  loaded.data.canUndo = loaded.persisted.undoStack.length > 0;
  return photo;
}

export function recordBatchTriage(
  loaded: LoadedSessionState,
  updates: Array<{ photoId: string; status: TriageStatus }>,
  prevActivePhotoId: string | null
): PhotoItem[] {
  const byId = new Map(loaded.data.photos.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const changes: UndoPhotoChange[] = [];
  const updatedPhotos: PhotoItem[] = [];

  for (const update of updates) {
    if (seen.has(update.photoId)) continue;
    seen.add(update.photoId);
    const photo = byId.get(update.photoId);
    if (!photo) continue;

    if (photo.status !== update.status) {
      changes.push({
        photoId: photo.id,
        prevStatus: photo.status,
        prevRotation: photo.rotation,
      });
    }

    photo.status = update.status;
    loaded.persisted.decisions[photo.id] = update.status;
    updatedPhotos.push(photo);
  }

  if (changes.length > 0) {
    loaded.persisted.undoStack.push({
      changes,
      prevActivePhotoId,
    });
    if (loaded.persisted.undoStack.length > MAX_UNDO_STACK) {
      loaded.persisted.undoStack.shift();
    }
  }

  loaded.data.counts = computeCounts(loaded.data.photos);
  loaded.data.canUndo = loaded.persisted.undoStack.length > 0;
  return updatedPhotos;
}

export function popUndo(
  loaded: LoadedSessionState
): { photos: PhotoItem[]; restoreActivePhotoId: string | null } | null {
  const entry = loaded.persisted.undoStack.pop();
  if (!entry) return null;

  const changes: UndoPhotoChange[] = isCompoundUndoEntry(entry)
    ? entry.changes
    : [
        {
          photoId: entry.photoId,
          prevStatus: entry.prevStatus,
          prevRotation: entry.prevRotation,
        },
      ];

  const byId = new Map(loaded.data.photos.map((p) => [p.id, p]));
  const restored: PhotoItem[] = [];

  for (const change of changes) {
    const photo = byId.get(change.photoId);
    if (!photo) continue;
    photo.status = change.prevStatus;
    photo.rotation = normalizeRotation(change.prevRotation);
    loaded.persisted.decisions[photo.id] = change.prevStatus;
    loaded.persisted.rotations[photo.id] = photo.rotation;
    restored.push(photo);
  }

  loaded.data.counts = computeCounts(loaded.data.photos);
  loaded.data.canUndo = loaded.persisted.undoStack.length > 0;

  if (restored.length === 0) return null;
  return { photos: restored, restoreActivePhotoId: entry.prevActivePhotoId };
}
