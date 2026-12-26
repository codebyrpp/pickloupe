import type { WebSocket } from 'ws';
import {
  DEFAULT_TOGGLE_ZOOM,
  DEFAULT_ZOOM,
  getFilteredPhotos,
  isZoomed,
  normalizeZoomState,
  type ActiveViewState,
  type ClusteringStatus,
  type ClusterSensitivity,
  type FilterMode,
  type PhotoCluster,
  type PhotoItem,
  type TriageStatus,
  type WsClientMessage,
  type WsServerMessage,
  type ZoomState,
} from '@pickloupe/shared';
import type { LoadedSession, SessionStore } from '../services/sessionStore.js';

export interface HubClusteringHooks {
  onSetSensitivity?: (sensitivity: ClusterSensitivity) => Promise<void> | void;
  onControl?: (action: 'start' | 'pause' | 'resume') => Promise<void> | void;
}

export class RealtimeHub {
  private readonly sessionStore: SessionStore;
  private clusteringHooks: HubClusteringHooks = {};
  private desktopClients = new Set<WebSocket>();
  private phoneClient: WebSocket | null = null;
  private loaded: LoadedSession | null = null;

  private view: ActiveViewState = {
    sessionId: null,
    activePhotoId: null,
    filter: 'all',
    subfolder: null,
    zoomEnabled: false,
    zoom: { ...DEFAULT_ZOOM },
    compareMode: false,
    comparePhotoIds: [],
    compareClusterId: null,
    clusterStackMode: false,
    phoneConnected: false,
    targetCount: null,
    canUndo: false,
  };

  constructor(sessionStore: SessionStore) {
    this.sessionStore = sessionStore;
  }

  setClusteringHooks(hooks: HubClusteringHooks): void {
    this.clusteringHooks = hooks;
  }

  broadcastClusteringStatus(status: ClusteringStatus): void {
    if (this.loaded) {
      this.loaded.data.clustering = status;
    }
    this.broadcast({ type: 'clustering_status', status });
  }

  broadcastClustersUpdated(clusters: PhotoCluster[], status: ClusteringStatus): void {
    if (this.loaded) {
      this.loaded.data.clusters = clusters;
      this.loaded.data.clustering = status;
    }
    // Intentionally never modifies view.activePhotoId or view.zoom
    this.broadcast({ type: 'clusters_updated', clusters, status });
  }

  getLoadedSession(): LoadedSession | null {
    return this.loaded;
  }

  getViewState(): ActiveViewState {
    return {
      ...this.view,
      zoom: { ...this.view.zoom },
      comparePhotoIds: [...this.view.comparePhotoIds],
    };
  }

  private resetZoom(): void {
    this.view.zoom = { ...DEFAULT_ZOOM };
    this.view.zoomEnabled = false;
  }

  private setZoom(next: ZoomState): void {
    this.view.zoom = normalizeZoomState(next);
    this.view.zoomEnabled = isZoomed(this.view.zoom);
  }

  isPhoneConnected(): boolean {
    return this.phoneClient !== null && this.phoneClient.readyState === 1;
  }

  setSession(loaded: LoadedSession | null): void {
    this.loaded = loaded;
    if (!loaded) {
      this.view = {
        ...this.view,
        sessionId: null,
        activePhotoId: null,
        filter: 'all',
        subfolder: null,
        zoomEnabled: false,
        zoom: { ...DEFAULT_ZOOM },
        compareMode: false,
        comparePhotoIds: [],
        compareClusterId: null,
        clusterStackMode: false,
        targetCount: null,
        canUndo: false,
      };
    } else {
      this.view = {
        ...this.view,
        sessionId: loaded.data.id,
        activePhotoId: loaded.data.lastActivePhotoId ?? loaded.data.photos[0]?.id ?? null,
        filter: 'all',
        subfolder: null,
        zoomEnabled: false,
        zoom: { ...DEFAULT_ZOOM },
        compareMode: false,
        comparePhotoIds: [],
        compareClusterId: null,
        clusterStackMode: false,
        targetCount: loaded.data.targetCount,
        canUndo: loaded.data.canUndo,
      };
    }
    this.broadcast({
      type: 'state_sync',
      view: this.getViewState(),
      session: loaded ? loaded.data : null,
    });
  }

  addDesktopClient(ws: WebSocket): void {
    this.desktopClients.add(ws);
    this.send(ws, {
      type: 'state_sync',
      view: this.getViewState(),
      session: this.loaded ? this.loaded.data : null,
    });

    ws.on('message', (raw) => {
      void this.handleRawMessage(ws, raw);
    });
    ws.on('close', () => {
      this.desktopClients.delete(ws);
    });
  }

  setPhoneClient(ws: WebSocket): void {
    if (this.phoneClient && this.phoneClient !== ws) {
      try {
        this.phoneClient.close(4002, 'Replaced by a newer phone connection');
      } catch {
        // Ignore close errors on stale socket
      }
    }

    this.phoneClient = ws;
    this.view.phoneConnected = true;
    this.send(ws, {
      type: 'state_sync',
      view: this.getViewState(),
      session: this.loaded ? this.loaded.data : null,
    });
    this.broadcast({ type: 'phone_status', connected: true });
    this.broadcast({ type: 'view_update', view: this.getViewState() });

    ws.on('message', (raw) => {
      void this.handleRawMessage(ws, raw);
    });
    ws.on('close', () => {
      if (this.phoneClient === ws) {
        this.phoneClient = null;
        this.view.phoneConnected = false;
        this.broadcast({ type: 'phone_status', connected: false });
        this.broadcast({ type: 'view_update', view: this.getViewState() });
      }
    });
  }

  disconnectPhone(): void {
    if (this.phoneClient) {
      const old = this.phoneClient;
      this.phoneClient = null;
      this.view.phoneConnected = false;
      try {
        old.close(4001, 'Session token regenerated');
      } catch {
        // ignore
      }
      this.broadcast({ type: 'phone_status', connected: false });
      this.broadcast({ type: 'view_update', view: this.getViewState() });
    }
  }

  private send(ws: WebSocket, msg: WsServerMessage): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcast(msg: WsServerMessage, exclude?: WebSocket): void {
    const payload = JSON.stringify(msg);
    for (const client of this.desktopClients) {
      if (client !== exclude && client.readyState === 1) client.send(payload);
    }
    if (this.phoneClient && this.phoneClient !== exclude && this.phoneClient.readyState === 1) {
      this.phoneClient.send(payload);
    }
  }

  private async handleRawMessage(ws: WebSocket, raw: unknown): Promise<void> {
    let msg: WsClientMessage;
    try {
      const text = typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
      msg = JSON.parse(text) as WsClientMessage;
    } catch {
      this.send(ws, { type: 'error', message: 'Invalid JSON message' });
      return;
    }

    if (msg.type === 'ping') {
      this.send(ws, { type: 'pong' });
      return;
    }

    if (!this.loaded) {
      this.send(ws, { type: 'error', message: 'No shoot is currently open' });
      return;
    }

    const loaded = this.loaded;

    switch (msg.type) {
      case 'triage': {
        this.applyTriage(loaded, msg.photoId, msg.status, Boolean(msg.advance));
        await this.sessionStore.saveSessionState(loaded);
        break;
      }

      case 'navigate': {
        this.applyNavigate(loaded, msg.photoId, msg.direction);
        await this.sessionStore.saveSessionState(loaded);
        break;
      }

      case 'undo': {
        const undone = this.sessionStore.popUndo(loaded);
        if (!undone) return;
        this.view.canUndo = loaded.data.canUndo;
        if (undone.restoreActivePhotoId) {
          if (undone.restoreActivePhotoId !== this.view.activePhotoId) {
            this.resetZoom();
          }
          this.view.activePhotoId = undone.restoreActivePhotoId;
          loaded.data.lastActivePhotoId = undone.restoreActivePhotoId;
        }
        if (undone.photos.length === 1) {
          const photo = undone.photos[0];
          this.broadcast({
            type: 'photo_updated',
            photoId: photo.id,
            status: photo.status,
            rotation: photo.rotation,
            counts: loaded.data.counts,
            canUndo: loaded.data.canUndo,
          });
        } else {
          this.broadcast({
            type: 'photos_updated',
            updates: undone.photos.map((photo) => ({
              photoId: photo.id,
              status: photo.status,
              rotation: photo.rotation,
            })),
            counts: loaded.data.counts,
            canUndo: loaded.data.canUndo,
          });
        }
        this.broadcast({ type: 'view_update', view: this.getViewState() });
        await this.sessionStore.saveSessionState(loaded);
        break;
      }

      case 'set_zoom': {
        this.setZoom(msg.enabled ? { scale: DEFAULT_TOGGLE_ZOOM, x: 0, y: 0 } : DEFAULT_ZOOM);
        this.broadcast({ type: 'view_update', view: this.getViewState() });
        break;
      }

      case 'set_zoom_state': {
        this.setZoom({ scale: msg.scale, x: msg.x, y: msg.y });
        // Exclude sender to prevent echo jitter during continuous wheel/drag/pinch gestures
        this.broadcast({ type: 'view_update', view: this.getViewState() }, ws);
        break;
      }

      case 'toggle_zoom': {
        this.setZoom(
          isZoomed(this.view.zoom) ? DEFAULT_ZOOM : { scale: DEFAULT_TOGGLE_ZOOM, x: 0, y: 0 }
        );
        this.broadcast({ type: 'view_update', view: this.getViewState() });
        break;
      }

      case 'rotate': {
        const photo = this.sessionStore.recordRotation(
          loaded,
          msg.photoId,
          msg.delta,
          this.view.activePhotoId
        );
        if (!photo) return;
        this.view.canUndo = loaded.data.canUndo;
        this.broadcast({
          type: 'photo_updated',
          photoId: photo.id,
          status: photo.status,
          rotation: photo.rotation,
          counts: loaded.data.counts,
          canUndo: loaded.data.canUndo,
        });
        this.broadcast({ type: 'view_update', view: this.getViewState() });
        await this.sessionStore.saveSessionState(loaded);
        break;
      }

      case 'set_filter': {
        this.applyFilter(loaded, msg.filter, msg.subfolder);
        await this.sessionStore.saveSessionState(loaded);
        break;
      }

      case 'set_target_count': {
        const target =
          msg.targetCount === null || !Number.isFinite(msg.targetCount) || msg.targetCount <= 0
            ? null
            : Math.round(msg.targetCount);
        loaded.data.targetCount = target;
        this.view.targetCount = target;
        this.broadcast({ type: 'view_update', view: this.getViewState() });
        await this.sessionStore.saveSessionState(loaded);
        break;
      }

      case 'set_compare': {
        if (!msg.enabled) {
          this.view.compareMode = false;
          this.view.comparePhotoIds = [];
          this.view.compareClusterId = null;
        } else {
          const validIds = new Set(loaded.data.photos.map((p) => p.id));
          let ids = (msg.photoIds ?? this.view.comparePhotoIds).filter((id) => validIds.has(id));
          ids = Array.from(new Set(ids)).slice(0, 4);
          if (ids.length === 0 && this.view.activePhotoId) {
            ids = [this.view.activePhotoId];
          }
          this.view.comparePhotoIds = ids;
          this.view.compareMode = ids.length > 0;
          this.resetZoom();
        }
        this.broadcast({ type: 'view_update', view: this.getViewState() });
        break;
      }

      case 'compare_burst': {
        const group = loaded.data.burstGroups.find((g) => g.id === msg.burstGroupId);
        if (!group) return;
        this.view.compareClusterId = null;
        this.view.comparePhotoIds = group.photoIds.slice(0, 4);
        this.view.compareMode = this.view.comparePhotoIds.length > 0;
        this.resetZoom();
        this.broadcast({ type: 'view_update', view: this.getViewState() });
        break;
      }

      case 'compare_cluster': {
        const cluster = loaded.data.clusters.find((c) => c.id === msg.clusterId);
        if (!cluster) return;
        this.view.compareClusterId = cluster.id;
        this.view.comparePhotoIds = cluster.photoIds.slice(0, 4);
        this.view.compareMode = this.view.comparePhotoIds.length > 0;
        this.resetZoom();
        this.broadcast({ type: 'view_update', view: this.getViewState() });
        break;
      }

      case 'set_cluster_sensitivity': {
        if (
          msg.sensitivity !== 'strict' &&
          msg.sensitivity !== 'balanced' &&
          msg.sensitivity !== 'loose'
        ) {
          return;
        }
        await this.clusteringHooks.onSetSensitivity?.(msg.sensitivity);
        break;
      }

      case 'set_cluster_stack_mode': {
        this.view.clusterStackMode = Boolean(msg.enabled);
        this.broadcast({ type: 'view_update', view: this.getViewState() });
        break;
      }

      case 'control_clustering': {
        if (msg.action !== 'start' && msg.action !== 'pause' && msg.action !== 'resume') {
          return;
        }
        await this.clusteringHooks.onControl?.(msg.action);
        break;
      }

      case 'keep_cluster_winner': {
        const validIds = new Set(loaded.data.photos.map((p) => p.id));
        if (!validIds.has(msg.winnerPhotoId)) return;

        let targetIds: string[];
        if (msg.scope === 'cluster' && msg.clusterId) {
          const cluster = loaded.data.clusters.find((c) => c.id === msg.clusterId);
          targetIds = cluster ? [...cluster.photoIds] : [...this.view.comparePhotoIds];
        } else {
          targetIds = [...this.view.comparePhotoIds];
        }
        if (!targetIds.includes(msg.winnerPhotoId)) {
          targetIds.push(msg.winnerPhotoId);
        }
        const uniqueTargets = Array.from(new Set(targetIds)).filter((id) => validIds.has(id));
        if (uniqueTargets.length === 0) return;

        const updates = uniqueTargets.map((photoId) => ({
          photoId,
          status: (photoId === msg.winnerPhotoId ? 'keep' : 'reject') as TriageStatus,
        }));

        const updatedPhotos = this.sessionStore.recordBatchTriage(
          loaded,
          updates,
          this.view.activePhotoId
        );

        this.view.canUndo = loaded.data.canUndo;
        this.view.activePhotoId = msg.winnerPhotoId;
        loaded.data.lastActivePhotoId = msg.winnerPhotoId;
        this.view.compareMode = false;
        this.view.comparePhotoIds = [];
        this.view.compareClusterId = null;
        this.resetZoom();

        this.broadcast({
          type: 'photos_updated',
          updates: updatedPhotos.map((p) => ({
            photoId: p.id,
            status: p.status,
            rotation: p.rotation,
          })),
          counts: loaded.data.counts,
          canUndo: loaded.data.canUndo,
          flash: { photoId: msg.winnerPhotoId, status: 'keep' },
        });
        this.broadcast({ type: 'view_update', view: this.getViewState() });
        await this.sessionStore.saveSessionState(loaded);
        break;
      }
    }
  }

  private applyTriage(
    loaded: LoadedSession,
    photoId: string,
    status: TriageStatus,
    advance: boolean
  ): void {
    const filteredBefore = getFilteredPhotos(
      loaded.data.photos,
      this.view.filter,
      this.view.subfolder
    );
    const indexBefore = filteredBefore.findIndex((p) => p.id === photoId);

    const updated = this.sessionStore.recordTriage(
      loaded,
      photoId,
      status,
      this.view.activePhotoId
    );
    if (!updated) return;

    this.view.canUndo = loaded.data.canUndo;

    let nextActiveId = this.view.activePhotoId;
    if (advance && !this.view.compareMode) {
      const filteredAfter = getFilteredPhotos(
        loaded.data.photos,
        this.view.filter,
        this.view.subfolder
      );
      if (filteredAfter.length === 0) {
        nextActiveId = null;
      } else if (indexBefore !== -1) {
        const stillIndex = filteredAfter.findIndex((p) => p.id === photoId);
        if (stillIndex === -1) {
          // Photo left the current filter (e.g. unreviewed -> keep).
          // Land cleanly on the item that slid into indexBefore.
          const targetIdx = Math.min(indexBefore, filteredAfter.length - 1);
          nextActiveId = filteredAfter[targetIdx].id;
        } else {
          // Photo stayed in the current filter. Advance one slot forward if possible.
          const targetIdx = Math.min(stillIndex + 1, filteredAfter.length - 1);
          nextActiveId = filteredAfter[targetIdx].id;
        }
      } else {
        nextActiveId = filteredAfter[0].id;
      }
      this.resetZoom();
    }

    this.view.activePhotoId = nextActiveId;
    loaded.data.lastActivePhotoId = nextActiveId;

    this.broadcast({
      type: 'photo_updated',
      photoId: updated.id,
      status: updated.status,
      rotation: updated.rotation,
      counts: loaded.data.counts,
      canUndo: loaded.data.canUndo,
    });
    this.broadcast({ type: 'view_update', view: this.getViewState() });
  }

  private applyNavigate(
    loaded: LoadedSession,
    photoId?: string,
    direction?: 'next' | 'prev'
  ): void {
    const filtered: PhotoItem[] = getFilteredPhotos(
      loaded.data.photos,
      this.view.filter,
      this.view.subfolder
    );

    if (photoId) {
      if (loaded.data.photos.some((p) => p.id === photoId)) {
        this.view.activePhotoId = photoId;
        this.resetZoom();
        loaded.data.lastActivePhotoId = photoId;
        this.broadcast({ type: 'view_update', view: this.getViewState() });
      }
      return;
    }

    if (!direction || filtered.length === 0) return;
    const currentIdx = filtered.findIndex((p) => p.id === this.view.activePhotoId);
    let nextIdx: number;
    if (currentIdx === -1) {
      nextIdx = 0;
    } else if (direction === 'next') {
      nextIdx = Math.min(currentIdx + 1, filtered.length - 1);
    } else {
      nextIdx = Math.max(currentIdx - 1, 0);
    }

    const nextId = filtered[nextIdx].id;
    this.view.activePhotoId = nextId;
    this.resetZoom();
    loaded.data.lastActivePhotoId = nextId;
    this.broadcast({ type: 'view_update', view: this.getViewState() });
  }

  private applyFilter(
    loaded: LoadedSession,
    filter: FilterMode,
    subfolder: string | null
  ): void {
    this.view.filter = filter;
    this.view.subfolder = subfolder;
    const filtered = getFilteredPhotos(loaded.data.photos, filter, subfolder);
    if (!filtered.some((p) => p.id === this.view.activePhotoId)) {
      this.view.activePhotoId = filtered[0]?.id ?? null;
      loaded.data.lastActivePhotoId = this.view.activePhotoId;
    }
    this.resetZoom();
    this.broadcast({ type: 'view_update', view: this.getViewState() });
  }
}
