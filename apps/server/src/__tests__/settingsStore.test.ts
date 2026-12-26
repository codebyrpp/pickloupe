import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_APP_SETTINGS } from '@pickloupe/shared';
import { SettingsStore } from '../services/settingsStore.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pickloupe-settings-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('SettingsStore', () => {
  it('returns defaults when settings.json does not exist', async () => {
    const dir = await makeTempDir();
    const store = new SettingsStore(dir);
    const loaded = await store.load();
    expect(loaded).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('persists partial updates atomically and reloads across instances', async () => {
    const dir = await makeTempDir();
    const store = new SettingsStore(dir);
    await store.load();

    const updated1 = await store.update({ clustering: { runMode: 'manual' } });
    expect(updated1.clustering).toEqual({
      runMode: 'manual',
      defaultSensitivity: 'strict',
    });

    const updated2 = await store.update({ clustering: { defaultSensitivity: 'loose' } });
    expect(updated2.clustering).toEqual({
      runMode: 'manual',
      defaultSensitivity: 'loose',
    });

    const store2 = new SettingsStore(dir);
    expect(await store2.load()).toEqual({
      clustering: {
        runMode: 'manual',
        defaultSensitivity: 'loose',
      },
    });
  });

  it('ignores invalid values and recovers from corrupt JSON', async () => {
    const dir = await makeTempDir();
    const filePath = path.join(dir, 'settings.json');
    await fs.writeFile(filePath, '{not valid json', 'utf8');

    const store = new SettingsStore(dir);
    expect(await store.load()).toEqual(DEFAULT_APP_SETTINGS);

    const updated = await store.update({
      clustering: {
        // @ts-expect-error testing invalid runtime input
        runMode: 'bogus',
        // @ts-expect-error testing invalid runtime input
        defaultSensitivity: 'ultra',
      },
    });
    expect(updated).toEqual(DEFAULT_APP_SETTINGS);
  });
});
