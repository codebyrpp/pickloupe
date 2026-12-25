export interface PickframeDesktopBridge {
  isDesktop: true;
  platform: string;
  version: string;
  selectFolder: (options?: { title?: string; defaultPath?: string }) => Promise<string | null>;
  revealFolder: (folderPath: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenFolder: (callback: (folderPath: string) => void) => () => void;
}

declare global {
  interface Window {
    pickframeDesktop?: PickframeDesktopBridge;
  }
}

export function getDesktopBridge(): PickframeDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return window.pickframeDesktop?.isDesktop ? window.pickframeDesktop : null;
}
