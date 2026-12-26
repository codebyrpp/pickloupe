import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type ClusteringRunMode,
  type ClusteringSettings,
  type ClusterSensitivity,
} from '@pickloupe/shared';

function cloneSettings(settings: AppSettings): AppSettings {
  return {
    clustering: {
      runMode: settings.clustering.runMode,
      defaultSensitivity: settings.clustering.defaultSensitivity,
    },
  };
}

function isRunMode(value: unknown): value is ClusteringRunMode {
  return value === 'auto' || value === 'manual';
}

function isSensitivity(value: unknown): value is ClusterSensitivity {
  return value === 'strict' || value === 'balanced' || value === 'loose';
}

function normalizeSettings(raw: unknown): AppSettings {
  const base = cloneSettings(DEFAULT_APP_SETTINGS);
  if (!raw || typeof raw !== 'object') return base;
  const clustering = (raw as { clustering?: unknown }).clustering;
  if (!clustering || typeof clustering !== 'object') return base;

  const c = clustering as { runMode?: unknown; defaultSensitivity?: unknown };
  if (isRunMode(c.runMode)) {
    base.clustering.runMode = c.runMode;
  }
  if (isSensitivity(c.defaultSensitivity)) {
    base.clustering.defaultSensitivity = c.defaultSensitivity;
  }
  return base;
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmp, filePath);
}

export class SettingsStore {
  private readonly filePath: string;
  private current: AppSettings = cloneSettings(DEFAULT_APP_SETTINGS);
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, 'settings.json');
  }

  async load(): Promise<AppSettings> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      this.current = normalizeSettings(JSON.parse(raw));
    } catch {
      this.current = cloneSettings(DEFAULT_APP_SETTINGS);
    }
    return this.get();
  }

  get(): AppSettings {
    return cloneSettings(this.current);
  }

  async update(patch: { clustering?: Partial<ClusteringSettings> }): Promise<AppSettings> {
    const next = this.get();
    if (patch?.clustering && typeof patch.clustering === 'object') {
      if (isRunMode(patch.clustering.runMode)) {
        next.clustering.runMode = patch.clustering.runMode;
      }
      if (isSensitivity(patch.clustering.defaultSensitivity)) {
        next.clustering.defaultSensitivity = patch.clustering.defaultSensitivity;
      }
    }
    this.current = next;
    const snapshot = cloneSettings(next);
    this.writeQueue = this.writeQueue.then(
      () => atomicWriteJson(this.filePath, snapshot),
      () => atomicWriteJson(this.filePath, snapshot)
    );
    await this.writeQueue;
    return this.get();
  }

  async flushWrites(): Promise<void> {
    await this.writeQueue;
  }
}
