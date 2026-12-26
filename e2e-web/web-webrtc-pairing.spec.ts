import { expect, openFolderViaWebkitInput, test } from './fixtures';

test.describe('Web PWA WebRTC phone pairing', () => {
  test('pairs remote tab over WebRTC DataChannels, transfers preview image, and syncs triage/rotate/undo', async ({
    page,
    context,
    webEnv,
  }) => {
    await openFolderViaWebkitInput(page, webEnv.photosDir);

    await page.getByRole('button', { name: /Pair phone/i }).click();
    await expect(page.getByRole('heading', { name: 'Pair your phone' })).toBeVisible();
    await expect(page.locator('img[alt="Phone pairing QR code"]')).toBeVisible();

    // Extract QR remote URL (contains ?mode=webrtc&room=...#k=...)
    const remoteUrl = await page.evaluate(() => {
      const spans = Array.from(document.querySelectorAll('span'));
      const found = spans.find((s) => s.textContent?.includes('/remote?mode=webrtc'));
      return found?.textContent?.trim() ?? '';
    });
    expect(remoteUrl).toContain('/remote?mode=webrtc&room=');
    expect(remoteUrl).toContain('#k=');

    const remotePage = await context.newPage();
    const remoteErrors: string[] = [];
    remotePage.on('console', (msg) => {
      if (msg.type() === 'error') remoteErrors.push(msg.text());
    });
    remotePage.on('pageerror', (err) => remoteErrors.push(err.message));

    await remotePage.goto(remoteUrl, { waitUntil: 'networkidle' });

    // Verify WebRTC P2P connection established on both sides
    await expect(page.getByText('Phone connected and synced')).toBeVisible();
    await expect(remotePage.getByText(/kept/i).first()).toBeVisible();

    // Verify actual JPEG preview transferred over WebRTC media DataChannel
    await expect
      .poll(() =>
        remotePage.evaluate(() => {
          const imgs = Array.from(document.querySelectorAll('main img')) as HTMLImageElement[];
          return imgs.some((img) => img.complete && img.naturalWidth > 0);
        })
      )
      .toBe(true);

    // Rotate from Phone -> verify Host stage rotates
    await remotePage.getByRole('button', { name: 'Rotate photo' }).click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          Array.from(document.querySelectorAll('main img'))
            .map((img) => (img as HTMLImageElement).style.transform)
            .join(' ')
        )
      )
      .toContain('rotate(90deg)');

    // Keep from Phone -> verify Host count updates to 1 kept
    await remotePage.getByRole('button', { name: 'Keep', exact: true }).click();
    await expect(page.getByRole('button', { name: /1 kept/i })).toBeVisible();

    // Undo from Host -> verify Phone updates to 0 kept
    await page.getByRole('button', { name: 'Close', exact: true }).first().click();
    await page.keyboard.press('Control+z');
    await expect(page.getByRole('button', { name: /0 kept/i })).toBeVisible();
    await expect(remotePage.getByText(/0 kept/i).first()).toBeVisible();

    await remotePage.close();
    expect(remoteErrors, `Remote console/page errors: ${remoteErrors.join(' | ')}`).toEqual([]);
  });
});
