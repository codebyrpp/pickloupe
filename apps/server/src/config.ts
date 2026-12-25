import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ServerConfig {
  dataDir: string;
  sessionsDir: string;
  cacheDir: string;
  port: number;
  host: string;
  pairingPort?: number;
  webDistDir?: string;
}

export function resolveAppDataDir(override?: string): string {
  if (override && override.trim().length > 0) {
    return path.resolve(override);
  }
  if (process.env.PICKFRAME_DATA_DIR) {
    return path.resolve(process.env.PICKFRAME_DATA_DIR);
  }
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'pickframe');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'pickframe');
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(xdg, 'pickframe');
}

export function ensureDataDirs(dataDir: string): { sessionsDir: string; cacheDir: string } {
  const sessionsDir = path.join(dataDir, 'sessions');
  const cacheDir = path.join(dataDir, 'cache');
  fs.mkdirSync(sessionsDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  return { sessionsDir, cacheDir };
}

export function loadServerConfig(overrides?: Partial<ServerConfig>): ServerConfig {
  const dataDir = resolveAppDataDir(overrides?.dataDir);
  const { sessionsDir, cacheDir } = ensureDataDirs(dataDir);
  const port = overrides?.port ?? Number(process.env.PICKFRAME_PORT || 4173);
  const host = overrides?.host ?? (process.env.PICKFRAME_HOST || '0.0.0.0');
  const pairingPort =
    overrides?.pairingPort ??
    (process.env.PICKFRAME_PAIRING_PORT ? Number(process.env.PICKFRAME_PAIRING_PORT) : undefined);

  return {
    dataDir,
    sessionsDir,
    cacheDir,
    port,
    host,
    pairingPort,
    webDistDir: overrides?.webDistDir,
  };
}
