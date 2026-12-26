import type { ExportRequest, ExportResult, SessionData, SessionSummary } from '@pickloupe/shared';
import type { PersistedSession } from './sessionEngine.js';

export type ImageSize = 'thumb' | 'preview' | 'full';

export interface SessionPersistencePort {
  listSessions(): Promise<SessionSummary[]>;
  loadPersisted(sessionId: string): Promise<PersistedSession | null>;
  savePersisted(persisted: PersistedSession): Promise<void>;
  deleteSession(sessionId: string): Promise<void>;
}

export interface ImageProcessorPort {
  getImage(sessionId: string, photoId: string, size: ImageSize): Promise<Uint8Array>;
  clearSessionCache(sessionId: string): Promise<void>;
}

export interface ExportExecutorPort {
  executeExport(session: SessionData, request: ExportRequest): Promise<ExportResult>;
}
