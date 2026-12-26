import { describe, expect, it } from 'vitest';
import { buildFallbackRelease, formatInstallerSize } from '../releaseLinks';

describe('releaseLinks', () => {
  it('builds direct download URLs for Windows, macOS, and Linux from version', () => {
    const release = buildFallbackRelease('0.3.1');
    expect(release.version).toBe('v0.3.1');
    expect(release.assets.windows.url).toBe(
      'https://github.com/codebyrpp/pickloupe/releases/download/v0.3.1/PickLoupe-Setup-0.3.1-x64.exe'
    );
    expect(release.assets.macos.url).toBe(
      'https://github.com/codebyrpp/pickloupe/releases/download/v0.3.1/PickLoupe-0.3.1-arm64.dmg'
    );
    expect(release.assets.linux.url).toBe(
      'https://github.com/codebyrpp/pickloupe/releases/download/v0.3.1/PickLoupe-0.3.1-x86_64.AppImage'
    );
  });

  it('normalizes version tags that already have a leading v', () => {
    const release = buildFallbackRelease('v0.4.0');
    expect(release.version).toBe('v0.4.0');
    expect(release.assets.windows.filename).toBe('PickLoupe-Setup-0.4.0-x64.exe');
  });

  it('formats installer byte sizes into rounded MB labels', () => {
    expect(formatInstallerSize(94604032)).toBe('90 MB');
    expect(formatInstallerSize(0)).toBeNull();
    expect(formatInstallerSize(undefined)).toBeNull();
  });
});
