import { useRef, useState } from 'react';
import { ArrowRight, FolderOpen, Loader2, Moon, Settings, Sun, Trash2 } from 'lucide-react';
import type { SessionSummary } from '@pickloupe/shared';
import { useRuntime } from '../../runtime/RuntimeContext';
import { FolderBrowserModal } from './FolderBrowserModal';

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
  const [browserOpen, setBrowserOpen] = useState(false);
  const [pathInput, setPathInput] = useState('');
  const dirInputRef = useRef<HTMLInputElement | null>(null);

  const handleChooseFolder = async () => {
    if (capabilities.canPickNativeFolder && onPickNativeFolder) {
      onPickNativeFolder();
      return;
    }
    if (capabilities.runtime === 'web' && capabilities.fsMode === 'webkitdirectory') {
      dirInputRef.current?.click();
      return;
    }
    if (capabilities.canBrowseServerFs) {
      setBrowserOpen(true);
    }
  };

  return (
    <div className="flex min-h-full flex-col">
      {/* Minimal header */}
      <header className="flex items-center justify-between px-6 py-4">
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-7 w-7 items-center justify-center rounded-lg border"
            style={{
              borderColor: 'var(--border-strong)',
              backgroundColor: 'var(--bg-surface)',
            }}
          >
            <div
              className="h-3 w-3 rounded-sm"
              style={{ backgroundColor: 'var(--accent-warm)' }}
            />
          </div>
          <span className="text-base font-semibold tracking-tight">PickLoupe</span>
        </div>

        <div className="flex items-center gap-2">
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
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-6 pb-16 pt-4">
        <div className="mb-10">
          <h1 className="mb-3 text-4xl font-semibold tracking-tight sm:text-5xl">
            Pick your favorite photos without touching the folders.
          </h1>
            <p className="max-w-xl text-base leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
              {capabilities.runtime === 'web'
                ? 'Open a local photo folder directly in your browser — nothing is uploaded. Review shots side by side or from your phone, then copy, download a ZIP, or export the filename list.'
                : 'Open a photo folder on this computer, review shots side by side or from your phone over Wi-Fi, then copy, move, or export the list when you finish.'}
            </p>
        </div>

        {/* Primary launcher control */}
        <div
          className="mb-10 rounded-2xl border p-5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              disabled={opening}
              onClick={() => void handleChooseFolder()}
              className="flex shrink-0 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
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
                  className="min-w-0 flex-1 rounded-xl border px-3.5 py-2.5 text-sm"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-canvas)',
                    color: 'var(--ink-primary)',
                  }}
                />
                <button
                  type="submit"
                  disabled={opening || !pathInput.trim()}
                  className="shrink-0 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-40"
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

          {capabilities.runtime === 'web' && capabilities.fsMode === 'webkitdirectory' && (
            <p className="mt-3 text-xs" style={{ color: 'var(--ink-muted)' }}>
              Your browser does not support the File System Access API. Folders open read-only; use ZIP or filename-list export to save picks.
            </p>
          )}

          {error && (
            <p className="mt-3 text-sm" style={{ color: 'var(--reject)' }}>
              {error}
            </p>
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
                            {capabilities.runtime === 'web'
                              ? 'Re-select folder to resume'
                              : 'Folder not found'}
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
                        onClick={() => onOpenFolder(capabilities.runtime === 'web' ? s.id : s.folderPath)}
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
