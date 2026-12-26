import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { AddonManager, getPlatformKey, sha256File } from '../services/clustering/addonManager.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createFakeAddonTree(dir: string) {
  await fs.mkdir(path.join(dir, 'models'), { recursive: true });
  await fs.mkdir(path.join(dir, 'node_modules', 'onnxruntime-node'), { recursive: true });

  const modelFile = path.join(dir, 'models', 'test-model.onnx');
  const ortPkg = path.join(dir, 'node_modules', 'onnxruntime-node', 'package.json');

  await fs.writeFile(modelFile, 'fake-onnx-model-bytes');
  await fs.writeFile(ortPkg, JSON.stringify({ name: 'onnxruntime-node', version: '1.31.1' }));

  const manifest = {
    version: '1.0.0',
    platform: getPlatformKey(),
    modelId: 'test-model-id',
    modelFile: 'models/test-model.onnx',
    files: {
      'models/test-model.onnx': await sha256File(modelFile),
      'node_modules/onnxruntime-node/package.json': await sha256File(ortPkg),
    },
  };
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

afterEach(async () => {
  delete process.env.PICKLOUPE_ADDON_BASE_URL;
  delete process.env.PICKLOUPE_CLUSTERING_ADDON_DIR;
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('AddonManager', () => {
  it('installs from file:// URL with SHA-256 verification, reports ready, and uninstalls cleanly', async () => {
    const addonsDir = await makeTempDir('pickloupe-addons-');
    const srcTree = await makeTempDir('pickloupe-addon-src-');
    const serveDir = await makeTempDir('pickloupe-addon-serve-');

    await createFakeAddonTree(srcTree);

    const archiveName = `pickloupe-clustering-${getPlatformKey()}.tar.gz`;
    const archivePath = path.join(serveDir, archiveName);
    execFileSync('tar', ['-czf', archivePath, '-C', srcTree, '.']);
    const archiveSha = await sha256File(archivePath);
    await fs.writeFile(`${archivePath}.sha256`, `${archiveSha}  ${archiveName}\n`, 'utf8');

    process.env.PICKLOUPE_ADDON_BASE_URL = pathToFileURL(serveDir).toString();
    const manager = new AddonManager(addonsDir);

    const before = await manager.getInfo();
    expect(before.state).toBe('not_installed');

    const progressValues: number[] = [];
    const after = await manager.install((p) => progressValues.push(p));
    expect(after.state).toBe('ready');
    expect(after.modelId).toBe('test-model-id');
    expect(progressValues[progressValues.length - 1]).toBe(1);

    await manager.uninstall();
    expect((await manager.getInfo()).state).toBe('not_installed');
  });

  it('rejects archives with SHA-256 mismatch and honors PICKLOUPE_CLUSTERING_ADDON_DIR override', async () => {
    const addonsDir = await makeTempDir('pickloupe-addons-bad-');
    const srcTree = await makeTempDir('pickloupe-addon-src-bad-');
    const serveDir = await makeTempDir('pickloupe-addon-serve-bad-');

    await createFakeAddonTree(srcTree);
    const archiveName = `pickloupe-clustering-${getPlatformKey()}.tar.gz`;
    const archivePath = path.join(serveDir, archiveName);
    execFileSync('tar', ['-czf', archivePath, '-C', srcTree, '.']);
    await fs.writeFile(`${archivePath}.sha256`, `${'0'.repeat(64)}  ${archiveName}\n`, 'utf8');

    process.env.PICKLOUPE_ADDON_BASE_URL = pathToFileURL(serveDir).toString();
    const manager = new AddonManager(addonsDir);
    await expect(manager.install()).rejects.toThrow(/SHA-256/);

    // Env override reports ready and is never deleted by uninstall()
    process.env.PICKLOUPE_CLUSTERING_ADDON_DIR = srcTree;
    const info = await manager.getInfo();
    expect(info.state).toBe('ready');
    expect(info.installDir).toBe(path.resolve(srcTree));
    await manager.uninstall();
    const stillExists = await fs.stat(path.join(srcTree, 'manifest.json'));
    expect(stillExists.isFile()).toBe(true);
  });

  it('rejects unsafe archive paths containing parent traversal', async () => {
    const addonsDir = await makeTempDir('pickloupe-addons-slip-');
    const serveDir = await makeTempDir('pickloupe-addon-serve-slip-');
    const payloadDir = await makeTempDir('pickloupe-slip-payload-');
    await fs.writeFile(path.join(payloadDir, 'evil.txt'), 'boom');

    // Create archive with explicit ../evil.txt entry using GNU/bsdtar path trick if possible, or verify helper rejection
    const manager = new AddonManager(addonsDir);
    const archiveName = `pickloupe-clustering-${getPlatformKey()}.tar.gz`;
    const archivePath = path.join(serveDir, archiveName);
    // Write a manifest referencing escaping modelFile to verify validation guard
    await fs.writeFile(
      path.join(payloadDir, 'manifest.json'),
      JSON.stringify({
        version: '1.0.0',
        platform: getPlatformKey(),
        modelId: 'x',
        modelFile: '../outside.onnx',
        files: { '../outside.onnx': 'a'.repeat(64) },
      })
    );
    execFileSync('tar', ['-czf', archivePath, '-C', payloadDir, '.']);
    await fs.writeFile(`${archivePath}.sha256`, `${await sha256File(archivePath)}  ${archiveName}\n`);

    process.env.PICKLOUPE_ADDON_BASE_URL = pathToFileURL(serveDir).toString();
    await expect(manager.install()).rejects.toThrow(/validation failed|escapes/i);
  });
});
