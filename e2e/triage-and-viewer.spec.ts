import { expect, openTestShoot, test } from './fixtures';

async function getActiveCounts(baseUrl: string) {
  const res = await fetch(`${baseUrl}/api/active`);
  const body = (await res.json()) as {
    session: {
      counts: { total: number; unreviewed: number; keep: number; maybe: number; reject: number };
    };
  };
  return body.session.counts;
}

test.describe('Viewer, triage, filters, rotation, and zoom', () => {
  test('opens shoot with subfolders and navigates via keyboard', async ({ page, testEnv }) => {
    await openTestShoot(page, testEnv);

    await expect(page.getByRole('button', { name: /Unreviewed\s*6/i })).toBeVisible();
    await expect(page.getByRole('button', { name: 'set-a', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'set-b', exact: true })).toBeVisible();

    await expect(page.getByText('1 / 6', { exact: true })).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('2 / 6', { exact: true })).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByText('1 / 6', { exact: true })).toBeVisible();
  });

  test('supports target goal, triage shortcuts, undo, and filter tabs', async ({
    page,
    testEnv,
  }) => {
    await openTestShoot(page, testEnv);

    await page.getByRole('button', { name: /0 kept/i }).click();
    const goalInput = page.locator('input[placeholder="Goal"]');
    await goalInput.fill('2');
    await goalInput.press('Enter');
    await expect(page.getByRole('button', { name: /0 \/ 2/i })).toBeVisible();

    // Wait for the browser UI to commit each triage + auto-advance before pressing the next shortcut
    await page.keyboard.press('k');
    await expect(page.getByRole('button', { name: /1 \/ 2/i })).toBeVisible();
    await expect(page.getByText('2 / 6', { exact: true })).toBeVisible();
    await page.keyboard.press('m');
    await expect(page.getByRole('button', { name: /Maybes\s*1/i })).toBeVisible();
    await expect(page.getByText('3 / 6', { exact: true })).toBeVisible();
    await page.keyboard.press('x');
    await expect(page.getByRole('button', { name: /Rejected\s*1/i })).toBeVisible();
    await expect
      .poll(() => getActiveCounts(testEnv.baseUrl))
      .toEqual({ total: 6, unreviewed: 3, keep: 1, maybe: 1, reject: 1 });

    await page.keyboard.press('Control+z');
    await expect
      .poll(() => getActiveCounts(testEnv.baseUrl))
      .toEqual({ total: 6, unreviewed: 4, keep: 1, maybe: 1, reject: 0 });

    await page.keyboard.press('k');
    await expect
      .poll(() => getActiveCounts(testEnv.baseUrl))
      .toEqual({ total: 6, unreviewed: 3, keep: 2, maybe: 1, reject: 0 });
    await expect(page.getByRole('button', { name: /2 \/ 2/i })).toBeVisible();

    await page.getByRole('button', { name: /Keeps\s*2/i }).click();
    await expect(page.getByText('1 / 2', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: /Maybes\s*1/i }).click();
    await expect(page.getByText('1 / 1', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: /All\s*6/i }).click();
    await page.getByRole('button', { name: 'set-a', exact: true }).click();
    await expect(page.getByText(/^\d+ \/ 4$/)).toBeVisible();
    await page.getByRole('button', { name: 'All folders', exact: true }).click();
    await expect(page.getByText(/^\d+ \/ 6$/)).toBeVisible();
  });

  test('rotates and zooms active photo via keyboard shortcuts', async ({ page, testEnv }) => {
    await openTestShoot(page, testEnv);

    await page.keyboard.press('Shift+R');
    await expect
      .poll(() =>
        page.evaluate(() =>
          Array.from(document.querySelectorAll('main img'))
            .map((img) => (img as HTMLImageElement).style.transform)
            .join(' ')
        )
      )
      .toContain('rotate(90deg)');

    await page.keyboard.press('=');
    await expect
      .poll(() =>
        page.evaluate(() => {
          const btn = Array.from(document.querySelectorAll('button')).find((el) =>
            /^\d+%$/.test(el.textContent?.trim() ?? '')
          );
          return btn ? Number.parseInt(btn.textContent!.trim(), 10) : 0;
        })
      )
      .toBeGreaterThan(100);

    await page.keyboard.press('0');
    await expect(page.getByRole('button', { name: 'Fit', exact: true })).toBeVisible();
  });
});
