import fs from 'node:fs/promises';
import path from 'node:path';
import {
  clonePersistedSession,
  createInitialClusteringStatus,
  hydrateSession,
  popUndo as corePopUndo,
  recordBatchTriage as coreRecordBatchTriage,
  recordRotation as coreRecordRotation,
  recordTriage as coreRecordTriage,
  sha1Hex,
  syncPersistedSnapshot,
  toIndexEntry,
  type LoadedSessionState,
  type PersistedSession,
  type SessionIndexEntry,
} from '@pickloupe/core';
import type { PhotoItem, SessionSummary, TriageStatus } from '@pickloupe/shared';
import { LocalFolderSource } from '../sources/localFolderSource.js';

export { createInitialClusteringStatus };

export function makeSessionId(folderPath: string): string {
  const resolved = path.resolve(folderPath);
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  return sha1Hex(key).slice(0, 16);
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

export interface LoadedSession extends LoadedSessionState {
  source: LocalFolderSource;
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
    const entries = (await readJson<SessionIndexEntry[]>(this.indexPath)) ?? [];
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

    const hydrated = hydrateSession({
      id,
      name: path.basename(resolved) || resolved,
      folderPath: resolved,
      scanned,
      existing,
    });

    await this.savePersisted(hydrated.persisted);
    return { ...hydrated, source };
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.enqueueWrite(async () => {
      await fs.rm(this.sessionFile(sessionId), { force: true });
      const entries = (await readJson<SessionIndexEntry[]>(this.indexPath)) ?? [];
      const next = entries.filter((e) => e.id !== sessionId);
      await atomicWriteJson(this.indexPath, next);
    });
  }

  async saveSessionState(loaded: LoadedSession): Promise<void> {
    const snapshot = syncPersistedSnapshot(loaded);
    await this.savePersisted(snapshot);
  }

  recordTriage(
    loaded: LoadedSession,
    photoId: string,
    status: TriageStatus,
    prevActivePhotoId: string | null
  ): PhotoItem | null {
    return coreRecordTriage(loaded, photoId, status, prevActivePhotoId);
  }

  recordRotation(
    loaded: LoadedSession,
    photoId: string,
    delta: 90 | -90,
    prevActivePhotoId: string | null
  ): PhotoItem | null {
    return coreRecordRotation(loaded, photoId, delta, prevActivePhotoId);
  }

  recordBatchTriage(
    loaded: LoadedSession,
    updates: Array<{ photoId: string; status: TriageStatus }>,
    prevActivePhotoId: string | null
  ): PhotoItem[] {
    return coreRecordBatchTriage(loaded, updates, prevActivePhotoId);
  }

  popUndo(
    loaded: LoadedSession
  ): { photos: PhotoItem[]; restoreActivePhotoId: string | null } | null {
    return corePopUndo(loaded);
  }

  private async savePersisted(persisted: PersistedSession): Promise<void> {
    const snapshot = clonePersistedSession(persisted);
    await this.enqueueWrite(async () => {
      await atomicWriteJson(this.sessionFile(snapshot.id), snapshot);
      const entries = (await readJson<SessionIndexEntry[]>(this.indexPath)) ?? [];
      const summary = toIndexEntry(snapshot);
      const filtered = entries.filter((e) => e.id !== snapshot.id);
      filtered.unshift(summary);
      await atomicWriteJson(this.indexPath, filtered);
    });
  }
}
