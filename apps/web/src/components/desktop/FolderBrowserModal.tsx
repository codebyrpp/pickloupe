import { useEffect, useState } from 'react';
import { ArrowUp, Folder, HardDrive, Loader2, X } from 'lucide-react';
import type { FsBrowseResult } from '@pickloupe/shared';
import { useRuntime } from '../../runtime/RuntimeContext';

interface FolderBrowserModalProps {
  open: boolean;
  title?: string;
  initialPath?: string;
  selectLabel?: string;
  onSelect: (folderPath: string) => void;
  onClose: () => void;
}

export function FolderBrowserModal({
  open,
  title = 'Choose folder',
  initialPath,
  selectLabel = 'Select this folder',
  onSelect,
  onClose,
}: FolderBrowserModalProps) {
  const runtime = useRuntime();
  const [data, setData] = useState<FsBrowseResult | null>(null);
  const [pathInput, setPathInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPath = async (target?: string) => {
    if (!runtime.browseFs) return;
    setLoading(true);
    setError(null);
    try {
      const res = await runtime.browseFs(target);
      setData(res);
      setPathInput(res.currentPath);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadPath(initialPath);
    }
  }, [open, initialPath]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(10, 9, 8, 0.72)' }}
      onClick={onClose}
    >
      <div
        className="flex h-[560px] max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-popover)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-base font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 transition-colors hover:opacity-80"
            style={{ color: 'var(--ink-secondary)' }}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Path bar */}
        <form
          className="flex items-center gap-2 border-b px-4 py-2.5"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          onSubmit={(e) => {
            e.preventDefault();
            void loadPath(pathInput);
          }}
        >
          <button
            type="button"
            disabled={!data?.parentPath || loading}
            onClick={() => data?.parentPath && void loadPath(data.parentPath)}
            className="rounded-lg border px-2.5 py-1.5 text-sm transition-colors disabled:opacity-40"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--ink-primary)',
            }}
            title="Parent folder"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
          <input
            type="text"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border px-3 py-1.5 text-sm"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--ink-primary)',
            }}
            placeholder="Paste a folder path..."
          />
          <button
            type="submit"
            className="rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors hover:opacity-90"
            style={{
              borderColor: 'var(--border-strong)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--ink-primary)',
            }}
          >
            Go
          </button>
        </form>

        <div className="flex min-h-0 flex-1">
          {/* Shortcuts sidebar */}
          <div
            className="quiet-scroll w-36 shrink-0 overflow-y-auto border-r p-2"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          >
            {data?.shortcuts.map((sc) => {
              const active = data.currentPath.toLowerCase() === sc.path.toLowerCase();
              const isDrive = sc.label.endsWith(':') || sc.label === '/';
              return (
                <button
                  key={sc.path}
                  type="button"
                  onClick={() => void loadPath(sc.path)}
                  className="mb-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--accent-warm-soft)' : 'transparent',
                    color: active ? 'var(--accent-warm)' : 'var(--ink-secondary)',
                  }}
                >
                  {isDrive ? (
                    <HardDrive className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Folder className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate">{sc.label}</span>
                </button>
              );
            })}
          </div>

          {/* Directory entries */}
          <div className="quiet-scroll flex-1 overflow-y-auto p-2">
            {loading && (
              <div
                className="flex h-full items-center justify-center gap-2 text-sm"
                style={{ color: 'var(--ink-secondary)' }}
              >
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading folders…
              </div>
            )}
            {!loading && error && (
              <div className="p-4 text-sm" style={{ color: 'var(--reject)' }}>
                {error}
              </div>
            )}
            {!loading && !error && data && data.entries.length === 0 && (
              <div
                className="flex h-full items-center justify-center p-4 text-sm"
                style={{ color: 'var(--ink-muted)' }}
              >
                No subfolders here — click &ldquo;{selectLabel}&rdquo; to pick this folder.
              </div>
            )}
            {!loading &&
              !error &&
              data?.entries.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => void loadPath(entry.path)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-[var(--bg-elevated)]"
                  style={{ color: 'var(--ink-primary)' }}
                >
                  <Folder className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-warm)' }} />
                  <span className="truncate">{entry.name}</span>
                </button>
              ))}
          </div>
        </div>

        <div
          className="flex items-center justify-between gap-3 border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
        >
          <span className="truncate text-xs" style={{ color: 'var(--ink-secondary)' }}>
            {data?.currentPath}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border px-3.5 py-1.5 text-sm font-medium transition-colors hover:opacity-85"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-secondary)',
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!data?.currentPath}
              onClick={() => data?.currentPath && onSelect(data.currentPath)}
              className="rounded-lg px-4 py-1.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-40"
              style={{
                backgroundColor: 'var(--accent-warm)',
                color: 'var(--accent-ink)',
              }}
            >
              {selectLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
