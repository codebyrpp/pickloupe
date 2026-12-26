import fs from 'node:fs';
import path from 'node:path';
import { expect, openTestShoot, test } from './fixtures';

test.describe('Compare mode and export', () => {
  test('compares photos side by side and Keep winner auto-exits compare mode', async ({
    page,
    testEnv,
  }) => {
    await openTestShoot(page, testEnv);

    await page.keyboard.press('k');
    await expect(page.getByRole('button', { name: /1 kept/i })).toBeVisible();
    await expect(page.getByText('2 / 6', { exact: true })).toBeVisible();
    await page.keyboard.press('k');
    await expect(page.getByRole('button', { name: /2 kept/i })).toBeVisible();

    await page.getByRole('button', { name: /^Compare/i }).first().click();
    await expect(page.getByRole('button', { name: 'Done comparing' })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const imgs = Array.from(document.querySelectorAll('main img')) as HTMLImageElement[];
          return imgs.length >= 2 && imgs.every((img) => img.complete && img.naturalWidth > 0);
        })
      )
      .toBe(true);

    await page.getByRole('button', { name: 'Keep winner' }).first().click();
    await expect(page.getByRole('button', { name: 'Done comparing' })).toBeHidden();

    await expect
      .poll(async () => {
        const res = await fetch(`${testEnv.baseUrl}/api/active`);
        const body = (await res.json()) as {
          session: { counts: { keep: number; reject: number } };
        };
        return body.session.counts;
      })
      .toMatchObject({ reject: 1 });
  });

  test('exports filename lists (TXT/CSV) and copies picked files to disk', async ({
    page,
    testEnv,
  }) => {
    await openTestShoot(page, testEnv);

    // Keep first two photos
    await page.keyboard.press('k');
    await expect(page.getByRole('button', { name: /1 kept/i })).toBeVisible();
    await expect(page.getByText('2 / 6', { exact: true })).toBeVisible();
    await page.keyboard.press('k');
    await expect(page.getByRole('button', { name: /2 kept/i })).toBeVisible();

    await page.getByRole('button', { name: 'Export' }).click();
    await expect(page.getByRole('heading', { name: 'Export picks' })).toBeVisible();

    await page.getByRole('button', { name: 'Filename list' }).click();
    const listBox = page.locator('textarea');
    await expect(listBox).toHaveValue(/\.jpg/i);
    const txtContent = await listBox.inputValue();
    const expectedFiles = txtContent
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    expect(expectedFiles).toHaveLength(2);

    await page.getByLabel(/CSV/i).check();
    await expect(listBox).toHaveValue(/filename,relative_path,subfolder,status,companion_raw/);

    await page.getByRole('button', { name: 'Copy files' }).click();
    await page.getByPlaceholder(/Choose where to place picked photos/i).fill(testEnv.exportDir);
    await page.getByRole('button', { name: /Copy 2 picks/i }).click();
    await expect(page.getByText(/Copied 2 photos/i)).toBeVisible();

    const copiedFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else copiedFiles.push(entry.name);
      }
    };
    walk(testEnv.exportDir);
    expect(copiedFiles.sort()).toEqual([...expectedFiles].sort());

    await page.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(page.getByRole('heading', { name: 'Export picks' })).toBeHidden();
  });
});
