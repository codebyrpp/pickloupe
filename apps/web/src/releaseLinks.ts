import { GITHUB_RELEASES_URL } from './components/desktop/GitHubIcon';

export type DesktopPlatform = 'windows' | 'macos' | 'linux';

export interface InstallerAsset {
  platform: DesktopPlatform;
  label: string;
  archLabel: string;
  extension: string;
  filename: string;
  url: string;
  sizeBytes?: number;
}

export interface ReleaseInstallers {
  version: string;
  releaseUrl: string;
  assets: Record<DesktopPlatform, InstallerAsset>;
}

const GITHUB_API_LATEST_RELEASE =
  'https://api.github.com/repos/codebyrpp/pickloupe/releases/latest';
const GITHUB_DOWNLOAD_BASE = 'https://github.com/codebyrpp/pickloupe/releases/download';
const CACHE_KEY = 'pickloupe_latest_release_v1';
const CACHE_TTL_MS = 30 * 60 * 1000;

export const FALLBACK_VERSION =
  typeof __PICKLOUPE_VERSION__ === 'string' && __PICKLOUPE_VERSION__.trim()
    ? __PICKLOUPE_VERSION__.trim()
    : '0.4.0';

export function buildFallbackRelease(version = FALLBACK_VERSION): ReleaseInstallers {
  const cleanVersion = version.replace(/^v/i, '');
  const tag = `v${cleanVersion}`;
  const winFile = `PickLoupe-Setup-${cleanVersion}-x64.exe`;
  const macFile = `PickLoupe-${cleanVersion}-arm64.dmg`;
  const linuxFile = `PickLoupe-${cleanVersion}-x86_64.AppImage`;

  return {
    version: tag,
    releaseUrl: GITHUB_RELEASES_URL,
    assets: {
      windows: {
        platform: 'windows',
        label: 'Windows',
        archLabel: 'x64 installer',
        extension: '.exe',
        filename: winFile,
        url: `${GITHUB_DOWNLOAD_BASE}/${tag}/${winFile}`,
      },
      macos: {
        platform: 'macos',
        label: 'macOS',
        archLabel: 'Apple Silicon',
        extension: '.dmg',
        filename: macFile,
        url: `${GITHUB_DOWNLOAD_BASE}/${tag}/${macFile}`,
      },
      linux: {
        platform: 'linux',
        label: 'Linux',
        archLabel: 'x86_64 AppImage',
        extension: '.AppImage',
        filename: linuxFile,
        url: `${GITHUB_DOWNLOAD_BASE}/${tag}/${linuxFile}`,
      },
    },
  };
}

export function detectDesktopPlatform(): DesktopPlatform | null {
  if (typeof navigator === 'undefined') return null;
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData;
  const raw = `${uaData?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase();

  if (raw.includes('iphone') || raw.includes('ipad') || raw.includes('android')) {
    return null;
  }
  if (raw.includes('win')) return 'windows';
  if (raw.includes('mac')) return 'macos';
  if (raw.includes('linux') || raw.includes('x11')) return 'linux';
  return null;
}

export function formatInstallerSize(sizeBytes?: number): string | null {
  if (!sizeBytes || sizeBytes <= 0) return null;
  const mb = sizeBytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  html_url?: string;
  assets?: Array<{
    name?: string;
    size?: number;
    browser_download_url?: string;
  }>;
}

function parseGitHubRelease(data: GitHubReleaseResponse): ReleaseInstallers | null {
  const tag = typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
  if (!tag) return null;
  const fallback = buildFallbackRelease(tag);
  const assets = Array.isArray(data.assets) ? data.assets : [];

  const findAsset = (ext: string) =>
    assets.find(
      (a) =>
        typeof a.name === 'string' &&
        typeof a.browser_download_url === 'string' &&
        a.name.toLowerCase().endsWith(ext)
    );

  const win = findAsset('.exe');
  const mac = findAsset('.dmg');
  const linux = findAsset('.appimage');

  return {
    version: tag.startsWith('v') ? tag : `v${tag}`,
    releaseUrl: typeof data.html_url === 'string' && data.html_url ? data.html_url : GITHUB_RELEASES_URL,
    assets: {
      windows: win
        ? {
            ...fallback.assets.windows,
            filename: win.name!,
            url: win.browser_download_url!,
            sizeBytes: typeof win.size === 'number' ? win.size : undefined,
          }
        : fallback.assets.windows,
      macos: mac
        ? {
            ...fallback.assets.macos,
            filename: mac.name!,
            url: mac.browser_download_url!,
            sizeBytes: typeof mac.size === 'number' ? mac.size : undefined,
          }
        : fallback.assets.macos,
      linux: linux
        ? {
            ...fallback.assets.linux,
            filename: linux.name!,
            url: linux.browser_download_url!,
            sizeBytes: typeof linux.size === 'number' ? linux.size : undefined,
          }
        : fallback.assets.linux,
    },
  };
}

function readCachedRelease(): ReleaseInstallers | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: ReleaseInstallers };
    if (!parsed.savedAt || !parsed.data || Date.now() - parsed.savedAt > CACHE_TTL_MS) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCachedRelease(data: ReleaseInstallers): void {
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // ignore storage restrictions
  }
}

export async function fetchLatestReleaseInstallers(
  signal?: AbortSignal
): Promise<ReleaseInstallers | null> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return null;
  if (!navigator.onLine) return null;

  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return null;
  }

  const cached = readCachedRelease();
  if (cached) return cached;

  try {
    const response = await fetch(GITHUB_API_LATEST_RELEASE, {
      headers: { Accept: 'application/vnd.github+json' },
      signal,
    });
    if (!response.ok) return null;
    const json = (await response.json()) as GitHubReleaseResponse;
    const parsed = parseGitHubRelease(json);
    if (parsed) writeCachedRelease(parsed);
    return parsed;
  } catch {
    return null;
  }
}
