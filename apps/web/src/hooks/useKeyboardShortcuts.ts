import { useEffect } from 'react';

interface ShortcutHandlers {
  enabled: boolean;
  onNext: () => void;
  onPrev: () => void;
  onKeep: () => void;
  onMaybe: () => void;
  onReject: () => void;
  onUndo: () => void;
  onToggleZoom: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onToggleCompare: () => void;
  onToggleInfo: () => void;
  onRotate: () => void;
  onExport: () => void;
  onEscape: () => void;
}

export function useKeyboardShortcuts(handlers: ShortcutHandlers) {
  useEffect(() => {
    if (!handlers.enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        if (event.key === 'Escape') {
          handlers.onEscape();
        }
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        handlers.onUndo();
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const key = event.key;
      const lower = key.toLowerCase();

      if (key === 'ArrowRight' || key === ' ') {
        event.preventDefault();
        handlers.onNext();
      } else if (key === 'ArrowLeft') {
        event.preventDefault();
        handlers.onPrev();
      } else if (lower === 'k' || key === '1') {
        event.preventDefault();
        handlers.onKeep();
      } else if (lower === 'm' || key === '2') {
        event.preventDefault();
        handlers.onMaybe();
      } else if (key === 'R') {
        // Shift+R rotates 90 degrees
        event.preventDefault();
        handlers.onRotate();
      } else if (lower === 'r' || key === '3' || lower === 'x') {
        event.preventDefault();
        handlers.onReject();
      } else if (lower === 'z') {
        event.preventDefault();
        handlers.onToggleZoom();
      } else if (key === '+' || key === '=') {
        event.preventDefault();
        handlers.onZoomIn();
      } else if (key === '-' || key === '_') {
        event.preventDefault();
        handlers.onZoomOut();
      } else if (key === '0') {
        event.preventDefault();
        handlers.onResetZoom();
      } else if (lower === 'c') {
        event.preventDefault();
        handlers.onToggleCompare();
      } else if (lower === 'i') {
        event.preventDefault();
        handlers.onToggleInfo();
      } else if (lower === 'e') {
        event.preventDefault();
        handlers.onExport();
      } else if (key === 'Escape') {
        event.preventDefault();
        handlers.onEscape();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handlers]);
}
