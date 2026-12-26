import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildFilenameList,
  buildListExportResult,
  resolveUniqueStemSync,
  selectPhotosForExport,
} from '@pickloupe/core';
import type { ExportRequest, ExportResult, SessionData } from '@pickloupe/shared';
import type { PhotoSource } from '../sources/types.js';

export { buildFilenameList };

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function moveFileSafe(src: string, dest: string): Promise<void> {
  try {
    await fs.rename(src, dest);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV') {
      await fs.copyFile(src, dest);
      await fs.unlink(src);
    } else {
      throw err;
    }
  }
}

async function resolveUniqueStemOnDisk(
  destDir: string,
  filename: string,
  rawExt?: string
): Promise<{ mainName: string; rawName?: string }> {
  const taken = new Set<string>();
  const ext = path.extname(filename);
  const stem = filename.slice(0, filename.length - ext.length);

  let attempt = 0;
  while (true) {
    const suffix = attempt === 0 ? '' : `_${attempt}`;
    const candidateMain = `${stem}${suffix}${ext}`;
    const candidateRaw = rawExt ? `${stem}${suffix}${rawExt}` : undefined;
    const mainTaken = await fileExists(path.join(destDir, candidateMain));
    const rawTaken = candidateRaw ? await fileExists(path.join(destDir, candidateRaw)) : false;
    if (!mainTaken && !rawTaken) {
      return resolveUniqueStemSync(taken, '', candidateMain, rawExt);
    }
    attempt += 1;
  }
}

export async function runExport(
  session: SessionData,
  source: PhotoSource,
  request: ExportRequest
): Promise<ExportResult> {
  if (request.mode === 'list') {
    return buildListExportResult(session, request);
  }

  if (request.mode !== 'copy' && request.mode !== 'move') {
    throw new Error(`Export mode "${request.mode}" is not supported by the desktop server.`);
  }

  const selected = selectPhotosForExport(session.photos, request.statuses);

  if (!request.destinationDir || request.destinationDir.trim().length === 0) {
    throw new Error('Destination folder is required for copy or move export.');
  }

  const destRoot = path.resolve(request.destinationDir);
  const sourceRoot = path.resolve(session.folderPath);
  const normDest = process.platform === 'win32' ? destRoot.toLowerCase() : destRoot;
  const normSource = process.platform === 'win32' ? sourceRoot.toLowerCase() : sourceRoot;

  if (request.mode === 'move' && normDest === normSource) {
    throw new Error(
      'Destination folder cannot be the same as the source folder when moving files.'
    );
  }

  await fs.mkdir(destRoot, { recursive: true });

  const structure = request.structure ?? 'preserve';
  const includeRaw = request.includeCompanionRaw !== false;
  const errors: string[] = [];
  let exportedCount = 0;
  let exportedRawCount = 0;

  for (const photo of selected) {
    try {
      const targetSubdir =
        structure === 'preserve' && photo.subfolder
          ? path.join(destRoot, ...photo.subfolder.split('/'))
          : destRoot;

      await fs.mkdir(targetSubdir, { recursive: true });

      const rawExt =
        includeRaw && photo.companionRaw ? path.extname(photo.companionRaw.filename) : undefined;
      const { mainName, rawName } = await resolveUniqueStemOnDisk(
        targetSubdir,
        photo.filename,
        rawExt
      );

      const srcMain = source.resolveAbsolutePath(photo.relativePath);
      const destMain = path.join(targetSubdir, mainName);

      if (request.mode === 'copy') {
        await fs.copyFile(srcMain, destMain);
      } else {
        await moveFileSafe(srcMain, destMain);
      }
      exportedCount += 1;

      if (includeRaw && photo.companionRaw && rawName) {
        try {
          const srcRaw = source.resolveAbsolutePath(photo.companionRaw.relativePath);
          const destRaw = path.join(targetSubdir, rawName);
          if (request.mode === 'copy') {
            await fs.copyFile(srcRaw, destRaw);
          } else {
            await moveFileSafe(srcRaw, destRaw);
          }
          exportedRawCount += 1;
        } catch (rawErr) {
          errors.push(`RAW ${photo.companionRaw.filename}: ${(rawErr as Error).message}`);
        }
      }
    } catch (err) {
      errors.push(`${photo.filename}: ${(err as Error).message}`);
    }
  }

  return {
    mode: request.mode,
    count: exportedCount,
    rawCount: exportedRawCount,
    destinationDir: destRoot,
    errors,
  };
}
