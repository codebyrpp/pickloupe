import { useCallback, useEffect, useRef, useState } from 'react';
import {
  assembleScannedShoot,
  createDefaultViewState,
  hydrateSession,
  isHeicExtension,
  SessionController,
  sha1Hex,
  syncPersistedSnapshot,
  type LoadedSessionState,
  type ScannedDisplayEntry,
} from '@pickloupe/core';
import {
  DEFAULT_APP_SETTINGS,
  isZoomed,
  normalizeZoomState,
  type ActiveViewState,
  type AppSettings,
  type ClusteringSettings,
  type ExportMode,
  type ExportRequest,
  type ExportResult,
  type ImageSize,
  type PairingInfo,
  type RuntimeCapabilities,
  type SessionData,
  type SessionSummary,
  type WsClientMessage,
  type WsServerMessage,
  type ZoomState,
} from '@pickloupe/shared';
import type { TriageFlash } from '../../hooks/usePickloupeSocket';
import type { PhotoSrcResult, PickloupeRuntime, RuntimeSessionState } from '../types';
import { executeBrowserExport } from './browserExport';
import {
  ensureDirectoryPermission,
  pickReadDirectory,
  scanDirectoryHandle,
  scanFileList,
  supportsFsaaDirectoryPicker,
  type BrowserFolderSource,
} from './browserFs';
import { IndexedDbStore } from './indexedDbStore';
import { ObjectUrlCache } from './objectUrlCache';
import { OpfsImageCache } from './opfsCache';
import { ImageWorkerPool } from './workerPool';

type Listener = (msg: WsServerMessage) => void;

export interface WebLocalRuntimeOptions {
  /** Optional pairing controller hook plugged in during Phase 7 (WebRTC host). */
  createPairingAdapter?: (deps: {
    onControlMessage: (msg: WsClientMessage) => Promise<void>;
    onPhoneConnectedChange: (connected: boolean) => void;
    getImageBytes: (
      sessionId: string,
      photoId: string,
      size: ImageSize
    ) => Promise<{ ok: true; bytes: Uint8Array } | { ok: false; code: string; message: string }>;
    getStateSync: () => WsServerMessage;
  }) => {
    fetchPairing(): Promise<PairingInfo>;
    regeneratePairing(): Promise<PairingInfo>;
    broadcast(msg: WsServerMessage): void;
    subscribe(cb: (info: PairingInfo | null) => void): () => void;
    dispose(): void;
  };
}

export function createWebLocalRuntime(options?: WebLocalRuntimeOptions): PickloupeRuntime {
  const hasFsaa = supportsFsaaDirectoryPicker();
  const idb = new IndexedDbStore();
  const opfs = new OpfsImageCache(idb);
  const urlCache = new ObjectUrlCache(240);
  const workerPool = new ImageWorkerPool();
  const controller = new SessionController();

  let activeSource: BrowserFolderSource | null = null;
  let activeLoaded: LoadedSessionState | null = null;
  const listeners = new Set<Listener>();
  const inFlightRenders = new Map<string, Promise<PhotoSrcResult>>();
  const unsupportedPhotos = new Set<string>();

  const emitLocal = (msg: WsServerMessage) => {
    for (const listener of listeners) {
      listener(msg);
    }
  };

  let pairingAdapter: ReturnType<NonNullable<WebLocalRuntimeOptions['createPairingAdapter']>> | null =
    null;

  const emitAll = (msg: WsServerMessage, excludeRemote = false) => {
    emitLocal(msg);
    if (!excludeRemote && pairingAdapter) {
      pairingAdapter.broadcast(msg);
    }
  };

  const dispatchCommand = async (msg: WsClientMessage, fromRemote = false): Promise<void> => {
    const result = await controller.dispatch(msg);
    if (result.reply) {
      if (!fromRemote) emitLocal(result.reply);
      else pairingAdapter?.broadcast(result.reply);
    }
    for (const outgoing of result.broadcasts) {
      if (result.excludeSender) {
        if (fromRemote) {
          emitLocal(outgoing);
        } else {
          pairingAdapter?.broadcast(outgoing);
        }
      } else {
        emitAll(outgoing);
      }
    }
    if (result.mutatedSession && activeLoaded) {
      const snapshot = syncPersistedSnapshot(activeLoaded);
      void idb.saveSession(snapshot);
    }
  };

  const getImageBlob = async (
    sessionId: string,
    photoId: string,
    size: ImageSize
  ): Promise<
    | { ok: true; blob: Blob }
    | { ok: false; status: 'unsupported' | 'error'; message: string }
  > => {
    if (!activeLoaded || activeLoaded.data.id !== sessionId || !activeSource) {
      return { ok: false, status: 'error', message: 'Session not loaded' };
    }
    const photo = activeLoaded.data.photos.find((p) => p.id === photoId);
    if (!photo) {
      return { ok: false, status: 'error', message: 'Photo not found' };
    }

    const unsupportedKey = `${sessionId}:${photoId}`;
    if (unsupportedPhotos.has(unsupportedKey)) {
      return {
        ok: false,
        status: 'unsupported',
        message: isHeicExtension(photo.extension)
          ? "This browser can't preview iPhone HEIC photos. You can still pick and export the original file, or use the desktop app for full previews."
          : 'Browser could not decode this image file.',
      };
    }

    // Try OPFS / IDB cache first
    const cached = await opfs.get(sessionId, photoId, size, photo.mtimeMs);
    if (cached) {
      return { ok: true, blob: cached };
    }

    // Render locally via Web Worker pool
    const file = await activeSource.getFile(photo.relativePath);
    const rendered = await workerPool.renderImage(file, photo.extension, size);
    if (!rendered.ok) {
      if (rendered.code === 'UNSUPPORTED_FORMAT') {
        unsupportedPhotos.add(unsupportedKey);
        return { ok: false, status: 'unsupported', message: rendered.message };
      }
      return { ok: false, status: 'error', message: rendered.message };
    }

    void opfs.put(sessionId, photoId, size, photo.mtimeMs, rendered.blob);
    return { ok: true, blob: rendered.blob };
  };

  if (options?.createPairingAdapter) {
    pairingAdapter = options.createPairingAdapter({
      onControlMessage: (msg) => dispatchCommand(msg, true),
      onPhoneConnectedChange: (connected) => {
        const msgs = controller.setPhoneConnected(connected);
        for (const msg of msgs) emitLocal(msg);
      },
      getImageBytes: async (sessionId, photoId, size) => {
        const res = await getImageBlob(sessionId, photoId, size);
        if (!res.ok) {
          return {
            ok: false,
            code: res.status === 'unsupported' ? 'UNSUPPORTED_FORMAT' : 'ERROR',
            message: res.message,
          };
        }
        return { ok: true, bytes: new Uint8Array(await res.blob.arrayBuffer()) };
      },
      getStateSync: () => controller.createStateSyncMessage(),
    });
  }

  const getPhotoSrc = async (
    sessionId: string,
    photoId: string,
    size: ImageSize
  ): Promise<PhotoSrcResult> => {
    const key = `${sessionId}:${photoId}:${size}`;
    const existingUrl = urlCache.get(key);
    if (existingUrl) {
      return { src: existingUrl, status: 'ready' };
    }

    const pending = inFlightRenders.get(key);
    if (pending) return pending;

    const promise = (async (): Promise<PhotoSrcResult> => {
      const res = await getImageBlob(sessionId, photoId, size);
      if (!res.ok) {
        return { src: null, status: res.status, error: res.message };
      }
      const url = urlCache.set(key, res.blob);
      return { src: url, status: 'ready' };
    })().finally(() => {
      inFlightRenders.delete(key);
    });

    inFlightRenders.set(key, promise);
    return promise;
  };

  const openFromSource = async (
    source: BrowserFolderSource
  ): Promise<{ session: SessionData; view: ActiveViewState }> => {
    // Parse EXIF in controlled concurrency through worker pool
    const displayEntries: ScannedDisplayEntry[] = new Array(source.displayEntries.length);
    const concurrency = 4;
    let cursor = 0;

    const runWorker = async () => {
      while (cursor < source.displayEntries.length) {
        const i = cursor++;
        const entry = source.displayEntries[i];
        let exif = {};
        try {
          const file = await source.getFile(entry.relativePath);
          exif = await workerPool.parseExif(file);
        } catch {
          exif = {};
        }
        displayEntries[i] = {
          relativePath: entry.relativePath,
          sizeBytes: entry.sizeBytes,
          mtimeMs: entry.mtimeMs,
          exif,
        };
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, source.displayEntries.length) }, () => runWorker())
    );

    const scanned = assembleScannedShoot(displayEntries, source.rawEntries);

    // Deterministic session ID from folder name + first few relative paths
    const fingerprint = `${source.name}::${scanned.photos
      .slice(0, 12)
      .map((p) => p.relativePath)
      .join('|')}`;
    const sessionId = sha1Hex(fingerprint).slice(0, 16);
    const existing = await idb.loadSession(sessionId).catch(() => null);

    const loaded = hydrateSession({
      id: sessionId,
      name: source.name,
      folderPath: source.folderPath,
      scanned,
      existing,
    });

    // Clear stale ObjectURLs if switching sessions
    if (activeLoaded && activeLoaded.data.id !== loaded.data.id) {
      urlCache.clear();
      unsupportedPhotos.clear();
    }

    activeSource = source;
    activeLoaded = loaded;

    await idb.saveSession(loaded.persisted).catch(() => {});
    if (source.directoryHandle) {
      await idb.saveHandle(sessionId, source.directoryHandle).catch(() => {});
    }

    const syncMsg = controller.setSession(loaded);
    emitAll(syncMsg);
    return { session: loaded.data, view: controller.getViewState() };
  };

  const supportedExportModes: ExportMode[] = hasFsaa ? ['copy', 'zip', 'list'] : ['zip', 'list'];

  const capabilities: RuntimeCapabilities = {
    runtime: 'web',
    canPickNativeFolder: hasFsaa,
    canBrowseServerFs: false,
    canPasteFolderPath: false,
    canRevealFolder: false,
    supportedExportModes,
    supportsClustering: false,
    supportsSettings: true,
    pairingTransport: 'webrtc',
    fsMode: hasFsaa ? 'fsaa' : 'webkitdirectory',
  };

  const useSessionState = (): RuntimeSessionState => {
    const [session, setSessionState] = useState<SessionData | null>(
      () => activeLoaded?.data ?? null
    );
    const [view, setViewState] = useState<ActiveViewState>(() => controller.getViewState());
    const [lastError, setLastError] = useState<string | null>(null);
    const [triageFlash, setTriageFlash] = useState<TriageFlash | null>(null);
    const flashSeqRef = useRef(0);

    useEffect(() => {
      const listener: Listener = (msg) => {
        switch (msg.type) {
          case 'state_sync':
            setViewState(msg.view);
            setSessionState(msg.session ? { ...msg.session } : null);
            break;
          case 'view_update':
            setViewState(msg.view);
            setSessionState((prev) =>
              prev
                ? {
                    ...prev,
                    targetCount: msg.view.targetCount,
                    canUndo: msg.view.canUndo,
                  }
                : prev
            );
            break;
          case 'photo_updated':
            setSessionState((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                photos: prev.photos.map((p) =>
                  p.id === msg.photoId
                    ? { ...p, status: msg.status, rotation: msg.rotation }
                    : p
                ),
                counts: msg.counts,
                canUndo: msg.canUndo,
              };
            });
            setViewState((prev) => ({ ...prev, canUndo: msg.canUndo }));
            if (msg.status !== 'unreviewed') {
              flashSeqRef.current += 1;
              setTriageFlash({
                photoId: msg.photoId,
                status: msg.status,
                seq: flashSeqRef.current,
              });
            }
            break;
          case 'photos_updated': {
            const map = new Map(msg.updates.map((u) => [u.photoId, u]));
            setSessionState((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                photos: prev.photos.map((p) => {
                  const u = map.get(p.id);
                  return u ? { ...p, status: u.status, rotation: u.rotation } : p;
                }),
                counts: msg.counts,
                canUndo: msg.canUndo,
              };
            });
            setViewState((prev) => ({ ...prev, canUndo: msg.canUndo }));
            if (msg.flash) {
              flashSeqRef.current += 1;
              setTriageFlash({
                photoId: msg.flash.photoId,
                status: msg.flash.status,
                seq: flashSeqRef.current,
              });
            }
            break;
          }
          case 'phone_status':
            setViewState((prev) => ({ ...prev, phoneConnected: msg.connected }));
            break;
          case 'error':
            setLastError(msg.message);
            break;
          case 'clustering_status':
          case 'clusters_updated':
          case 'pong':
            break;
        }
      };
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }, []);

    const updateLocalZoom = useCallback((zoom: ZoomState) => {
      const norm = normalizeZoomState(zoom);
      setViewState((prev) => ({
        ...prev,
        zoom: norm,
        zoomEnabled: isZoomed(norm),
      }));
    }, []);

    const send = useCallback((msg: WsClientMessage) => {
      if (msg.type === 'set_zoom_state') {
        const norm = normalizeZoomState(msg);
        setViewState((prev) => ({
          ...prev,
          zoom: norm,
          zoomEnabled: isZoomed(norm),
        }));
      }
      void dispatchCommand(msg, false);
    }, []);

    return {
      connectionState: 'connected',
      session,
      view: view ?? createDefaultViewState(),
      clusteringStatus: null,
      lastError,
      triageFlash,
      send,
      updateLocalZoom,
      reconnectNow: () => {},
      setSession: (next) => setSessionState(next),
      setView: (next) => setViewState(next),
    };
  };

  return {
    capabilities,
    useSessionState,
    getPhotoSrc,
    preloadPhoto: (sessionId, photoId, size) => {
      void getPhotoSrc(sessionId, photoId, size);
    },
    listSessions: async (): Promise<SessionSummary[]> => {
      const entries = await idb.listIndex().catch(() => []);
      const results: SessionSummary[] = [];
      for (const entry of entries) {
        const handle = await idb.getHandle(entry.id).catch(() => null);
        results.push({ ...entry, exists: Boolean(handle) });
      }
      return results;
    },
    openSessionFolder: async (sessionId: string) => {
      const handle = await idb.getHandle(sessionId);
      if (!handle) {
        throw new Error('Folder handle is unavailable. Please re-select the folder.');
      }
      const granted = await ensureDirectoryPermission(handle, 'read');
      if (!granted) {
        throw new Error('Read permission was denied for that folder.');
      }
      const source = await scanDirectoryHandle(handle);
      return openFromSource(source);
    },
    pickAndOpenFolder: hasFsaa
      ? async () => {
          const handle = await pickReadDirectory();
          if (!handle) return null;
          const source = await scanDirectoryHandle(handle);
          return openFromSource(source);
        }
      : undefined,
    openFilesFromInput: async (files: FileList | File[]) => {
      const source = scanFileList(files);
      if (!source) return null;
      return openFromSource(source);
    },
    closeSession: async () => {
      activeSource = null;
      activeLoaded = null;
      urlCache.clear();
      unsupportedPhotos.clear();
      emitAll(controller.setSession(null));
    },
    deleteSession: async (id: string) => {
      await idb.deleteSession(id);
      await opfs.clearSession(id);
      urlCache.clearPrefix(`${id}:`);
    },
    executeExport: async (request: ExportRequest): Promise<ExportResult> => {
      if (!activeLoaded || !activeSource || activeLoaded.data.id !== request.sessionId) {
        throw new Error('No active session loaded.');
      }
      return executeBrowserExport(activeLoaded.data, activeSource, request);
    },
    fetchSettings: async (): Promise<AppSettings> => idb.loadSettings().catch(() => DEFAULT_APP_SETTINGS),
    updateSettings: async (patch: { clustering?: Partial<ClusteringSettings> }) => {
      const current = await idb.loadSettings().catch(() => DEFAULT_APP_SETTINGS);
      const next: AppSettings = {
        clustering: { ...current.clustering, ...(patch.clustering ?? {}) },
      };
      await idb.saveSettings(next).catch(() => {});
      return next;
    },
    fetchPairing: async (): Promise<PairingInfo> => {
      if (!pairingAdapter) {
        throw new Error('Phone pairing is not configured for this Web build.');
      }
      return pairingAdapter.fetchPairing();
    },
    regeneratePairing: async (): Promise<PairingInfo> => {
      if (!pairingAdapter) {
        throw new Error('Phone pairing is not configured for this Web build.');
      }
      return pairingAdapter.regeneratePairing();
    },
    subscribePairing: (cb) => {
      if (!pairingAdapter) return () => {};
      return pairingAdapter.subscribe(cb);
    },
  };
}
