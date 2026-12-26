import type { ImageSize } from '@pickloupe/shared';
import type { IndexedDbStore } from './indexedDbStore';

const OPFS_ROOT_DIR = 'pickloupe-cache';
const MAX_CACHE_BYTES = 250 * 1024 * 1024; // 250 MB soft cap

export class OpfsImageCache {
  private readonly idb: IndexedDbStore;
  private opfsAvailable: boolean | null = null;
  private writeCount = 0;

  constructor(idb: IndexedDbStore) {
    this.idb = idb;
  }

  private cacheKey(sessionId: string, photoId: string, size: ImageSize, mtimeMs: number): string {
    return `${sessionId}/${size}/${photoId}_${mtimeMs}.jpg`;
  }

  private async getRootDir(): Promise<FileSystemDirectoryHandle | null> {
    if (this.opfsAvailable === false) return null;
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
      this.opfsAvailable = false;
      return null;
    }
    try {
      const storageRoot = await navigator.storage.getDirectory();
      const cacheRoot = await storageRoot.getDirectoryHandle(OPFS_ROOT_DIR, { create: true });
      this.opfsAvailable = true;
      return cacheRoot;
    } catch {
      this.opfsAvailable = false;
      return null;
    }
  }

  async get(
    sessionId: string,
    photoId: string,
    size: ImageSize,
    mtimeMs: number
  ): Promise<Blob | null> {
    const key = this.cacheKey(sessionId, photoId, size, mtimeMs);
    const root = await this.getRootDir();
    if (root) {
      try {
        const sDir = await root.getDirectoryHandle(sessionId);
        const sizeDir = await sDir.getDirectoryHandle(size);
        const fh = await sizeDir.getFileHandle(`${photoId}_${mtimeMs}.jpg`);
        return await fh.getFile();
      } catch {
        return null;
      }
    }
    try {
      return await this.idb.getBlob(key);
    } catch {
      return null;
    }
  }

  async put(
    sessionId: string,
    photoId: string,
    size: ImageSize,
    mtimeMs: number,
    blob: Blob
  ): Promise<void> {
    const key = this.cacheKey(sessionId, photoId, size, mtimeMs);
    const root = await this.getRootDir();
    if (root) {
      try {
        const sDir = await root.getDirectoryHandle(sessionId, { create: true });
        const sizeDir = await sDir.getDirectoryHandle(size, { create: true });
        const fh = await sizeDir.getFileHandle(`${photoId}_${mtimeMs}.jpg`, { create: true });
        const writable = await fh.createWritable();
        await writable.write(blob);
        await writable.close();
        this.writeCount += 1;
        if (this.writeCount % 60 === 0) {
          void this.pruneOpfs(root);
        }
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'QuotaExceededError') {
          await this.pruneOpfs(root, Math.floor(MAX_CACHE_BYTES * 0.5));
        }
        return;
      }
    }

    try {
      await this.idb.putBlob(key, sessionId, blob);
      this.writeCount += 1;
      if (this.writeCount % 60 === 0) {
        void this.idb.pruneBlobs(MAX_CACHE_BYTES);
      }
    } catch {
      // Best-effort cache write
    }
  }

  async clearSession(sessionId: string): Promise<void> {
    const root = await this.getRootDir();
    if (root) {
      try {
        await root.removeEntry(sessionId, {
          recursive: true,
        });
      } catch {
        // Not present
      }
    }
    try {
      await this.idb.deleteBlobsForSession(sessionId);
    } catch {
      // ignore
    }
  }

  private async pruneOpfs(
    root: FileSystemDirectoryHandle,
    targetMaxBytes = MAX_CACHE_BYTES
  ): Promise<void> {
    try {
      const files: Array<{
        dir: FileSystemDirectoryHandle;
        name: string;
        size: number;
        lastModified: number;
      }> = [];
      let total = 0;

      for await (const sHandle of root.values()) {
        if (sHandle.kind !== 'directory') continue;
        const sDir = sHandle as FileSystemDirectoryHandle;
        for await (const sizeHandle of sDir.values()) {
          if (sizeHandle.kind !== 'directory') continue;
          const sizeDir = sizeHandle as FileSystemDirectoryHandle;
          for await (const fHandle of sizeDir.values()) {
            if (fHandle.kind !== 'file') continue;
            const file = await (fHandle as FileSystemFileHandle).getFile();
            total += file.size;
            files.push({
              dir: sizeDir,
              name: fHandle.name,
              size: file.size,
              lastModified: file.lastModified,
            });
          }
        }
      }

      if (total <= targetMaxBytes) return;
      files.sort((a, b) => a.lastModified - b.lastModified);
      for (const f of files) {
        if (total <= targetMaxBytes) break;
        try {
          await f.dir.removeEntry(f.name);
          total -= f.size;
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore prune failures
    }
  }
}
