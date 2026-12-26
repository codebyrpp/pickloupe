import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  Columns2,
  Download,
  Layers,
  Moon,
  Pause,
  Play,
  Settings,
  Smartphone,
  Sun,
  Target,
  Trash2,
} from 'lucide-react';
import {
  type ActiveViewState,
  type ClusteringRunMode,
  type ClusterSensitivity,
  type FilterMode,
  type SessionData,
} from '@pickloupe/shared';
import { useRuntime } from '../../runtime/RuntimeContext';
import { GITHUB_REPO_URL, GitHubIcon } from './GitHubIcon';

interface TopBarProps {
  session: SessionData;
  view: ActiveViewState;
  theme: 'dark' | 'light';
  clusteringRunMode: ClusteringRunMode;
  onBack: () => void;
  onFilterChange: (filter: FilterMode, subfolder: string | null) => void;
  onSetTarget: (target: number | null) => void;
  onToggleCompare: () => void;
  onSetClusterSensitivity: (sensitivity: ClusterSensitivity) => void;
  onSetClusterStackMode: (enabled: boolean) => void;
  onControlClustering: (action: 'start' | 'pause' | 'resume') => void;
  onOpenSettings: () => void;
  onOpenPairing: () => void;
  onOpenExport: () => void;
  onToggleTheme: () => void;
}

const FILTER_TABS: { key: FilterMode; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'unreviewed', label: 'Unreviewed' },
  { key: 'keep', label: 'Keeps' },
  { key: 'maybe', label: 'Maybes' },
  { key: 'reject', label: 'Rejected' },
];

export function TopBar({
  session,
  view,
  theme,
  clusteringRunMode,
  onBack,
  onFilterChange,
  onSetTarget,
  onToggleCompare,
  onSetClusterSensitivity,
  onSetClusterStackMode,
  onControlClustering,
  onOpenSettings,
  onOpenPairing,
  onOpenExport,
  onToggleTheme,
}: TopBarProps) {
  const runtime = useRuntime();
  const { capabilities } = runtime;
  const [editingTarget, setEditingTarget] = useState(false);
  const [targetDraft, setTargetDraft] = useState('');
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [addonBusy, setAddonBusy] = useState(false);
  const [addonError, setAddonError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const groupsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!groupsOpen) {
      setConfirmRemove(false);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      if (groupsRef.current && !groupsRef.current.contains(e.target as Node)) {
        setGroupsOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [groupsOpen]);

  const clustering = session.clustering;
  const groupCount = session.clusters.length;
  const isDownloading = clustering.addonState === 'downloading' || addonBusy;
  const isAddonReady = clustering.addonState === 'ready';
  const downloadPct = Math.round((clustering.downloadProgress ?? 0) * 100);
  const indexPct =
    clustering.total > 0 ? Math.min(100, Math.round((clustering.completed / clustering.total) * 100)) : 0;

  const groupsLabel = (() => {
    if (isDownloading) return `Downloading ${downloadPct}%`;
    if (!isAddonReady) return 'Groups';
    if (clustering.phase === 'indexing' || clustering.phase === 'clustering') {
      return `Grouping ${clustering.completed}/${clustering.total}`;
    }
    if (clustering.phase === 'paused') {
      return `Paused (${clustering.completed}/${clustering.total})`;
    }
    if (clustering.phase === 'ready') {
      return `${groupCount} ${groupCount === 1 ? 'group' : 'groups'}`;
    }
    if (clustering.phase === 'idle') {
      return 'Group shots';
    }
    return 'Groups';
  })();

  const handleInstallAddon = async () => {
    if (!runtime.installClusteringAddon) return;
    setAddonBusy(true);
    setAddonError(null);
    try {
      await runtime.installClusteringAddon();
    } catch (err) {
      setAddonError(err instanceof Error ? err.message : String(err));
    } finally {
      setAddonBusy(false);
    }
  };

  const handleRemoveAddon = async () => {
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
    } catch (err) {
      setAddonError(err instanceof Error ? err.message : String(err));
    } finally {
      setAddonBusy(false);
    }
  };

  const countFor = (key: FilterMode): number => {
    if (key === 'all') return session.counts.total;
    return session.counts[key];
  };

  const startTargetEdit = () => {
    setTargetDraft(view.targetCount ? String(view.targetCount) : '');
    setEditingTarget(true);
  };

  const commitTarget = () => {
    setEditingTarget(false);
    const trimmed = targetDraft.trim();
    if (!trimmed) {
      onSetTarget(null);
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      onSetTarget(Math.round(parsed));
    }
  };

  const goalMet = view.targetCount !== null && session.counts.keep >= view.targetCount;
  const hasMultipleSubfolders = session.subfolders.length > 1;

  return (
    <header
      className="shrink-0 border-b"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        {/* Left: Back + Title + Target */}
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-[var(--bg-elevated)]"
            style={{ color: 'var(--ink-secondary)' }}
            title="Back to shoots"
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Shoots</span>
          </button>

          <div
            className="h-4 w-px shrink-0"
            style={{ backgroundColor: 'var(--border-subtle)' }}
          />

          <h1 className="truncate text-sm font-semibold sm:text-base">{session.name}</h1>

          {editingTarget ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitTarget();
              }}
              className="flex items-center gap-1"
            >
              <input
                autoFocus
                type="number"
                min={1}
                value={targetDraft}
                onChange={(e) => setTargetDraft(e.target.value)}
                onBlur={commitTarget}
                placeholder="Goal"
                className="tabular w-16 rounded-md border px-2 py-0.5 text-xs"
                style={{
                  borderColor: 'var(--accent-warm)',
                  backgroundColor: 'var(--bg-canvas)',
                  color: 'var(--ink-primary)',
                }}
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={startTargetEdit}
              className="tabular flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors hover:bg-[var(--bg-elevated)]"
              style={{
                borderColor: goalMet ? 'var(--keep)' : 'var(--border-subtle)',
                backgroundColor: goalMet ? 'var(--keep-bg)' : 'var(--bg-canvas)',
                color: goalMet ? 'var(--keep)' : 'var(--ink-secondary)',
              }}
              title="Click to set a pick goal"
            >
              <Target className="h-3 w-3" />
              {view.targetCount
                ? `${session.counts.keep} / ${view.targetCount}`
                : `${session.counts.keep} kept`}
            </button>
          )}
        </div>

        {/* Center: Filter tabs */}
        <nav className="flex items-center gap-1 overflow-x-auto" aria-label="Filter photos">
          {FILTER_TABS.map((tab) => {
            const active = view.filter === tab.key;
            const accentColor =
              tab.key === 'keep'
                ? 'var(--keep)'
                : tab.key === 'maybe'
                  ? 'var(--maybe)'
                  : tab.key === 'reject'
                    ? 'var(--reject)'
                    : 'var(--ink-primary)';
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => onFilterChange(tab.key, view.subfolder)}
                className="flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                  color: active ? accentColor : 'var(--ink-secondary)',
                }}
              >
                <span>{tab.label}</span>
                <span className="tabular opacity-75">{countFor(tab.key)}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Actions */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Smart Grouping popover */}
          {capabilities.supportsClustering && (
          <div className="relative" ref={groupsRef}>
            <button
              type="button"
              onClick={() => setGroupsOpen((v) => !v)}
              className="tabular flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-elevated)]"
              style={{
                borderColor:
                  view.clusterStackMode || (isAddonReady && clustering.phase === 'indexing')
                    ? 'var(--accent-warm)'
                    : 'var(--border-subtle)',
                backgroundColor: view.clusterStackMode ? 'var(--accent-warm-soft)' : 'transparent',
                color:
                  view.clusterStackMode || (isAddonReady && clustering.phase === 'indexing')
                    ? 'var(--accent-warm)'
                    : 'var(--ink-primary)',
              }}
              title="Smart visual grouping"
            >
              <Layers className="h-3.5 w-3.5" />
              <span className="hidden md:inline">{groupsLabel}</span>
            </button>

            {groupsOpen && (
              <div
                className="absolute right-0 top-full z-40 mt-2 w-72 rounded-xl border p-3.5 shadow-2xl"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--ink-primary)',
                }}
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold">Smart Grouping</span>
                  <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    On this computer
                  </span>
                </div>

                {isDownloading ? (
                  <div className="space-y-2">
                    <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                      Downloading optional grouping add-on… {downloadPct}%
                    </p>
                    <div
                      className="h-1.5 w-full overflow-hidden rounded-full"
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
                ) : !isAddonReady ? (
                  <div className="space-y-2.5">
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                      Group visually similar shots right on your computer — works even when photos don't have timestamps.
                    </p>
                    {(addonError || clustering.error) && (
                      <p className="rounded-lg px-2 py-1.5 text-[11px]" style={{ backgroundColor: 'var(--reject-bg)', color: 'var(--reject)' }}>
                        {addonError ?? clustering.error}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleInstallAddon()}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-opacity hover:opacity-90"
                      style={{
                        backgroundColor: 'var(--accent-warm)',
                        color: 'var(--accent-ink)',
                      }}
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Smart Grouping (~53 MB)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setGroupsOpen(false);
                        onOpenSettings();
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-elevated)]"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--ink-secondary)' }}
                    >
                      <Settings className="h-3 w-3" />
                      Settings
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* Status & progress */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="tabular" style={{ color: 'var(--ink-secondary)' }}>
                          {clustering.phase === 'ready'
                            ? `${groupCount} similar ${groupCount === 1 ? 'group' : 'groups'} found`
                            : clustering.phase === 'clustering'
                              ? 'Finalizing groups…'
                              : clustering.phase === 'paused'
                                ? `Paused (${clustering.completed}/${clustering.total})`
                                : clustering.phase === 'error'
                                  ? 'Grouping error'
                                  : clustering.phase === 'idle'
                                    ? clusteringRunMode === 'manual'
                                      ? 'Ready (on request)'
                                      : 'Waiting to start'
                                    : `Analyzing ${clustering.completed}/${clustering.total}`}
                        </span>
                        {(clustering.phase === 'indexing' || clustering.phase === 'paused') && (
                          <button
                            type="button"
                            onClick={() =>
                              onControlClustering(clustering.phase === 'paused' ? 'resume' : 'pause')
                            }
                            className="flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--bg-elevated)]"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          >
                            {clustering.phase === 'paused' ? (
                              <>
                                <Play className="h-3 w-3" /> Resume
                              </>
                            ) : (
                              <>
                                <Pause className="h-3 w-3" /> Pause
                              </>
                            )}
                          </button>
                        )}
                      </div>
                      {clustering.phase === 'idle' && (
                        <button
                          type="button"
                          onClick={() => onControlClustering('start')}
                          className="flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-opacity hover:opacity-90"
                          style={{
                            backgroundColor: 'var(--accent-warm)',
                            color: 'var(--accent-ink)',
                          }}
                        >
                          <Play className="h-3.5 w-3.5" />
                          Run grouping now
                        </button>
                      )}
                      {clustering.phase === 'error' && (
                        <button
                          type="button"
                          onClick={() => onControlClustering('start')}
                          className="flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-elevated)]"
                          style={{ borderColor: 'var(--border-strong)', color: 'var(--ink-primary)' }}
                        >
                          <Play className="h-3.5 w-3.5" />
                          Retry grouping
                        </button>
                      )}
                      {(clustering.phase === 'indexing' ||
                        clustering.phase === 'paused' ||
                        clustering.phase === 'clustering') && (
                        <div
                          className="h-1.5 w-full overflow-hidden rounded-full"
                          style={{ backgroundColor: 'var(--bg-canvas)' }}
                        >
                          <div
                            className="h-full transition-all"
                            style={{
                              width: `${Math.max(3, indexPct)}%`,
                              backgroundColor: 'var(--accent-warm)',
                            }}
                          />
                        </div>
                      )}
                      {clustering.phase === 'error' && clustering.error && (
                        <p className="rounded-lg px-2 py-1 text-[11px]" style={{ backgroundColor: 'var(--reject-bg)', color: 'var(--reject)' }}>
                          {clustering.error}
                        </p>
                      )}
                    </div>

                    {/* Sensitivity presets */}
                    <div className="space-y-1">
                      <span className="text-[11px] font-medium" style={{ color: 'var(--ink-muted)' }}>
                        Grouping sensitivity
                      </span>
                      <div
                        className="grid grid-cols-3 gap-1 rounded-lg p-1"
                        style={{ backgroundColor: 'var(--bg-canvas)' }}
                      >
                        {(['strict', 'balanced', 'loose'] as ClusterSensitivity[]).map((preset) => {
                          const active = clustering.sensitivity === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => onSetClusterSensitivity(preset)}
                              className="rounded-md px-2 py-1 text-center text-[11px] font-medium capitalize transition-colors"
                              style={{
                                backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                                color: active ? 'var(--accent-warm)' : 'var(--ink-secondary)',
                              }}
                              title={
                                preset === 'strict'
                                  ? 'Only very close matches'
                                  : preset === 'balanced'
                                    ? 'Balanced matching'
                                    : 'Broader matching'
                              }
                            >
                              {preset}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Collapse stacks toggle */}
                    <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                      <span style={{ color: 'var(--ink-secondary)' }}>Collapse stacks in filmstrip</span>
                      <input
                        type="checkbox"
                        checked={view.clusterStackMode}
                        onChange={(e) => onSetClusterStackMode(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--accent-warm)]"
                      />
                    </label>

                    {/* Footer actions */}
                    <div
                      className="flex items-center justify-between border-t pt-2"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <button
                        type="button"
                        onClick={() => void handleRemoveAddon()}
                        className="flex items-center gap-1 text-[11px] transition-colors hover:opacity-90"
                        style={{
                          color: confirmRemove ? 'var(--reject)' : 'var(--ink-muted)',
                        }}
                      >
                        <Trash2 className="h-3 w-3" />
                        {confirmRemove ? 'Click again to remove' : 'Remove add-on'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setGroupsOpen(false);
                          onOpenSettings();
                        }}
                        className="flex items-center gap-1 text-[11px] transition-colors hover:opacity-90"
                        style={{ color: 'var(--ink-secondary)' }}
                      >
                        <Settings className="h-3 w-3" />
                        Settings
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          )}

          <button
            type="button"
            onClick={onToggleCompare}
            className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-elevated)]"
            style={{
              borderColor: view.compareMode ? 'var(--accent-warm)' : 'var(--border-subtle)',
              backgroundColor: view.compareMode ? 'var(--accent-warm-soft)' : 'transparent',
              color: view.compareMode ? 'var(--accent-warm)' : 'var(--ink-primary)',
            }}
            title="Compare side by side (C)"
          >
            <Columns2 className="h-3.5 w-3.5" />
            <span className="hidden md:inline">
              {view.compareMode ? `Compare (${view.comparePhotoIds.length})` : 'Compare'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenPairing}
            className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-elevated)]"
            style={{
              borderColor: view.phoneConnected ? 'var(--keep)' : 'var(--border-subtle)',
              backgroundColor: view.phoneConnected ? 'var(--keep-bg)' : 'transparent',
              color: view.phoneConnected ? 'var(--keep)' : 'var(--ink-primary)',
            }}
            title="Pair your phone over Wi-Fi"
          >
            <Smartphone className="h-3.5 w-3.5" />
            <span className="hidden md:inline">
              {view.phoneConnected ? 'Phone paired' : 'Pair phone'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="rounded-lg border p-1.5 transition-colors hover:bg-[var(--bg-elevated)]"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--ink-secondary)',
            }}
            title="Settings"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="rounded-lg border p-1.5 transition-colors hover:bg-[var(--bg-elevated)]"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--ink-secondary)',
            }}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-lg border p-1.5 transition-colors hover:bg-[var(--bg-elevated)]"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--ink-secondary)',
            }}
            aria-label="View PickLoupe on GitHub"
            title="View on GitHub"
          >
            <GitHubIcon className="h-3.5 w-3.5" />
          </a>

          <button
            type="button"
            onClick={onOpenExport}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--accent-warm)',
              color: 'var(--accent-ink)',
            }}
            title="Export picks (E)"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export</span>
          </button>
        </div>
      </div>

      {/* Subfolder filter row (only shown when shoot has multiple folders) */}
      {hasMultipleSubfolders && (
        <div
          className="quiet-scroll flex items-center gap-1.5 overflow-x-auto border-t px-4 py-1.5"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
        >
          <span className="mr-1 shrink-0 text-xs" style={{ color: 'var(--ink-muted)' }}>
            Folders
          </span>
          <button
            type="button"
            onClick={() => onFilterChange(view.filter, null)}
            className="shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors"
            style={{
              backgroundColor: view.subfolder === null ? 'var(--accent-warm-soft)' : 'transparent',
              color: view.subfolder === null ? 'var(--accent-warm)' : 'var(--ink-secondary)',
            }}
          >
            All folders
          </button>
          {session.subfolders.map((sub) => {
            const active = view.subfolder === sub;
            return (
              <button
                key={sub || '__root__'}
                type="button"
                onClick={() => onFilterChange(view.filter, sub)}
                className="shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: active ? 'var(--accent-warm-soft)' : 'transparent',
                  color: active ? 'var(--accent-warm)' : 'var(--ink-secondary)',
                }}
              >
                {sub === '' ? 'Root' : sub}
              </button>
            );
          })}
        </div>
      )}
    </header>
  );
}
