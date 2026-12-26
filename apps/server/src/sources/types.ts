import type { ScannedShoot } from '@pickloupe/core';

export type { ScannedShoot };

export interface PhotoSource {
  readonly kind: 'local' | 'cloud';
  readonly rootIdentifier: string;
  scan(): Promise<ScannedShoot>;
  resolveAbsolutePath(relativePath: string): string;
}
