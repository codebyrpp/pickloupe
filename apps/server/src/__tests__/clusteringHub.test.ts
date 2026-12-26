import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import type { PhotoCluster, WsServerMessage } from '@pickloupe/shared';
import { createServer, type PickloupeServer } from '../app.js';

const tempDirs: string[] = [];
const servers: PickloupeServer[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createSampleJpeg(filePath: string) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await sharp({
    create: { width: 64, height: 48, channels: 3, background: { r: 160, g: 110, b: 80 } },
  })
    .jpeg({ quality: 80 })
    .toFile(filePath);
}

function waitForMessage(
  ws: WebSocket,
  predicate: (msg: WsServerMessage) => boolean,
  timeoutMs = 3000
): Promise<WsServerMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);

    const onMessage = (event: MessageEvent) => {
      const msg = JSON.parse(String(event.data)) as WsServerMessage;
      if (predicate(msg)) {
        cleanup();
        resolve(msg);
      }
    };

    const cleanup = () => {
      clearTimeout(timer);
      ws.removeEventListener('message', onMessage);
    };

    ws.addEventListener('message', onMessage);
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.app.close()));
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('Clustering Hub & API integration', () => {
  it('supports compare_cluster, keep_cluster_winner (single undo), stack mode, and preserves zoom on clusters_updated', async () => {
    const dataDir = await makeTempDir('pickloupe-chub-data-');
    const shootDir = await makeTempDir('pickloupe-chub-shoot-');

    for (let i = 1; i <= 5; i++) {
      await createSampleJpeg(path.join(shootDir, `0${i}.jpg`));
    }

    const server = await createServer({ dataDir, port: 0 });
    servers.push(server);
    await server.app.listen({ host: '127.0.0.1', port: 0 });
    const port = (server.app.server.address() as { port: number }).port;

    // Host-only enforcement on addon endpoint
    const forbidden = await server.app.inject({
      method: 'GET',
      url: '/api/clustering/addon',
      remoteAddress: '192.168.1.99',
    });
    expect(forbidden.statusCode).toBe(403);

    const addonRes = await server.app.inject({
      method: 'GET',
      url: '/api/clustering/addon',
    });
    expect(addonRes.statusCode).toBe(200);
    expect(addonRes.json().state).toBe('not_installed');

    const openRes = await server.app.inject({
      method: 'POST',
      url: '/api/sessions/open',
      payload: { folderPath: shootDir },
    });
    const { session } = openRes.json();
    const ids: string[] = session.photos.map((p: { id: string }) => p.id);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=desktop`);
    await waitForMessage(ws, (m) => m.type === 'state_sync');

    // Zoom into photo[1], then emit clusters_updated -> must NOT reset activePhotoId or zoom
    ws.send(JSON.stringify({ type: 'navigate', photoId: ids[1] }));
    await waitForMessage(ws, (m) => m.type === 'view_update' && m.view.activePhotoId === ids[1]);
    ws.send(JSON.stringify({ type: 'set_zoom_state', scale: 2.5, x: 0.1, y: -0.1 }));
    await new Promise((r) => setTimeout(r, 40));

    const testCluster: PhotoCluster = {
      id: 'cluster-test-1',
      source: 'dinov2',
      subfolder: '',
      photoIds: ids,
      representativePhotoId: ids[2],
      avgSimilarity: 0.96,
      minSimilarity: 0.94,
    };

    const clustersMsgPromise = waitForMessage(ws, (m) => m.type === 'clusters_updated');
    server.hub.broadcastClustersUpdated([testCluster], {
      addonState: 'ready',
      phase: 'ready',
      completed: 5,
      total: 5,
      sensitivity: 'strict',
    });
    await clustersMsgPromise;

    const viewAfterClusters = server.hub.getViewState();
    expect(viewAfterClusters.activePhotoId).toBe(ids[1]);
    expect(viewAfterClusters.zoom.scale).toBeCloseTo(2.5, 3);

    // Toggle cluster stack mode
    const stackPromise = waitForMessage(
      ws,
      (m) => m.type === 'view_update' && m.view.clusterStackMode === true
    );
    ws.send(JSON.stringify({ type: 'set_cluster_stack_mode', enabled: true }));
    await stackPromise;

    // Compare cluster opens first 4 photos
    const comparePromise = waitForMessage(
      ws,
      (m) => m.type === 'view_update' && m.view.compareMode && m.view.compareClusterId === testCluster.id
    );
    ws.send(JSON.stringify({ type: 'compare_cluster', clusterId: testCluster.id }));
    const cmpMsg = await comparePromise;
    if (cmpMsg.type === 'view_update') {
      expect(cmpMsg.view.comparePhotoIds).toEqual(ids.slice(0, 4));
    }

    // Keep winner with scope='cluster' marks winner keep and all 4 others reject in ONE undo step
    const batchPromise = waitForMessage(ws, (m) => m.type === 'photos_updated');
    ws.send(
      JSON.stringify({
        type: 'keep_cluster_winner',
        clusterId: testCluster.id,
        winnerPhotoId: ids[2],
        scope: 'cluster',
      })
    );
    const batchMsg = await batchPromise;
    if (batchMsg.type === 'photos_updated') {
      expect(batchMsg.counts.keep).toBe(1);
      expect(batchMsg.counts.reject).toBe(4);
      expect(batchMsg.canUndo).toBe(true);
    }

    // Single undo restores all 5 photos back to unreviewed
    const undoPromise = waitForMessage(
      ws,
      (m) => m.type === 'photos_updated' && m.counts.unreviewed === 5
    );
    ws.send(JSON.stringify({ type: 'undo' }));
    await undoPromise;

    ws.close();
    await new Promise((r) => setTimeout(r, 50));
    await server.sessionStore.flushWrites();
  });

  it('enforces host-only settings API, persists runMode, and respects manual mode on attachSession', async () => {
    const dataDir = await makeTempDir('pickloupe-set-data-');
    const shootDir = await makeTempDir('pickloupe-set-shoot-');

    await createSampleJpeg(path.join(shootDir, '01.jpg'));
    await createSampleJpeg(path.join(shootDir, '02.jpg'));

    const server = await createServer({ dataDir, port: 0 });
    servers.push(server);

    const forbiddenGet = await server.app.inject({
      method: 'GET',
      url: '/api/settings',
      remoteAddress: '192.168.1.99',
    });
    expect(forbiddenGet.statusCode).toBe(403);

    const forbiddenPatch = await server.app.inject({
      method: 'PATCH',
      url: '/api/settings',
      remoteAddress: '192.168.1.99',
      payload: { clustering: { runMode: 'manual' } },
    });
    expect(forbiddenPatch.statusCode).toBe(403);

    const initialRes = await server.app.inject({ method: 'GET', url: '/api/settings' });
    expect(initialRes.statusCode).toBe(200);
    expect(initialRes.json()).toEqual({
      clustering: { runMode: 'auto', defaultSensitivity: 'strict' },
    });

    const patchRes = await server.app.inject({
      method: 'PATCH',
      url: '/api/settings',
      payload: { clustering: { runMode: 'manual', defaultSensitivity: 'balanced' } },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json()).toEqual({
      clustering: { runMode: 'manual', defaultSensitivity: 'balanced' },
    });

    // Stub addonManager validation as ready to verify manual mode does NOT start indexing automatically
    const originalValidate = server.addonManager.validateInstalledAddon.bind(server.addonManager);
    server.addonManager.validateInstalledAddon = async () => ({
      valid: true,
      dir: dataDir,
      modelPath: path.join(dataDir, 'fake.onnx'),
      modelId: 'dinov2-reg-small-q8',
      version: '1.0.0',
      ortModulePath: path.join(dataDir, 'ort'),
    });

    try {
      const loaded = await server.sessionStore.openFolder(shootDir);
      server.hub.setSession(loaded);
      await server.clusterService.attachSession(loaded);

      const status = server.clusterService.getStatus();
      expect(status.addonState).toBe('ready');
      expect(status.phase).toBe('idle');
      expect(status.sensitivity).toBe('balanced');
      expect(status.completed).toBe(0);
      expect(status.total).toBe(2);
    } finally {
      server.addonManager.validateInstalledAddon = originalValidate;
    }

    await server.sessionStore.flushWrites();
    await server.settingsStore.flushWrites();
  });
});
