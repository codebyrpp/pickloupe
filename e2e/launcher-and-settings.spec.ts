import { expect, openTestShoot, test } from './fixtures';

test.describe('Launcher, theme, and settings', () => {
  test('renders launcher and persists theme toggle across reload', async ({ page }) => {
    await expect(
      page.getByRole('heading', { name: /Pick your favorite photos/i })
    ).toBeVisible();
    await expect(page.getByPlaceholder('Or paste a folder path...')).toBeVisible();
    await expect(page.getByRole('link', { name: /GitHub/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Get desktop app/i })).toBeHidden();

    await page.getByRole('button', { name: 'Switch to light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('persists clustering settings across reload', async ({ page, testEnv }) => {
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

    await page.getByRole('button', { name: /Run only on request/i }).click();
    await page.getByRole('button', { name: /^balanced/i }).click();
    await page.getByRole('button', { name: 'Done' }).click();

    await expect
      .poll(async () => {
        const res = await fetch(`${testEnv.baseUrl}/api/settings`);
        const body = (await res.json()) as {
          clustering: { runMode: string; defaultSensitivity: string };
        };
        return body.clustering;
      })
      .toEqual({ runMode: 'manual', defaultSensitivity: 'balanced' });

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
  });

  test('shows recent shoot on launcher return and allows deleting it', async ({
    page,
    testEnv,
  }) => {
    await openTestShoot(page, testEnv);

    await page.getByRole('button', { name: /Shoots/i }).click();
    await expect(page.getByRole('heading', { name: /Recent shoots/i })).toBeVisible();

    await page.getByTitle(/Remove from recent list/i).click();
    await expect(page.getByRole('heading', { name: /Recent shoots/i })).toBeHidden();
  });
});
