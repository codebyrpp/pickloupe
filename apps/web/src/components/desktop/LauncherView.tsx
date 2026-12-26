import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Download,
  FolderOpen,
  Loader2,
  Moon,
  Settings,
  Sun,
  Trash2,
} from 'lucide-react';
import type { SessionSummary } from '@pickloupe/shared';
import { useRuntime } from '../../runtime/RuntimeContext';
import {
  buildFallbackRelease,
  detectDesktopPlatform,
  fetchLatestReleaseInstallers,
  formatInstallerSize,
  type DesktopPlatform,
  type InstallerAsset,
  type ReleaseInstallers,
} from '../../releaseLinks';
import { FolderBrowserModal } from './FolderBrowserModal';
import { GITHUB_REPO_URL, GitHubIcon } from './GitHubIcon';

interface LauncherViewProps {
  sessions: SessionSummary[];
  opening: boolean;
  error: string | null;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenFolder: (folderPath: string) => void;
  onPickNativeFolder?: () => void;
  onOpenFilesFromInput?: (files: FileList) => void;
  onDeleteSession: (id: string) => void;
}

const PLATFORM_ORDER: DesktopPlatform[] = ['windows', 'macos', 'linux'];

export function LauncherView({
  sessions,
  opening,
  error,
  theme,
  onToggleTheme,
  onOpenSettings,
  onOpenFolder,
  onPickNativeFolder,
  onOpenFilesFromInput,
  onDeleteSession,
}: LauncherViewProps) {
  const runtime = useRuntime();
  const { capabilities } = runtime;
  const isWebRuntime = capabilities.runtime === 'web';

  const [browserOpen, setBrowserOpen] = useState(false);
  const [pathInput, setPathInput] = useState('');
  const dirInputRef = useRef<HTMLInputElement | null>(null);

  const [release, setRelease] = useState<ReleaseInstallers>(() => buildFallbackRelease());
  const detectedPlatform = useMemo(
    () => (isWebRuntime ? detectDesktopPlatform() : null),
    [isWebRuntime]
  );

  useEffect(() => {
    if (!isWebRuntime) return;
    const controller = new AbortController();
    void fetchLatestReleaseInstallers(controller.signal).then((latest) => {
      if (latest) setRelease(latest);
    });
    return () => controller.abort();
  }, [isWebRuntime]);

  const primaryAsset: InstallerAsset | null = detectedPlatform
    ? release.assets[detectedPlatform]
    : null;

  const secondaryAssets: InstallerAsset[] = useMemo(() => {
    return PLATFORM_ORDER.filter((p) => p !== detectedPlatform).map((p) => release.assets[p]);
  }, [detectedPlatform, release]);

  const handleChooseFolder = async () => {
    if (capabilities.canPickNativeFolder && onPickNativeFolder) {
      onPickNativeFolder();
      return;
    }
    if (isWebRuntime && capabilities.fsMode === 'webkitdirectory') {
      dirInputRef.current?.click();
      return;
    }
    if (capabilities.canBrowseServerFs) {
      setBrowserOpen(true);
    }
  };

  const containerMaxWidth = isWebRuntime ? 'max-w-5xl' : 'max-w-3xl';

  return (
    <div className="flex min-h-full flex-col">
      {/* Header */}
      <header className="w-full px-6 py-4">
        <div
          className={`flex w-full items-center justify-between ${
            isWebRuntime ? 'mx-auto max-w-5xl' : ''
          }`}
        >
          <div className="flex items-center gap-2.5">
            <img
              src="/favicon.svg"
              alt="PickLoupe logo"
              className="h-7 w-7 shrink-0 rounded-lg border"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <span className="text-base font-semibold tracking-tight">PickLoupe</span>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border p-2 transition-colors hover:bg-[var(--bg-elevated)]"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-secondary)',
              }}
              aria-label="View PickLoupe on GitHub"
              title="View on GitHub"
            >
              <GitHubIcon className="h-4 w-4" />
            </a>

            <button
              type="button"
              onClick={onOpenSettings}
              className="rounded-lg border p-2 transition-colors hover:bg-[var(--bg-elevated)]"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-secondary)',
              }}
              title="Settings"
            >
              <Settings className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              className="rounded-lg border p-2 transition-colors hover:bg-[var(--bg-elevated)]"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-secondary)',
              }}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      <main
        className={`${
          isWebRuntime ? 'launcher-reveal pt-6 sm:pt-10' : 'pt-4'
        } mx-auto flex w-full ${containerMaxWidth} flex-1 flex-col justify-center px-6 pb-16`}
      >
        {/* Hero typography */}
        <div className={isWebRuntime ? 'mb-10 max-w-2xl' : 'mb-10'}>
          <h1
            className={
              isWebRuntime
                ? 'mb-4 font-semibold tracking-[-0.03em]'
                : 'mb-3 text-4xl font-semibold tracking-tight sm:text-5xl'
            }
            style={
              isWebRuntime
                ? {
                    fontSize: 'clamp(2.15rem, 4.4vw, 3.2rem)',
                    lineHeight: 1.08,
                  }
                : undefined
            }
          >
            Pick your favorite photos without touching the folders.
          </h1>
          <p
            className={`${isWebRuntime ? 'max-w-[54ch]' : 'max-w-xl'} text-base leading-relaxed`}
            style={{ color: 'var(--ink-secondary)' }}
          >
            {isWebRuntime
              ? 'Open a local photo folder directly in your browser — nothing is uploaded. Review shots side by side or from your phone, then copy, download a ZIP, or export the filename list.'
              : 'Open a photo folder on this computer, review shots side by side or from your phone over Wi-Fi, then copy, move, or export the list when you finish.'}
          </p>
        </div>

        {/* Main workspace: Web PWA gets viewfinder stage + direct downloads; Desktop/Server stays untouched */}
        <div
          className={
            isWebRuntime
              ? 'mb-12 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch'
              : 'mb-10'
          }
        >
          {/* Folder launcher stage */}
          <section
            aria-label="Open a photo folder"
            className={
              isWebRuntime
                ? 'loupe-frame flex flex-col justify-between rounded-xl border p-8 sm:p-9 lg:col-span-7'
                : 'rounded-2xl border p-5'
            }
            style={{
              backgroundColor: isWebRuntime ? 'var(--bg-stage)' : 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {isWebRuntime && (
              <>
                <span className="loupe-corner loupe-corner-tl" aria-hidden="true" />
                <span className="loupe-corner loupe-corner-tr" aria-hidden="true" />
                <span className="loupe-corner loupe-corner-bl" aria-hidden="true" />
                <span className="loupe-corner loupe-corner-br" aria-hidden="true" />
              </>
            )}

            <div>
              {isWebRuntime && (
                <div className="mb-6">
                  <h2 className="mb-1.5 text-lg font-semibold tracking-tight">
                    Start in this browser
                  </h2>
                  <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                    Pick a folder from your drive to begin culling right away. No account or upload
                    required.
                  </p>
                </div>
              )}

              <div className="flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  disabled={opening}
                  onClick={() => void handleChooseFolder()}
                  className={`inline-flex shrink-0 items-center justify-center gap-2 ${
                    isWebRuntime ? 'rounded-lg' : 'rounded-xl'
                  } px-5 py-3 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50`}
                  style={{
                    backgroundColor: 'var(--accent-warm)',
                    color: 'var(--accent-ink)',
                  }}
                >
                  {opening ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FolderOpen className="h-4 w-4" />
                  )}
                  Choose photo folder
                </button>

                <input
                  ref={dirInputRef}
                  type="file"
                  multiple
                  webkitdirectory=""
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0 && onOpenFilesFromInput) {
                      onOpenFilesFromInput(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />

                {capabilities.canPasteFolderPath && (
                  <form
                    className="flex min-w-0 flex-1 gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (pathInput.trim()) onOpenFolder(pathInput.trim());
                    }}
                  >
                    <input
                      type="text"
                      value={pathInput}
                      onChange={(e) => setPathInput(e.target.value)}
                      placeholder="Or paste a folder path..."
                      className="min-w-0 flex-1 rounded-lg border px-3.5 py-2.5 text-sm"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-canvas)',
                        color: 'var(--ink-primary)',
                      }}
                    />
                    <button
                      type="submit"
                      disabled={opening || !pathInput.trim()}
                      className="shrink-0 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-40"
                      style={{
                        borderColor: 'var(--border-strong)',
                        color: 'var(--ink-primary)',
                      }}
                    >
                      Open
                    </button>
                  </form>
                )}
              </div>

              {error && (
                <p className="mt-3 text-sm" style={{ color: 'var(--reject)' }}>
                  {error}
                </p>
              )}
            </div>

            {isWebRuntime && (
              <div
                className="mt-7 border-t pt-4 text-xs leading-relaxed"
                style={{
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--ink-muted)',
                }}
              >
                {capabilities.fsMode === 'webkitdirectory'
                  ? "Your browser can open folders for viewing, but can't copy files directly into another folder. You can still download a ZIP or export a filename list."
                  : 'Reads JPEG, PNG, and WebP locally in your browser. Works offline once loaded.'}
              </div>
            )}
          </section>

          {/* Direct desktop installer downloads (Web PWA only) */}
          {isWebRuntime && (
            <aside
              aria-label="Download desktop app"
              className="flex flex-col justify-between rounded-xl border p-6 sm:p-7 lg:col-span-5"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div>
                <div className="mb-2 flex items-baseline justify-between gap-3">
                  <h2 className="text-base font-semibold tracking-tight">Desktop app</h2>
                  <span
                    className="tabular text-xs font-medium"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    {release.version}
                  </span>
                </div>

                <p
                  className="mb-5 text-xs leading-relaxed"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Adds automatic visual grouping, HEIC previews, direct file moves, and local Wi-Fi
                  phone pairing.
                </p>

                {/* Primary detected-OS direct download */}
                {primaryAsset && (
                  <a
                    href={primaryAsset.url}
                    download={primaryAsset.filename}
                    className="mb-4 flex items-center justify-between gap-3 rounded-lg border px-4 py-3 transition-colors hover:bg-[var(--bg-elevated)]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--ink-primary)',
                    }}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Download
                        className="h-4 w-4 shrink-0"
                        style={{ color: 'var(--accent-warm)' }}
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">
                          Download for {primaryAsset.label}
                        </span>
                        <span
                          className="block truncate text-xs"
                          style={{ color: 'var(--ink-secondary)' }}
                        >
                          {primaryAsset.archLabel}
                        </span>
                      </span>
                    </span>
                    <span
                      className="tabular shrink-0 text-xs font-medium"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      {formatInstallerSize(primaryAsset.sizeBytes)
                        ? `${primaryAsset.extension} (${formatInstallerSize(primaryAsset.sizeBytes)})`
                        : primaryAsset.extension}
                    </span>
                  </a>
                )}

                {/* Other OS direct downloads (or all 3 if OS wasn't detected) */}
                <div>
                  {primaryAsset && (
                    <p className="mb-1.5 text-xs font-medium" style={{ color: 'var(--ink-muted)' }}>
                      Other systems
                    </p>
                  )}
                  <div
                    className="divide-y rounded-lg border"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: primaryAsset ? 'transparent' : 'var(--bg-canvas)',
                    }}
                  >
                    {secondaryAssets.map((asset) => {
                      const sizeLabel = formatInstallerSize(asset.sizeBytes);
                      return (
                        <a
                          key={asset.platform}
                          href={asset.url}
                          download={asset.filename}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm transition-colors hover:bg-[var(--bg-elevated)]"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--ink-primary)',
                          }}
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Download
                              className="h-3.5 w-3.5 shrink-0"
                              style={{ color: 'var(--ink-secondary)' }}
                            />
                            <span className="font-medium">{asset.label}</span>
                            <span
                              className="truncate text-xs"
                              style={{ color: 'var(--ink-muted)' }}
                            >
                              {asset.archLabel}
                            </span>
                          </span>
                          <span
                            className="tabular shrink-0 text-xs"
                            style={{ color: 'var(--ink-secondary)' }}
                          >
                            {sizeLabel ? `${asset.extension} (${sizeLabel})` : asset.extension}
                          </span>
                        </a>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div
                className="mt-5 flex items-center justify-between border-t pt-3.5 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <span style={{ color: 'var(--ink-muted)' }}>Free and open source</span>
                <a
                  href={release.releaseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium transition-colors hover:underline"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Release notes
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </div>
            </aside>
          )}
        </div>

        {/* Recent shoots */}
        {sessions.length > 0 && (
          <section>
            <h2
              className="mb-3 text-sm font-medium"
              style={{ color: 'var(--ink-secondary)' }}
            >
              Recent shoots
            </h2>
            <div className="space-y-2.5">
              {sessions.map((s) => {
                const total = Math.max(s.counts.total, 1);
                const keepPct = (s.counts.keep / total) * 100;
                const maybePct = (s.counts.maybe / total) * 100;
                const rejectPct = (s.counts.reject / total) * 100;
                const reviewed = s.counts.keep + s.counts.maybe + s.counts.reject;
                return (
                  <div
                    key={s.id}
                    className="group flex items-center gap-4 rounded-xl border p-4 transition-colors"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <span className="truncate font-semibold">{s.name}</span>
                        <span
                          className="tabular text-xs"
                          style={{ color: 'var(--ink-secondary)' }}
                        >
                          {s.counts.keep} kept
                          {s.targetCount ? ` / ${s.targetCount} goal` : ''}
                        </span>
                        <span
                          className="tabular text-xs"
                          style={{ color: 'var(--ink-muted)' }}
                        >
                          {reviewed} of {s.counts.total} reviewed
                        </span>
                        {!s.exists && (
                          <span className="text-xs" style={{ color: 'var(--reject)' }}>
                            {isWebRuntime ? 'Re-select folder to resume' : 'Folder not found'}
                          </span>
                        )}
                      </div>
                      <p
                        className="mb-2.5 truncate text-xs"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        {s.folderPath}
                      </p>
                      <div
                        className="flex h-1.5 w-full overflow-hidden rounded-full"
                        style={{ backgroundColor: 'var(--bg-elevated)' }}
                      >
                        <div style={{ width: `${keepPct}%`, backgroundColor: 'var(--keep)' }} />
                        <div style={{ width: `${maybePct}%`, backgroundColor: 'var(--maybe)' }} />
                        <div style={{ width: `${rejectPct}%`, backgroundColor: 'var(--reject)' }} />
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!s.exists || opening}
                        onClick={() => onOpenFolder(isWebRuntime ? s.id : s.folderPath)}
                        className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-40"
                        style={{
                          borderColor: 'var(--border-strong)',
                          color: 'var(--ink-primary)',
                        }}
                      >
                        Resume
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSession(s.id)}
                        className="rounded-lg p-2 transition-colors hover:bg-[var(--bg-elevated)]"
                        style={{ color: 'var(--ink-muted)' }}
                        title="Remove from recent list (keeps original photos untouched)"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>

      {capabilities.canBrowseServerFs && (
        <FolderBrowserModal
          open={browserOpen}
          title="Choose photo folder"
          selectLabel="Open shoot"
          onSelect={(dir) => {
            setBrowserOpen(false);
            onOpenFolder(dir);
          }}
          onClose={() => setBrowserOpen(false)}
        />
      )}
    </div>
  );
}
