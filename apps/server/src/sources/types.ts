import type { BurstGroup, PhotoItem } from '@pickframe/shared';

export interface ScannedShoot {
  photos: Omit<PhotoItem, 'status' | 'rotation'>[];
  subfolders: string[];
  burstGroups: BurstGroup[];
}

export interface PhotoSource {
  readonly kind: 'local' | 'cloud';
  readonly rootIdentifier: string;
  scan(): Promise<ScannedShoot>;
  resolveAbsolutePath(relativePath: string): string;
}
