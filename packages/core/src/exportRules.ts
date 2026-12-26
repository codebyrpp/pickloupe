import type {
  ExportRequest,
  ExportResult,
  ExportStructure,
  ListFormat,
  PhotoItem,
  SessionData,
  TriageStatus,
} from '@pickloupe/shared';
import { getExtension } from './catalog.js';

export function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function selectPhotosForExport(
  photos: PhotoItem[],
  statuses: TriageStatus[]
): PhotoItem[] {
  const allowed = new Set(statuses);
  return photos.filter((p) => allowed.has(p.status));
}

export function sanitizeExportBasename(sessionName: string): string {
  return sessionName.replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '') || 'pickloupe';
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

export function buildListExportResult(
  session: Pick<SessionData, 'name' | 'photos'>,
  request: Pick<ExportRequest, 'statuses' | 'listFormat' | 'useRelativePath'>
): ExportResult {
  const selected = selectPhotosForExport(session.photos, request.statuses);
  const format: ListFormat = request.listFormat ?? 'txt';
  const content = buildFilenameList(selected, format, Boolean(request.useRelativePath));
  const safeName = sanitizeExportBasename(session.name);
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

export function resolveUniqueStemSync(
  takenPaths: Set<string>,
  targetSubdir: string,
  filename: string,
  rawExt?: string,
  options?: { caseInsensitive?: boolean }
): { mainName: string; rawName?: string } {
  const ext = getExtension(filename);
  const stem = filename.slice(0, filename.length - ext.length);
  const normalize = (p: string) => (options?.caseInsensitive ? p.toLowerCase() : p);
  const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

  let attempt = 0;
  while (true) {
    const suffix = attempt === 0 ? '' : `_${attempt}`;
    const mainName = `${stem}${suffix}${ext}`;
    const rawName = rawExt ? `${stem}${suffix}${rawExt}` : undefined;
    const mainKey = normalize(join(targetSubdir, mainName));
    const rawKey = rawName ? normalize(join(targetSubdir, rawName)) : null;
    if (!takenPaths.has(mainKey) && (!rawKey || !takenPaths.has(rawKey))) {
      takenPaths.add(mainKey);
      if (rawKey) takenPaths.add(rawKey);
      return { mainName, rawName };
    }
    attempt += 1;
  }
}

export interface PlannedFileExport {
  photo: PhotoItem;
  targetSubdir: string;
  sourceRelativePath: string;
  destRelativePath: string;
  companionRaw?: {
    sourceRelativePath: string;
    destRelativePath: string;
    filename: string;
  };
}

export function planFileExports(
  photos: PhotoItem[],
  options: {
    structure: ExportStructure;
    includeCompanionRaw: boolean;
    existingPaths?: Iterable<string>;
    caseInsensitive?: boolean;
  }
): PlannedFileExport[] {
  const normalize = (p: string) => (options.caseInsensitive ? p.toLowerCase() : p);
  const taken = new Set<string>();
  if (options.existingPaths) {
    for (const p of options.existingPaths) {
      taken.add(normalize(p));
    }
  }

  const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
  const plans: PlannedFileExport[] = [];

  for (const photo of photos) {
    const targetSubdir =
      options.structure === 'preserve' && photo.subfolder ? photo.subfolder : '';
    const rawExt =
      options.includeCompanionRaw && photo.companionRaw
        ? getExtension(photo.companionRaw.filename)
        : undefined;
    const { mainName, rawName } = resolveUniqueStemSync(
      taken,
      targetSubdir,
      photo.filename,
      rawExt,
      { caseInsensitive: options.caseInsensitive }
    );

    const destRelativePath = join(targetSubdir, mainName);
    const companionRaw =
      options.includeCompanionRaw && photo.companionRaw && rawName
        ? {
            sourceRelativePath: photo.companionRaw.relativePath,
            destRelativePath: join(targetSubdir, rawName),
            filename: photo.companionRaw.filename,
          }
        : undefined;

    plans.push({
      photo,
      targetSubdir,
      sourceRelativePath: photo.relativePath,
      destRelativePath,
      companionRaw,
    });
  }

  return plans;
}
