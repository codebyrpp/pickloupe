import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ExportRequest,
  ExportResult,
  ListFormat,
  PhotoItem,
  SessionData,
} from '@pickloupe/shared';
import type { PhotoSource } from '../sources/types.js';

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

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

async function resolveUniqueStem(
  destDir: string,
  filename: string,
  rawExt?: string
): Promise<{ mainName: string; rawName?: string }> {
  const ext = path.extname(filename);
  const stem = filename.slice(0, filename.length - ext.length);

  let attempt = 0;
  while (true) {
    const suffix = attempt === 0 ? '' : `_${attempt}`;
    const mainName = `${stem}${suffix}${ext}`;
    const rawName = rawExt ? `${stem}${suffix}${rawExt}` : undefined;
    const mainTaken = await fileExists(path.join(destDir, mainName));
    const rawTaken = rawName ? await fileExists(path.join(destDir, rawName)) : false;
    if (!mainTaken && !rawTaken) {
      return { mainName, rawName };
    }
    attempt += 1;
  }
}

export function buildFilenameList(
  photos: PhotoItem[],
  format: ListFormat,
  useRelativePath: boolean
): string {
  if (format === 'csv') {
    const header = 'filename,relative_path,subfolder,status,companion_raw';
    const rows = photos.map((p) =>
      [
        escapeCsvCell(p.filename),
        escapeCsvCell(p.relativePath),
        escapeCsvCell(p.subfolder),
        escapeCsvCell(p.status),
        escapeCsvCell(p.companionRaw?.relativePath ?? ''),
      ].join(',')
    );
    return [header, ...rows].join('\n');
  }

  return photos.map((p) => (useRelativePath ? p.relativePath : p.filename)).join('\n');
}

export async function runExport(
  session: SessionData,
  source: PhotoSource,
  request: ExportRequest
): Promise<ExportResult> {
  const allowedStatuses = new Set(request.statuses);
  const selected = session.photos.filter((p) => allowedStatuses.has(p.status));

  if (request.mode === 'list') {
    const format: ListFormat = request.listFormat ?? 'txt';
    const content = buildFilenameList(selected, format, Boolean(request.useRelativePath));
    const safeName = session.name.replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '') || 'pickloupe';
    const rawCount = selected.filter((p) => Boolean(p.companionRaw)).length;
    return {
      mode: 'list',
      count: selected.length,
      rawCount,
      listFormat: format,
      listContent: content,
      filename: `${safeName}_picks.${format}`,
      errors: [],
    };
  }

  if (!request.destinationDir || request.destinationDir.trim().length === 0) {
    throw new Error('Destination folder is required for copy or move export.');
  }

  const destRoot = path.resolve(request.destinationDir);
  const sourceRoot = path.resolve(session.folderPath);
  const normDest = process.platform === 'win32' ? destRoot.toLowerCase() : destRoot;
  const normSource = process.platform === 'win32' ? sourceRoot.toLowerCase() : sourceRoot;

  if (request.mode === 'move' && normDest === normSource) {
    throw new Error('Destination folder cannot be the same as the source folder when moving files.');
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

      const rawExt = includeRaw && photo.companionRaw ? path.extname(photo.companionRaw.filename) : undefined;
      const { mainName, rawName } = await resolveUniqueStem(targetSubdir, photo.filename, rawExt);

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
