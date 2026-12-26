import { expect, openFolderViaWebkitInput, test } from './fixtures';

test.describe('Web PWA offline usage', () => {
  test('activates service worker, reloads offline, and triages local folder with zero errors', async ({
    page,
    context,
    webEnv,
  }) => {
    await expect
      .poll(() =>
        page.evaluate(async () => {
          if (!('serviceWorker' in navigator)) return false;
          const reg = await navigator.serviceWorker.ready;
          return Boolean(reg.active);
        })
      )
      .toBe(true);

    // Reload once online so SW controls the page
    await page.reload({ waitUntil: 'networkidle' });
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true);

    // Go offline and reload
    await context.setOffline(true);
    try {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('button', { name: /Choose photo folder/i })).toBeVisible();

      // Open local folder & triage completely offline
      await openFolderViaWebkitInput(page, webEnv.photosDir);
      await page.keyboard.press('k');
      await expect(page.getByRole('button', { name: /1 kept/i })).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });
});
