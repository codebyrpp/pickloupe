import { expect, openFolderViaWebkitInput, test } from './fixtures';

test.describe('Web PWA triage, EXIF bursts, HEIC placeholder, and persistence', () => {
  test('opens local folder, detects EXIF burst, triages/undoes/zooms, hides DINOv2 & Move, and persists session', async ({
    page,
    webEnv,
  }) => {
    // Launcher header shows GitHub link and direct desktop installer downloads
    await expect(page.getByRole('link', { name: /GitHub/i })).toHaveAttribute(
      'href',
      'https://github.com/codebyrpp/pickloupe'
    );
    await expect(page.getByRole('link', { name: /Windows/i })).toHaveAttribute(
      'href',
      /https:\/\/github\.com\/codebyrpp\/pickloupe\/releases\/download\/v.+\/PickLoupe-Setup-.+-x64\.exe$/
    );
    await expect(page.getByRole('link', { name: /macOS/i })).toHaveAttribute(
      'href',
      /https:\/\/github\.com\/codebyrpp\/pickloupe\/releases\/download\/v.+\/PickLoupe-.+-arm64\.dmg$/
    );
    await expect(page.getByRole('link', { name: /Linux/i })).toHaveAttribute(
      'href',
      /https:\/\/github\.com\/codebyrpp\/pickloupe\/releases\/download\/v.+\/PickLoupe-.+-x86_64\.AppImage$/
    );
    await expect(page.getByRole('link', { name: /Release notes/i })).toHaveAttribute(
      'href',
      'https://github.com/codebyrpp/pickloupe/releases/latest'
    );

    await openFolderViaWebkitInput(page, webEnv.photosDir);

    // TopBar keeps the GitHub link visible inside an active shoot
    await expect(page.getByRole('link', { name: /GitHub/i })).toHaveAttribute(
      'href',
      'https://github.com/codebyrpp/pickloupe'
    );

    // DINOv2 Smart Grouping button is absent in Web PWA
    await expect(page.getByTitle(/Smart visual grouping/i)).toBeHidden();

    // First image renders upright (EXIF Orientation=6 on 800x600 -> portrait naturalHeight > naturalWidth)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const img = document.querySelector('main img') as HTMLImageElement | null;
          return img && img.complete && img.naturalWidth > 0
            ? { w: img.naturalWidth, h: img.naturalHeight }
            : null;
        })
      )
      .not.toBeNull();
    const dims = await page.evaluate(() => {
      const img = document.querySelector('main img') as HTMLImageElement;
      return { w: img.naturalWidth, h: img.naturalHeight };
    });
    expect(dims.h).toBeGreaterThan(dims.w);

    // EXIF burst detected between burst-1.jpg and burst-2.jpg
    await expect(page.getByRole('button', { name: /2 similar shots/i })).toBeVisible();

    // Triage first photo keep, second maybe, undo back
    await page.keyboard.press('k');
    await expect(page.getByRole('button', { name: /1 kept/i })).toBeVisible();
    await page.keyboard.press('m');
    await expect(page.getByRole('button', { name: /Maybes\s*1/i })).toBeVisible();
    await page.keyboard.press('Control+z');
    await expect(page.getByRole('button', { name: /Maybes\s*0/i })).toBeVisible();

    // Zoom in and back to fit
    await page.keyboard.press('=');
    await expect(page.getByRole('button', { name: /\d+%/ })).toBeVisible();
    await page.keyboard.press('0');
    await expect(page.getByRole('button', { name: 'Fit', exact: true })).toBeVisible();

    // Navigate to sample.heic (last photo in set-b) -> graceful unsupported placeholder
    await page.getByRole('button', { name: 'set-b', exact: true }).click();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText(/Preview not supported in this browser/i)).toBeVisible();

    // Verify Export modal hides Move files and shows Download ZIP
    await page.getByRole('button', { name: 'Export' }).click();
    await expect(page.getByRole('button', { name: 'Move files' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Download ZIP' })).toBeVisible();
    await page.getByRole('button', { name: 'Close', exact: true }).first().click();

    // Reload and verify recent session persisted in IndexedDB
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByText('Recent shoots')).toBeVisible();
    await expect(page.getByText(/1 kept/i)).toBeVisible();
  });
});
