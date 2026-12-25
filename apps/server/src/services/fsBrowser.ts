import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FsBrowseEntry, FsBrowseResult, FsShortcut } from '@pickframe/shared';

async function isReadableDir(dirPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(dirPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

async function getWindowsDrives(): Promise<FsShortcut[]> {
  if (process.platform !== 'win32') return [];
  const drives: FsShortcut[] = [];
  for (let code = 65; code <= 90; code++) {
    const drive = `${String.fromCharCode(code)}:\\`;
    if (await isReadableDir(drive)) {
      drives.push({ label: `${String.fromCharCode(code)}:`, path: drive });
    }
  }
  return drives;
}

export async function getShortcuts(): Promise<FsShortcut[]> {
  const home = os.homedir();
  const candidates: FsShortcut[] = [
    { label: 'Pictures', path: path.join(home, 'Pictures') },
    { label: 'Desktop', path: path.join(home, 'Desktop') },
    { label: 'Downloads', path: path.join(home, 'Downloads') },
    { label: 'Home', path: home },
  ];

  const shortcuts: FsShortcut[] = [];
  for (const item of candidates) {
    if (await isReadableDir(item.path)) {
      shortcuts.push(item);
    }
  }

  const drives = await getWindowsDrives();
  shortcuts.push(...drives);

  if (process.platform !== 'win32') {
    shortcuts.push({ label: '/', path: '/' });
  }

  return shortcuts;
}

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export async function browseDirectory(requestedPath?: string): Promise<FsBrowseResult> {
  const shortcuts = await getShortcuts();
  const home = os.homedir();
  const defaultPath = (await isReadableDir(path.join(home, 'Pictures')))
    ? path.join(home, 'Pictures')
    : home;

  const target = requestedPath && requestedPath.trim().length > 0
    ? path.resolve(requestedPath)
    : defaultPath;

  const rawEntries = await fs.readdir(target, { withFileTypes: true });
  const entries: FsBrowseEntry[] = [];

  for (const entry of rawEntries) {
    if (entry.name.startsWith('.') || entry.name.startsWith('$')) continue;
    if (entry.isDirectory()) {
      entries.push({
        name: entry.name,
        path: path.join(target, entry.name),
        isDir: true,
      });
    }
  }

  entries.sort((a, b) => naturalCollator.compare(a.name, b.name));

  const parent = path.dirname(target);
  const parentPath = parent !== target ? parent : null;

  return {
    currentPath: target,
    parentPath,
    entries,
    shortcuts,
  };
}
