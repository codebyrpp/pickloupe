import type {
  ActiveViewState,
  AppSettings,
  ClusteringAddonInfo,
  ClusteringSettings,
  ClusteringStatus,
  ExportRequest,
  ExportResult,
  FsBrowseResult,
  ImageSize,
  PairingInfo,
  RuntimeCapabilities,
  SessionData,
  SessionSummary,
  WsClientMessage,
  ZoomState,
} from '@pickloupe/shared';
import type { ConnectionState, TriageFlash } from '../hooks/usePickloupeSocket';

export interface PhotoSrcResult {
  src: string | null;
  status: 'idle' | 'loading' | 'ready' | 'unsupported' | 'error';
  error?: string;
}

export interface RuntimeSessionState {
  connectionState: ConnectionState;
  session: SessionData | null;
  view: ActiveViewState;
  clusteringStatus: ClusteringStatus | null;
  lastError: string | null;
  triageFlash: TriageFlash | null;
  send: (msg: WsClientMessage) => void;
  updateLocalZoom: (zoom: ZoomState) => void;
  reconnectNow: () => void;
  setSession: (session: SessionData | null) => void;
  setView: (view: ActiveViewState) => void;
}

export interface UseSessionStateOptions {
  role: 'desktop' | 'phone';
  token?: string | null;
  enabled?: boolean;
}

export interface PickloupeRuntime {
  readonly capabilities: RuntimeCapabilities;

  useSessionState(options: UseSessionStateOptions): RuntimeSessionState;

  /** Fast synchronous URL resolver used by server/Electron runtime for zero overhead. */
  resolvePhotoUrlSync?(
    sessionId: string,
    photoId: string,
    size: ImageSize,
    token?: string | null
  ): string;

  /** Async photo source resolver used by web-local (OPFS/worker) and WebRTC remote runtimes. */
  getPhotoSrc(
    sessionId: string,
    photoId: string,
    size: ImageSize,
    token?: string | null
  ): Promise<PhotoSrcResult>;

  preloadPhoto?(
    sessionId: string,
    photoId: string,
    size: ImageSize,
    token?: string | null
  ): void;

  listSessions(): Promise<SessionSummary[]>;
  openSessionFolder(folderRef: string): Promise<{ session: SessionData; view: ActiveViewState }>;
  pickAndOpenFolder?(): Promise<{ session: SessionData; view: ActiveViewState } | null>;
  openFilesFromInput?(
    files: FileList | File[]
  ): Promise<{ session: SessionData; view: ActiveViewState } | null>;
  closeSession(): Promise<void>;
  deleteSession(id: string): Promise<void>;

  browseFs?(dirPath?: string): Promise<FsBrowseResult>;

  executeExport(request: ExportRequest): Promise<ExportResult>;
  pickExportDestination?(options?: { defaultPath?: string }): Promise<string | null>;
  revealFolder?(folderPath: string): Promise<{ ok: boolean; error?: string }>;

  fetchSettings(): Promise<AppSettings>;
  updateSettings(patch: { clustering?: Partial<ClusteringSettings> }): Promise<AppSettings>;

  fetchClusteringAddon?(): Promise<ClusteringAddonInfo>;
  installClusteringAddon?(): Promise<ClusteringAddonInfo>;
  removeClusteringAddon?(): Promise<{ ok: boolean }>;

  fetchPairing(): Promise<PairingInfo>;
  regeneratePairing(): Promise<PairingInfo>;
  selectPairingIp?(ip: string): Promise<PairingInfo>;
  subscribePairing?(cb: (info: PairingInfo | null) => void): () => void;

  onExternalOpenFolder?(cb: (folderPath: string) => void): () => void;
}
