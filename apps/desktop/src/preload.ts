import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

export interface SelectFolderOptions {
  title?: string;
  defaultPath?: string;
}

const bridge = {
  isDesktop: true as const,
  platform: process.platform,
  version: process.env.PICKFRAME_APP_VERSION || '0.1.0',
  selectFolder: (options?: SelectFolderOptions): Promise<string | null> =>
    ipcRenderer.invoke('pickframe:select-folder', options),
  revealFolder: (folderPath: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('pickframe:reveal-folder', folderPath),
  onOpenFolder: (callback: (folderPath: string) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, folderPath: string) => {
      callback(folderPath);
    };
    ipcRenderer.on('pickframe:open-folder', listener);
    return () => {
      ipcRenderer.removeListener('pickframe:open-folder', listener);
    };
  },
};

contextBridge.exposeInMainWorld('pickframeDesktop', bridge);
