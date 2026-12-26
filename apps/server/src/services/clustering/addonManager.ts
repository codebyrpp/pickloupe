import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { ClusteringAddonInfo, ClusteringAddonState } from '@pickloupe/shared';

const execFileAsync = promisify(execFile);

export const CLUSTERING_ADDON_VERSION = '1.0.0';
export const DEFAULT_MODEL_ID = 'dinov2-reg-small-q8';
export const DEFAULT_MODEL_FILENAME = 'dinov2-reg-small-q8.onnx';
export const DEFAULT_MODEL_SHA256 =
  'd7d5064eb17fd64cc6d1823198939180dd0ee7d274f78a12b9d6463037afacf9';
export const DEFAULT_MODEL_SIZE_BYTES = 24436194;
export const SUPPORTED_PLATFORM_KEYS = new Set(['win32-x64', 'darwin-arm64', 'linux-x64']);

const ESTIMATED_DOWNLOAD_BYTES: Record<string, number> = {
  'win32-x64': 53 * 1024 * 1024,
  'darwin-arm64': 66 * 1024 * 1024,
  'linux-x64': 68 * 1024 * 1024,
};

const DEFAULT_ADDON_BASE_URL =
  'https://github.com/codebyrpp/pickloupe/releases/latest/download';

export interface AddonManifest {
  version: string;
  platform: string;
  modelId: string;
  modelFile: string;
  ortVersion?: string;
  files: Record<string, string>;
}

export type AddonValidationResult =
  | {
      valid: true;
      dir: string;
      modelPath: string;
      modelId: string;
      version: string;
      ortModulePath: string;
    }
  | {
      valid: false;
      dir: string;
      reason: string;
    };

export function getPlatformKey(): string {
  return `${process.platform}-${process.arch}`;
}

export async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function resolveSafeInside(rootDir: string, relPath: string): string | null {
  if (!relPath || path.isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath)) {
    return null;
  }
  const normalized = path.normalize(relPath.split('/').join(path.sep));
  const resolved = path.resolve(rootDir, normalized);
  const rootResolved = path.resolve(rootDir);
  const rootWithSep = rootResolved.endsWith(path.sep) ? rootResolved : rootResolved + path.sep;
  const cmpResolved = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const cmpRoot = process.platform === 'win32' ? rootWithSep.toLowerCase() : rootWithSep;
  if (!cmpResolved.startsWith(cmpRoot)) {
    return null;
  }
  return resolved;
}

function isSafeArchiveEntry(entry: string): boolean {
  const trimmed = entry.replace(/\\/g, '/').trim();
  if (!trimmed || trimmed === '.') return true;
  if (trimmed.startsWith('/')) return false;
  if (/^[a-zA-Z]:/.test(trimmed)) return false;
  const parts = trimmed.split('/');
  if (parts.some((p) => p === '..')) return false;
  return true;
}

async function assertNoSymlinks(dir: string): Promise<void> {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const stat = await fsp.lstat(fullPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Archive contains forbidden symlink: ${entry.name}`);
    }
    if (stat.isDirectory()) {
      await assertNoSymlinks(fullPath);
    }
  }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

function parseSha256Text(text: string): string | null {
  const match = text.trim().match(/^([a-fA-F0-9]{64})/);
  return match ? match[1].toLowerCase() : null;
}

function fetchStream(
  urlStr: string,
  destPath: string,
  onProgress?: (progress: number, downloadedBytes: number, totalBytes?: number) => void,
  redirectsLeft = 5
): Promise<void> {
  const url = new URL(urlStr);

  if (url.protocol === 'file:') {
    const srcPath = fileURLToPath(url);
    return new Promise((resolve, reject) => {
      fs.stat(srcPath, (statErr, stat) => {
        if (statErr) {
          reject(statErr);
          return;
        }
        const totalBytes = stat.size;
        let downloaded = 0;
        const readStream = fs.createReadStream(srcPath);
        const writeStream = fs.createWriteStream(destPath);
        readStream.on('data', (chunk) => {
          downloaded += chunk.length;
          if (onProgress && totalBytes > 0) {
            onProgress(Math.min(1, downloaded / totalBytes), downloaded, totalBytes);
          }
        });
        readStream.on('error', reject);
        writeStream.on('error', reject);
        writeStream.on('finish', () => resolve());
        readStream.pipe(writeStream);
      });
    });
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return Promise.reject(new Error(`Unsupported download protocol: ${url.protocol}`));
  }

  const client = url.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    const req = client.get(url, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) {
          reject(new Error('Too many redirects while downloading add-on'));
          return;
        }
        const nextUrl = new URL(res.headers.location, url).toString();
        fetchStream(nextUrl, destPath, onProgress, redirectsLeft - 1).then(resolve, reject);
        return;
      }

      if (status < 200 || status >= 300) {
        res.resume();
        reject(new Error(`Download failed with HTTP ${status} for ${urlStr}`));
        return;
      }

      const contentLenHeader = res.headers['content-length'];
      const totalBytes =
        typeof contentLenHeader === 'string' && Number(contentLenHeader) > 0
          ? Number(contentLenHeader)
          : undefined;
      let downloaded = 0;

      const writeStream = fs.createWriteStream(destPath);
      res.on('data', (chunk: Buffer) => {
        downloaded += chunk.length;
        if (onProgress && totalBytes) {
          onProgress(Math.min(1, downloaded / totalBytes), downloaded, totalBytes);
        }
      });
      res.on('error', reject);
      writeStream.on('error', reject);
      writeStream.on('finish', () => resolve());
      res.pipe(writeStream);
    });
    req.on('error', reject);
  });
}

async function fetchText(urlStr: string): Promise<string> {
  const url = new URL(urlStr);
  if (url.protocol === 'file:') {
    return fsp.readFile(fileURLToPath(url), 'utf8');
  }
  const res = await fetch(urlStr, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${urlStr} (HTTP ${res.status})`);
  }
  return res.text();
}

export class AddonManager {
  private readonly addonsDir: string;
  private installPromise: Promise<ClusteringAddonInfo> | null = null;
  private stateOverride: ClusteringAddonState | null = null;
  private lastError: string | undefined;

  constructor(addonsDir: string) {
    this.addonsDir = addonsDir;
  }

  getManagedAddonDir(): string {
    return path.join(this.addonsDir, 'clustering');
  }

  hasEnvOverride(): boolean {
    return Boolean(process.env.PICKLOUPE_CLUSTERING_ADDON_DIR?.trim());
  }

  resolveAddonDir(): string {
    const override = process.env.PICKLOUPE_CLUSTERING_ADDON_DIR?.trim();
    if (override) {
      return path.resolve(override);
    }
    return this.getManagedAddonDir();
  }

  async validateInstalledAddon(targetDir?: string): Promise<AddonValidationResult> {
    const dir = targetDir ?? this.resolveAddonDir();
    const manifestFile = path.join(dir, 'manifest.json');

    let manifest: AddonManifest;
    try {
      const raw = await fsp.readFile(manifestFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AddonManifest>;
      if (
        !parsed ||
        typeof parsed.version !== 'string' ||
        typeof parsed.platform !== 'string' ||
        typeof parsed.modelId !== 'string' ||
        typeof parsed.modelFile !== 'string' ||
        !parsed.files ||
        typeof parsed.files !== 'object'
      ) {
        return { valid: false, dir, reason: 'Invalid add-on manifest.json' };
      }
      manifest = parsed as AddonManifest;
    } catch {
      return { valid: false, dir, reason: 'Add-on manifest.json missing or unreadable' };
    }

    const modelPath = resolveSafeInside(dir, manifest.modelFile);
    if (!modelPath) {
      return { valid: false, dir, reason: 'Add-on modelFile escapes install directory' };
    }
    if (!(await pathExists(modelPath))) {
      return { valid: false, dir, reason: `Add-on model file missing: ${manifest.modelFile}` };
    }

    const expectedModelHash = manifest.files[manifest.modelFile]?.toLowerCase();
    if (!expectedModelHash) {
      return { valid: false, dir, reason: 'Add-on manifest missing checksum for model file' };
    }
    if (
      manifest.modelId === DEFAULT_MODEL_ID &&
      expectedModelHash !== DEFAULT_MODEL_SHA256.toLowerCase()
    ) {
      return { valid: false, dir, reason: 'Add-on model checksum does not match pinned release hash' };
    }

    const actualModelHash = await sha256File(modelPath);
    if (actualModelHash !== expectedModelHash) {
      return { valid: false, dir, reason: 'Add-on model file failed SHA-256 verification' };
    }

    const ortModulePath = path.join(dir, 'node_modules', 'onnxruntime-node');
    const ortPkgPath = path.join(ortModulePath, 'package.json');
    if (!(await pathExists(ortPkgPath))) {
      return { valid: false, dir, reason: 'onnxruntime-node module missing from add-on' };
    }

    for (const [relPath, expectedHex] of Object.entries(manifest.files)) {
      if (relPath === manifest.modelFile) continue;
      if (typeof expectedHex !== 'string' || !/^[a-fA-F0-9]{64}$/.test(expectedHex)) {
        return { valid: false, dir, reason: `Invalid checksum entry for ${relPath}` };
      }
      const filePath = resolveSafeInside(dir, relPath);
      if (!filePath || !(await pathExists(filePath))) {
        return { valid: false, dir, reason: `Add-on file missing: ${relPath}` };
      }
      const actualHex = await sha256File(filePath);
      if (actualHex !== expectedHex.toLowerCase()) {
        return { valid: false, dir, reason: `Add-on file failed SHA-256 check: ${relPath}` };
      }
    }

    return {
      valid: true,
      dir,
      modelPath,
      modelId: manifest.modelId,
      version: manifest.version,
      ortModulePath,
    };
  }

  async getInfo(): Promise<ClusteringAddonInfo> {
    const platformKey = getPlatformKey();
    const supported = SUPPORTED_PLATFORM_KEYS.has(platformKey);
    const installDir = this.resolveAddonDir();
    const estimatedDownloadBytes = ESTIMATED_DOWNLOAD_BYTES[platformKey] ?? 60 * 1024 * 1024;

    if (this.stateOverride === 'downloading') {
      return {
        state: 'downloading',
        platformKey,
        supported,
        estimatedDownloadBytes,
        installDir,
      };
    }

    const dirExists = await pathExists(installDir);
    if (!dirExists) {
      return {
        state: this.stateOverride === 'error' ? 'error' : 'not_installed',
        platformKey,
        supported,
        estimatedDownloadBytes,
        installDir,
        error: this.stateOverride === 'error' ? this.lastError : undefined,
      };
    }

    const validation = await this.validateInstalledAddon(installDir);
    if (validation.valid) {
      this.stateOverride = null;
      this.lastError = undefined;
      return {
        state: 'ready',
        platformKey,
        supported,
        installedVersion: validation.version,
        modelId: validation.modelId,
        estimatedDownloadBytes,
        installDir: validation.dir,
      };
    }

    return {
      state: 'error',
      platformKey,
      supported,
      estimatedDownloadBytes,
      installDir,
      error: this.lastError ?? validation.reason,
    };
  }

  async install(
    onProgress?: (progress: number, downloadedBytes?: number, totalBytes?: number) => void
  ): Promise<ClusteringAddonInfo> {
    if (this.installPromise) {
      return this.installPromise;
    }

    const run = async (): Promise<ClusteringAddonInfo> => {
      const platformKey = getPlatformKey();
      if (!SUPPORTED_PLATFORM_KEYS.has(platformKey)) {
        const message = `Smart Grouping add-on is not available for ${platformKey}.`;
        this.stateOverride = 'error';
        this.lastError = message;
        throw new Error(message);
      }

      const baseUrl = (process.env.PICKLOUPE_ADDON_BASE_URL?.trim() || DEFAULT_ADDON_BASE_URL).replace(
        /\/+$/,
        ''
      );
      const archiveName = `pickloupe-clustering-${platformKey}.tar.gz`;
      const archiveUrl = `${baseUrl}/${archiveName}`;
      const shaUrl = `${archiveUrl}.sha256`;

      this.stateOverride = 'downloading';
      this.lastError = undefined;

      await fsp.mkdir(this.addonsDir, { recursive: true });
      const stagingDir = path.join(
        this.addonsDir,
        `.staging-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
      );
      const archivePath = path.join(stagingDir, archiveName);
      const extractDir = path.join(stagingDir, 'extracted');

      try {
        await fsp.mkdir(extractDir, { recursive: true });
        onProgress?.(0, 0, ESTIMATED_DOWNLOAD_BYTES[platformKey]);

        const expectedShaText = await fetchText(shaUrl);
        const expectedArchiveSha = parseSha256Text(expectedShaText);
        if (!expectedArchiveSha) {
          throw new Error('Invalid SHA-256 checksum file for clustering add-on.');
        }

        await fetchStream(archiveUrl, archivePath, (p, downloaded, total) => {
          onProgress?.(Math.min(0.85, p * 0.85), downloaded, total);
        });

        const actualArchiveSha = await sha256File(archivePath);
        if (actualArchiveSha !== expectedArchiveSha) {
          throw new Error('Downloaded add-on archive failed SHA-256 verification.');
        }

        onProgress?.(0.88);
        await this.extractTarSafely(archivePath, extractDir);

        onProgress?.(0.95);
        const validation = await this.validateInstalledAddon(extractDir);
        if (!validation.valid) {
          throw new Error(`Add-on validation failed: ${validation.reason}`);
        }

        const targetDir = this.getManagedAddonDir();
        const backupDir = path.join(this.addonsDir, `.backup-${process.pid}-${Date.now()}`);
        const hadOld = await pathExists(targetDir);

        if (hadOld) {
          await fsp.rename(targetDir, backupDir);
        }
        try {
          await fsp.rename(extractDir, targetDir);
        } catch (renameErr) {
          if (hadOld && (await pathExists(backupDir))) {
            await fsp.rename(backupDir, targetDir).catch(() => {});
          }
          throw renameErr;
        }
        if (hadOld) {
          await fsp.rm(backupDir, { recursive: true, force: true }).catch(() => {});
        }

        this.stateOverride = null;
        this.lastError = undefined;
        onProgress?.(1);
        return await this.getInfo();
      } catch (err) {
        this.stateOverride = 'error';
        this.lastError = err instanceof Error ? err.message : String(err);
        throw err;
      } finally {
        await fsp.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
      }
    };

    this.installPromise = run().finally(() => {
      this.installPromise = null;
    });
    return this.installPromise;
  }

  private async extractTarSafely(archivePath: string, extractDir: string): Promise<void> {
    const { stdout } = await execFileAsync('tar', ['-tzf', archivePath], {
      maxBuffer: 10 * 1024 * 1024,
    });
    const entries = stdout.split(/\r?\n/).filter((line) => line.length > 0);
    for (const entry of entries) {
      if (!isSafeArchiveEntry(entry)) {
        throw new Error(`Unsafe archive path rejected: ${entry}`);
      }
    }

    await execFileAsync('tar', ['-xzf', archivePath, '-C', extractDir], {
      maxBuffer: 10 * 1024 * 1024,
    });
    await assertNoSymlinks(extractDir);
  }

  async uninstall(): Promise<void> {
    if (this.installPromise) {
      await this.installPromise.catch(() => {});
    }
    this.stateOverride = null;
    this.lastError = undefined;
    // Never delete an external directory provided via PICKLOUPE_CLUSTERING_ADDON_DIR
    if (this.hasEnvOverride()) {
      return;
    }
    await fsp.rm(this.getManagedAddonDir(), { recursive: true, force: true });
  }
}
