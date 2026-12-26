import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ServerConfig {
  dataDir: string;
  sessionsDir: string;
  cacheDir: string;
  addonsDir: string;
  port: number;
  host: string;
  pairingPort?: number;
  webDistDir?: string;
  clusterWorkerPath?: string;
}

export function resolveAppDataDir(override?: string): string {
  if (override && override.trim().length > 0) {
    return path.resolve(override);
  }
  if (process.env.PICKLOUPE_DATA_DIR) {
    return path.resolve(process.env.PICKLOUPE_DATA_DIR);
  }
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'pickloupe');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'pickloupe');
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(xdg, 'pickloupe');
}

export function ensureDataDirs(dataDir: string): {
  sessionsDir: string;
  cacheDir: string;
  addonsDir: string;
} {
  const sessionsDir = path.join(dataDir, 'sessions');
  const cacheDir = path.join(dataDir, 'cache');
  const addonsDir = path.join(dataDir, 'addons');
  fs.mkdirSync(sessionsDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(addonsDir, { recursive: true });
  return { sessionsDir, cacheDir, addonsDir };
}

export function loadServerConfig(overrides?: Partial<ServerConfig>): ServerConfig {
  const dataDir = resolveAppDataDir(overrides?.dataDir);
  const { sessionsDir, cacheDir, addonsDir } = ensureDataDirs(dataDir);
  const port = overrides?.port ?? Number(process.env.PICKLOUPE_PORT || 4173);
  const host = overrides?.host ?? (process.env.PICKLOUPE_HOST || '0.0.0.0');
  const pairingPort =
    overrides?.pairingPort ??
    (process.env.PICKLOUPE_PAIRING_PORT ? Number(process.env.PICKLOUPE_PAIRING_PORT) : undefined);

  return {
    dataDir,
    sessionsDir,
    cacheDir,
    addonsDir,
    port,
    host,
    pairingPort,
    webDistDir: overrides?.webDistDir,
    clusterWorkerPath: overrides?.clusterWorkerPath,
  };
}
