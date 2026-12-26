import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test as base, type Page } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

export interface TestEnv {
  baseUrl: string;
  port: number;
  tempRoot: string;
  dataDir: string;
  photosDir: string;
  exportDir: string;
  hasAddon: boolean;
  addonLinkPath: string | null;
}

function resolveDefaultAddonDir(): string {
  if (process.env.PICKLOUPE_E2E_ADDON_DIR) {
    return path.resolve(process.env.PICKLOUPE_E2E_ADDON_DIR);
  }
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'pickloupe', 'addons', 'clustering');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'pickloupe', 'addons', 'clustering');
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(xdg, 'pickloupe', 'addons', 'clustering');
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Failed to allocate ephemeral port')));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function generateTestPhotos(photosDir: string): Promise<void> {
  const serverRequire = createRequire(path.join(repoRoot, 'apps/server/package.json'));
  const sharp = serverRequire('sharp') as typeof import('sharp');

  const makeSvgJpeg = async (outPath: string, svg: string) => {
    await sharp(Buffer.from(svg)).resize(800, 600).jpeg({ quality: 90 }).toFile(outPath);
  };

  // Near-identical warm sunset pair (forms cluster 1 under DINOv2)
  const sunsetBase = (dx: number, sunColor: string) => `
    <svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#2c1654"/>
          <stop offset="45%" stop-color="#d94e4e"/>
          <stop offset="100%" stop-color="#f7b267"/>
        </linearGradient>
      </defs>
      <rect width="800" height="600" fill="url(#sky)"/>
      <circle cx="${400 + dx}" cy="340" r="110" fill="${sunColor}"/>
      <rect y="420" width="800" height="180" fill="#1a0d2e"/>
      <polygon points="0,420 180,310 340,420 520,290 700,420 800,360 800,420" fill="#120920"/>
    </svg>`;
  await makeSvgJpeg(path.join(photosDir, 'set-a', 'sunset-1.jpg'), sunsetBase(0, '#ffe082'));
  await makeSvgJpeg(path.join(photosDir, 'set-a', 'sunset-2.jpg'), sunsetBase(8, '#ffd54f'));

  // Near-identical cool ocean pair (forms cluster 2 under DINOv2)
  const oceanBase = (dx: number, waveColor: string) => `
    <svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">
      <rect width="800" height="300" fill="#a8dadc"/>
      <rect y="300" width="800" height="300" fill="#1d3557"/>
      <circle cx="${160 + dx}" cy="110" r="55" fill="#f1faee"/>
      <path d="M0,340 Q200,${290 + dx} 400,340 T800,340 L800,420 L0,420 Z" fill="${waveColor}"/>
      <path d="M0,430 Q200,390 400,430 T800,430 L800,520 L0,520 Z" fill="#457b9d"/>
    </svg>`;
  await makeSvgJpeg(path.join(photosDir, 'set-a', 'ocean-1.jpg'), oceanBase(0, '#2a9d8f'));
  await makeSvgJpeg(path.join(photosDir, 'set-a', 'ocean-2.jpg'), oceanBase(6, '#2f9e92'));

  // Distinct forest scene in set-b
  const forest = `
    <svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">
      <rect width="800" height="600" fill="#d8f3dc"/>
      <rect y="450" width="800" height="150" fill="#2d6a4f"/>
      <polygon points="150,450 220,160 290,450" fill="#1b4332"/>
      <polygon points="360,450 450,120 540,450" fill="#40916c"/>
      <polygon points="580,450 660,190 740,450" fill="#1b4332"/>
    </svg>`;
  await makeSvgJpeg(path.join(photosDir, 'set-b', 'forest-1.jpg'), forest);

  // Distinct city grid scene in set-b
  const city = `
    <svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">
      <rect width="800" height="600" fill="#0d1b2a"/>
      <rect x="60" y="200" width="120" height="400" fill="#415a77"/>
      <rect x="210" y="100" width="140" height="500" fill="#778da9"/>
      <rect x="380" y="260" width="110" height="340" fill="#1b263b"/>
      <rect x="520" y="140" width="130" height="460" fill="#415a77"/>
      <rect x="670" y="300" width="100" height="300" fill="#e0e1dd"/>
      <rect x="90" y="240" width="20" height="20" fill="#ffd166"/>
      <rect x="130" y="280" width="20" height="20" fill="#ffd166"/>
      <rect x="240" y="140" width="22" height="22" fill="#ffd166"/>
      <rect x="290" y="200" width="22" height="22" fill="#ffd166"/>
    </svg>`;
  await makeSvgJpeg(path.join(photosDir, 'set-b', 'city-1.jpg'), city);
}

async function waitForServer(baseUrl: string, child: ChildProcess, getStderr: () => string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`PickLoupe server exited early (code=${child.exitCode}): ${getStderr()}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        const body = (await res.json()) as { ok?: boolean };
        if (body.ok) return;
      }
    } catch {
      // retry until ready
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for PickLoupe server at ${baseUrl}. stderr: ${getStderr()}`);
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.killed) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 5_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

function clearDirectory(dirPath: string): void {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath)) {
    fs.rmSync(path.join(dirPath, entry), { recursive: true, force: true });
  }
}

export async function openTestShoot(page: Page, testEnv: TestEnv): Promise<void> {
  await page.getByPlaceholder('Or paste a folder path...').fill(testEnv.photosDir);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('button', { name: /All\s*6/i })).toBeVisible();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll('main img')) as HTMLImageElement[];
        return imgs.length > 0 && imgs.some((img) => img.complete && img.naturalWidth > 0);
      })
    )
    .toBe(true);
}

export const test = base.extend<{ _resetState: void }, { testEnv: TestEnv }>({
  testEnv: [
    async ({}, use) => {
      const serverEntry = path.join(repoRoot, 'apps/server/dist/index.js');
      if (!fs.existsSync(serverEntry)) {
        throw new Error(`Missing built server at ${serverEntry}. Run "pnpm build" first.`);
      }

      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pickloupe-e2e-'));
      const dataDir = path.join(tempRoot, 'data');
      const addonsDir = path.join(dataDir, 'addons');
      const photosDir = path.join(tempRoot, 'photos');
      const exportDir = path.join(tempRoot, 'export');

      fs.mkdirSync(addonsDir, { recursive: true });
      fs.mkdirSync(path.join(photosDir, 'set-a'), { recursive: true });
      fs.mkdirSync(path.join(photosDir, 'set-b'), { recursive: true });
      fs.mkdirSync(exportDir, { recursive: true });

      await generateTestPhotos(photosDir);

      // Link locally installed clustering add-on (read-only junction/symlink) when available
      let hasAddon = false;
      let addonLinkPath: string | null = null;
      const sourceAddonDir = resolveDefaultAddonDir();
      if (fs.existsSync(path.join(sourceAddonDir, 'manifest.json'))) {
        const linkPath = path.join(addonsDir, 'clustering');
        fs.symlinkSync(sourceAddonDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
        hasAddon = true;
        addonLinkPath = linkPath;
      }

      const port = await getFreePort();
      const baseUrl = `http://127.0.0.1:${port}`;
      let stderr = '';
      const child = spawn(process.execPath, [serverEntry], {
        cwd: repoRoot,
        env: {
          ...process.env,
          PICKLOUPE_HOST: '127.0.0.1',
          PICKLOUPE_PORT: String(port),
          PICKLOUPE_DATA_DIR: dataDir,
          PICKLOUPE_OPEN: '0',
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-4096);
      });

      try {
        await waitForServer(baseUrl, child, () => stderr);
        await use({
          baseUrl,
          port,
          tempRoot,
          dataDir,
          photosDir,
          exportDir,
          hasAddon,
          addonLinkPath,
        });
      } finally {
        await stopServer(child);
        // Always unlink junction/symlink BEFORE removing tempRoot so the real add-on directory is never touched.
        if (addonLinkPath && fs.existsSync(addonLinkPath)) {
          fs.unlinkSync(addonLinkPath);
        }
        fs.rmSync(tempRoot, { recursive: true, force: true });
      }
    },
    { scope: 'worker' },
  ],

  _resetState: [
    async ({ page, testEnv }, use) => {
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

      await fetch(`${testEnv.baseUrl}/api/sessions/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const sessionsRes = (await (await fetch(`${testEnv.baseUrl}/api/sessions`)).json()) as {
        sessions: Array<{ id: string }>;
      };
      for (const s of sessionsRes.sessions) {
        await fetch(`${testEnv.baseUrl}/api/sessions/${s.id}`, { method: 'DELETE' });
      }
      await fetch(`${testEnv.baseUrl}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clustering: { runMode: 'auto', defaultSensitivity: 'strict' },
        }),
      });
      clearDirectory(testEnv.exportDir);

      await page.goto(testEnv.baseUrl, { waitUntil: 'networkidle' });
      await page.evaluate(() => localStorage.clear());
      await page.reload({ waitUntil: 'networkidle' });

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
