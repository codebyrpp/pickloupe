import type {
  ActiveViewState,
  AppSettings,
  ClusteringAddonInfo,
  ClusteringSettings,
  ExportRequest,
  ExportResult,
  FsBrowseResult,
  PairingInfo,
  SessionData,
  SessionSummary,
} from '@pickloupe/shared';

async function readJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep default message
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export function photoUrl(
  sessionId: string,
  photoId: string,
  size: 'thumb' | 'preview' | 'full',
  token?: string | null
): string {
  const base = `/api/photos/${encodeURIComponent(sessionId)}/${encodeURIComponent(photoId)}/${size}`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export async function fetchSessions(): Promise<{
  sessions: SessionSummary[];
  activeSessionId: string | null;
}> {
  return readJsonOrThrow(await fetch('/api/sessions'));
}

export async function openFolderSession(folderPath: string): Promise<{
  session: SessionData;
  view: ActiveViewState;
}> {
  return readJsonOrThrow(
    await fetch('/api/sessions/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderPath }),
    })
  );
}

export async function closeActiveSession(): Promise<void> {
  await readJsonOrThrow(await fetch('/api/sessions/close', { method: 'POST' }));
}

export async function deleteSession(id: string): Promise<void> {
  await readJsonOrThrow(await fetch(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }));
}

export async function browseFs(dirPath?: string): Promise<FsBrowseResult> {
  const url = dirPath ? `/api/fs/browse?path=${encodeURIComponent(dirPath)}` : '/api/fs/browse';
  return readJsonOrThrow(await fetch(url));
}

export async function fetchPairing(): Promise<PairingInfo> {
  return readJsonOrThrow(await fetch('/api/pairing'));
}

export async function regeneratePairing(): Promise<PairingInfo> {
  return readJsonOrThrow(await fetch('/api/pairing/regenerate', { method: 'POST' }));
}

export async function selectPairingIp(ip: string): Promise<PairingInfo> {
  return readJsonOrThrow(
    await fetch('/api/pairing/ip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip }),
    })
  );
}

export async function executeExport(request: ExportRequest): Promise<ExportResult> {
  return readJsonOrThrow(
    await fetch('/api/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
  );
}

export async function fetchClusteringAddon(): Promise<ClusteringAddonInfo> {
  return readJsonOrThrow(await fetch('/api/clustering/addon'));
}

export async function installClusteringAddon(): Promise<ClusteringAddonInfo> {
  return readJsonOrThrow(await fetch('/api/clustering/addon/install', { method: 'POST' }));
}

export async function removeClusteringAddon(): Promise<{ ok: boolean }> {
  return readJsonOrThrow(await fetch('/api/clustering/addon', { method: 'DELETE' }));
}

export async function fetchSettings(): Promise<AppSettings> {
  return readJsonOrThrow(await fetch('/api/settings'));
}

export async function updateSettings(patch: {
  clustering?: Partial<ClusteringSettings>;
}): Promise<AppSettings> {
  return readJsonOrThrow(
    await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
  );
}
