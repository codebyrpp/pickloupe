import { ZoomIn, ZoomOut } from 'lucide-react';
import {
  DEFAULT_TOGGLE_ZOOM,
  DEFAULT_ZOOM,
  isZoomed,
  MAX_ZOOM,
  MIN_ZOOM,
  stepZoom,
  type ZoomState,
} from '@pickloupe/shared';

interface ZoomControlsProps {
  zoom: ZoomState;
  onZoomChange: (zoom: ZoomState, immediate?: boolean) => void;
  onResetZoom: () => void;
  onToggleZoom: () => void;
}

export function ZoomControls({
  zoom,
  onZoomChange,
  onResetZoom,
  onToggleZoom,
}: ZoomControlsProps) {
  const zoomed = isZoomed(zoom);
  const atMin = zoom.scale <= MIN_ZOOM + 0.01;
  const atMax = zoom.scale >= MAX_ZOOM - 0.01;
  const percentLabel = zoomed ? `${Math.round(zoom.scale * 100)}%` : 'Fit';

  const handleStep = (direction: 'in' | 'out') => {
    const nextScale = stepZoom(zoom.scale, direction);
    if (nextScale <= MIN_ZOOM + 0.01) {
      onResetZoom();
    } else {
      onZoomChange({ scale: nextScale, x: zoom.x, y: zoom.y }, true);
    }
  };

  return (
    <div
      className="flex items-center gap-0.5 rounded-xl border px-1 py-0.5"
      style={{
        backgroundColor: zoomed ? 'var(--accent-warm-soft)' : 'transparent',
        borderColor: zoomed ? 'var(--accent-warm)' : 'var(--border-subtle)',
      }}
    >
      <button
        type="button"
        disabled={atMin}
        onClick={() => handleStep('out')}
        className="rounded-lg p-1.5 transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-30"
        style={{ color: zoomed ? 'var(--accent-warm)' : 'var(--ink-secondary)' }}
        title="Zoom out (-)"
        aria-label="Zoom out"
      >
        <ZoomOut className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        onClick={onToggleZoom}
        className="tabular min-w-[46px] rounded-lg px-1.5 py-1 text-center text-xs font-semibold transition-colors hover:bg-[var(--bg-elevated)]"
        style={{ color: zoomed ? 'var(--accent-warm)' : 'var(--ink-primary)' }}
        title={zoomed ? 'Reset to Fit (Z or 0)' : `Zoom to ${DEFAULT_TOGGLE_ZOOM * 100}% (Z)`}
      >
        {percentLabel}
      </button>

      <button
        type="button"
        disabled={atMax}
        onClick={() => handleStep('in')}
        className="rounded-lg p-1.5 transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-30"
        style={{ color: zoomed ? 'var(--accent-warm)' : 'var(--ink-secondary)' }}
        title="Zoom in (+)"
        aria-label="Zoom in"
      >
        <ZoomIn className="h-3.5 w-3.5" />
      </button>

      {zoomed && (
        <button
          type="button"
          onClick={() => onZoomChange(DEFAULT_ZOOM, true)}
          className="ml-0.5 rounded-lg px-1.5 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--bg-elevated)]"
          style={{ color: 'var(--ink-primary)' }}
          title="Fit photo to window (0)"
        >
          Fit
        </button>
      )}
    </div>
  );
}
