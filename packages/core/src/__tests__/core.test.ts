import { describe, expect, it } from 'vitest';
import {
  assembleScannedShoot,
  detectBurstGroups,
  makePhotoId,
  normalizeExifData,
  shouldIgnoreEntryName,
} from '../catalog.js';
import {
  buildListExportResult,
  planFileExports,
  sanitizeExportBasename,
} from '../exportRules.js';
import {
  hydrateSession,
  MAX_UNDO_STACK,
  popUndo,
  recordBatchTriage,
  recordRotation,
  recordTriage,
} from '../sessionEngine.js';
import { SessionController } from '../sessionController.js';

describe('@pickloupe/core catalog', () => {
  it('ignores hidden/system names and normalizes EXIF dates', () => {
    expect(shouldIgnoreEntryName('.DS_Store')).toBe(true);
    expect(shouldIgnoreEntryName('Thumbs.db')).toBe(true);
    expect(shouldIgnoreEntryName('photo.jpg')).toBe(false);

    const exif = normalizeExifData({
      DateTimeOriginal: '2026:10:01 10:00:00',
      Make: ' Sony ',
      Model: ' A7IV ',
      ExifImageWidth: 6000,
      ExifImageHeight: 4000,
      Orientation: 6,
    });
    expect(exif.make).toBe('Sony');
    expect(exif.model).toBe('A7IV');
    expect(exif.width).toBe(6000);
    expect(exif.height).toBe(4000);
    expect(exif.orientation).toBe(6);
    expect(typeof exif.captureMs).toBe('number');
  });

  it('assembles photos with RAW pairing, natural sort, subfolders, and burst detection', () => {
    const base = Date.parse('2026-10-01T10:00:00.000Z');
    const shoot = assembleScannedShoot(
      [
        { relativePath: 'Set A/IMG_10.jpg', sizeBytes: 10, mtimeMs: base, exif: { captureMs: base } },
        { relativePath: 'Set A/IMG_2.jpg', sizeBytes: 10, mtimeMs: base, exif: { captureMs: base } },
        { relativePath: 'Set A/IMG_3.jpg', sizeBytes: 10, mtimeMs: base, exif: { captureMs: base + 1500 } },
        { relativePath: 'root.png', sizeBytes: 10, mtimeMs: base + 10000, exif: {} },
      ],
      [
        { relativePath: 'Set A/img_2.CR3', sizeBytes: 100 },
        { relativePath: 'root.arw', sizeBytes: 100 },
      ]
    );

    expect(shoot.photos.map((p) => p.filename)).toEqual([
      'IMG_2.jpg',
      'IMG_10.jpg',
      'IMG_3.jpg',
      'root.png',
    ]);
    expect(shoot.photos[0].id).toBe(makePhotoId('Set A/IMG_2.jpg'));
    expect(shoot.photos[0].companionRaw?.filename).toBe('img_2.CR3');
    expect(shoot.subfolders).toEqual(['', 'Set A']);
    expect(shoot.burstGroups).toHaveLength(1);
    expect(shoot.burstGroups[0].photoIds).toHaveLength(3);
  });

  it('isolates burst groups by subfolder', () => {
    const base = Date.parse('2026-10-01T10:00:00.000Z');
    const items = [
      { id: '1', filename: 'a.jpg', relativePath: 'A/a.jpg', subfolder: 'A', extension: '.jpg', sizeBytes: 1, mtimeMs: base, exif: { captureMs: base } },
      { id: '2', filename: 'b.jpg', relativePath: 'B/b.jpg', subfolder: 'B', extension: '.jpg', sizeBytes: 1, mtimeMs: base, exif: { captureMs: base + 500 } },
    ];
    expect(detectBurstGroups(items)).toHaveLength(0);
  });
});

describe('@pickloupe/core sessionEngine & sessionController', () => {
  it('hydrates sessions, caps undo stack, handles compound undo, and dispatches controller commands', async () => {
    const base = Date.parse('2026-10-01T10:00:00.000Z');
    const scanned = assembleScannedShoot(
      [
        { relativePath: '01.jpg', sizeBytes: 10, mtimeMs: base, exif: {} },
        { relativePath: '02.jpg', sizeBytes: 10, mtimeMs: base + 1000, exif: {} },
        { relativePath: '03.jpg', sizeBytes: 10, mtimeMs: base + 2000, exif: {} },
      ],
      []
    );
    const loaded = hydrateSession({
      id: 'sess1',
      name: 'Test Shoot',
      folderPath: '/test',
      scanned,
      existing: null,
    });
    const [p1, p2, p3] = loaded.data.photos;

    const controller = new SessionController();
    controller.setSession(loaded);

    // Triage with auto-advance
    const r1 = await controller.dispatch({
      type: 'triage',
      photoId: p1.id,
      status: 'keep',
      advance: true,
    });
    expect(r1.mutatedSession).toBe(true);
    expect(controller.getViewState().activePhotoId).toBe(p2.id);

    // Zoom excluded from sender
    const z1 = await controller.dispatch({ type: 'set_zoom_state', scale: 2.5, x: 0.1, y: -0.1 });
    expect(z1.excludeSender).toBe(true);
    expect(z1.mutatedSession).toBe(false);

    // Navigate resets zoom
    await controller.dispatch({ type: 'navigate', photoId: p3.id });
    expect(controller.getViewState().zoomEnabled).toBe(false);

    // Batch triage + compound undo
    recordBatchTriage(
      loaded,
      [
        { photoId: p2.id, status: 'maybe' },
        { photoId: p3.id, status: 'reject' },
      ],
      p3.id
    );
    const undone = popUndo(loaded);
    expect(undone?.photos).toHaveLength(2);
    expect(loaded.data.photos.find((p) => p.id === p2.id)?.status).toBe('unreviewed');

    // Rotation wrap + undo cap
    for (let i = 0; i < MAX_UNDO_STACK + 10; i++) {
      recordRotation(loaded, p1.id, 90, p1.id);
    }
    expect(loaded.persisted.undoStack.length).toBe(MAX_UNDO_STACK);
    recordTriage(loaded, p1.id, 'reject', p1.id);
    expect(loaded.persisted.undoStack.length).toBe(MAX_UNDO_STACK);
  });
});

describe('@pickloupe/core exportRules', () => {
  it('plans collision-free flat exports with paired RAWs and builds escaped CSV/list output', () => {
    const scanned = assembleScannedShoot(
      [
        { relativePath: 'Day1/shot.jpg', sizeBytes: 10, mtimeMs: 1, exif: {} },
        { relativePath: 'Day2/shot.jpg', sizeBytes: 10, mtimeMs: 2, exif: {} },
      ],
      [
        { relativePath: 'Day1/shot.CR3', sizeBytes: 100 },
        { relativePath: 'Day2/shot.CR3', sizeBytes: 100 },
      ]
    );
    const photos = scanned.photos.map((p) => ({
      ...p,
      status: 'keep' as const,
      rotation: 0 as const,
    }));

    const plans = planFileExports(photos, {
      structure: 'flat',
      includeCompanionRaw: true,
    });
    expect(plans.map((p) => p.destRelativePath)).toEqual(['shot.jpg', 'shot_1.jpg']);
    expect(plans.map((p) => p.companionRaw?.destRelativePath)).toEqual(['shot.CR3', 'shot_1.CR3']);

    expect(sanitizeExportBasename('Wedding / Day #1!')).toBe('Wedding_Day_1');
    const csv = buildListExportResult(
      { name: 'Wedding / Day #1!', photos },
      { statuses: ['keep'], listFormat: 'csv', useRelativePath: false }
    );
    expect(csv.filename).toBe('Wedding_Day_1_picks.csv');
    expect(csv.listContent?.split('\n')).toHaveLength(3);
  });
});
