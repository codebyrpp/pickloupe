import { execFileSync, fork, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    requireAddon: false,
    addonDir: null,
    fromDistAddons: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--require-addon') opts.requireAddon = true;
    else if (arg === '--from-dist-addons') opts.fromDistAddons = true;
    else if (arg === '--addon-dir') opts.addonDir = path.resolve(argv[++i]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function resolveDefaultAddonDir() {
  if (process.env.PICKLOUPE_DATA_DIR) {
    return path.join(path.resolve(process.env.PICKLOUPE_DATA_DIR), 'addons', 'clustering');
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

function resolvePackagedPaths() {
  const releaseDir = path.join(repoRoot, 'apps/desktop/release');
  const candidates = [];

  if (process.platform === 'win32') {
    candidates.push({
      electronBin: path.join(releaseDir, 'win-unpacked', 'PickLoupe.exe'),
      unpackedDir: path.join(releaseDir, 'win-unpacked', 'resources', 'app.asar.unpacked'),
    });
  } else if (process.platform === 'darwin') {
    for (const dirName of ['mac-arm64', 'mac', 'mac-universal']) {
      candidates.push({
        electronBin: path.join(releaseDir, dirName, 'PickLoupe.app', 'Contents', 'MacOS', 'PickLoupe'),
        unpackedDir: path.join(
          releaseDir,
          dirName,
          'PickLoupe.app',
          'Contents',
          'Resources',
          'app.asar.unpacked'
        ),
      });
    }
  } else {
    for (const binName of ['pickloupe', 'PickLoupe']) {
      candidates.push({
        electronBin: path.join(releaseDir, 'linux-unpacked', binName),
        unpackedDir: path.join(releaseDir, 'linux-unpacked', 'resources', 'app.asar.unpacked'),
      });
    }
  }

  for (const c of candidates) {
    if (fs.existsSync(c.electronBin) && fs.existsSync(c.unpackedDir)) {
      return c;
    }
  }

  throw new Error(
    `Could not find unpacked PickLoupe app under ${releaseDir}. Run "pnpm desktop:pack" first.`
  );
}

function verifySharpLoad(electronBin, workerPath) {
  const probeScript = `
    const { createRequire } = require('node:module');
    const req = createRequire(process.argv[1]);
    const sharp = req('sharp');
    (async () => {
      const jpegBuf = await sharp({
        create: { width: 16, height: 16, channels: 3, background: { r: 200, g: 100, b: 50 } },
      })
        .jpeg()
        .toBuffer();
      if (!Buffer.isBuffer(jpegBuf) || jpegBuf.length === 0) {
        throw new Error('sharp produced empty JPEG buffer');
      }
      const { data, info } = await sharp(jpegBuf)
        .rotate()
        .resize({ width: 8, height: 8, fit: 'outside', kernel: sharp.kernel.cubic })
        .removeAlpha()
        .toColourspace('srgb')
        .raw()
        .toBuffer({ resolveWithObject: true });
      if (info.width !== 8 || info.height !== 8 || info.channels !== 3 || data.length !== 8 * 8 * 3) {
        throw new Error('sharp decoded unexpected raw output: ' + JSON.stringify(info) + ' len=' + data.length);
      }
      console.log('SHARP_OK:' + jpegBuf.length + ':' + data.length);
    })().catch((err) => {
      console.error(err && err.stack ? err.stack : String(err));
      process.exit(1);
    });
  `;

  const res = spawnSync(electronBin, ['-e', probeScript, workerPath], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    timeout: 30_000,
  });

  if (res.status !== 0 || !res.stdout.includes('SHARP_OK:')) {
    throw new Error(
      `Failed to load sharp from unpacked cluster-worker context (status=${res.status}).\nstdout: ${res.stdout}\nstderr: ${res.stderr}`
    );
  }
  console.log(`PASS: sharp loaded and encoded/decoded JPEG via unpacked app (${res.stdout.trim()})`);
}

function verifyClusterWorkerIpc(electronBin, workerPath, addonDir) {
  const manifestPath = path.join(addonDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Add-on manifest not found: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const modelPath = path.join(addonDir, manifest.modelFile || 'models/dinov2-reg-small-q8.onnx');
  if (!fs.existsSync(modelPath)) {
    throw new Error(`Add-on model not found: ${modelPath}`);
  }

  return new Promise((resolve, reject) => {
    const child = fork(workerPath, [], {
      execPath: electronBin,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });

    let stdout = '';
    let stderr = '';
    let gotReady = false;
    let settled = false;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(
        new Error(
          `Timed out waiting for cluster-worker ready.\nstdout: ${stdout}\nstderr: ${stderr}`
        )
      );
    }, 30_000);

    child.stdout?.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr?.on('data', (d) => {
      stderr += d.toString('utf8');
    });

    child.on('message', (msg) => {
      if (msg && msg.type === 'ready') {
        gotReady = true;
        if (msg.dim !== 384) {
          child.send({ type: 'shutdown' });
          finish(new Error(`Unexpected embedding dim from worker: ${JSON.stringify(msg)}`));
          return;
        }
        console.log(`PASS: cluster-worker IPC ready (${JSON.stringify(msg)})`);
        child.send({ type: 'shutdown' });
      } else if (msg && msg.type === 'error') {
        child.send({ type: 'shutdown' });
        finish(new Error(`cluster-worker reported error: ${msg.message}`));
      }
    });

    child.on('error', (err) => finish(err));
    child.on('exit', (code, signal) => {
      if (!gotReady) {
        finish(
          new Error(
            `cluster-worker exited before ready (code=${code}, signal=${signal}).\nstdout: ${stdout}\nstderr: ${stderr}`
          )
        );
        return;
      }
      if (code !== 0) {
        finish(
          new Error(
            `cluster-worker exited with non-zero code=${code}, signal=${signal}.\nstderr: ${stderr}`
          )
        );
        return;
      }
      const trimmedStderr = stderr.trim();
      if (/Cannot find module|MODULE_NOT_FOUND/i.test(trimmedStderr)) {
        finish(new Error(`cluster-worker reported missing module on stderr: ${trimmedStderr}`));
        return;
      }
      if (trimmedStderr.length > 0) {
        console.warn(`WARN: cluster-worker emitted stderr: ${trimmedStderr}`);
      }
      console.log('PASS: cluster-worker shut down cleanly (code=0)');
      finish();
    });

    child.send({ type: 'init', addonDir, modelPath });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { electronBin, unpackedDir } = resolvePackagedPaths();
  const workerPath = path.join(unpackedDir, 'dist', 'cluster-worker.cjs');

  if (!fs.existsSync(workerPath)) {
    throw new Error(`Missing unpacked worker bundle: ${workerPath}`);
  }
  console.log(`Verifying unpacked desktop app:\n  binary : ${electronBin}\n  worker : ${workerPath}`);

  // Check 1: Always verify sharp + full JS dependency chain loads from app.asar.unpacked
  verifySharpLoad(electronBin, workerPath);

  // Check 2: Verify full cluster-worker IPC + ONNXRuntime + DINOv2 when add-on is available
  let tempAddonRoot = null;
  try {
    let addonDir = null;
    if (opts.addonDir) {
      addonDir = opts.addonDir;
    } else if (opts.fromDistAddons) {
      const platformKey = `${process.platform}-${process.arch}`;
      const archivePath = path.join(
        repoRoot,
        'dist',
        'addons',
        `pickloupe-clustering-${platformKey}.tar.gz`
      );
      if (!fs.existsSync(archivePath)) {
        throw new Error(`Expected clustering add-on archive not found: ${archivePath}`);
      }
      tempAddonRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pickloupe-verify-addon-'));
      execFileSync('tar', ['-xzf', archivePath, '-C', tempAddonRoot], { stdio: 'inherit' });
      addonDir = tempAddonRoot;
    } else {
      const defaultDir = resolveDefaultAddonDir();
      if (fs.existsSync(path.join(defaultDir, 'manifest.json'))) {
        addonDir = defaultDir;
      }
    }

    if (!addonDir) {
      if (opts.requireAddon) {
        throw new Error('No clustering add-on found and --require-addon was specified.');
      }
      console.log('SKIP: clustering add-on not installed; skipped IPC/DINOv2 check.');
      return;
    }

    await verifyClusterWorkerIpc(electronBin, workerPath, addonDir);
  } finally {
    if (tempAddonRoot) {
      fs.rmSync(tempAddonRoot, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
