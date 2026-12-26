import { Zip, ZipPassThrough } from 'fflate';
import {
  buildListExportResult,
  planFileExports,
  sanitizeExportBasename,
  selectPhotosForExport,
} from '@pickloupe/core';
import type { ExportRequest, ExportResult, SessionData } from '@pickloupe/shared';
import {
  pickWriteDirectory,
  supportsFsaaDirectoryPicker,
  supportsFsaaSavePicker,
  type BrowserFolderSource,
} from './browserFs';

async function ensureSubdir(
  root: FileSystemDirectoryHandle,
  subdir: string
): Promise<FileSystemDirectoryHandle> {
  if (!subdir) return root;
  let cur = root;
  for (const part of subdir.split('/').filter(Boolean)) {
    cur = await cur.getDirectoryHandle(part, { create: true });
  }
  return cur;
}

async function listExistingPaths(root: FileSystemDirectoryHandle): Promise<Set<string>> {
  const taken = new Set<string>();
  const walk = async (dir: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
    for await (const handle of dir.values()) {
      const rel = prefix ? `${prefix}/${handle.name}` : handle.name;
      if (handle.kind === 'directory') {
        await walk(handle as FileSystemDirectoryHandle, rel);
      } else {
        taken.add(rel.toLowerCase());
      }
    }
  };
  await walk(root, '');
  return taken;
}

async function writeFileToDir(
  root: FileSystemDirectoryHandle,
  destRelativePath: string,
  file: File
): Promise<void> {
  const slash = destRelativePath.lastIndexOf('/');
  const subdir = slash === -1 ? '' : destRelativePath.slice(0, slash);
  const filename = slash === -1 ? destRelativePath : destRelativePath.slice(slash + 1);
  const dir = await ensureSubdir(root, subdir);
  const fh = await dir.getFileHandle(filename, { create: true });
  const writable = await fh.createWritable();
  await file.stream().pipeTo(writable);
}

export async function executeBrowserExport(
  session: SessionData,
  source: BrowserFolderSource,
  request: ExportRequest,
  options?: {
    pickDestinationDir?: () => Promise<FileSystemDirectoryHandle | null>;
    saveZipBlob?: (blob: Blob, filename: string) => Promise<void>;
  }
): Promise<ExportResult> {
  if (request.mode === 'list') {
    return buildListExportResult(session, request);
  }

  if (request.mode === 'move') {
    throw new Error('Move export is not available in the Web PWA. Use Copy files or Download ZIP.');
  }

  const selected = selectPhotosForExport(session.photos, request.statuses);
  const structure = request.structure ?? 'preserve';
  const includeCompanionRaw = request.includeCompanionRaw !== false;

  if (request.mode === 'copy') {
    const picker = options?.pickDestinationDir ?? pickWriteDirectory;
    if (!options?.pickDestinationDir && !supportsFsaaDirectoryPicker()) {
      throw new Error(
        'Direct folder copy requires a browser with File System Access API support (Chrome, Edge, or Brave). Use Download ZIP instead.'
      );
    }
    const destRoot = await picker();
    if (!destRoot) {
      return {
        mode: 'copy',
        count: 0,
        rawCount: 0,
        errors: ['Destination folder selection canceled.'],
      };
    }

    const existingPaths = await listExistingPaths(destRoot);
    const plans = planFileExports(selected, {
      structure,
      includeCompanionRaw,
      existingPaths,
      caseInsensitive: true,
    });

    const errors: string[] = [];
    let count = 0;
    let rawCount = 0;

    for (const plan of plans) {
      try {
        const mainFile = await source.getFile(plan.sourceRelativePath);
        await writeFileToDir(destRoot, plan.destRelativePath, mainFile);
        count += 1;

        if (plan.companionRaw) {
          try {
            const rawFile = await source.getFile(plan.companionRaw.sourceRelativePath);
            await writeFileToDir(destRoot, plan.companionRaw.destRelativePath, rawFile);
            rawCount += 1;
          } catch (rawErr) {
            errors.push(`RAW ${plan.companionRaw.filename}: ${(rawErr as Error).message}`);
          }
        }
      } catch (err) {
        errors.push(`${plan.photo.filename}: ${(err as Error).message}`);
      }
    }

    return {
      mode: 'copy',
      count,
      rawCount,
      destinationDir: destRoot.name || 'Selected folder',
      errors,
    };
  }

  // ZIP export (store mode — photos are already compressed)
  const plans = planFileExports(selected, {
    structure,
    includeCompanionRaw,
    caseInsensitive: true,
  });

  const filename = `${sanitizeExportBasename(session.name)}_picks.zip`;
  const errors: string[] = [];
  let count = 0;
  let rawCount = 0;

  let saveWritable: FileSystemWritableFileStream | null = null;
  if (!options?.saveZipBlob && supportsFsaaSavePicker() && window.showSaveFilePicker) {
    try {
      const saveHandle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: 'ZIP Archive', accept: { 'application/zip': ['.zip'] } }],
      });
      saveWritable = await saveHandle.createWritable();
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') {
        return { mode: 'zip', count: 0, rawCount: 0, filename, errors: ['Save canceled.'] };
      }
      // Fall back to Blob download if save picker fails unexpectedly
      saveWritable = null;
    }
  }

  const chunks: Uint8Array[] = [];
  let zipError: Error | null = null;
  const writeQueue: Promise<void>[] = [];

  const zipFinished = new Promise<void>((resolve, reject) => {
    const zip = new Zip((err, data, final) => {
      if (err) {
        zipError = err;
        reject(err);
        return;
      }
      if (data && data.length > 0) {
        if (saveWritable) {
          const copy = new Uint8Array(data);
          writeQueue.push(saveWritable.write(copy));
        } else {
          chunks.push(new Uint8Array(data));
        }
      }
      if (final) resolve();
    });

    void (async () => {
      try {
        for (const plan of plans) {
          try {
            const mainFile = await source.getFile(plan.sourceRelativePath);
            const mainBytes = new Uint8Array(await mainFile.arrayBuffer());
            const entry = new ZipPassThrough(plan.destRelativePath);
            zip.add(entry);
            entry.push(mainBytes, true);
            count += 1;

            if (plan.companionRaw) {
              try {
                const rawFile = await source.getFile(plan.companionRaw.sourceRelativePath);
                const rawBytes = new Uint8Array(await rawFile.arrayBuffer());
                const rawEntry = new ZipPassThrough(plan.companionRaw.destRelativePath);
                zip.add(rawEntry);
                rawEntry.push(rawBytes, true);
                rawCount += 1;
              } catch (rawErr) {
                errors.push(`RAW ${plan.companionRaw.filename}: ${(rawErr as Error).message}`);
              }
            }
          } catch (err) {
            errors.push(`${plan.photo.filename}: ${(err as Error).message}`);
          }
        }
        zip.end();
      } catch (err) {
        zipError = err instanceof Error ? err : new Error(String(err));
        reject(zipError);
      }
    })();
  });

  await zipFinished;
  if (zipError) throw zipError;

  if (saveWritable) {
    await Promise.all(writeQueue);
    await saveWritable.close();
  } else {
    const blob = new Blob(chunks as BlobPart[], { type: 'application/zip' });
    if (options?.saveZipBlob) {
      await options.saveZipBlob(blob, filename);
    } else {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  }

  return {
    mode: 'zip',
    count,
    rawCount,
    filename,
    errors,
  };
}
