import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionId, SessionStore } from '../services/sessionStore.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createSampleJpeg(filePath: string) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await sharp({
    create: { width: 40, height: 40, channels: 3, background: { r: 100, g: 120, b: 140 } },
  })
    .jpeg({ quality: 80 })
    .toFile(filePath);
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('SessionStore compound undo', () => {
  it('records batch triage as a single undo entry and restores all photos at once', async () => {
    const sessionsDir = await makeTempDir('pickloupe-sess-');
    const shootDir = await makeTempDir('pickloupe-shoot-');

    await createSampleJpeg(path.join(shootDir, '01.jpg'));
    await createSampleJpeg(path.join(shootDir, '02.jpg'));
    await createSampleJpeg(path.join(shootDir, '03.jpg'));

    const store = new SessionStore(sessionsDir);
    const loaded = await store.openFolder(shootDir);
    const [p1, p2, p3] = loaded.data.photos;

    // Give p1 an initial status to ensure previous distinct statuses are preserved
    store.recordTriage(loaded, p1.id, 'maybe', p1.id);
    await store.saveSessionState(loaded);

    const updated = store.recordBatchTriage(
      loaded,
      [
        { photoId: p1.id, status: 'reject' },
        { photoId: p2.id, status: 'keep' },
        { photoId: p3.id, status: 'reject' },
      ],
      p2.id
    );
    expect(updated).toHaveLength(3);
    expect(loaded.data.counts.keep).toBe(1);
    expect(loaded.data.counts.reject).toBe(2);

    const undone = store.popUndo(loaded);
    expect(undone).not.toBeNull();
    expect(undone!.photos).toHaveLength(3);
    expect(loaded.data.photos.find((p) => p.id === p1.id)?.status).toBe('maybe');
    expect(loaded.data.photos.find((p) => p.id === p2.id)?.status).toBe('unreviewed');
    expect(loaded.data.photos.find((p) => p.id === p3.id)?.status).toBe('unreviewed');
    expect(undone!.restoreActivePhotoId).toBe(p2.id);
  });

  it('remains backward-compatible with legacy single-photo undo entries on disk', async () => {
    const sessionsDir = await makeTempDir('pickloupe-sess-legacy-');
    const shootDir = await makeTempDir('pickloupe-shoot-legacy-');
    await createSampleJpeg(path.join(shootDir, '01.jpg'));

    const store = new SessionStore(sessionsDir);
    const initial = await store.openFolder(shootDir);
    const p1 = initial.data.photos[0];

    const sessionId = makeSessionId(shootDir);
    const sessionFile = path.join(sessionsDir, `${sessionId}.json`);
    const persisted = JSON.parse(await fs.readFile(sessionFile, 'utf8'));
    persisted.decisions[p1.id] = 'keep';
    persisted.undoStack = [
      {
        photoId: p1.id,
        prevStatus: 'unreviewed',
        prevRotation: 0,
        prevActivePhotoId: p1.id,
      },
    ];
    await fs.writeFile(sessionFile, JSON.stringify(persisted, null, 2), 'utf8');

    const reloaded = await store.openFolder(shootDir);
    expect(reloaded.data.canUndo).toBe(true);
    const undone = store.popUndo(reloaded);
    expect(undone?.photos).toHaveLength(1);
    expect(undone?.photos[0].status).toBe('unreviewed');
  });
});
