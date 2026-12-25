import { useState } from 'react';
import {
  ChevronLeft,
  Columns2,
  Download,
  Moon,
  Smartphone,
  Sun,
  Target,
} from 'lucide-react';
import type { ActiveViewState, FilterMode, SessionData } from '@pickloupe/shared';

interface TopBarProps {
  session: SessionData;
  view: ActiveViewState;
  theme: 'dark' | 'light';
  onBack: () => void;
  onFilterChange: (filter: FilterMode, subfolder: string | null) => void;
  onSetTarget: (target: number | null) => void;
  onToggleCompare: () => void;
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
  onBack,
  onFilterChange,
  onSetTarget,
  onToggleCompare,
  onOpenPairing,
  onOpenExport,
  onToggleTheme,
}: TopBarProps) {
  const [editingTarget, setEditingTarget] = useState(false);
  const [targetDraft, setTargetDraft] = useState('');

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
