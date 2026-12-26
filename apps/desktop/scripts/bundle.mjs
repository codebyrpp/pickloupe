import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '../..');

await esbuild.build({
  entryPoints: [path.join(desktopDir, 'src/main.ts')],
  outfile: path.join(desktopDir, 'dist/main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
  define: { 'import.meta.url': '""' },
  external: ['electron', 'sharp', 'heic-convert', 'bufferutil', 'utf-8-validate'],
  logLevel: 'info',
});

await esbuild.build({
  entryPoints: [path.join(desktopDir, 'src/preload.ts')],
  outfile: path.join(desktopDir, 'dist/preload.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
  external: ['electron'],
  logLevel: 'info',
});

await esbuild.build({
  entryPoints: [path.join(repoRoot, 'apps/server/src/services/clustering/clusterWorker.ts')],
  outfile: path.join(desktopDir, 'dist/cluster-worker.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
  external: ['electron', 'sharp'],
  logLevel: 'info',
});
