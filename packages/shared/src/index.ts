import type { ZoomState } from './zoom.js';

export * from './zoom.js';

export type TriageStatus = 'unreviewed' | 'keep' | 'maybe' | 'reject';

export type FilterMode = 'all' | 'unreviewed' | 'keep' | 'maybe' | 'reject';

export type RotationDegrees = 0 | 90 | 180 | 270;

export interface PhotoExif {
  dateTimeOriginal?: string;
  captureMs?: number;
  orientation?: number;
  make?: string;
  model?: string;
  lensModel?: string;
  iso?: number;
  fNumber?: number;
  exposureTime?: number;
  focalLength?: number;
  width?: number;
  height?: number;
}

export interface CompanionRaw {
  filename: string;
  relativePath: string;
  extension: string;
  sizeBytes: number;
}

export interface PhotoItem {
  id: string;
  filename: string;
  relativePath: string;
  /** Subfolder relative to shoot root using forward slashes; '' means root folder. */
  subfolder: string;
  extension: string;
  sizeBytes: number;
  mtimeMs: number;
  exif: PhotoExif;
  companionRaw?: CompanionRaw;
  burstGroupId?: string;
  status: TriageStatus;
  rotation: RotationDegrees;
}

export interface BurstGroup {
  id: string;
  subfolder: string;
  photoIds: string[];
  startMs: number;
  endMs: number;
}

export interface ShootCounts {
  total: number;
  unreviewed: number;
  keep: number;
  maybe: number;
  reject: number;
}

export interface SessionSummary {
  id: string;
  name: string;
  folderPath: string;
  targetCount: number | null;
  lastOpenedAt: string;
  totalPhotos: number;
  counts: ShootCounts;
  exists: boolean;
}

export interface SessionData {
  id: string;
  name: string;
  folderPath: string;
  targetCount: number | null;
  lastOpenedAt: string;
  lastActivePhotoId: string | null;
  subfolders: string[];
  photos: PhotoItem[];
  burstGroups: BurstGroup[];
  counts: ShootCounts;
  canUndo: boolean;
}

export interface ActiveViewState {
  sessionId: string | null;
  activePhotoId: string | null;
  filter: FilterMode;
  /** null means all subfolders; '' means root only; otherwise exact subfolder path. */
  subfolder: string | null;
  zoomEnabled: boolean;
  zoom: ZoomState;
  compareMode: boolean;
  comparePhotoIds: string[];
  phoneConnected: boolean;
  targetCount: number | null;
  canUndo: boolean;
}

export type ExportMode = 'copy' | 'move' | 'list';
export type ExportStructure = 'flat' | 'preserve';
export type ListFormat = 'txt' | 'csv';

export interface ExportRequest {
  sessionId: string;
  mode: ExportMode;
  statuses: TriageStatus[];
  destinationDir?: string;
  structure?: ExportStructure;
  includeCompanionRaw?: boolean;
  listFormat?: ListFormat;
  useRelativePath?: boolean;
}

export interface ExportResult {
  mode: ExportMode;
  count: number;
  rawCount: number;
  destinationDir?: string;
  listContent?: string;
  listFormat?: ListFormat;
  filename?: string;
  errors: string[];
}

export interface PairingInfo {
  token: string;
  lanIp: string;
  candidateIps: string[];
  port: number;
  remoteUrl: string;
  qrDataUrl: string;
  phoneConnected: boolean;
}

export interface FsBrowseEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface FsShortcut {
  label: string;
  path: string;
}

export interface FsBrowseResult {
  currentPath: string;
  parentPath: string | null;
  entries: FsBrowseEntry[];
  shortcuts: FsShortcut[];
}

export type WsClientMessage =
  | { type: 'triage'; photoId: string; status: TriageStatus; advance?: boolean }
  | { type: 'navigate'; photoId?: string; direction?: 'next' | 'prev' }
  | { type: 'undo' }
  | { type: 'set_zoom'; enabled: boolean }
  | { type: 'set_zoom_state'; scale: number; x: number; y: number }
  | { type: 'toggle_zoom' }
  | { type: 'rotate'; photoId: string; delta: 90 | -90 }
  | { type: 'set_filter'; filter: FilterMode; subfolder: string | null }
  | { type: 'set_target_count'; targetCount: number | null }
  | { type: 'set_compare'; enabled: boolean; photoIds?: string[] }
  | { type: 'compare_burst'; burstGroupId: string }
  | { type: 'ping' };

export type WsServerMessage =
  | { type: 'state_sync'; view: ActiveViewState; session: SessionData | null }
  | { type: 'view_update'; view: ActiveViewState }
  | {
      type: 'photo_updated';
      photoId: string;
      status: TriageStatus;
      rotation: RotationDegrees;
      counts: ShootCounts;
      canUndo: boolean;
    }
  | { type: 'phone_status'; connected: boolean }
  | { type: 'error'; message: string }
  | { type: 'pong' };

export function computeCounts(photos: Pick<PhotoItem, 'status'>[]): ShootCounts {
  const counts: ShootCounts = {
    total: photos.length,
    unreviewed: 0,
    keep: 0,
    maybe: 0,
    reject: 0,
  };
  for (const photo of photos) {
    counts[photo.status] += 1;
  }
  return counts;
}

export function getFilteredPhotos(
  photos: PhotoItem[],
  filter: FilterMode,
  subfolder: string | null
): PhotoItem[] {
  return photos.filter((photo) => {
    if (subfolder !== null && photo.subfolder !== subfolder) {
      return false;
    }
    if (filter !== 'all' && photo.status !== filter) {
      return false;
    }
    return true;
  });
}

export function normalizeRotation(deg: number): RotationDegrees {
  const normalized = ((deg % 360) + 360) % 360;
  if (normalized === 90 || normalized === 180 || normalized === 270) {
    return normalized;
  }
  return 0;
}

export function formatExposureTime(seconds?: number): string | null {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds >= 1) {
    return `${seconds >= 10 ? Math.round(seconds) : Number(seconds.toFixed(1))}s`;
  }
  return `1/${Math.round(1 / seconds)}`;
}
