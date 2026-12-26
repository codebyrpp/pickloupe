import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  Layers,
  Loader2,
  Monitor,
  Moon,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  type AppSettings,
  type ClusteringAddonInfo,
  type ClusteringRunMode,
  type ClusteringSettings,
  type ClusteringStatus,
  type ClusterSensitivity,
} from '@pickloupe/shared';
import { useRuntime } from '../../runtime/RuntimeContext';
import { GITHUB_RELEASES_URL } from './GitHubIcon';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  clusteringStatus: ClusteringStatus | null;
  theme: 'dark' | 'light';
  onUpdateSettings: (patch: { clustering?: Partial<ClusteringSettings> }) => Promise<void>;
  onToggleTheme: () => void;
  onClose: () => void;
}

function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export function SettingsModal({
  open,
  settings,
  clusteringStatus,
  theme,
  onUpdateSettings,
  onToggleTheme,
  onClose,
}: SettingsModalProps) {
  const runtime = useRuntime();
  const supportsClustering = runtime.capabilities.supportsClustering;
  const [addonInfo, setAddonInfo] = useState<ClusteringAddonInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [addonBusy, setAddonBusy] = useState(false);
  const [addonError, setAddonError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const loadAddonInfo = useCallback(async () => {
    if (!supportsClustering || !runtime.fetchClusteringAddon) return;
    setLoadingInfo(true);
    try {
      const info = await runtime.fetchClusteringAddon();
      setAddonInfo(info);
    } catch (err) {
      setAddonError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingInfo(false);
    }
  }, [supportsClustering, runtime]);

  useEffect(() => {
    if (!open) {
      setConfirmRemove(false);
      setAddonError(null);
      return;
    }
    void loadAddonInfo();
  }, [open, loadAddonInfo]);

  if (!open) return null;

  const liveAddonState = clusteringStatus?.addonState ?? addonInfo?.state ?? 'not_installed';
  const isDownloading = addonBusy || liveAddonState === 'downloading';
  const isInstalled = addonInfo?.state === 'ready' || (addonInfo === null && liveAddonState === 'ready');
  const downloadPct = Math.round((clusteringStatus?.downloadProgress ?? 0) * 100);
  const estimatedLabel = formatMegabytes(addonInfo?.estimatedDownloadBytes ?? 53 * 1024 * 1024);

  const handleInstall = async () => {
    if (!runtime.installClusteringAddon) return;
    setAddonBusy(true);
    setAddonError(null);
    try {
      const next = await runtime.installClusteringAddon();
      setAddonInfo(next);
    } catch (err) {
      setAddonError(err instanceof Error ? err.message : String(err));
      await loadAddonInfo();
    } finally {
      setAddonBusy(false);
    }
  };

  const handleRemove = async () => {
    if (!runtime.removeClusteringAddon) return;
    if (!confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    setAddonBusy(true);
    setAddonError(null);
    try {
      await runtime.removeClusteringAddon();
      setConfirmRemove(false);
      await loadAddonInfo();
    } catch (err) {
      setAddonError(err instanceof Error ? err.message : String(err));
    } finally {
      setAddonBusy(false);
    }
  };

  const runMode = settings.clustering.runMode;
  const defaultSensitivity = settings.clustering.defaultSensitivity;

  const badge = (() => {
    if (isDownloading) {
      return {
        label: `Downloading ${downloadPct}%`,
        color: 'var(--accent-warm)',
        bg: 'var(--accent-warm-soft)',
      };
    }
    if (isInstalled) {
      return {
        label: 'Installed',
        color: 'var(--keep)',
        bg: 'var(--keep-bg)',
      };
    }
    if (addonInfo?.state === 'error' || addonError) {
      return {
        label: 'Error',
        color: 'var(--reject)',
        bg: 'var(--reject-bg)',
      };
    }
    return {
      label: 'Not installed',
      color: 'var(--ink-muted)',
      bg: 'var(--bg-canvas)',
    };
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(10, 9, 8, 0.72)' }}
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-popover)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4" style={{ color: 'var(--accent-warm)' }} />
            <h2 className="text-base font-semibold">Settings</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:bg-[var(--bg-elevated)]"
            style={{ color: 'var(--ink-secondary)' }}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="quiet-scroll space-y-6 overflow-y-auto p-5">
          {supportsClustering && (
          <>
          {/* Smart Grouping Add-on */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4" style={{ color: 'var(--accent-warm)' }} />
                <h3 className="text-sm font-semibold">Smart Grouping Add-on</h3>
              </div>
              <span
                className="tabular shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{ backgroundColor: badge.bg, color: badge.color }}
              >
                {badge.label}
              </span>
            </div>

            <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
              Optional add-on that groups visually similar shots right on your computer — works even
              when photos don't have timestamps. Nothing is sent to the cloud, and it isn't included
              in the base download unless you install it.
            </p>

            {isDownloading && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span style={{ color: 'var(--ink-secondary)' }}>
                    Downloading & verifying add-on…
                  </span>
                  <span className="tabular font-medium" style={{ color: 'var(--accent-warm)' }}>
                    {downloadPct}%
                  </span>
                </div>
                <div
                  className="h-2 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div
                    className="h-full transition-all"
                    style={{
                      width: `${Math.max(4, downloadPct)}%`,
                      backgroundColor: 'var(--accent-warm)',
                    }}
                  />
                </div>
              </div>
            )}

            {(addonError || (addonInfo?.state === 'error' && addonInfo.error)) && !isDownloading && (
              <p
                className="rounded-xl px-3 py-2 text-xs"
                style={{ backgroundColor: 'var(--reject-bg)', color: 'var(--reject)' }}
              >
                {addonError ?? addonInfo?.error}
              </p>
            )}

            {loadingInfo && !addonInfo ? (
              <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--ink-muted)' }}>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Checking add-on status…
              </div>
            ) : isInstalled ? (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-canvas)',
                }}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--keep)' }} />
                    <span>Smart Grouping</span>
                    {addonInfo?.installedVersion && (
                      <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                        v{addonInfo.installedVersion}
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    Ready to group similar photos on this computer
                  </p>
                </div>

                <button
                  type="button"
                  disabled={addonBusy}
                  onClick={() => void handleRemove()}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                  style={{
                    borderColor: confirmRemove ? 'var(--reject)' : 'var(--border-subtle)',
                    color: confirmRemove ? 'var(--reject)' : 'var(--ink-secondary)',
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {confirmRemove ? 'Click again to remove' : 'Remove add-on'}
                </button>
              </div>
            ) : !isDownloading ? (
              <div className="space-y-2">
                {addonInfo && !addonInfo.supported && (
                  <p className="text-xs" style={{ color: 'var(--maybe)' }}>
                    Not currently available for {addonInfo.platformKey}.
                  </p>
                )}
                <button
                  type="button"
                  disabled={Boolean(addonInfo && !addonInfo.supported)}
                  onClick={() => void handleInstall()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-40"
                  style={{
                    backgroundColor: 'var(--accent-warm)',
                    color: 'var(--accent-ink)',
                  }}
                >
                  <Download className="h-4 w-4" />
                  Install Smart Grouping (~{estimatedLabel})
                </button>
              </div>
            ) : null}
          </section>

          <div className="h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

          {/* Clustering Behavior */}
          <section className="space-y-2.5">
            <h3 className="text-sm font-semibold">When to run grouping</h3>
            <div className="space-y-2">
              {(
                [
                  {
                    value: 'auto' as ClusteringRunMode,
                    title: 'Run automatically in background',
                    badge: 'Default',
                    description:
                      'Automatically groups similar shots in the background when you open a shoot. Yields during zoom and Move exports.',
                  },
                  {
                    value: 'manual' as ClusteringRunMode,
                    title: 'Run only on request',
                    badge: null,
                    description:
                      "Saves battery and keeps things quiet. Grouping only runs when you click 'Run grouping now' in the shoot toolbar.",
                  },
                ] as const
              ).map((option) => {
                const selected = runMode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => void onUpdateSettings({ clustering: { runMode: option.value } })}
                    className="flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-colors hover:bg-[var(--bg-elevated)]"
                    style={{
                      borderColor: selected ? 'var(--accent-warm)' : 'var(--border-subtle)',
                      backgroundColor: selected ? 'var(--accent-warm-soft)' : 'var(--bg-canvas)',
                    }}
                  >
                    <span
                      className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2"
                      style={{
                        borderColor: selected ? 'var(--accent-warm)' : 'var(--border-strong)',
                      }}
                    >
                      {selected && (
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: 'var(--accent-warm)' }}
                        />
                      )}
                    </span>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold">{option.title}</span>
                        {option.badge && (
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: 'var(--bg-elevated)',
                              color: 'var(--ink-secondary)',
                            }}
                          >
                            {option.badge}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                        {option.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Default Sensitivity */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Default grouping sensitivity</h3>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Applies to newly opened shoots. You can switch presets instantaneously inside any shoot.
            </p>
            <div
              className="grid grid-cols-3 gap-1 rounded-xl border p-1"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)',
              }}
            >
              {(['strict', 'balanced', 'loose'] as ClusterSensitivity[]).map((preset) => {
                const active = defaultSensitivity === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() =>
                      void onUpdateSettings({ clustering: { defaultSensitivity: preset } })
                    }
                    className="rounded-lg px-2 py-2 text-center text-xs font-medium capitalize transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                      color: active ? 'var(--accent-warm)' : 'var(--ink-secondary)',
                    }}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          </section>

          <div className="h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />
          </>
          )}

          {/* Appearance */}
          <section className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">Appearance</h3>
              <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                Switch between dark and light viewer themes.
              </p>
            </div>
            <div
              className="flex items-center gap-1 rounded-xl border p-1"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  if (theme !== 'dark') onToggleTheme();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: theme === 'dark' ? 'var(--bg-surface)' : 'transparent',
                  color: theme === 'dark' ? 'var(--accent-warm)' : 'var(--ink-secondary)',
                }}
              >
                <Moon className="h-3.5 w-3.5" />
                Dark
              </button>
              <button
                type="button"
                onClick={() => {
                  if (theme !== 'light') onToggleTheme();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: theme === 'light' ? 'var(--bg-surface)' : 'transparent',
                  color: theme === 'light' ? 'var(--accent-warm)' : 'var(--ink-secondary)',
                }}
              >
                <Sun className="h-3.5 w-3.5" />
                Light
              </button>
            </div>
          </section>

          {runtime.capabilities.runtime === 'web' && (
            <>
              <div className="h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Monitor className="h-4 w-4" style={{ color: 'var(--accent-warm)' }} />
                  <h3 className="text-sm font-semibold">Desktop App</h3>
                </div>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                  Want automatic grouping for similar shots, iPhone photo previews, direct file
                  moving, or local Wi-Fi phone pairing? They're all included in the free PickLoupe
                  desktop app for Windows, macOS, and Linux.
                </p>
                <a
                  href={GITHUB_RELEASES_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-elevated)]"
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  Download desktop app
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </section>
            </>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border px-4 py-1.5 text-xs font-semibold hover:bg-[var(--bg-elevated)]"
            style={{
              borderColor: 'var(--border-strong)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--ink-primary)',
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
