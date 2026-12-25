export interface PickloupeDesktopBridge {
  isDesktop: true;
  platform: string;
  version: string;
  selectFolder: (options?: { title?: string; defaultPath?: string }) => Promise<string | null>;
  revealFolder: (folderPath: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenFolder: (callback: (folderPath: string) => void) => () => void;
}

declare global {
  interface Window {
    pickloupeDesktop?: PickloupeDesktopBridge;
  }
}

export function getDesktopBridge(): PickloupeDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return window.pickloupeDesktop?.isDesktop ? window.pickloupeDesktop : null;
}
