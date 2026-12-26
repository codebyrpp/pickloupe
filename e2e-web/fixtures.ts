import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test as base, type Page } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const ALLOWED_SIGNALING_TYPES = new Set([
  'auth_challenge',
  'auth_response',
  'offer',
  'answer',
  'ice',
  'bye',
  'ping',
]);

export interface WebTestEnv {
  baseUrl: string;
  port: number;
  tempRoot: string;
  photosDir: string;
}

function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

async function generateWebFixtures(photosDir: string): Promise<void> {
  const serverReq = createRequire(path.join(repoRoot, 'apps/server/package.json'));
  const sharp = serverReq('sharp') as typeof import('sharp');

  fs.mkdirSync(path.join(photosDir, 'set-a'), { recursive: true });
  fs.mkdirSync(path.join(photosDir, 'set-b'), { recursive: true });

  const svg1 = `
    <svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">
      <rect width="800" height="600" fill="#2c1654"/>
      <circle cx="400" cy="300" r="120" fill="#ffe082"/>
    </svg>`;
  const svg2 = `
    <svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">
      <rect width="800" height="600" fill="#2c1654"/>
      <circle cx="420" cy="300" r="120" fill="#ffd54f"/>
    </svg>`;
  const svg3 = `
    <svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">
      <rect width="800" height="600" fill="#2d6a4f"/>
      <polygon points="150,450 220,160 290,450" fill="#1b4332"/>
    </svg>`;

  // EXIF DateTimeOriginal within 1s -> forms an EXIF burst group; Orientation=6 on burst-1 checks upright decode
  await sharp(Buffer.from(svg1))
    .resize(800, 600)
    .withMetadata({ orientation: 6 })
    .withExifMerge({
      IFD0: { Make: 'PickCam', Model: 'Model X' },
      IFD2: { DateTimeOriginal: '2026:10:01 10:00:00', ISO: '200' },
    })
    .jpeg({ quality: 88 })
    .toFile(path.join(photosDir, 'set-a', 'burst-1.jpg'));

  await sharp(Buffer.from(svg2))
    .resize(800, 600)
    .withExif({
      IFD0: { Make: 'PickCam', Model: 'Model X' },
      IFD2: { DateTimeOriginal: '2026:10:01 10:00:01', ISO: '200' },
    })
    .jpeg({ quality: 88 })
    .toFile(path.join(photosDir, 'set-a', 'burst-2.jpg'));

  fs.writeFileSync(path.join(photosDir, 'set-a', 'burst-1.CR3'), 'fake-companion-raw-data');

  await sharp(Buffer.from(svg3))
    .resize(800, 600)
    .withExif({
      IFD2: { DateTimeOriginal: '2026:10:01 11:00:00' },
    })
    .jpeg({ quality: 88 })
    .toFile(path.join(photosDir, 'set-b', 'forest-1.jpg'));

  // Intentionally invalid HEIC payload — verifies Web PWA shows unsupported placeholder cleanly
  fs.writeFileSync(path.join(photosDir, 'set-b', 'sample.heic'), 'not-a-decodable-heic-file');
}

interface LocalRoom {
  hostToken: string;
  expiresAt: number;
  host: { readyState: number; send(data: string): void; close(code?: number, reason?: string): void } | null;
  phone: { readyState: number; send(data: string): void; close(code?: number, reason?: string): void } | null;
}

export async function openFolderViaWebkitInput(page: Page, photosDir: string): Promise<void> {
  const input = page.locator('input[type="file"][webkitdirectory]');
  await input.setInputFiles(photosDir);
  await expect(page.getByRole('button', { name: /All\s*4/i })).toBeVisible();
}

export const test = base.extend<{ _cleanBrowser: void }, { webEnv: WebTestEnv }>({
  webEnv: [
    async ({}, use) => {
      const distPwaDir = path.join(repoRoot, 'apps/web/dist-pwa');
      if (!fs.existsSync(path.join(distPwaDir, 'index.html'))) {
        throw new Error(`Missing built PWA at ${distPwaDir}. Run "pnpm build:web-pwa" first.`);
      }

      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pickloupe-web-e2e-'));
      const photosDir = path.join(tempRoot, 'shoot');
      await generateWebFixtures(photosDir);

      const serverReq = createRequire(path.join(repoRoot, 'apps/server/package.json'));
      const fastifyWsReq = createRequire(serverReq.resolve('@fastify/websocket'));
      const { WebSocketServer } = fastifyWsReq('ws') as {
        WebSocketServer: new (opts: { noServer: boolean }) => {
          handleUpgrade(
            req: http.IncomingMessage,
            socket: unknown,
            head: Buffer,
            cb: (ws: LocalRoom['host']) => void
          ): void;
          close(): void;
        };
      };

      const rooms = new Map<string, LocalRoom>();

      const server = http.createServer((req, res) => {
        const url = new URL(req.url || '/', 'http://127.0.0.1');

        if (req.method === 'GET' && url.pathname === '/api/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }

        if (req.method === 'POST' && url.pathname === '/api/rooms') {
          const roomId = crypto.randomBytes(16).toString('hex');
          const hostToken = crypto.randomBytes(24).toString('base64url');
          const expiresAt = Date.now() + 10 * 60 * 1000;
          rooms.set(roomId, { hostToken, expiresAt, host: null, phone: null });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              roomId,
              hostToken,
              expiresAt: new Date(expiresAt).toISOString(),
            })
          );
          return;
        }

        // Static PWA files with SPA fallback
        let relPath = decodeURIComponent(url.pathname);
        if (relPath === '/' || relPath === '/remote') relPath = '/index.html';
        let filePath = path.join(distPwaDir, relPath.replace(/^\/+/, ''));
        if (!filePath.startsWith(distPwaDir)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(distPwaDir, 'index.html');
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Service-Worker-Allowed': '/',
        });
        fs.createReadStream(filePath).pipe(res);
      });

      const wss = new WebSocketServer({ noServer: true });

      server.on('upgrade', (req, socket, head) => {
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        const match = /^\/ws\/rooms\/([0-9a-f]{32})$/.exec(url.pathname);
        if (!match) {
          socket.destroy();
          return;
        }
        const room = rooms.get(match[1]);
        if (!room || Date.now() >= room.expiresAt) {
          socket.destroy();
          return;
        }
        const role = url.searchParams.get('role');
        if (role !== 'host' && role !== 'phone') {
          socket.destroy();
          return;
        }
        if (role === 'host') {
          const candidate = url.searchParams.get('hostToken') ?? '';
          if (!constantTimeEqual(candidate, room.hostToken)) {
            socket.destroy();
            return;
          }
        }

        wss.handleUpgrade(req, socket, head, (ws) => {
          if (!ws) return;
          const rawWs = ws as unknown as {
            readyState: number;
            send(data: string): void;
            close(code?: number, reason?: string): void;
            on(ev: string, cb: (...args: unknown[]) => void): void;
          };

          const existing = room[role];
          if (existing && existing !== rawWs) {
            try {
              existing.close(4002, 'Replaced');
            } catch {
              // ignore
            }
          }
          room[role] = rawWs;

          const peerRole = role === 'host' ? 'phone' : 'host';
          const peer = room[peerRole];
          if (peer && peer.readyState === 1) {
            peer.send(JSON.stringify({ type: 'peer_joined', role }));
            rawWs.send(JSON.stringify({ type: 'peer_joined', role: peerRole }));
          }

          rawWs.on('message', (raw) => {
            const text = String(raw);
            if (Buffer.byteLength(text, 'utf8') > 16 * 1024) {
              rawWs.send(JSON.stringify({ type: 'error', message: 'Frame exceeds 16 KB' }));
              return;
            }
            let parsed: { type?: string };
            try {
              parsed = JSON.parse(text) as { type?: string };
            } catch {
              return;
            }
            if (!parsed.type || !ALLOWED_SIGNALING_TYPES.has(parsed.type)) {
              rawWs.send(JSON.stringify({ type: 'error', message: 'Disallowed type' }));
              return;
            }
            if (parsed.type === 'ping') {
              rawWs.send(JSON.stringify({ type: 'pong' }));
              return;
            }
            const target = room[peerRole];
            if (target && target.readyState === 1) {
              target.send(text);
            }
          });

          rawWs.on('close', () => {
            if (room[role] === rawWs) room[role] = null;
          });
        });
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as { port: number }).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        await use({ baseUrl, port, tempRoot, photosDir });
      } finally {
        wss.close();
        server.close();
        fs.rmSync(tempRoot, { recursive: true, force: true });
      }
    },
    { scope: 'worker' },
  ],

  _cleanBrowser: [
    async ({ page, webEnv }, use) => {
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const onConsole = (msg: { type(): string; text(): string }) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      };
      const onPageError = (err: Error) => {
        pageErrors.push(err.message || String(err));
      };

      page.on('console', onConsole);
      page.on('pageerror', onPageError);

      await page.goto(webEnv.baseUrl, { waitUntil: 'networkidle' });
      await use();

      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      expect(consoleErrors, `Browser console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
      expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
