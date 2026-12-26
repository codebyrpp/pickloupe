import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionData } from '@pickloupe/shared';
import { LocalFolderSource } from '../sources/localFolderSource.js';
import { runExport } from '../services/exportService.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createSampleJpeg(filePath: string) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await sharp({
    create: { width: 40, height: 30, channels: 3, background: { r: 120, g: 140, b: 160 } },
  })
    .jpeg()
    .toFile(filePath);
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function buildShoot(): Promise<{ root: string; source: LocalFolderSource; session: SessionData }> {
  const root = await makeTempDir('pickloupe-exp-src-');
  await createSampleJpeg(path.join(root, 'Day1', 'shot.jpg'));
  await fs.writeFile(path.join(root, 'Day1', 'shot.CR3'), 'raw-1');
  await createSampleJpeg(path.join(root, 'Day2', 'shot.jpg'));
  await fs.writeFile(path.join(root, 'Day2', 'shot.CR3'), 'raw-2');
  await createSampleJpeg(path.join(root, 'Day2', 'skip.jpg'));

  const source = new LocalFolderSource(root);
  const scanned = await source.scan();

  const photos = scanned.photos.map((p) => ({
    ...p,
    status: p.filename === 'skip.jpg' ? ('reject' as const) : ('keep' as const),
    rotation: 0 as const,
  }));

  const session: SessionData = {
    id: 'testsession',
    name: 'Wedding Shoot',
    folderPath: root,
    targetCount: 2,
    lastOpenedAt: new Date().toISOString(),
    lastActivePhotoId: photos[0]?.id ?? null,
    subfolders: scanned.subfolders,
    photos,
    burstGroups: scanned.burstGroups,
    counts: { total: 3, unreviewed: 0, keep: 2, maybe: 0, reject: 1 },
    canUndo: false,
  };

  return { root, source, session };
}

describe('exportService', () => {
  it('copies picks preserving subfolder structure and companion RAW files', async () => {
    const { root, source, session } = await buildShoot();
    const dest = await makeTempDir('pickloupe-exp-dest-');

    const res = await runExport(session, source, {
      sessionId: session.id,
      mode: 'copy',
      statuses: ['keep'],
      destinationDir: dest,
      structure: 'preserve',
      includeCompanionRaw: true,
    });

    expect(res.count).toBe(2);
    expect(res.rawCount).toBe(2);
    expect(res.errors).toHaveLength(0);

    // Originals still exist
    await expect(fs.access(path.join(root, 'Day1', 'shot.jpg'))).resolves.toBeUndefined();
    // Copies exist with RAW companions
    await expect(fs.access(path.join(dest, 'Day1', 'shot.jpg'))).resolves.toBeUndefined();
    await expect(fs.access(path.join(dest, 'Day1', 'shot.CR3'))).resolves.toBeUndefined();
    await expect(fs.access(path.join(dest, 'Day2', 'shot.jpg'))).resolves.toBeUndefined();
    await expect(fs.access(path.join(dest, 'Day2', 'shot.CR3'))).resolves.toBeUndefined();
    // Rejected photo excluded
    await expect(fs.access(path.join(dest, 'Day2', 'skip.jpg'))).rejects.toThrow();
  });

  it('handles flat copy collisions without overwriting and keeps RAW names matched', async () => {
    const { source, session } = await buildShoot();
    const dest = await makeTempDir('pickloupe-exp-flat-');

    const res = await runExport(session, source, {
      sessionId: session.id,
      mode: 'copy',
      statuses: ['keep'],
      destinationDir: dest,
      structure: 'flat',
      includeCompanionRaw: true,
    });

    expect(res.count).toBe(2);
    expect(res.rawCount).toBe(2);
    const files = (await fs.readdir(dest)).sort();
    expect(files).toEqual(['shot.CR3', 'shot.jpg', 'shot_1.CR3', 'shot_1.jpg']);
  });

  it('moves picks and their companion RAW files out of source folder', async () => {
    const { root, source, session } = await buildShoot();
    const dest = await makeTempDir('pickloupe-exp-move-');

    const res = await runExport(session, source, {
      sessionId: session.id,
      mode: 'move',
      statuses: ['keep'],
      destinationDir: dest,
      structure: 'preserve',
      includeCompanionRaw: true,
    });

    expect(res.count).toBe(2);
    expect(res.rawCount).toBe(2);
    await expect(fs.access(path.join(root, 'Day1', 'shot.jpg'))).rejects.toThrow();
    await expect(fs.access(path.join(root, 'Day1', 'shot.CR3'))).rejects.toThrow();
    await expect(fs.access(path.join(dest, 'Day1', 'shot.jpg'))).resolves.toBeUndefined();
    await expect(fs.access(path.join(root, 'Day2', 'skip.jpg'))).resolves.toBeUndefined();
  });

  it('exports plain text and CSV filename lists', async () => {
    const { source, session } = await buildShoot();

    const txtRes = await runExport(session, source, {
      sessionId: session.id,
      mode: 'list',
      statuses: ['keep'],
      listFormat: 'txt',
      useRelativePath: true,
    });
    expect(txtRes.listContent).toContain('Day1/shot.jpg');
    expect(txtRes.listContent).toContain('Day2/shot.jpg');
    expect(txtRes.listContent).not.toContain('skip.jpg');

    const csvRes = await runExport(session, source, {
      sessionId: session.id,
      mode: 'list',
      statuses: ['keep'],
      listFormat: 'csv',
    });
    const lines = csvRes.listContent!.split('\n');
    expect(lines[0]).toBe('filename,relative_path,subfolder,status,companion_raw');
    expect(lines).toHaveLength(3);
  });

  it('escapes CSV cells with commas/quotes/newlines and slugs export filename', async () => {
    const { source, session } = await buildShoot();
    session.name = 'Wedding / Day #1!';
    session.photos[0] = {
      ...session.photos[0],
      filename: 'shot, "best"\n1.jpg',
      relativePath: 'Day1/shot, "best"\n1.jpg',
      status: 'keep',
    };

    const res = await runExport(session, source, {
      sessionId: session.id,
      mode: 'list',
      statuses: ['keep'],
      listFormat: 'csv',
    });

    expect(res.filename).toBe('Wedding_Day_1_picks.csv');
    expect(res.listContent).toContain('"shot, ""best""\n1.jpg"');
  });

  it('rejects move export when destination equals source folder', async () => {
    const { root, source, session } = await buildShoot();
    await expect(
      runExport(session, source, {
        sessionId: session.id,
        mode: 'move',
        statuses: ['keep'],
        destinationDir: root,
      })
    ).rejects.toThrow(/cannot be the same/i);
  });
});
