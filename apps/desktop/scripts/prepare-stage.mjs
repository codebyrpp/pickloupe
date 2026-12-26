import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '../..');
const stageDir = path.join(desktopDir, 'stage');
const stageDistDir = path.join(stageDir, 'dist');

const mainBundle = path.join(desktopDir, 'dist/main.cjs');
const preloadBundle = path.join(desktopDir, 'dist/preload.cjs');
const clusterWorkerBundle = path.join(desktopDir, 'dist/cluster-worker.cjs');
const webIndex = path.join(repoRoot, 'apps/web/dist/index.html');

for (const required of [mainBundle, preloadBundle, clusterWorkerBundle, webIndex]) {
  if (!fs.existsSync(required)) {
    throw new Error(`Missing required build artifact: ${required}`);
  }
}

const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const serverPkg = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'apps/server/package.json'), 'utf8')
);

const isLinuxX64 = process.platform === 'linux' && process.arch === 'x64';
const sharpSpec = isLinuxX64
  ? 'npm:@janhapke/sharp-electron@0.35.4-electron.1'
  : serverPkg.dependencies.sharp;

const runtimeDeps = {
  sharp: sharpSpec,
  'heic-convert': serverPkg.dependencies['heic-convert'],
};

fs.rmSync(stageDistDir, { recursive: true, force: true });
fs.mkdirSync(stageDistDir, { recursive: true });

fs.copyFileSync(mainBundle, path.join(stageDistDir, 'main.cjs'));
fs.copyFileSync(preloadBundle, path.join(stageDistDir, 'preload.cjs'));
fs.copyFileSync(clusterWorkerBundle, path.join(stageDistDir, 'cluster-worker.cjs'));

const stagePkg = {
  name: 'pickloupe',
  productName: 'PickLoupe',
  version: rootPkg.version,
  description: rootPkg.description || 'Pick photos on your desktop viewer and triage them from your phone.',
  license: rootPkg.license || 'MIT',
  main: 'dist/main.cjs',
  dependencies: runtimeDeps,
};

fs.writeFileSync(path.join(stageDir, 'package.json'), `${JSON.stringify(stagePkg, null, 2)}\n`);

const depsHash = crypto.createHash('sha256').update(JSON.stringify(runtimeDeps)).digest('hex');
const hashFile = path.join(stageDir, '.deps-hash');
const sharpDir = path.join(stageDir, 'node_modules/sharp');
const heicDir = path.join(stageDir, 'node_modules/heic-convert');

const hasMatchingDeps =
  fs.existsSync(hashFile) &&
  fs.readFileSync(hashFile, 'utf8').trim() === depsHash &&
  fs.existsSync(sharpDir) &&
  fs.existsSync(heicDir);

if (!hasMatchingDeps) {
  console.log('Installing flat native runtime dependencies into apps/desktop/stage...');
  fs.rmSync(path.join(stageDir, 'node_modules'), { recursive: true, force: true });
  fs.rmSync(path.join(stageDir, 'package-lock.json'), { force: true });
  const isWin = process.platform === 'win32';
  const npmCmd = isWin ? 'npm.cmd' : 'npm';
  execFileSync(npmCmd, ['install', '--omit=dev', '--no-audit', '--no-fund'], {
    cwd: stageDir,
    stdio: 'inherit',
    shell: isWin,
  });

  if (isLinuxX64) {
    // Prune unused upstream Linux native binaries so the AppImage doesn't ship a second libvips-cpp.so.
    const pruneTargets = [
      path.join(stageDir, 'node_modules/@img/sharp-linux-x64'),
      path.join(stageDir, 'node_modules/@img/sharp-libvips-linux-x64'),
      path.join(stageDir, 'node_modules/sharp-upstream/node_modules/@img/sharp-linux-x64'),
      path.join(stageDir, 'node_modules/sharp-upstream/node_modules/@img/sharp-libvips-linux-x64'),
    ];
    for (const target of pruneTargets) {
      if (fs.existsSync(target)) {
        fs.rmSync(target, { recursive: true, force: true });
        console.log(`Pruned unused upstream binary: ${path.relative(stageDir, target)}`);
      }
    }
  }

  fs.writeFileSync(hashFile, `${depsHash}\n`);
} else {
  console.log('Stage runtime dependencies already up to date.');
}
