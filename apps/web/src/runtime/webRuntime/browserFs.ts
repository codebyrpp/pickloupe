import {
  getExtensionLower,
  isDisplayExtension,
  isRawExtension,
  shouldIgnoreEntryName,
} from '@pickloupe/core';

export interface BrowserFileEntry {
  relativePath: string;
  sizeBytes: number;
  mtimeMs: number;
  extLower: string;
  kind: 'display' | 'raw';
  file?: File;
  fileHandle?: FileSystemFileHandle;
}

export interface BrowserFolderSource {
  readonly mode: 'fsaa' | 'webkitdirectory';
  readonly name: string;
  readonly folderPath: string;
  readonly directoryHandle?: FileSystemDirectoryHandle;
  entries: Map<string, BrowserFileEntry>;
  displayEntries: BrowserFileEntry[];
  rawEntries: BrowserFileEntry[];
  getFile(relativePath: string): Promise<File>;
}

export function supportsFsaaDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

export function supportsFsaaSavePicker(): boolean {
  return typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function';
}

export async function ensureDirectoryPermission(
  handle: FileSystemDirectoryHandle,
  mode: 'read' | 'readwrite'
): Promise<boolean> {
  if (typeof handle.queryPermission !== 'function') return true;
  const current = await handle.queryPermission({ mode });
  if (current === 'granted') return true;
  if (typeof handle.requestPermission !== 'function') return false;
  const requested = await handle.requestPermission({ mode });
  return requested === 'granted';
}

export async function pickReadDirectory(): Promise<FileSystemDirectoryHandle | null> {
  if (!window.showDirectoryPicker) return null;
  try {
    return await window.showDirectoryPicker({ mode: 'read' });
  } catch (err) {
    if ((err as DOMException)?.name === 'AbortError') return null;
    throw err;
  }
}

export async function pickWriteDirectory(): Promise<FileSystemDirectoryHandle | null> {
  if (!window.showDirectoryPicker) return null;
  try {
    return await window.showDirectoryPicker({ mode: 'readwrite' });
  } catch (err) {
    if ((err as DOMException)?.name === 'AbortError') return null;
    throw err;
  }
}

export async function scanDirectoryHandle(
  rootHandle: FileSystemDirectoryHandle
): Promise<BrowserFolderSource> {
  const entries = new Map<string, BrowserFileEntry>();
  const displayEntries: BrowserFileEntry[] = [];
  const rawEntries: BrowserFileEntry[] = [];

  const walk = async (dir: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
    for await (const handle of dir.values()) {
      if (shouldIgnoreEntryName(handle.name)) continue;
      const rel = prefix ? `${prefix}/${handle.name}` : handle.name;
      if (handle.kind === 'directory') {
        await walk(handle as FileSystemDirectoryHandle, rel);
      } else if (handle.kind === 'file') {
        const extLower = getExtensionLower(handle.name);
        const isDisp = isDisplayExtension(extLower);
        const isRaw = !isDisp && isRawExtension(extLower);
        if (!isDisp && !isRaw) continue;

        const fileHandle = handle as FileSystemFileHandle;
        const file = await fileHandle.getFile();
        const item: BrowserFileEntry = {
          relativePath: rel,
          sizeBytes: file.size,
          mtimeMs: Math.round(file.lastModified),
          extLower,
          kind: isDisp ? 'display' : 'raw',
          fileHandle,
        };
        entries.set(rel, item);
        if (isDisp) displayEntries.push(item);
        else rawEntries.push(item);
      }
    }
  };

  await walk(rootHandle, '');

  return {
    mode: 'fsaa',
    name: rootHandle.name || 'Local Folder',
    folderPath: `local://${rootHandle.name || 'folder'}`,
    directoryHandle: rootHandle,
    entries,
    displayEntries,
    rawEntries,
    async getFile(relativePath: string): Promise<File> {
      const entry = entries.get(relativePath);
      if (!entry) {
        throw new Error(`File not found in folder: ${relativePath}`);
      }
      if (entry.fileHandle) {
        return entry.fileHandle.getFile();
      }
      if (entry.file) return entry.file;
      throw new Error(`File handle unavailable: ${relativePath}`);
    },
  };
}

export function scanFileList(files: FileList | File[]): BrowserFolderSource | null {
  const list = Array.from(files);
  if (list.length === 0) return null;

  const firstRel = (list[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
  const rootPrefix = firstRel.includes('/') ? firstRel.split('/')[0] : '';
  const folderName = rootPrefix || 'Selected Folder';

  const entries = new Map<string, BrowserFileEntry>();
  const displayEntries: BrowserFileEntry[] = [];
  const rawEntries: BrowserFileEntry[] = [];

  for (const file of list) {
    const rawRel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const normalized = rawRel.replace(/\\/g, '/');
    const rel =
      rootPrefix && normalized.startsWith(`${rootPrefix}/`)
        ? normalized.slice(rootPrefix.length + 1)
        : normalized;

    const segments = rel.split('/');
    if (segments.some((s) => shouldIgnoreEntryName(s))) continue;

    const extLower = getExtensionLower(file.name);
    const isDisp = isDisplayExtension(extLower);
    const isRaw = !isDisp && isRawExtension(extLower);
    if (!isDisp && !isRaw) continue;

    const item: BrowserFileEntry = {
      relativePath: rel,
      sizeBytes: file.size,
      mtimeMs: Math.round(file.lastModified),
      extLower,
      kind: isDisp ? 'display' : 'raw',
      file,
    };
    entries.set(rel, item);
    if (isDisp) displayEntries.push(item);
    else rawEntries.push(item);
  }

  return {
    mode: 'webkitdirectory',
    name: folderName,
    folderPath: `browser://${folderName}`,
    entries,
    displayEntries,
    rawEntries,
    async getFile(relativePath: string): Promise<File> {
      const entry = entries.get(relativePath);
      if (!entry?.file) {
        throw new Error(`File not found: ${relativePath}`);
      }
      return entry.file;
    },
  };
}
