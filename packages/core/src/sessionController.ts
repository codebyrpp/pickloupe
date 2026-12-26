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
import {
  popUndo,
  recordBatchTriage,
  recordRotation,
  recordTriage,
  type LoadedSessionState,
} from './sessionEngine.js';

export interface ClusteringCommandHooks {
  onSetSensitivity?: (sensitivity: ClusterSensitivity) => Promise<void> | void;
  onControl?: (action: 'start' | 'pause' | 'resume') => Promise<void> | void;
}

export interface ControllerDispatchResult {
  reply?: WsServerMessage;
  broadcasts: WsServerMessage[];
  excludeSender?: boolean;
  mutatedSession: boolean;
}

export function createDefaultViewState(): ActiveViewState {
  return {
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
}

export class SessionController {
  private loaded: LoadedSessionState | null = null;
  private view: ActiveViewState = createDefaultViewState();
  private clusteringHooks: ClusteringCommandHooks = {};

  setClusteringHooks(hooks: ClusteringCommandHooks): void {
    this.clusteringHooks = hooks;
  }

  getLoadedSession(): LoadedSessionState | null {
    return this.loaded;
  }

  getViewState(): ActiveViewState {
    return {
      ...this.view,
      zoom: { ...this.view.zoom },
      comparePhotoIds: [...this.view.comparePhotoIds],
    };
  }

  setPhoneConnected(connected: boolean): WsServerMessage[] {
    this.view.phoneConnected = connected;
    return [
      { type: 'phone_status', connected },
      { type: 'view_update', view: this.getViewState() },
    ];
  }

  setSession(loaded: LoadedSessionState | null): WsServerMessage {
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
    return {
      type: 'state_sync',
      view: this.getViewState(),
      session: loaded ? loaded.data : null,
    };
  }

  applyClusteringStatus(status: ClusteringStatus): WsServerMessage {
    if (this.loaded) {
      this.loaded.data.clustering = status;
    }
    return { type: 'clustering_status', status };
  }

  applyClustersUpdated(clusters: PhotoCluster[], status: ClusteringStatus): WsServerMessage {
    if (this.loaded) {
      this.loaded.data.clusters = clusters;
      this.loaded.data.clustering = status;
    }
    // Intentionally never modifies view.activePhotoId or view.zoom
    return { type: 'clusters_updated', clusters, status };
  }

  createStateSyncMessage(): WsServerMessage {
    return {
      type: 'state_sync',
      view: this.getViewState(),
      session: this.loaded ? this.loaded.data : null,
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

  async dispatch(msg: WsClientMessage): Promise<ControllerDispatchResult> {
    if (msg.type === 'ping') {
      return { reply: { type: 'pong' }, broadcasts: [], mutatedSession: false };
    }

    if (!this.loaded) {
      return {
        reply: { type: 'error', message: 'No shoot is currently open' },
        broadcasts: [],
        mutatedSession: false,
      };
    }

    const loaded = this.loaded;

    switch (msg.type) {
      case 'triage': {
        const broadcasts = this.applyTriage(loaded, msg.photoId, msg.status, Boolean(msg.advance));
        return { broadcasts, mutatedSession: true };
      }

      case 'navigate': {
        const broadcasts = this.applyNavigate(loaded, msg.photoId, msg.direction);
        return { broadcasts, mutatedSession: true };
      }

      case 'undo': {
        const undone = popUndo(loaded);
        if (!undone) {
          return { broadcasts: [], mutatedSession: false };
        }
        this.view.canUndo = loaded.data.canUndo;
        if (undone.restoreActivePhotoId) {
          if (undone.restoreActivePhotoId !== this.view.activePhotoId) {
            this.resetZoom();
          }
          this.view.activePhotoId = undone.restoreActivePhotoId;
          loaded.data.lastActivePhotoId = undone.restoreActivePhotoId;
        }
        const photoMessage: WsServerMessage =
          undone.photos.length === 1
            ? {
                type: 'photo_updated',
                photoId: undone.photos[0].id,
                status: undone.photos[0].status,
                rotation: undone.photos[0].rotation,
                counts: loaded.data.counts,
                canUndo: loaded.data.canUndo,
              }
            : {
                type: 'photos_updated',
                updates: undone.photos.map((photo) => ({
                  photoId: photo.id,
                  status: photo.status,
                  rotation: photo.rotation,
                })),
                counts: loaded.data.counts,
                canUndo: loaded.data.canUndo,
              };
        return {
          broadcasts: [photoMessage, { type: 'view_update', view: this.getViewState() }],
          mutatedSession: true,
        };
      }

      case 'set_zoom': {
        this.setZoom(msg.enabled ? { scale: DEFAULT_TOGGLE_ZOOM, x: 0, y: 0 } : DEFAULT_ZOOM);
        return {
          broadcasts: [{ type: 'view_update', view: this.getViewState() }],
          mutatedSession: false,
        };
      }

      case 'set_zoom_state': {
        this.setZoom({ scale: msg.scale, x: msg.x, y: msg.y });
        return {
          broadcasts: [{ type: 'view_update', view: this.getViewState() }],
          excludeSender: true,
          mutatedSession: false,
        };
      }

      case 'toggle_zoom': {
        this.setZoom(
          isZoomed(this.view.zoom) ? DEFAULT_ZOOM : { scale: DEFAULT_TOGGLE_ZOOM, x: 0, y: 0 }
        );
        return {
          broadcasts: [{ type: 'view_update', view: this.getViewState() }],
          mutatedSession: false,
        };
      }

      case 'rotate': {
        const photo = recordRotation(loaded, msg.photoId, msg.delta, this.view.activePhotoId);
        if (!photo) {
          return { broadcasts: [], mutatedSession: false };
        }
        this.view.canUndo = loaded.data.canUndo;
        return {
          broadcasts: [
            {
              type: 'photo_updated',
              photoId: photo.id,
              status: photo.status,
              rotation: photo.rotation,
              counts: loaded.data.counts,
              canUndo: loaded.data.canUndo,
            },
            { type: 'view_update', view: this.getViewState() },
          ],
          mutatedSession: true,
        };
      }

      case 'set_filter': {
        const broadcasts = this.applyFilter(loaded, msg.filter, msg.subfolder);
        return { broadcasts, mutatedSession: true };
      }

      case 'set_target_count': {
        const target =
          msg.targetCount === null || !Number.isFinite(msg.targetCount) || msg.targetCount <= 0
            ? null
            : Math.round(msg.targetCount);
        loaded.data.targetCount = target;
        this.view.targetCount = target;
        return {
          broadcasts: [{ type: 'view_update', view: this.getViewState() }],
          mutatedSession: true,
        };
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
        return {
          broadcasts: [{ type: 'view_update', view: this.getViewState() }],
          mutatedSession: false,
        };
      }

      case 'compare_burst': {
        const group = loaded.data.burstGroups.find((g) => g.id === msg.burstGroupId);
        if (!group) {
          return { broadcasts: [], mutatedSession: false };
        }
        this.view.compareClusterId = null;
        this.view.comparePhotoIds = group.photoIds.slice(0, 4);
        this.view.compareMode = this.view.comparePhotoIds.length > 0;
        this.resetZoom();
        return {
          broadcasts: [{ type: 'view_update', view: this.getViewState() }],
          mutatedSession: false,
        };
      }

      case 'compare_cluster': {
        const cluster = loaded.data.clusters.find((c) => c.id === msg.clusterId);
        if (!cluster) {
          return { broadcasts: [], mutatedSession: false };
        }
        this.view.compareClusterId = cluster.id;
        this.view.comparePhotoIds = cluster.photoIds.slice(0, 4);
        this.view.compareMode = this.view.comparePhotoIds.length > 0;
        this.resetZoom();
        return {
          broadcasts: [{ type: 'view_update', view: this.getViewState() }],
          mutatedSession: false,
        };
      }

      case 'set_cluster_sensitivity': {
        if (
          msg.sensitivity !== 'strict' &&
          msg.sensitivity !== 'balanced' &&
          msg.sensitivity !== 'loose'
        ) {
          return { broadcasts: [], mutatedSession: false };
        }
        await this.clusteringHooks.onSetSensitivity?.(msg.sensitivity);
        return { broadcasts: [], mutatedSession: false };
      }

      case 'set_cluster_stack_mode': {
        this.view.clusterStackMode = Boolean(msg.enabled);
        return {
          broadcasts: [{ type: 'view_update', view: this.getViewState() }],
          mutatedSession: false,
        };
      }

      case 'control_clustering': {
        if (msg.action !== 'start' && msg.action !== 'pause' && msg.action !== 'resume') {
          return { broadcasts: [], mutatedSession: false };
        }
        await this.clusteringHooks.onControl?.(msg.action);
        return { broadcasts: [], mutatedSession: false };
      }

      case 'keep_cluster_winner': {
        const validIds = new Set(loaded.data.photos.map((p) => p.id));
        if (!validIds.has(msg.winnerPhotoId)) {
          return { broadcasts: [], mutatedSession: false };
        }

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
        if (uniqueTargets.length === 0) {
          return { broadcasts: [], mutatedSession: false };
        }

        const updates = uniqueTargets.map((photoId) => ({
          photoId,
          status: (photoId === msg.winnerPhotoId ? 'keep' : 'reject') as TriageStatus,
        }));

        const updatedPhotos = recordBatchTriage(loaded, updates, this.view.activePhotoId);

        this.view.canUndo = loaded.data.canUndo;
        this.view.activePhotoId = msg.winnerPhotoId;
        loaded.data.lastActivePhotoId = msg.winnerPhotoId;
        this.view.compareMode = false;
        this.view.comparePhotoIds = [];
        this.view.compareClusterId = null;
        this.resetZoom();

        return {
          broadcasts: [
            {
              type: 'photos_updated',
              updates: updatedPhotos.map((p) => ({
                photoId: p.id,
                status: p.status,
                rotation: p.rotation,
              })),
              counts: loaded.data.counts,
              canUndo: loaded.data.canUndo,
              flash: { photoId: msg.winnerPhotoId, status: 'keep' },
            },
            { type: 'view_update', view: this.getViewState() },
          ],
          mutatedSession: true,
        };
      }
    }
  }

  private applyTriage(
    loaded: LoadedSessionState,
    photoId: string,
    status: TriageStatus,
    advance: boolean
  ): WsServerMessage[] {
    const filteredBefore = getFilteredPhotos(
      loaded.data.photos,
      this.view.filter,
      this.view.subfolder
    );
    const indexBefore = filteredBefore.findIndex((p) => p.id === photoId);

    const updated = recordTriage(loaded, photoId, status, this.view.activePhotoId);
    if (!updated) return [];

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
          const targetIdx = Math.min(indexBefore, filteredAfter.length - 1);
          nextActiveId = filteredAfter[targetIdx].id;
        } else {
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

    return [
      {
        type: 'photo_updated',
        photoId: updated.id,
        status: updated.status,
        rotation: updated.rotation,
        counts: loaded.data.counts,
        canUndo: loaded.data.canUndo,
      },
      { type: 'view_update', view: this.getViewState() },
    ];
  }

  private applyNavigate(
    loaded: LoadedSessionState,
    photoId?: string,
    direction?: 'next' | 'prev'
  ): WsServerMessage[] {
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
        return [{ type: 'view_update', view: this.getViewState() }];
      }
      return [];
    }

    if (!direction || filtered.length === 0) return [];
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
    return [{ type: 'view_update', view: this.getViewState() }];
  }

  private applyFilter(
    loaded: LoadedSessionState,
    filter: FilterMode,
    subfolder: string | null
  ): WsServerMessage[] {
    this.view.filter = filter;
    this.view.subfolder = subfolder;
    const filtered = getFilteredPhotos(loaded.data.photos, filter, subfolder);
    if (!filtered.some((p) => p.id === this.view.activePhotoId)) {
      this.view.activePhotoId = filtered[0]?.id ?? null;
      loaded.data.lastActivePhotoId = this.view.activePhotoId;
    }
    this.resetZoom();
    return [{ type: 'view_update', view: this.getViewState() }];
  }
}
