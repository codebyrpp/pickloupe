import type { WebSocket } from 'ws';
import {
  SessionController,
  type ClusteringCommandHooks,
} from '@pickloupe/core';
import type {
  ActiveViewState,
  ClusteringStatus,
  PhotoCluster,
  WsClientMessage,
  WsServerMessage,
} from '@pickloupe/shared';
import type { LoadedSession, SessionStore } from '../services/sessionStore.js';

export type HubClusteringHooks = ClusteringCommandHooks;

export class RealtimeHub {
  private readonly sessionStore: SessionStore;
  private readonly controller = new SessionController();
  private desktopClients = new Set<WebSocket>();
  private phoneClient: WebSocket | null = null;
  private loaded: LoadedSession | null = null;

  constructor(sessionStore: SessionStore) {
    this.sessionStore = sessionStore;
  }

  setClusteringHooks(hooks: HubClusteringHooks): void {
    this.controller.setClusteringHooks(hooks);
  }

  broadcastClusteringStatus(status: ClusteringStatus): void {
    const msg = this.controller.applyClusteringStatus(status);
    this.broadcast(msg);
  }

  broadcastClustersUpdated(clusters: PhotoCluster[], status: ClusteringStatus): void {
    const msg = this.controller.applyClustersUpdated(clusters, status);
    this.broadcast(msg);
  }

  getLoadedSession(): LoadedSession | null {
    return this.loaded;
  }

  getViewState(): ActiveViewState {
    return this.controller.getViewState();
  }

  isPhoneConnected(): boolean {
    return this.phoneClient !== null && this.phoneClient.readyState === 1;
  }

  setSession(loaded: LoadedSession | null): void {
    this.loaded = loaded;
    const syncMsg = this.controller.setSession(loaded);
    this.broadcast(syncMsg);
  }

  addDesktopClient(ws: WebSocket): void {
    this.desktopClients.add(ws);
    this.send(ws, this.controller.createStateSyncMessage());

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
    const statusMsgs = this.controller.setPhoneConnected(true);
    this.send(ws, this.controller.createStateSyncMessage());
    for (const msg of statusMsgs) {
      this.broadcast(msg);
    }

    ws.on('message', (raw) => {
      void this.handleRawMessage(ws, raw);
    });
    ws.on('close', () => {
      if (this.phoneClient === ws) {
        this.phoneClient = null;
        const disconnectMsgs = this.controller.setPhoneConnected(false);
        for (const msg of disconnectMsgs) {
          this.broadcast(msg);
        }
      }
    });
  }

  disconnectPhone(): void {
    if (this.phoneClient) {
      const old = this.phoneClient;
      this.phoneClient = null;
      const msgs = this.controller.setPhoneConnected(false);
      try {
        old.close(4001, 'Session token regenerated');
      } catch {
        // ignore
      }
      for (const msg of msgs) {
        this.broadcast(msg);
      }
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
      const text =
        typeof raw === 'string'
          ? raw
          : Buffer.isBuffer(raw)
            ? raw.toString('utf8')
            : String(raw);
      msg = JSON.parse(text) as WsClientMessage;
    } catch {
      this.send(ws, { type: 'error', message: 'Invalid JSON message' });
      return;
    }

    const result = await this.controller.dispatch(msg);
    if (result.reply) {
      this.send(ws, result.reply);
    }
    for (const outgoing of result.broadcasts) {
      this.broadcast(outgoing, result.excludeSender ? ws : undefined);
    }
    if (result.mutatedSession && this.loaded) {
      await this.sessionStore.saveSessionState(this.loaded);
    }
  }
}
