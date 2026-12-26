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

export type ClusterSensitivity = 'strict' | 'balanced' | 'loose';

export const CLUSTER_SENSITIVITY_THRESHOLDS: Record<ClusterSensitivity, number> = {
  strict: 0.935,
  balanced: 0.915,
  loose: 0.885,
};

export interface PhotoCluster {
  id: string;
  source: 'exif' | 'dinov2';
  subfolder: string;
  photoIds: string[];
  representativePhotoId: string;
  avgSimilarity?: number;
  minSimilarity?: number;
}

export type ClusteringAddonState = 'not_installed' | 'downloading' | 'ready' | 'error';

export type ClusteringPhase = 'idle' | 'indexing' | 'clustering' | 'ready' | 'paused' | 'error';

export interface ClusteringStatus {
  addonState: ClusteringAddonState;
  phase: ClusteringPhase;
  completed: number;
  total: number;
  sensitivity: ClusterSensitivity;
  modelId?: string;
  downloadProgress?: number;
  downloadSizeBytes?: number;
  error?: string;
}

export interface ClusteringAddonInfo {
  state: ClusteringAddonState;
  platformKey: string;
  supported: boolean;
  installedVersion?: string;
  modelId?: string;
  estimatedDownloadBytes: number;
  installDir: string;
  error?: string;
}

export type ClusteringRunMode = 'auto' | 'manual';

export interface ClusteringSettings {
  runMode: ClusteringRunMode;
  defaultSensitivity: ClusterSensitivity;
}

export interface AppSettings {
  clustering: ClusteringSettings;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  clustering: {
    runMode: 'auto',
    defaultSensitivity: 'strict',
  },
};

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
  clusters: PhotoCluster[];
  clustering: ClusteringStatus;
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
  compareClusterId: string | null;
  clusterStackMode: boolean;
  phoneConnected: boolean;
  targetCount: number | null;
  canUndo: boolean;
}

export type ExportMode = 'copy' | 'move' | 'zip' | 'list';
export type ExportStructure = 'flat' | 'preserve';
export type ListFormat = 'txt' | 'csv';
export type ImageSize = 'thumb' | 'preview' | 'full';

export interface RuntimeCapabilities {
  runtime: 'server' | 'web';
  canPickNativeFolder: boolean;
  canBrowseServerFs: boolean;
  canPasteFolderPath: boolean;
  canRevealFolder: boolean;
  supportedExportModes: ExportMode[];
  supportsClustering: boolean;
  supportsSettings: boolean;
  pairingTransport: 'lan-ws' | 'webrtc';
  fsMode?: 'server' | 'fsaa' | 'webkitdirectory';
}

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

export type PairingConnectionPhase =
  | 'idle'
  | 'waiting'
  | 'connecting'
  | 'connected'
  | 'failed'
  | 'expired';

export interface PairingInfo {
  token: string;
  lanIp: string;
  candidateIps: string[];
  port: number;
  remoteUrl: string;
  qrDataUrl: string;
  phoneConnected: boolean;
  transport?: 'lan-ws' | 'webrtc';
  roomId?: string;
  expiresAt?: string;
  connectionPhase?: PairingConnectionPhase;
  error?: string;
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
  | { type: 'compare_cluster'; clusterId: string }
  | { type: 'set_cluster_sensitivity'; sensitivity: ClusterSensitivity }
  | { type: 'set_cluster_stack_mode'; enabled: boolean }
  | { type: 'control_clustering'; action: 'start' | 'pause' | 'resume' }
  | {
      type: 'keep_cluster_winner';
      clusterId?: string;
      winnerPhotoId: string;
      scope: 'visible' | 'cluster';
    }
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
  | {
      type: 'photos_updated';
      updates: Array<{
        photoId: string;
        status: TriageStatus;
        rotation: RotationDegrees;
      }>;
      counts: ShootCounts;
      canUndo: boolean;
      flash?: { photoId: string; status: TriageStatus };
    }
  | { type: 'clustering_status'; status: ClusteringStatus }
  | { type: 'clusters_updated'; clusters: PhotoCluster[]; status: ClusteringStatus }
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
