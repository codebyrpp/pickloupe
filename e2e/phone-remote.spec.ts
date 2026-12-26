import { expect, openTestShoot, test } from './fixtures';

test.describe('Phone pairing and live remote sync', () => {
  test('pairs remote tab over WebSocket and syncs actions to desktop', async ({
    page,
    context,
    testEnv,
  }) => {
    await openTestShoot(page, testEnv);

    await page.getByRole('button', { name: /Pair phone/i }).click();
    await expect(page.getByRole('heading', { name: 'Pair your phone' })).toBeVisible();
    await expect(page.locator('img[alt="Phone pairing QR code"]')).toBeVisible();

    const pairing = (await (await fetch(`${testEnv.baseUrl}/api/pairing`)).json()) as {
      token: string;
      qrDataUrl: string;
    };
    expect(pairing.token).toBeTruthy();
    expect(pairing.qrDataUrl).toMatch(/^data:image\//);

    const remotePage = await context.newPage();
    const remoteConsoleErrors: string[] = [];
    remotePage.on('console', (msg) => {
      if (msg.type() === 'error') remoteConsoleErrors.push(msg.text());
    });

    await remotePage.goto(`${testEnv.baseUrl}/remote?token=${pairing.token}`, {
      waitUntil: 'networkidle',
    });
    await expect(remotePage.getByText(/kept/i).first()).toBeVisible();
    await expect(remotePage.getByText(/Pairing link expired/i)).toBeHidden();

    await expect(page.getByRole('button', { name: /Phone paired/i })).toBeVisible();

    const getActiveRotation = async () => {
      const active = (await (await fetch(`${testEnv.baseUrl}/api/active`)).json()) as {
        view: { activePhotoId: string };
        session: { photos: Array<{ id: string; rotation: number }> };
      };
      return active.session.photos.find((p) => p.id === active.view.activePhotoId)?.rotation ?? -1;
    };

    const beforeRotation = await getActiveRotation();
    await remotePage.getByRole('button', { name: 'Rotate photo' }).click();
    await expect.poll(getActiveRotation).toBe((beforeRotation + 90) % 360);

    await remotePage.close();
    await page.getByRole('button', { name: 'Close' }).click();
    expect(
      remoteConsoleErrors,
      `Remote console errors: ${remoteConsoleErrors.join(' | ')}`
    ).toEqual([]);
  });
});
