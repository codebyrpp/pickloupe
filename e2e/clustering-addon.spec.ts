import { expect, openTestShoot, test } from './fixtures';

test.describe('Smart grouping add-on (DINOv2)', () => {
  test('groups similar shots, switches sensitivity, collapses stacks, and keeps winner', async ({
    page,
    testEnv,
  }) => {
    test.skip(!testEnv.hasAddon, 'DINOv2 clustering add-on not installed');

    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByText('Installed', { exact: true })).toBeVisible();
    await expect(page.getByText('Ready to group similar photos on this computer')).toBeVisible();
    await page.getByRole('button', { name: /Run only on request/i }).click();
    await page.getByRole('button', { name: 'Done' }).click();

    await openTestShoot(page, testEnv);

    await page.getByRole('button', { name: /Group shots/i }).click();
    await page.getByRole('button', { name: /Run grouping now/i }).click();

    await expect
      .poll(
        async () => {
          const res = await fetch(`${testEnv.baseUrl}/api/active`);
          const body = (await res.json()) as {
            session: {
              clustering: { phase: string; error?: string };
              clusters: unknown[];
            };
          };
          return {
            phase: body.session.clustering.phase,
            error: body.session.clustering.error ?? null,
            clusters: body.session.clusters.length,
          };
        },
        { timeout: 45_000 }
      )
      .toMatchObject({ phase: 'ready', error: null });

    const clusteredState = (await (await fetch(`${testEnv.baseUrl}/api/active`)).json()) as {
      session: { clusters: unknown[] };
    };
    expect(clusteredState.session.clusters.length).toBeGreaterThanOrEqual(2);

    for (const preset of ['strict', 'loose', 'balanced'] as const) {
      await page.getByRole('button', { name: preset, exact: true }).click();
      await expect
        .poll(async () => {
          const body = (await (await fetch(`${testEnv.baseUrl}/api/active`)).json()) as {
            session: { clustering: { sensitivity: string; error?: string } };
          };
          return body.session.clustering;
        })
        .toMatchObject({ sensitivity: preset });
    }

    // Controlled checkbox updated asynchronously over WebSocket: use click() + auto-retrying assertions
    const stackCheckbox = page.locator(
      'label:has-text("Collapse stacks in filmstrip") input[type="checkbox"]'
    );
    await stackCheckbox.click();
    await expect(stackCheckbox).toBeChecked();
    await expect
      .poll(async () => {
        const body = (await (await fetch(`${testEnv.baseUrl}/api/active`)).json()) as {
          view: { clusterStackMode: boolean };
        };
        return body.view.clusterStackMode;
      })
      .toBe(true);

    // Close popover and enter Compare on a cluster
    await page.mouse.click(200, 300);
    await page.getByRole('button', { name: /^Compare/i }).first().click();
    await expect(page.getByRole('button', { name: 'Done comparing' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep winner' }).first().click();
    await expect(page.getByRole('button', { name: 'Done comparing' })).toBeHidden();
  });
});
