import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '../..');

const requireFromServer = createRequire(path.join(repoRoot, 'apps/server/package.json'));
const sharp = requireFromServer('sharp');

const svgPath = path.join(repoRoot, 'apps/web/public/favicon.svg');
const buildDir = path.join(desktopDir, 'build');
await fs.mkdir(buildDir, { recursive: true });

const svgBuffer = await fs.readFile(svgPath);

// Generate 1024x1024 master PNG for macOS/Linux/window icon
const iconPngPath = path.join(buildDir, 'icon.png');
await sharp(svgBuffer, { density: 384 })
  .resize(1024, 1024, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toFile(iconPngPath);

// Build multi-size Windows ICO containing PNG-compressed frames
function encodeIco(frames) {
  const headerSize = 6;
  const entrySize = 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // image type: 1 = ICO
  header.writeUInt16LE(frames.length, 4);

  const entries = Buffer.alloc(entrySize * frames.length);
  let dataOffset = headerSize + entrySize * frames.length;

  for (let i = 0; i < frames.length; i++) {
    const { size, png } = frames[i];
    const offset = i * entrySize;
    entries.writeUInt8(size >= 256 ? 0 : size, offset); // width (0 means 256)
    entries.writeUInt8(size >= 256 ? 0 : size, offset + 1); // height (0 means 256)
    entries.writeUInt8(0, offset + 2); // palette color count
    entries.writeUInt8(0, offset + 3); // reserved
    entries.writeUInt16LE(1, offset + 4); // color planes
    entries.writeUInt16LE(32, offset + 6); // bits per pixel
    entries.writeUInt32LE(png.length, offset + 8); // bytes in resource
    entries.writeUInt32LE(dataOffset, offset + 12); // image data offset
    dataOffset += png.length;
  }

  return Buffer.concat([header, entries, ...frames.map((f) => f.png)]);
}

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const frames = [];
for (const size of icoSizes) {
  const png = await sharp(svgBuffer, { density: 384 })
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  frames.push({ size, png });
}

const iconIcoPath = path.join(buildDir, 'icon.ico');
await fs.writeFile(iconIcoPath, encodeIco(frames));

console.log(`Generated icons: ${iconPngPath}, ${iconIcoPath}`);
