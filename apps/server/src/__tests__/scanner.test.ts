import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalFolderSource, detectBurstGroups } from '../sources/localFolderSource.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pickloupe-scan-'));
  tempDirs.push(dir);
  return dir;
}

async function createSampleJpeg(filePath: string, color: { r: number; g: number; b: number }) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await sharp({
    create: {
      width: 64,
      height: 48,
      channels: 3,
      background: color,
    },
  })
    .jpeg({ quality: 80 })
    .toFile(filePath);
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('LocalFolderSource', () => {
  it('scans recursively, ignores hidden files, and pairs companion RAW files', async () => {
    const root = await makeTempDir();

    await createSampleJpeg(path.join(root, 'root_shot.jpg'), { r: 200, g: 100, b: 50 });
    await fs.writeFile(path.join(root, 'root_shot.CR3'), 'fake-raw-data');

    await createSampleJpeg(path.join(root, 'Day 1', 'ceremony_01.jpg'), { r: 50, g: 150, b: 200 });
    await fs.writeFile(path.join(root, 'Day 1', 'ceremony_01.arw'), 'fake-arw');

    await createSampleJpeg(path.join(root, 'Day 2', 'portrait.png'), { r: 100, g: 200, b: 100 });
    await fs.writeFile(path.join(root, '.hidden.jpg'), 'should-skip');
    await fs.writeFile(path.join(root, 'notes.txt'), 'should-skip');

    const source = new LocalFolderSource(root);
    const scanned = await source.scan();

    expect(scanned.photos).toHaveLength(3);
    expect(scanned.subfolders).toEqual(['', 'Day 1', 'Day 2']);

    const rootShot = scanned.photos.find((p) => p.filename === 'root_shot.jpg');
    expect(rootShot?.subfolder).toBe('');
    expect(rootShot?.companionRaw?.filename).toBe('root_shot.CR3');

    const ceremonyShot = scanned.photos.find((p) => p.filename === 'ceremony_01.jpg');
    expect(ceremonyShot?.subfolder).toBe('Day 1');
    expect(ceremonyShot?.companionRaw?.filename).toBe('ceremony_01.arw');

    const portrait = scanned.photos.find((p) => p.filename === 'portrait.png');
    expect(portrait?.companionRaw).toBeUndefined();

    // Stable IDs across re-scans
    const scannedAgain = await source.scan();
    expect(scannedAgain.photos.map((p) => p.id).sort()).toEqual(
      scanned.photos.map((p) => p.id).sort()
    );
  });

  it('rejects paths escaping shoot root', async () => {
    const root = await makeTempDir();
    const source = new LocalFolderSource(root);
    expect(() => source.resolveAbsolutePath('../outside.jpg')).toThrow();
  });

  it('groups burst photos taken within 3 seconds in the same subfolder', () => {
    const base = Date.parse('2026-10-01T10:00:00.000Z');
    const items = [
      { id: '1', filename: 'a.jpg', relativePath: 'a.jpg', subfolder: '', extension: '.jpg', sizeBytes: 1, mtimeMs: base, exif: { captureMs: base } },
      { id: '2', filename: 'b.jpg', relativePath: 'b.jpg', subfolder: '', extension: '.jpg', sizeBytes: 1, mtimeMs: base, exif: { captureMs: base + 1200 } },
      { id: '3', filename: 'c.jpg', relativePath: 'c.jpg', subfolder: '', extension: '.jpg', sizeBytes: 1, mtimeMs: base, exif: { captureMs: base + 2800 } },
      { id: '4', filename: 'd.jpg', relativePath: 'd.jpg', subfolder: '', extension: '.jpg', sizeBytes: 1, mtimeMs: base, exif: { captureMs: base + 30000 } },
      { id: '5', filename: 'e.jpg', relativePath: 'Sub/e.jpg', subfolder: 'Sub', extension: '.jpg', sizeBytes: 1, mtimeMs: base, exif: { captureMs: base + 31000 } },
    ];

    const groups = detectBurstGroups(items, 3000);
    expect(groups).toHaveLength(1);
    expect(groups[0].photoIds).toEqual(['1', '2', '3']);
    expect(items[0].burstGroupId).toBe(groups[0].id);
    expect(items[1].burstGroupId).toBe(groups[0].id);
    expect(items[2].burstGroupId).toBe(groups[0].id);
    expect(items[3].burstGroupId).toBeUndefined();
    expect(items[4].burstGroupId).toBeUndefined();
  });
});
