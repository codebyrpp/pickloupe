import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, openFolderViaWebkitInput, test } from './fixtures';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webReq = createRequire(path.resolve(__dirname, '../apps/web/package.json'));
const { unzipSync } = webReq('fflate') as typeof import('fflate');

test.describe('Web PWA exports (List, ZIP, FSAA Copy)', () => {
  test('exports filename list (TXT/CSV) and downloads real ZIP with companion RAW', async ({
    page,
    webEnv,
  }) => {
    await openFolderViaWebkitInput(page, webEnv.photosDir);

    // Keep first photo (burst-1.jpg which has burst-1.CR3)
    await page.keyboard.press('k');
    await expect(page.getByRole('button', { name: /1 kept/i })).toBeVisible();

    await page.getByRole('button', { name: 'Export' }).click();
    await expect(page.getByRole('heading', { name: 'Export picks' })).toBeVisible();

    // Filename list TXT & CSV
    await page.getByRole('button', { name: 'Filename list' }).click();
    await expect(page.locator('textarea')).toHaveValue(/burst-1\.jpg/);
    await page.getByLabel(/CSV/i).check();
    await expect(page.locator('textarea')).toHaveValue(/burst-1\.CR3/);

    // ZIP download (disable showSaveFilePicker so browser emits a normal download event)
    await page.evaluate(() => {
      (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker = undefined;
    });
    await page.getByRole('button', { name: 'Download ZIP' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download ZIP \(1\)/i }).click();
    const download = await downloadPromise;
    const zipPath = await download.path();
    expect(zipPath).toBeTruthy();

    const unzipped = unzipSync(new Uint8Array(fs.readFileSync(zipPath!)));
    expect(Object.keys(unzipped).sort()).toEqual(['set-a/burst-1.CR3', 'set-a/burst-1.jpg']);
  });

  test('copies picked photos via mocked FSAA writable directory handle', async ({
    page,
    webEnv,
  }) => {
    await page.evaluate(() => {
      const written: Record<string, number> = {};
      (window as unknown as { __copiedFiles: Record<string, number> }).__copiedFiles = written;

      const makeDir = (prefix: string): Record<string, unknown> => ({
        kind: 'directory',
        name: prefix || 'ExportDest',
        values: async function* () {},
        queryPermission: async () => 'granted',
        requestPermission: async () => 'granted',
        getDirectoryHandle: async (name: string) => makeDir(prefix ? `${prefix}/${name}` : name),
        getFileHandle: async (name: string) => {
          const full = prefix ? `${prefix}/${name}` : name;
          let size = 0;
          return {
            kind: 'file',
            name,
            createWritable: async () =>
              new WritableStream({
                write(chunk: Uint8Array) {
                  size += chunk.byteLength;
                },
                close() {
                  written[full] = size;
                },
              }),
          };
        },
        removeEntry: async () => {},
      });

      (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () =>
        makeDir('');
    });

    await openFolderViaWebkitInput(page, webEnv.photosDir);
    await page.keyboard.press('k');
    await expect(page.getByRole('button', { name: /1 kept/i })).toBeVisible();

    await page.getByRole('button', { name: 'Export' }).click();
    await page.getByRole('button', { name: 'Copy files' }).click();
    await page.getByRole('button', { name: /Copy 1 picks/i }).click();
    await expect(page.getByText(/Copied 1 photo/i)).toBeVisible();

    const copied = await page.evaluate(
      () => (window as unknown as { __copiedFiles: Record<string, number> }).__copiedFiles
    );
    expect(Object.keys(copied).sort()).toEqual(['set-a/burst-1.CR3', 'set-a/burst-1.jpg']);
    expect(copied['set-a/burst-1.jpg']).toBeGreaterThan(100);
  });
});
