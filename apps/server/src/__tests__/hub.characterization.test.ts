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
    create: { width: 40, height: 30, channels: 3, background: { r: 100, g: 130, b: 160 } },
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

async function setupHub(photoCount = 5) {
  const dataDir = await makeTempDir('pickloupe-hubchar-data-');
  const shootDir = await makeTempDir('pickloupe-hubchar-shoot-');
  for (let i = 1; i <= photoCount; i++) {
    await createSampleJpeg(path.join(shootDir, `0${i}.jpg`));
  }

  const server = await createServer({ dataDir, port: 0 });
  servers.push(server);
  await server.app.listen({ host: '127.0.0.1', port: 0 });
  const port = (server.app.server.address() as { port: number }).port;

  const openRes = await server.app.inject({
    method: 'POST',
    url: '/api/sessions/open',
    payload: { folderPath: shootDir },
  });
  const { session } = openRes.json();
  const ids: string[] = session.photos.map((p: { id: string }) => p.id);

  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=desktop`);
  await waitForMessage(ws, (m) => m.type === 'state_sync');

  return { server, ws, ids, session };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.app.close()));
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('RealtimeHub characterization', () => {
  it('advances cleanly when staying in filter and clamps at the last item', async () => {
    const { server, ws, ids } = await setupHub(3);

    // Filter = 'all': photo stays in filter after triage, so advance moves +1
    const p1 = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.activePhotoId === ids[1]);
    ws.send(JSON.stringify({ type: 'triage', photoId: ids[0], status: 'keep', advance: true }));
    await p1;

    const p2 = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.activePhotoId === ids[2]);
    ws.send(JSON.stringify({ type: 'triage', photoId: ids[1], status: 'maybe', advance: true }));
    await p2;

    // On last item, advance clamps at last item
    const p3 = waitForMessage(ws, (m) => m.type === 'photo_updated' && m.photoId === ids[2] && m.status === 'reject');
    ws.send(JSON.stringify({ type: 'triage', photoId: ids[2], status: 'reject', advance: true }));
    await p3;
    expect(server.hub.getViewState().activePhotoId).toBe(ids[2]);

    ws.close();
  });

  it('lands on indexBefore when leaving active filter and null when filter becomes empty', async () => {
    const { server, ws, ids } = await setupHub(2);

    ws.send(JSON.stringify({ type: 'set_filter', filter: 'unreviewed', subfolder: null }));
    await waitForMessage(ws, (m) => m.type === 'view_update' && m.view.filter === 'unreviewed');

    // Leaving filter from index 0 lands on the next photo that slid into index 0
    const next0 = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.activePhotoId === ids[1]);
    ws.send(JSON.stringify({ type: 'triage', photoId: ids[0], status: 'keep', advance: true }));
    await next0;

    // Leaving filter when it becomes empty sets activePhotoId to null
    const empty = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.activePhotoId === null);
    ws.send(JSON.stringify({ type: 'triage', photoId: ids[1], status: 'keep', advance: true }));
    await empty;
    expect(server.hub.getViewState().activePhotoId).toBeNull();

    ws.close();
  });

  it('preserves activePhotoId on set_filter if still visible, else resets to first match and resets zoom', async () => {
    const { server, ws, ids } = await setupHub(3);

    ws.send(JSON.stringify({ type: 'triage', photoId: ids[1], status: 'keep', advance: false }));
    await waitForMessage(ws, (m) => m.type === 'photo_updated' && m.photoId === ids[1]);
    ws.send(JSON.stringify({ type: 'navigate', photoId: ids[1] }));
    await waitForMessage(ws, (m) => m.type === 'view_update' && m.view.activePhotoId === ids[1]);
    ws.send(JSON.stringify({ type: 'set_zoom_state', scale: 2.5, x: 0.1, y: 0.1 }));
    await new Promise((r) => setTimeout(r, 30));

    // Keeping activePhotoId when still matching 'keep'
    const keepFilter = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.filter === 'keep');
    ws.send(JSON.stringify({ type: 'set_filter', filter: 'keep', subfolder: null }));
    await keepFilter;
    expect(server.hub.getViewState().activePhotoId).toBe(ids[1]);
    expect(server.hub.getViewState().zoomEnabled).toBe(false);

    // Switching to 'unreviewed' excludes ids[1] -> falls back to ids[0]
    const unrevFilter = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.filter === 'unreviewed');
    ws.send(JSON.stringify({ type: 'set_filter', filter: 'unreviewed', subfolder: null }));
    await unrevFilter;
    expect(server.hub.getViewState().activePhotoId).toBe(ids[0]);

    ws.close();
  });

  it('deduplicates, filters invalid IDs, caps compare mode at 4, falls back to activePhotoId, and clears compareClusterId on disable', async () => {
    const { server, ws, ids } = await setupHub(5);

    const cmp1 = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.compareMode === true);
    ws.send(
      JSON.stringify({
        type: 'set_compare',
        enabled: true,
        photoIds: ['invalid-id', ids[0], ids[1], ids[1], ids[2], ids[3], ids[4]],
      })
    );
    await cmp1;
    expect(server.hub.getViewState().comparePhotoIds).toEqual([ids[0], ids[1], ids[2], ids[3]]);

    // Disable clears compareClusterId too
    const off = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.compareMode === false);
    ws.send(JSON.stringify({ type: 'set_compare', enabled: false }));
    await off;
    expect(server.hub.getViewState().comparePhotoIds).toEqual([]);
    expect(server.hub.getViewState().compareClusterId).toBeNull();

    // All invalid IDs fall back to [activePhotoId]
    const fallback = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.compareMode === true);
    ws.send(JSON.stringify({ type: 'set_compare', enabled: true, photoIds: ['does-not-exist'] }));
    await fallback;
    expect(server.hub.getViewState().comparePhotoIds).toEqual([ids[0]]);

    ws.close();
  });

  it('handles compare_burst (max 4, clears compareClusterId, resets zoom)', async () => {
    const { server, ws, ids } = await setupHub(5);
    const loaded = server.hub.getLoadedSession()!;
    loaded.data.burstGroups = [
      { id: 'burst-1', subfolder: '', photoIds: ids, startMs: 1000, endMs: 2500 },
    ];

    ws.send(JSON.stringify({ type: 'set_zoom_state', scale: 3, x: 0.2, y: -0.1 }));
    await new Promise((r) => setTimeout(r, 30));

    const cmpBurst = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.compareMode === true);
    ws.send(JSON.stringify({ type: 'compare_burst', burstGroupId: 'burst-1' }));
    await cmpBurst;

    const view = server.hub.getViewState();
    expect(view.comparePhotoIds).toEqual(ids.slice(0, 4));
    expect(view.compareClusterId).toBeNull();
    expect(view.zoomEnabled).toBe(false);

    ws.close();
  });

  it('supports keep_cluster_winner with scope=visible (only visible compare tiles affected)', async () => {
    const { server, ws, ids } = await setupHub(5);
    const cluster: PhotoCluster = {
      id: 'c-vis',
      source: 'dinov2',
      subfolder: '',
      photoIds: ids,
      representativePhotoId: ids[0],
    };
    server.hub.broadcastClustersUpdated([cluster], {
      addonState: 'ready',
      phase: 'ready',
      completed: 5,
      total: 5,
      sensitivity: 'strict',
    });
    await waitForMessage(ws, (m) => m.type === 'clusters_updated');

    // Only compare first 3 photos
    const cmp = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.compareMode === true);
    ws.send(JSON.stringify({ type: 'set_compare', enabled: true, photoIds: ids.slice(0, 3) }));
    await cmp;

    const batch = waitForMessage(ws, (m) => m.type === 'photos_updated');
    ws.send(
      JSON.stringify({
        type: 'keep_cluster_winner',
        clusterId: 'c-vis',
        winnerPhotoId: ids[1],
        scope: 'visible',
      })
    );
    const batchMsg = await batch;
    if (batchMsg.type === 'photos_updated') {
      expect(batchMsg.counts.keep).toBe(1);
      expect(batchMsg.counts.reject).toBe(2);
      expect(batchMsg.counts.unreviewed).toBe(2);
    }

    // Single undo restores all 3 and keeps unreviewed at 5
    const undo = waitForMessage(ws, (m) => m.type === 'photos_updated' && m.counts.unreviewed === 5);
    ws.send(JSON.stringify({ type: 'undo' }));
    await undo;

    ws.close();
  });

  it('normalizes targetCount and wraps rotation + undo', async () => {
    const { server, ws, ids } = await setupHub(2);

    const t1 = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.targetCount === 12);
    ws.send(JSON.stringify({ type: 'set_target_count', targetCount: 11.6 }));
    await t1;

    const t2 = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.targetCount === null);
    ws.send(JSON.stringify({ type: 'set_target_count', targetCount: 0 }));
    await t2;

    const t3 = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.targetCount === 5);
    ws.send(JSON.stringify({ type: 'set_target_count', targetCount: 5 }));
    await t3;

    const t4 = waitForMessage(ws, (m) => m.type === 'view_update' && m.view.targetCount === null);
    ws.send(JSON.stringify({ type: 'set_target_count', targetCount: -3 }));
    await t4;

    // Rotation wraparound: 0 -> 270 -> 180 -> 90 -> 0
    for (const expected of [270, 180, 90, 0]) {
      const r = waitForMessage(
        ws,
        (m) => m.type === 'photo_updated' && m.photoId === ids[0] && m.rotation === expected
      );
      ws.send(JSON.stringify({ type: 'rotate', photoId: ids[0], delta: -90 }));
      await r;
    }

    // Undo restores last rotation back to 90
    const undo = waitForMessage(
      ws,
      (m) => m.type === 'photo_updated' && m.photoId === ids[0] && m.rotation === 90
    );
    ws.send(JSON.stringify({ type: 'undo' }));
    await undo;
    expect(server.hub.getLoadedSession()!.data.photos[0].rotation).toBe(90);

    ws.close();
  });
});
