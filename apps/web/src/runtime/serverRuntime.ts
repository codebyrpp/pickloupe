import {
  browseFs,
  closeActiveSession,
  deleteSession,
  executeExport,
  fetchClusteringAddon,
  fetchPairing,
  fetchSessions,
  fetchSettings,
  installClusteringAddon,
  openFolderSession,
  photoUrl,
  regeneratePairing,
  removeClusteringAddon,
  selectPairingIp,
  updateSettings,
} from '../api';
import { getDesktopBridge } from '../desktopBridge';
import { usePickloupeSocket } from '../hooks/usePickloupeSocket';
import type { PickloupeRuntime } from './types';

export function createServerRuntime(): PickloupeRuntime {
  const bridge = getDesktopBridge();

  return {
    capabilities: {
      runtime: 'server',
      canPickNativeFolder: Boolean(bridge),
      canBrowseServerFs: !bridge,
      canPasteFolderPath: true,
      canRevealFolder: Boolean(bridge),
      supportedExportModes: ['copy', 'move', 'list'],
      supportsClustering: true,
      supportsSettings: true,
      pairingTransport: 'lan-ws',
      fsMode: 'server',
    },

    useSessionState: (options) => usePickloupeSocket(options),

    resolvePhotoUrlSync: (sessionId, photoId, size, token) =>
      photoUrl(sessionId, photoId, size, token),

    getPhotoSrc: async (sessionId, photoId, size, token) => ({
      src: photoUrl(sessionId, photoId, size, token),
      status: 'ready',
    }),

    preloadPhoto: (sessionId, photoId, size, token) => {
      const img = new Image();
      img.src = photoUrl(sessionId, photoId, size, token);
    },

    listSessions: async () => {
      const res = await fetchSessions();
      return res.sessions;
    },

    openSessionFolder: async (folderRef) => openFolderSession(folderRef),

    pickAndOpenFolder: bridge
      ? async () => {
          const dir = await bridge.selectFolder({ title: 'Choose photo folder' });
          if (!dir) return null;
          return openFolderSession(dir);
        }
      : undefined,

    closeSession: () => closeActiveSession(),

    deleteSession: (id) => deleteSession(id),

    browseFs: (dirPath) => browseFs(dirPath),

    executeExport: (request) => executeExport(request),

    pickExportDestination: bridge
      ? (options) =>
          bridge.selectFolder({
            title: 'Choose destination folder',
            defaultPath: options?.defaultPath,
          })
      : undefined,

    revealFolder: bridge ? (folderPath) => bridge.revealFolder(folderPath) : undefined,

    fetchSettings: () => fetchSettings(),

    updateSettings: (patch) => updateSettings(patch),

    fetchClusteringAddon: () => fetchClusteringAddon(),

    installClusteringAddon: () => installClusteringAddon(),

    removeClusteringAddon: () => removeClusteringAddon(),

    fetchPairing: () => fetchPairing(),

    regeneratePairing: () => regeneratePairing(),

    selectPairingIp: (ip) => selectPairingIp(ip),

    onExternalOpenFolder: bridge ? (cb) => bridge.onOpenFolder(cb) : undefined,
  };
}
