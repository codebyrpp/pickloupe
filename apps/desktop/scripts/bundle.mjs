import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');

await esbuild.build({
  entryPoints: [path.join(desktopDir, 'src/main.ts')],
  outfile: path.join(desktopDir, 'dist/main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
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
