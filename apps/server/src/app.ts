import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import type { ClusteringSettings, ExportRequest } from '@pickloupe/shared';
import { loadServerConfig, type ServerConfig } from './config.js';
import { runExport } from './services/exportService.js';
import { browseDirectory } from './services/fsBrowser.js';
import { ImagePipeline, type ImageSize } from './services/imagePipeline.js';
import { PairingService } from './services/pairingService.js';
import { SessionStore } from './services/sessionStore.js';
import { SettingsStore } from './services/settingsStore.js';
import { AddonManager } from './services/clustering/addonManager.js';
import { ClusterService } from './services/clustering/clusterService.js';
import { FeatureCache } from './services/clustering/featureCache.js';
import { RealtimeHub } from './ws/hub.js';

export function isLoopbackIp(ip: string | undefined): boolean {
  if (!ip) return false;
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

export interface PickloupeServer {
  app: FastifyInstance;
  config: ServerConfig;
  hub: RealtimeHub;
  pairing: PairingService;
  sessionStore: SessionStore;
  settingsStore: SettingsStore;
  imagePipeline: ImagePipeline;
  addonManager: AddonManager;
  featureCache: FeatureCache;
  clusterService: ClusterService;
}

export async function createServer(overrides?: Partial<ServerConfig>): Promise<PickloupeServer> {
  const config = loadServerConfig(overrides);
  const sessionStore = new SessionStore(config.sessionsDir);
  const settingsStore = new SettingsStore(config.dataDir);
  await settingsStore.load();
  const imagePipeline = new ImagePipeline(config.cacheDir);
  const pairing = new PairingService();
  const hub = new RealtimeHub(sessionStore);
  const addonManager = new AddonManager(config.addonsDir);
  const featureCache = new FeatureCache(config.cacheDir);
  const clusterService = new ClusterService({
    addonManager,
    featureCache,
    imagePipeline,
    workerPath: config.clusterWorkerPath,
    getSettings: () => settingsStore.get(),
    callbacks: {
      onStatus: (status) => hub.broadcastClusteringStatus(status),
      onClusters: (clusters, status) => hub.broadcastClustersUpdated(clusters, status),
    },
  });

  hub.setClusteringHooks({
    onSetSensitivity: (sensitivity) => clusterService.setSensitivity(sensitivity),
    onControl: (action) => clusterService.control(action),
  });

  const app = Fastify({ logger: false });

  app.addHook('onClose', async () => {
    await clusterService.dispose();
    await sessionStore.flushWrites();
    await settingsStore.flushWrites();
  });

  await app.register(cors, { origin: true });
  await app.register(websocket);

  const requireLoopback = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isLoopbackIp(request.ip)) {
      return reply.code(403).send({ error: 'Host-only endpoint' });
    }
  };

  const extractToken = (request: FastifyRequest): string | undefined => {
    const query = request.query as Record<string, string | undefined>;
    const header = request.headers['x-pickloupe-token'];
    if (typeof header === 'string' && header.length > 0) return header;
    return query?.token;
  };

  const requireLoopbackOrToken = async (request: FastifyRequest, reply: FastifyReply) => {
    if (isLoopbackIp(request.ip)) return;
    const token = extractToken(request);
    if (!pairing.validateToken(token)) {
      return reply.code(401).send({ error: 'Valid pairing token required' });
    }
  };

  const resolvePairingPort = (): number => {
    if (config.pairingPort && Number.isFinite(config.pairingPort)) {
      return config.pairingPort;
    }
    const addr = app.server.address();
    if (addr && typeof addr === 'object' && 'port' in addr) {
      return addr.port;
    }
    return config.port;
  };

  // --- Health ---
  app.get('/api/health', async () => ({ ok: true }));

  // --- Host-only File Browser ---
  app.get('/api/fs/browse', { preHandler: requireLoopback }, async (request, reply) => {
    const query = request.query as { path?: string };
    try {
      return await browseDirectory(query.path);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  // --- Host-only Session Management ---
  app.get('/api/sessions', { preHandler: requireLoopback }, async () => {
    const sessions = await sessionStore.listSessions();
    return { sessions, activeSessionId: hub.getLoadedSession()?.data.id ?? null };
  });

  app.post('/api/sessions/open', { preHandler: requireLoopback }, async (request, reply) => {
    const body = request.body as { folderPath?: string };
    if (!body?.folderPath || typeof body.folderPath !== 'string') {
      return reply.code(400).send({ error: 'folderPath is required' });
    }
    try {
      const loaded = await sessionStore.openFolder(body.folderPath);
      const addonInfo = await addonManager.getInfo();
      loaded.data.clustering = {
        ...loaded.data.clustering,
        addonState: addonInfo.state,
        error: addonInfo.error,
      };
      hub.setSession(loaded);
      void clusterService.attachSession(loaded);
      return { session: loaded.data, view: hub.getViewState() };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  app.post('/api/sessions/close', { preHandler: requireLoopback }, async () => {
    await clusterService.attachSession(null);
    hub.setSession(null);
    return { ok: true };
  });

  app.delete('/api/sessions/:id', { preHandler: requireLoopback }, async (request) => {
    const { id } = request.params as { id: string };
    if (hub.getLoadedSession()?.data.id === id) {
      await clusterService.attachSession(null);
      hub.setSession(null);
    }
    await sessionStore.deleteSession(id);
    await imagePipeline.clearSessionCache(id);
    return { ok: true };
  });

  // --- Host-only Settings ---
  app.get('/api/settings', { preHandler: requireLoopback }, async () => {
    return settingsStore.get();
  });

  app.patch('/api/settings', { preHandler: requireLoopback }, async (request) => {
    const body = (request.body ?? {}) as { clustering?: Partial<ClusteringSettings> };
    const updated = await settingsStore.update(body);
    await clusterService.onSettingsUpdated(updated);
    return updated;
  });

  // --- Host-only Clustering Add-on Management ---
  app.get('/api/clustering/addon', { preHandler: requireLoopback }, async () => {
    return addonManager.getInfo();
  });

  app.post('/api/clustering/addon/install', { preHandler: requireLoopback }, async (_request, reply) => {
    try {
      const info = await addonManager.install((progress, _downloaded, total) => {
        clusterService.reportDownloadProgress(progress, total);
      });
      await clusterService.onAddonInstalled();
      return info;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      clusterService.reportDownloadError(message);
      return reply.code(400).send({ error: message });
    }
  });

  app.delete('/api/clustering/addon', { preHandler: requireLoopback }, async () => {
    await clusterService.onAddonRemoved();
    await addonManager.uninstall();
    return { ok: true };
  });

  // --- Host-only Pairing Controls ---
  app.get('/api/pairing', { preHandler: requireLoopback }, async () => {
    return pairing.getPairingInfo(resolvePairingPort(), hub.isPhoneConnected());
  });

  app.post('/api/pairing/regenerate', { preHandler: requireLoopback }, async () => {
    pairing.regenerateToken();
    hub.disconnectPhone();
    return pairing.getPairingInfo(resolvePairingPort(), false);
  });

  app.post('/api/pairing/ip', { preHandler: requireLoopback }, async (request) => {
    const body = request.body as { ip?: string };
    if (body?.ip) pairing.setSelectedIp(body.ip);
    return pairing.getPairingInfo(resolvePairingPort(), hub.isPhoneConnected());
  });

  // --- Host-only Export ---
  app.post('/api/export', { preHandler: requireLoopback }, async (request, reply) => {
    const body = request.body as ExportRequest;
    const loaded = hub.getLoadedSession();
    if (!loaded || (body.sessionId && body.sessionId !== loaded.data.id)) {
      return reply.code(404).send({ error: 'Active session not found' });
    }
    try {
      if (body.mode === 'move') {
        await clusterService.pauseForExport();
      }
      try {
        const result = await runExport(loaded.data, loaded.source, body);
        return result;
      } finally {
        if (body.mode === 'move') {
          clusterService.resumeAfterExport();
        }
      }
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  // --- Shared (Loopback or Valid Phone Token) ---
  app.get('/api/active', { preHandler: requireLoopbackOrToken }, async () => {
    const loaded = hub.getLoadedSession();
    return {
      view: hub.getViewState(),
      session: loaded ? loaded.data : null,
    };
  });

  app.get('/api/photos/:sessionId/:photoId/:size', { preHandler: requireLoopbackOrToken }, async (request, reply) => {
    const { sessionId, photoId, size } = request.params as {
      sessionId: string;
      photoId: string;
      size: string;
    };
    if (size !== 'thumb' && size !== 'preview' && size !== 'full') {
      return reply.code(400).send({ error: 'Invalid size' });
    }

    const loaded = hub.getLoadedSession();
    if (!loaded || loaded.data.id !== sessionId) {
      return reply.code(404).send({ error: 'Session not loaded' });
    }

    const photo = loaded.data.photos.find((p) => p.id === photoId);
    if (!photo) {
      return reply.code(404).send({ error: 'Photo not found' });
    }

    try {
      const sourcePath = loaded.source.resolveAbsolutePath(photo.relativePath);
      const buffer = await imagePipeline.renderImage(
        sessionId,
        photo,
        sourcePath,
        size as ImageSize
      );
      reply
        .header('Content-Type', 'image/jpeg')
        .header('Cache-Control', 'private, max-age=86400')
        .send(buffer);
    } catch (err) {
      return reply.code(500).send({ error: `Failed to render image: ${(err as Error).message}` });
    }
  });

  // --- WebSocket Hub ---
  app.get('/ws', { websocket: true }, (socket, request) => {
    const query = request.query as { role?: string; token?: string };
    const role = query.role === 'phone' ? 'phone' : 'desktop';

    if (role === 'desktop') {
      if (!isLoopbackIp(request.ip)) {
        socket.close(4003, 'Desktop socket is restricted to localhost');
        return;
      }
      hub.addDesktopClient(socket);
      return;
    }

    if (!pairing.validateToken(query.token)) {
      socket.close(4001, 'Invalid pairing token');
      return;
    }
    hub.setPhoneClient(socket);
  });

  // --- Static Frontend (Production) ---
  if (config.webDistDir && fs.existsSync(config.webDistDir)) {
    const indexHtml = path.join(config.webDistDir, 'index.html');
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: '/',
      wildcard: false,
    });

    app.get('/remote', async (_req, reply) => reply.sendFile('index.html'));

    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith('/api/') || request.url.startsWith('/ws')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      if (fs.existsSync(indexHtml)) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  return {
    app,
    config,
    hub,
    pairing,
    sessionStore,
    settingsStore,
    imagePipeline,
    addonManager,
    featureCache,
    clusterService,
  };
}
