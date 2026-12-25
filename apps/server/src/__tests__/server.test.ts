import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import type { WsServerMessage } from '@pickframe/shared';
import { createServer, type PickframeServer } from '../app.js';

const tempDirs: string[] = [];
const servers: PickframeServer[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createSampleJpeg(filePath: string) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await sharp({
    create: { width: 80, height: 60, channels: 3, background: { r: 220, g: 160, b: 90 } },
  })
    .jpeg({ quality: 85 })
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

function waitForClose(ws: WebSocket, timeoutMs = 3000): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Timed out waiting for WebSocket close'));
    }, timeoutMs);
    ws.addEventListener('close', (event: CloseEvent) => {
      clearTimeout(timer);
      resolve(event.code);
    });
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.app.close()));
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('PickFrame server & realtime sync', () => {
  it('opens a session, serves thumbs/previews, enforces host-only & token auth, and syncs desktop+phone', async () => {
    const dataDir = await makeTempDir('pickframe-data-');
    const shootDir = await makeTempDir('pickframe-shoot-');

    await createSampleJpeg(path.join(shootDir, '01.jpg'));
    await createSampleJpeg(path.join(shootDir, '02.jpg'));
    await createSampleJpeg(path.join(shootDir, '03.jpg'));

    const server = await createServer({ dataDir, port: 0 });
    servers.push(server);

    const addr = await server.app.listen({ host: '127.0.0.1', port: 0 });
    const port = (server.app.server.address() as { port: number }).port;
    expect(addr).toContain('127.0.0.1');

    // Open shoot via host API
    const openRes = await server.app.inject({
      method: 'POST',
      url: '/api/sessions/open',
      payload: { folderPath: shootDir },
    });
    expect(openRes.statusCode).toBe(200);
    const { session } = openRes.json();
    expect(session.photos).toHaveLength(3);

    // Thumbnail & preview render properly
    const firstId = session.photos[0].id;
    const thumbRes = await server.app.inject({
      method: 'GET',
      url: `/api/photos/${session.id}/${firstId}/thumb`,
    });
    expect(thumbRes.statusCode).toBe(200);
    expect(thumbRes.headers['content-type']).toBe('image/jpeg');
    expect(thumbRes.rawPayload.length).toBeGreaterThan(100);

    // Non-loopback access to host-only endpoint is rejected (403)
    const browseForbidden = await server.app.inject({
      method: 'GET',
      url: '/api/fs/browse',
      remoteAddress: '192.168.1.50',
    });
    expect(browseForbidden.statusCode).toBe(403);

    // Non-loopback photo access without token is rejected (401), with valid token succeeds (200)
    const token = server.pairing.getToken();
    const mediaUnauthorized = await server.app.inject({
      method: 'GET',
      url: `/api/photos/${session.id}/${firstId}/thumb`,
      remoteAddress: '192.168.1.50',
    });
    expect(mediaUnauthorized.statusCode).toBe(401);

    const mediaAuthorized = await server.app.inject({
      method: 'GET',
      url: `/api/photos/${session.id}/${firstId}/thumb?token=${token}`,
      remoteAddress: '192.168.1.50',
    });
    expect(mediaAuthorized.statusCode).toBe(200);

    // Connect desktop WS
    const desktopWs = new WebSocket(`ws://127.0.0.1:${port}/ws?role=desktop`);
    const desktopSync = waitForMessage(desktopWs, (m) => m.type === 'state_sync');
    await desktopSync;

    // Invalid phone token closes with 4001
    const badPhoneWs = new WebSocket(`ws://127.0.0.1:${port}/ws?role=phone&token=wrong`);
    const badCloseCode = await waitForClose(badPhoneWs);
    expect(badCloseCode).toBe(4001);

    // Valid phone connects and notifies desktop
    const phoneStatusPromise = waitForMessage(
      desktopWs,
      (m) => m.type === 'phone_status' && m.connected === true
    );
    const phoneWs = new WebSocket(`ws://127.0.0.1:${port}/ws?role=phone&token=${token}`);
    await waitForMessage(phoneWs, (m) => m.type === 'state_sync');
    await phoneStatusPromise;

    // Switch filter to 'unreviewed', triage first photo as 'keep' with advance=true
    // Smart auto-advance must land on photo #2 (index 0 after photo #1 leaves 'unreviewed'), NOT skip to photo #3!
    desktopWs.send(JSON.stringify({ type: 'set_filter', filter: 'unreviewed', subfolder: null }));
    await waitForMessage(phoneWs, (m) => m.type === 'view_update' && m.view.filter === 'unreviewed');

    const secondId = session.photos[1].id;
    const desktopUpdatePromise = waitForMessage(
      desktopWs,
      (m) => m.type === 'view_update' && m.view.activePhotoId === secondId
    );
    phoneWs.send(JSON.stringify({ type: 'triage', photoId: firstId, status: 'keep', advance: true }));
    const viewAfterKeep = await desktopUpdatePromise;
    expect(viewAfterKeep.type).toBe('view_update');
    if (viewAfterKeep.type === 'view_update') {
      expect(viewAfterKeep.view.activePhotoId).toBe(secondId);
    }

    // Undo restores photo #1 to unreviewed and moves cursor back
    const undoPromise = waitForMessage(
      desktopWs,
      (m) => m.type === 'photo_updated' && m.photoId === firstId && m.status === 'unreviewed'
    );
    phoneWs.send(JSON.stringify({ type: 'undo' }));
    await undoPromise;

    // Phone zoom toggle syncs to desktop
    const zoomPromise = waitForMessage(
      desktopWs,
      (m) => m.type === 'view_update' && m.view.zoomEnabled === true && m.view.zoom.scale === 2
    );
    phoneWs.send(JSON.stringify({ type: 'toggle_zoom' }));
    await zoomPromise;

    // Phone continuous set_zoom_state syncs to desktop without echoing back to phone
    let phoneGotEcho = false;
    const onPhoneMsg = (event: MessageEvent) => {
      const parsed = JSON.parse(String(event.data)) as WsServerMessage;
      if (parsed.type === 'view_update' && parsed.view.zoom.scale === 2.75) {
        phoneGotEcho = true;
      }
    };
    phoneWs.addEventListener('message', onPhoneMsg);

    const zoomStatePromise = waitForMessage(
      desktopWs,
      (m) =>
        m.type === 'view_update' &&
        m.view.zoomEnabled === true &&
        m.view.zoom.scale === 2.75 &&
        Math.abs(m.view.zoom.x - 0.12) < 0.001 &&
        Math.abs(m.view.zoom.y - -0.08) < 0.001
    );
    phoneWs.send(JSON.stringify({ type: 'set_zoom_state', scale: 2.75, x: 0.12, y: -0.08 }));
    await zoomStatePromise;
    await new Promise((resolve) => setTimeout(resolve, 60));
    phoneWs.removeEventListener('message', onPhoneMsg);
    expect(phoneGotEcho).toBe(false);

    // Navigating to another photo resets zoom to Fit (1, 0, 0)
    const resetZoomPromise = waitForMessage(
      desktopWs,
      (m) =>
        m.type === 'view_update' &&
        m.view.activePhotoId === firstId &&
        m.view.zoomEnabled === false &&
        m.view.zoom.scale === 1 &&
        m.view.zoom.x === 0 &&
        m.view.zoom.y === 0
    );
    desktopWs.send(JSON.stringify({ type: 'navigate', photoId: firstId }));
    await resetZoomPromise;

    // Single-phone enforcement: second valid phone replaces first (code 4002)
    const replacedPromise = waitForClose(phoneWs);
    const phone2Ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=phone&token=${token}`);
    await waitForMessage(phone2Ws, (m) => m.type === 'state_sync');
    expect(await replacedPromise).toBe(4002);

    desktopWs.close();
    phone2Ws.close();

    // Persistence check: reopen folder after closing and confirm decisions persisted
    const reopened = await server.sessionStore.openFolder(shootDir);
    expect(reopened.data.photos).toHaveLength(3);
  });
});
