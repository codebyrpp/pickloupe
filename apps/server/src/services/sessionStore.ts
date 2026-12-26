import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  computeCounts,
  normalizeRotation,
  type ClusteringStatus,
  type PhotoItem,
  type RotationDegrees,
  type SessionData,
  type SessionSummary,
  type ShootCounts,
  type TriageStatus,
} from '@pickloupe/shared';
import { LocalFolderSource } from '../sources/localFolderSource.js';

const MAX_UNDO_STACK = 200;

interface UndoPhotoChange {
  photoId: string;
  prevStatus: TriageStatus;
  prevRotation: RotationDegrees;
}

interface LegacyUndoEntry {
  photoId: string;
  prevStatus: TriageStatus;
  prevRotation: RotationDegrees;
  prevActivePhotoId: string | null;
}

interface CompoundUndoEntry {
  changes: UndoPhotoChange[];
  prevActivePhotoId: string | null;
}

type UndoEntry = LegacyUndoEntry | CompoundUndoEntry;

function isCompoundUndoEntry(entry: UndoEntry): entry is CompoundUndoEntry {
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

interface PersistedSession {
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

interface IndexEntry {
  id: string;
  name: string;
  folderPath: string;
  targetCount: number | null;
  lastOpenedAt: string;
  totalPhotos: number;
  counts: ShootCounts;
}

export function makeSessionId(folderPath: string): string {
  const resolved = path.resolve(folderPath);
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmp, filePath);
}

async function readJson<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    const stat = await fs.stat(p);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

export interface LoadedSession {
  data: SessionData;
  source: LocalFolderSource;
  persisted: PersistedSession;
}

export class SessionStore {
  private readonly sessionsDir: string;
  private readonly indexPath: string;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(sessionsDir: string) {
    this.sessionsDir = sessionsDir;
    this.indexPath = path.join(sessionsDir, 'index.json');
  }

  private sessionFile(sessionId: string): string {
    return path.join(this.sessionsDir, `${sessionId}.json`);
  }

  private enqueueWrite(fn: () => Promise<void>): Promise<void> {
    this.writeQueue = this.writeQueue.then(fn, fn);
    return this.writeQueue;
  }

  async flushWrites(): Promise<void> {
    await this.writeQueue;
  }

  async listSessions(): Promise<SessionSummary[]> {
    const entries = (await readJson<IndexEntry[]>(this.indexPath)) ?? [];
    const results: SessionSummary[] = await Promise.all(
      entries.map(async (entry) => ({
        ...entry,
        exists: await pathExists(entry.folderPath),
      }))
    );
    results.sort((a, b) => Date.parse(b.lastOpenedAt) - Date.parse(a.lastOpenedAt));
    return results;
  }

  async openFolder(folderPath: string): Promise<LoadedSession> {
    const resolved = path.resolve(folderPath);
    const stat = await fs.stat(resolved);
    if (!stat.isDirectory()) {
      throw new Error(`Not a directory: ${resolved}`);
    }

    const id = makeSessionId(resolved);
    const source = new LocalFolderSource(resolved);
    const scanned = await source.scan();

    const existing = await readJson<PersistedSession>(this.sessionFile(id));
    const decisions: Record<string, TriageStatus> = existing?.decisions ?? {};
    const rotations: Record<string, RotationDegrees> = existing?.rotations ?? {};
    const undoStack: UndoEntry[] = existing?.undoStack ?? [];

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

    const nowIso = new Date().toISOString();
    const persisted: PersistedSession = {
      id,
      name: path.basename(resolved) || resolved,
      folderPath: resolved,
      targetCount: existing?.targetCount ?? null,
      lastOpenedAt: nowIso,
      lastActivePhotoId,
      decisions,
      rotations,
      undoStack,
      totalPhotos: photos.length,
      counts,
    };

    await this.savePersisted(persisted);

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

    return { data, source, persisted };
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.enqueueWrite(async () => {
      await fs.rm(this.sessionFile(sessionId), { force: true });
      const entries = (await readJson<IndexEntry[]>(this.indexPath)) ?? [];
      const next = entries.filter((e) => e.id !== sessionId);
      await atomicWriteJson(this.indexPath, next);
    });
  }

  async saveSessionState(loaded: LoadedSession): Promise<void> {
    loaded.persisted.counts = computeCounts(loaded.data.photos);
    loaded.persisted.totalPhotos = loaded.data.photos.length;
    loaded.persisted.lastActivePhotoId = loaded.data.lastActivePhotoId;
    loaded.persisted.targetCount = loaded.data.targetCount;
    loaded.data.counts = loaded.persisted.counts;
    loaded.data.canUndo = loaded.persisted.undoStack.length > 0;
    await this.savePersisted(loaded.persisted);
  }

  recordTriage(
    loaded: LoadedSession,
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

  recordRotation(
    loaded: LoadedSession,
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

  recordBatchTriage(
    loaded: LoadedSession,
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

  popUndo(
    loaded: LoadedSession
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

  private async savePersisted(persisted: PersistedSession): Promise<void> {
    const snapshot = structuredClone(persisted);
    await this.enqueueWrite(async () => {
      await atomicWriteJson(this.sessionFile(snapshot.id), snapshot);
      const entries = (await readJson<IndexEntry[]>(this.indexPath)) ?? [];
      const summary: IndexEntry = {
        id: snapshot.id,
        name: snapshot.name,
        folderPath: snapshot.folderPath,
        targetCount: snapshot.targetCount,
        lastOpenedAt: snapshot.lastOpenedAt,
        totalPhotos: snapshot.totalPhotos,
        counts: snapshot.counts,
      };
      const filtered = entries.filter((e) => e.id !== snapshot.id);
      filtered.unshift(summary);
      await atomicWriteJson(this.indexPath, filtered);
    });
  }
}
