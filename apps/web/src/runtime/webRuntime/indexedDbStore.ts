import { toIndexEntry, type PersistedSession, type SessionIndexEntry } from '@pickloupe/core';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '@pickloupe/shared';

const DB_NAME = 'pickloupe-web-v1';
const DB_VERSION = 1;

const STORE_SESSIONS = 'sessions';
const STORE_INDEX = 'sessionIndex';
const STORE_HANDLES = 'handles';
const STORE_SETTINGS = 'settings';
const STORE_BLOBS = 'blobCache';

export interface StoredBlobEntry {
  key: string;
  sessionId: string;
  blob: Blob;
  sizeBytes: number;
  lastAccessMs: number;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class IndexedDbStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
          db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_INDEX)) {
          db.createObjectStore(STORE_INDEX, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_HANDLES)) {
          db.createObjectStore(STORE_HANDLES);
        }
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS);
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          const blobs = db.createObjectStore(STORE_BLOBS, { keyPath: 'key' });
          blobs.createIndex('sessionId', 'sessionId', { unique: false });
          blobs.createIndex('lastAccessMs', 'lastAccessMs', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        this.dbPromise = null;
        reject(req.error ?? new Error('Failed to open IndexedDB'));
      };
    });
    return this.dbPromise;
  }

  async listIndex(): Promise<SessionIndexEntry[]> {
    const db = await this.open();
    const tx = db.transaction(STORE_INDEX, 'readonly');
    const items = await reqToPromise<SessionIndexEntry[]>(tx.objectStore(STORE_INDEX).getAll());
    items.sort((a, b) => Date.parse(b.lastOpenedAt) - Date.parse(a.lastOpenedAt));
    return items;
  }

  async loadSession(sessionId: string): Promise<PersistedSession | null> {
    const db = await this.open();
    const tx = db.transaction(STORE_SESSIONS, 'readonly');
    const item = await reqToPromise<PersistedSession | undefined>(
      tx.objectStore(STORE_SESSIONS).get(sessionId)
    );
    return item ?? null;
  }

  async saveSession(persisted: PersistedSession): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([STORE_SESSIONS, STORE_INDEX], 'readwrite');
    tx.objectStore(STORE_SESSIONS).put(persisted);
    tx.objectStore(STORE_INDEX).put(toIndexEntry(persisted));
    await txDone(tx);
  }

  async deleteSession(sessionId: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([STORE_SESSIONS, STORE_INDEX, STORE_HANDLES], 'readwrite');
    tx.objectStore(STORE_SESSIONS).delete(sessionId);
    tx.objectStore(STORE_INDEX).delete(sessionId);
    tx.objectStore(STORE_HANDLES).delete(sessionId);
    await txDone(tx);
    await this.deleteBlobsForSession(sessionId);
  }

  async saveHandle(sessionId: string, handle: FileSystemDirectoryHandle): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_HANDLES, 'readwrite');
    tx.objectStore(STORE_HANDLES).put(handle, sessionId);
    await txDone(tx);
  }

  async getHandle(sessionId: string): Promise<FileSystemDirectoryHandle | null> {
    const db = await this.open();
    const tx = db.transaction(STORE_HANDLES, 'readonly');
    const handle = await reqToPromise<FileSystemDirectoryHandle | undefined>(
      tx.objectStore(STORE_HANDLES).get(sessionId)
    );
    return handle ?? null;
  }

  async loadSettings(): Promise<AppSettings> {
    const db = await this.open();
    const tx = db.transaction(STORE_SETTINGS, 'readonly');
    const saved = await reqToPromise<AppSettings | undefined>(
      tx.objectStore(STORE_SETTINGS).get('app')
    );
    return saved ?? { clustering: { ...DEFAULT_APP_SETTINGS.clustering } };
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    tx.objectStore(STORE_SETTINGS).put(settings, 'app');
    await txDone(tx);
  }

  async getBlob(key: string): Promise<Blob | null> {
    const db = await this.open();
    const tx = db.transaction(STORE_BLOBS, 'readwrite');
    const store = tx.objectStore(STORE_BLOBS);
    const entry = await reqToPromise<StoredBlobEntry | undefined>(store.get(key));
    if (!entry) return null;
    entry.lastAccessMs = Date.now();
    store.put(entry);
    await txDone(tx);
    return entry.blob;
  }

  async putBlob(key: string, sessionId: string, blob: Blob): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_BLOBS, 'readwrite');
    tx.objectStore(STORE_BLOBS).put({
      key,
      sessionId,
      blob,
      sizeBytes: blob.size,
      lastAccessMs: Date.now(),
    } satisfies StoredBlobEntry);
    await txDone(tx);
  }

  async deleteBlobsForSession(sessionId: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_BLOBS, 'readwrite');
    const index = tx.objectStore(STORE_BLOBS).index('sessionId');
    const keys = await reqToPromise<IDBValidKey[]>(index.getAllKeys(sessionId));
    for (const key of keys) {
      tx.objectStore(STORE_BLOBS).delete(key);
    }
    await txDone(tx);
  }

  async pruneBlobs(maxBytes: number): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_BLOBS, 'readwrite');
    const store = tx.objectStore(STORE_BLOBS);
    const all = await reqToPromise<StoredBlobEntry[]>(store.getAll());
    let total = all.reduce((sum, e) => sum + e.sizeBytes, 0);
    if (total <= maxBytes) return;
    all.sort((a, b) => a.lastAccessMs - b.lastAccessMs);
    for (const entry of all) {
      if (total <= maxBytes) break;
      store.delete(entry.key);
      total -= entry.sizeBytes;
    }
    await txDone(tx);
  }
}
