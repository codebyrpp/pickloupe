import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { assembleScannedShoot } from '@pickloupe/core';
import type { SessionData } from '@pickloupe/shared';
import { executeBrowserExport } from '../browserExport';
import { scanFileList } from '../browserFs';

function makeFile(content: string, relPath: string, type = 'image/jpeg'): File {
  const name = relPath.split('/').pop()!;
  const f = new File([content], name, { type, lastModified: 1700000000000 });
  Object.defineProperty(f, 'webkitRelativePath', { value: relPath });
  return f;
}

describe('browserFs & browserExport', () => {
  it('scans webkitdirectory FileList, ignores hidden files, and pairs RAWs', () => {
    const files = [
      makeFile('jpg1', 'Shoot/Day1/IMG_01.jpg'),
      makeFile('raw1', 'Shoot/Day1/IMG_01.CR3', 'application/octet-stream'),
      makeFile('skip', 'Shoot/.hidden.jpg'),
      makeFile('note', 'Shoot/readme.txt', 'text/plain'),
    ];
    const source = scanFileList(files)!;
    expect(source.mode).toBe('webkitdirectory');
    expect(source.name).toBe('Shoot');
    expect(source.displayEntries.map((e) => e.relativePath)).toEqual(['Day1/IMG_01.jpg']);
    expect(source.rawEntries.map((e) => e.relativePath)).toEqual(['Day1/IMG_01.CR3']);
  });

  it('rejects move export and creates a valid store-mode ZIP archive with companion RAWs', async () => {
    const files = [
      makeFile('photo-one', 'Wedding/Day1/shot.jpg'),
      makeFile('raw-one', 'Wedding/Day1/shot.CR3', 'application/octet-stream'),
      makeFile('photo-two', 'Wedding/Day2/shot.jpg'),
    ];
    const source = scanFileList(files)!;
    const scanned = assembleScannedShoot(
      source.displayEntries.map((e) => ({
        relativePath: e.relativePath,
        sizeBytes: e.sizeBytes,
        mtimeMs: e.mtimeMs,
        exif: {},
      })),
      source.rawEntries.map((e) => ({ relativePath: e.relativePath, sizeBytes: e.sizeBytes }))
    );

    const session: SessionData = {
      id: 'web-sess',
      name: 'Wedding / 2026',
      folderPath: source.folderPath,
      targetCount: null,
      lastOpenedAt: new Date().toISOString(),
      lastActivePhotoId: null,
      subfolders: scanned.subfolders,
      photos: scanned.photos.map((p) => ({ ...p, status: 'keep', rotation: 0 })),
      burstGroups: [],
      clusters: [],
      clustering: {
        addonState: 'not_installed',
        phase: 'idle',
        completed: 0,
        total: 2,
        sensitivity: 'strict',
      },
      counts: { total: 2, unreviewed: 0, keep: 2, maybe: 0, reject: 0 },
      canUndo: false,
    };

    await expect(
      executeBrowserExport(session, source, {
        sessionId: session.id,
        mode: 'move',
        statuses: ['keep'],
      })
    ).rejects.toThrow(/not available in the Web PWA/i);

    let savedBlob: Blob | null = null;
    let savedName = '';
    const zipRes = await executeBrowserExport(
      session,
      source,
      {
        sessionId: session.id,
        mode: 'zip',
        statuses: ['keep'],
        structure: 'flat',
        includeCompanionRaw: true,
      },
      {
        saveZipBlob: async (blob, name) => {
          savedBlob = blob;
          savedName = name;
        },
      }
    );

    expect(zipRes.count).toBe(2);
    expect(zipRes.rawCount).toBe(1);
    expect(savedName).toBe('Wedding_2026_picks.zip');
    expect(savedBlob).not.toBeNull();

    const unzipped = unzipSync(new Uint8Array(await savedBlob!.arrayBuffer()));
    expect(Object.keys(unzipped).sort()).toEqual(['shot.CR3', 'shot.jpg', 'shot_1.jpg']);
    expect(new TextDecoder().decode(unzipped['shot.jpg'])).toBe('photo-one');
    expect(new TextDecoder().decode(unzipped['shot.CR3'])).toBe('raw-one');
    expect(new TextDecoder().decode(unzipped['shot_1.jpg'])).toBe('photo-two');
  });
});
