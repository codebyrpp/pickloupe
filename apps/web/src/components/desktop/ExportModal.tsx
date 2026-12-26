import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileArchive,
  FileText,
  FolderInput,
  FolderOpen,
  FolderOutput,
  Loader2,
  X,
} from 'lucide-react';
import type {
  ExportMode,
  ExportResult,
  ExportStructure,
  ListFormat,
  SessionData,
  TriageStatus,
} from '@pickloupe/shared';
import { useRuntime } from '../../runtime/RuntimeContext';
import { FolderBrowserModal } from './FolderBrowserModal';

interface ExportModalProps {
  open: boolean;
  session: SessionData;
  onClose: () => void;
}

export function ExportModal({ open, session, onClose }: ExportModalProps) {
  const runtime = useRuntime();
  const { capabilities } = runtime;
  const supportedModes = capabilities.supportedExportModes;
  const [mode, setMode] = useState<ExportMode>(
    supportedModes.includes('copy') ? 'copy' : supportedModes[0] ?? 'list'
  );
  const [includeKeep, setIncludeKeep] = useState(true);
  const [includeMaybe, setIncludeMaybe] = useState(false);
  const [destinationDir, setDestinationDir] = useState('');
  const [structure, setStructure] = useState<ExportStructure>('preserve');
  const [includeRaw, setIncludeRaw] = useState(true);
  const [listFormat, setListFormat] = useState<ListFormat>('txt');
  const [useRelativePath, setUseRelativePath] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const isWeb = capabilities.runtime === 'web';

  const statuses: TriageStatus[] = useMemo(() => {
    const out: TriageStatus[] = [];
    if (includeKeep) out.push('keep');
    if (includeMaybe) out.push('maybe');
    return out;
  }, [includeKeep, includeMaybe]);

  const matchingPhotos = useMemo(() => {
    const allowed = new Set(statuses);
    return session.photos.filter((p) => allowed.has(p.status));
  }, [session.photos, statuses]);

  const rawCount = useMemo(
    () => matchingPhotos.filter((p) => Boolean(p.companionRaw)).length,
    [matchingPhotos]
  );

  // Auto-generate list preview when in list mode
  useEffect(() => {
    if (!open || mode !== 'list') return;
    if (statuses.length === 0) {
      setResult(null);
      return;
    }
    let cancelled = false;
    runtime
      .executeExport({
        sessionId: session.id,
        mode: 'list',
        statuses,
        listFormat,
        useRelativePath,
      })
      .then((res) => {
        if (!cancelled) setResult(res);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [open, mode, session.id, statuses, listFormat, useRelativePath, runtime]);

  useEffect(() => {
    if (open) {
      setResult(null);
      setError(null);
      setCopied(false);
    }
  }, [open, mode]);

  if (!open) return null;

  const handleRunFileExport = async () => {
    if (statuses.length === 0) {
      setError('Select at least one photo status to export.');
      return;
    }
    if ((mode === 'copy' || mode === 'move') && !isWeb && !destinationDir.trim()) {
      setError('Choose a destination folder first.');
      return;
    }
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await runtime.executeExport({
        sessionId: session.id,
        mode,
        statuses,
        destinationDir: destinationDir.trim() || undefined,
        structure,
        includeCompanionRaw: includeRaw,
      });
      setResult(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const handleCopyList = async () => {
    if (!result?.listContent) return;
    await navigator.clipboard.writeText(result.listContent);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadList = () => {
    if (!result?.listContent) return;
    const blob = new Blob([result.listContent], {
      type: listFormat === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = result.filename ?? `pickloupe_picks.${listFormat}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBrowseDestination = async () => {
    if (runtime.pickExportDestination) {
      const dir = await runtime.pickExportDestination({
        defaultPath: destinationDir.trim() || session.folderPath,
      });
      if (dir) setDestinationDir(dir);
      return;
    }
    if (capabilities.canBrowseServerFs) {
      setPickerOpen(true);
    }
  };

  const tabMeta: Record<ExportMode, { label: string; Icon: typeof FolderInput }> = {
    copy: { label: 'Copy files', Icon: FolderInput },
    move: { label: 'Move files', Icon: FolderOutput },
    zip: { label: 'Download ZIP', Icon: FileArchive },
    list: { label: 'Filename list', Icon: FileText },
  };
  const gridClass =
    supportedModes.length === 2
      ? 'grid-cols-2'
      : supportedModes.length === 4
        ? 'grid-cols-4'
        : 'grid-cols-3';

  return (
    <>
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
          <div
            className="flex items-center justify-between border-b px-5 py-3.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <h2 className="text-base font-semibold">Export picks</h2>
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

          <div className="quiet-scroll space-y-5 overflow-y-auto p-5">
            {/* Which photos to include */}
            <div>
              <p className="mb-2 text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                Include photos marked as
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={includeKeep}
                    onChange={(e) => setIncludeKeep(e.target.checked)}
                    className="accent-[var(--keep)]"
                  />
                  <span>
                    Keeps <span className="tabular opacity-70">({session.counts.keep})</span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={includeMaybe}
                    onChange={(e) => setIncludeMaybe(e.target.checked)}
                    className="accent-[var(--maybe)]"
                  />
                  <span>
                    Maybes <span className="tabular opacity-70">({session.counts.maybe})</span>
                  </span>
                </label>
              </div>
              <p className="tabular mt-2 text-xs" style={{ color: 'var(--ink-muted)' }}>
                {matchingPhotos.length} {matchingPhotos.length === 1 ? 'photo' : 'photos'} selected
                {rawCount > 0 ? ` + ${rawCount} paired RAW files` : ''}
              </p>
            </div>

            {/* Export mode tabs */}
            <div
              className={`grid ${gridClass} gap-1 rounded-xl border p-1`}
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)',
              }}
            >
              {supportedModes.map((id) => {
                const { label, Icon } = tabMeta[id];
                const active = mode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setMode(id)}
                    className="flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                      color: active ? 'var(--accent-warm)' : 'var(--ink-secondary)',
                    }}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                );
              })}
            </div>

            {isWeb && !supportedModes.includes('copy') && (
              <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                Copying directly to a folder works in Chrome, Edge, or Brave. In this browser, use Download ZIP or Filename list to save your picks.
              </p>
            )}

            {/* Copy / Move / ZIP options */}
            {(mode === 'copy' || mode === 'move' || mode === 'zip') && (
              <div className="space-y-4">
                {(mode === 'copy' || mode === 'move') && (
                  <div>
                    <label
                      className="mb-1.5 block text-xs font-medium"
                      style={{ color: 'var(--ink-secondary)' }}
                    >
                      Destination folder
                    </label>
                    {isWeb ? (
                      <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-secondary)' }}>
                        <span>You will be prompted to pick a destination folder when copying starts.</span>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={destinationDir}
                          onChange={(e) => setDestinationDir(e.target.value)}
                          placeholder="Choose where to place picked photos…"
                          className="min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: 'var(--bg-canvas)',
                            color: 'var(--ink-primary)',
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => void handleBrowseDestination()}
                          className="shrink-0 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-[var(--bg-elevated)]"
                          style={{
                            borderColor: 'var(--border-strong)',
                            color: 'var(--ink-primary)',
                          }}
                        >
                          Browse
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {session.subfolders.length > 1 && (
                  <div>
                    <p className="mb-1.5 text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                      Folder structure
                    </p>
                    <div className="flex gap-4 text-sm">
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="radio"
                          checked={structure === 'preserve'}
                          onChange={() => setStructure('preserve')}
                        />
                        Preserve subfolders
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="radio"
                          checked={structure === 'flat'}
                          onChange={() => setStructure('flat')}
                        />
                        Single flat folder
                      </label>
                    </div>
                  </div>
                )}

                {rawCount > 0 && (
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={includeRaw}
                      onChange={(e) => setIncludeRaw(e.target.checked)}
                    />
                    Also {mode === 'zip' ? 'include' : mode} companion RAW files ({rawCount})
                  </label>
                )}

                {mode === 'move' && (
                  <div
                    className="rounded-xl border px-3.5 py-2.5 text-xs"
                    style={{
                      borderColor: 'var(--maybe)',
                      backgroundColor: 'var(--maybe-bg)',
                      color: 'var(--maybe-ink)',
                    }}
                  >
                    Moving removes the selected files from the original folder. Use Copy if you want
                    to keep originals untouched.
                  </div>
                )}
              </div>
            )}

            {/* List mode options */}
            {mode === 'list' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-3 text-sm">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        checked={listFormat === 'txt'}
                        onChange={() => setListFormat('txt')}
                      />
                      Plain text (.txt)
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        checked={listFormat === 'csv'}
                        onChange={() => setListFormat('csv')}
                      />
                      Spreadsheet (.csv)
                    </label>
                  </div>

                  {listFormat === 'txt' && session.subfolders.length > 1 && (
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={useRelativePath}
                        onChange={(e) => setUseRelativePath(e.target.checked)}
                      />
                      Include subfolders
                    </label>
                  )}
                </div>

                <textarea
                  readOnly
                  rows={7}
                  value={result?.listContent ?? ''}
                  placeholder="Selected filenames will appear here."
                  className="quiet-scroll w-full rounded-xl border p-3 font-mono text-xs"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-canvas)',
                    color: 'var(--ink-primary)',
                  }}
                />
              </div>
            )}

            {error && (
              <p className="text-xs" style={{ color: 'var(--reject)' }}>
                {error}
              </p>
            )}

            {result && mode !== 'list' && (
              <div
                className="flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs"
                style={{
                  borderColor: result.errors.length > 0 ? 'var(--maybe)' : 'var(--keep)',
                  backgroundColor: result.errors.length > 0 ? 'var(--maybe-bg)' : 'var(--keep-bg)',
                  color: result.errors.length > 0 ? 'var(--maybe-ink)' : 'var(--keep-ink)',
                }}
              >
                <div>
                  {mode === 'copy'
                    ? 'Copied'
                    : mode === 'zip'
                      ? 'Exported'
                      : 'Moved'}{' '}
                  {result.count} {result.count === 1 ? 'photo' : 'photos'}
                  {result.rawCount > 0 ? ` and ${result.rawCount} RAW files` : ''}
                  {mode === 'zip'
                    ? ` to ${result.filename ?? 'ZIP archive'}.`
                    : result.destinationDir
                      ? ` to ${result.destinationDir}.`
                      : '.'}
                  {result.errors.length > 0 && (
                    <p className="mt-1 opacity-90">{result.errors.join(' · ')}</p>
                  )}
                </div>
                {capabilities.canRevealFolder && runtime.revealFolder && result.destinationDir && (
                  <button
                    type="button"
                    onClick={() => void runtime.revealFolder!(result.destinationDir!)}
                    className="flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium hover:opacity-80"
                    style={{
                      borderColor: 'currentColor',
                    }}
                  >
                    <FolderOpen className="h-3 w-3" />
                    Open folder
                  </button>
                )}
              </div>
            )}
          </div>

          <div
            className="flex items-center justify-end gap-2 border-t px-5 py-3"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          >
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-elevated)]"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-secondary)',
              }}
            >
              Close
            </button>

            {mode === 'list' ? (
              <>
                <button
                  type="button"
                  disabled={!result?.listContent}
                  onClick={() => void handleCopyList()}
                  className="flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold hover:bg-[var(--bg-elevated)] disabled:opacity-40"
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: copied ? 'var(--keep)' : 'var(--ink-primary)',
                  }}
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy list'}
                </button>
                <button
                  type="button"
                  disabled={!result?.listContent}
                  onClick={handleDownloadList}
                  className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-40"
                  style={{
                    backgroundColor: 'var(--accent-warm)',
                    color: 'var(--accent-ink)',
                  }}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .{listFormat}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={running || matchingPhotos.length === 0}
                onClick={() => void handleRunFileExport()}
                className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--accent-warm)',
                  color: 'var(--accent-ink)',
                }}
              >
                {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {mode === 'copy'
                  ? `Copy ${matchingPhotos.length} picks`
                  : mode === 'zip'
                    ? `Download ZIP (${matchingPhotos.length})`
                    : `Move ${matchingPhotos.length} picks`}
              </button>
            )}
          </div>
        </div>
      </div>

      {capabilities.canBrowseServerFs && (
        <FolderBrowserModal
          open={pickerOpen}
          title="Choose destination folder"
          initialPath={session.folderPath}
          selectLabel="Use this folder"
          onSelect={(dir) => {
            setDestinationDir(dir);
            setPickerOpen(false);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </>
  );
}
