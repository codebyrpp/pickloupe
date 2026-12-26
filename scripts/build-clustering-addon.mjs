import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const ADDON_VERSION = '1.0.0';
const DEFAULT_ORT_VERSION = '1.31.1';
const MODEL_ID = 'dinov2-reg-small-q8';
const MODEL_FILENAME = 'dinov2-reg-small-q8.onnx';
const MODEL_REL_PATH = `models/${MODEL_FILENAME}`;
const MODEL_URL =
  'https://huggingface.co/onnx-community/dinov2-with-registers-small/resolve/main/onnx/model_quantized.onnx';
const MODEL_SHA256 = 'd7d5064eb17fd64cc6d1823198939180dd0ee7d274f78a12b9d6463037afacf9';

const SUPPORTED_PLATFORMS = new Set(['win32-x64', 'darwin-arm64', 'linux-x64']);

function parseArgs(argv) {
  const opts = {
    mode: null,
    modelPath: null,
    ortVersion: DEFAULT_ORT_VERSION,
    outDir: path.join(repoRoot, 'dist', 'addons'),
    installDir: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--build') opts.mode = 'build';
    else if (arg === '--dev-install') opts.mode = 'dev-install';
    else if (arg === '--model-path') opts.modelPath = argv[++i];
    else if (arg === '--ort-version') opts.ortVersion = argv[++i];
    else if (arg === '--out-dir') opts.outDir = path.resolve(argv[++i]);
    else if (arg === '--install-dir') opts.installDir = path.resolve(argv[++i]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.mode) opts.mode = 'build';
  return opts;
}

function resolveDefaultInstallDir() {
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

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

async function downloadFile(url, destPath) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download ${url} (HTTP ${res.status})`);
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(destPath));
}

function pruneOrtBinaries(ortDir, targetPlatform, targetArch) {
  const binRoot = path.join(ortDir, 'bin');
  if (!fs.existsSync(binRoot)) return;

  for (const napiDir of fs.readdirSync(binRoot)) {
    const napiPath = path.join(binRoot, napiDir);
    if (!fs.statSync(napiPath).isDirectory()) continue;

    for (const plat of fs.readdirSync(napiPath)) {
      const platPath = path.join(napiPath, plat);
      if (!fs.statSync(platPath).isDirectory()) continue;

      if (plat !== targetPlatform) {
        fs.rmSync(platPath, { recursive: true, force: true });
        continue;
      }

      for (const arch of fs.readdirSync(platPath)) {
        const archPath = path.join(platPath, arch);
        if (!fs.statSync(archPath).isDirectory()) continue;

        if (arch !== targetArch) {
          fs.rmSync(archPath, { recursive: true, force: true });
          continue;
        }

        // On Windows x64, strip DirectML/dxcompiler for lean CPU-only runtime (~30.6 MB)
        if (targetPlatform === 'win32' && targetArch === 'x64') {
          for (const extra of ['DirectML.dll', 'dxcompiler.dll', 'dxil.dll']) {
            const p = path.join(archPath, extra);
            if (fs.existsSync(p)) {
              fs.rmSync(p, { force: true });
            }
          }
        }
      }
    }
  }
}

function collectManifestFiles(rootDir) {
  const files = {};
  files[MODEL_REL_PATH] = sha256File(path.join(rootDir, MODEL_REL_PATH));

  const ortPkgRel = 'node_modules/onnxruntime-node/package.json';
  files[ortPkgRel] = sha256File(path.join(rootDir, ortPkgRel));

  const binRoot = path.join(rootDir, 'node_modules', 'onnxruntime-node', 'bin');
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(rootDir, full).split(path.sep).join('/');
        files[rel] = sha256File(full);
      }
    }
  };
  walk(binRoot);
  return files;
}

function dirSizeBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) total += dirSizeBytes(full);
    else total += stat.size;
  }
  return total;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const platformKey = `${process.platform}-${process.arch}`;
  if (!SUPPORTED_PLATFORMS.has(platformKey)) {
    throw new Error(`Unsupported platform for clustering add-on: ${platformKey}`);
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pickloupe-addon-build-'));
  const npmWorkDir = path.join(tmpRoot, 'npm');
  const stageDir = path.join(tmpRoot, 'addon');

  try {
    fs.mkdirSync(npmWorkDir, { recursive: true });
    fs.mkdirSync(path.join(stageDir, 'models'), { recursive: true });
    fs.mkdirSync(path.join(stageDir, 'node_modules'), { recursive: true });

    // 1. Install onnxruntime-node cleanly in isolation
    console.log(`Installing onnxruntime-node@${opts.ortVersion} for ${platformKey}...`);
    fs.writeFileSync(
      path.join(npmWorkDir, 'package.json'),
      JSON.stringify({ name: 'pickloupe-addon-deps', private: true }, null, 2)
    );
    const isWin = process.platform === 'win32';
    const npmCmd = isWin ? 'npm.cmd' : 'npm';
    execFileSync(
      npmCmd,
      ['install', `onnxruntime-node@${opts.ortVersion}`, '--omit=dev', '--no-audit', '--no-fund'],
      {
        cwd: npmWorkDir,
        stdio: 'inherit',
        shell: isWin,
      }
    );

    // 2. Copy only onnxruntime-node and onnxruntime-common into stage
    for (const pkg of ['onnxruntime-node', 'onnxruntime-common']) {
      const src = path.join(npmWorkDir, 'node_modules', pkg);
      if (!fs.existsSync(src)) {
        throw new Error(`Expected dependency missing after npm install: ${src}`);
      }
      fs.cpSync(src, path.join(stageDir, 'node_modules', pkg), { recursive: true });
    }

    // 3. Prune unused platform/arch binaries and Windows DirectML/dxcompiler
    pruneOrtBinaries(
      path.join(stageDir, 'node_modules', 'onnxruntime-node'),
      process.platform,
      process.arch
    );

    // 4. Obtain and verify model file
    const destModelPath = path.join(stageDir, MODEL_REL_PATH);
    if (opts.modelPath) {
      console.log(`Using local model file: ${opts.modelPath}`);
      fs.copyFileSync(path.resolve(opts.modelPath), destModelPath);
    } else {
      console.log(`Downloading ${MODEL_ID} from Hugging Face...`);
      await downloadFile(MODEL_URL, destModelPath);
    }

    const actualModelSha = sha256File(destModelPath);
    if (actualModelSha !== MODEL_SHA256) {
      throw new Error(
        `Model SHA-256 mismatch! Expected ${MODEL_SHA256}, got ${actualModelSha}`
      );
    }

    // 5. Write addon manifest.json with SHA-256 checksums
    const files = collectManifestFiles(stageDir);
    const manifest = {
      version: ADDON_VERSION,
      platform: platformKey,
      modelId: MODEL_ID,
      modelFile: MODEL_REL_PATH,
      ortVersion: opts.ortVersion,
      files,
    };
    fs.writeFileSync(path.join(stageDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

    const unpackedBytes = dirSizeBytes(stageDir);
    console.log(
      `Staged add-on for ${platformKey}: ${(unpackedBytes / (1024 * 1024)).toFixed(2)} MiB unpacked.`
    );

    if (opts.mode === 'dev-install') {
      const targetDir = opts.installDir ?? resolveDefaultInstallDir();
      fs.mkdirSync(path.dirname(targetDir), { recursive: true });
      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.cpSync(stageDir, targetDir, { recursive: true });
      console.log(`Installed clustering add-on to: ${targetDir}`);
      return;
    }

    // Build distributable .tar.gz + .sha256 + manifest-<platform>.json
    fs.mkdirSync(opts.outDir, { recursive: true });
    const archiveName = `pickloupe-clustering-${platformKey}.tar.gz`;
    const archivePath = path.join(opts.outDir, archiveName);
    if (fs.existsSync(archivePath)) fs.rmSync(archivePath, { force: true });

    execFileSync('tar', ['-czf', archivePath, '-C', stageDir, '.'], { stdio: 'inherit' });
    const archiveSha = sha256File(archivePath);
    const archiveSize = fs.statSync(archivePath).size;

    fs.writeFileSync(`${archivePath}.sha256`, `${archiveSha}  ${archiveName}\n`, 'utf8');
    fs.writeFileSync(
      path.join(opts.outDir, `manifest-${platformKey}.json`),
      `${JSON.stringify({ ...manifest, archiveName, archiveSha256: archiveSha, archiveSizeBytes: archiveSize }, null, 2)}\n`,
      'utf8'
    );

    console.log(
      `Built ${archivePath} (${(archiveSize / (1024 * 1024)).toFixed(2)} MiB, sha256=${archiveSha})`
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
