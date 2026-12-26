import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_APP_SETTINGS,
  getFilteredPhotos,
  isZoomed,
  MAX_ZOOM,
  MIN_ZOOM,
  stepZoom,
  type AppSettings,
  type ClusteringSettings,
  type PhotoItem,
  type SessionSummary,
  type TriageStatus,
} from '@pickloupe/shared';
import { useRuntime } from './runtime/RuntimeContext';
import { CompareStage } from './components/desktop/CompareStage';
import { ExportModal } from './components/desktop/ExportModal';
import { Filmstrip } from './components/desktop/Filmstrip';
import { LauncherView } from './components/desktop/LauncherView';
import { PairingModal } from './components/desktop/PairingModal';
import { PhotoStage } from './components/desktop/PhotoStage';
import { SettingsModal } from './components/desktop/SettingsModal';
import { TopBar } from './components/desktop/TopBar';
import { PhoneRemote } from './components/remote/PhoneRemote';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useThrottledZoom } from './hooks/useThrottledZoom';

function DesktopApp() {
  const runtime = useRuntime();
  const {
    session,
    view,
    clusteringStatus,
    triageFlash,
    send,
    updateLocalZoom,
    setSession,
    setView,
  } = runtime.useSessionState({
    role: 'desktop',
  });
  const { setZoom, resetZoom, toggleZoom } = useThrottledZoom({
    zoom: view.zoom,
    updateLocalZoom,
    send,
  });

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = localStorage.getItem('pickloupe_theme');
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [showInfo, setShowInfo] = useState(true);
  const [pairingOpen, setPairingOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    runtime
      .fetchSettings()
      .then((loaded) => setSettings(loaded))
      .catch(() => {
        // Keep defaults on transient load error
      });
  }, [runtime]);

  const handleUpdateSettings = useCallback(
    async (patch: { clustering?: Partial<ClusteringSettings> }) => {
      const next = await runtime.updateSettings(patch);
      setSettings(next);
    },
    [runtime]
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('pickloupe_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const refreshSessions = useCallback(async () => {
    try {
      const loaded = await runtime.listSessions();
      setSessions(loaded);
    } catch {
      // ignore transient error
    }
  }, [runtime]);

  useEffect(() => {
    if (!session) {
      void refreshSessions();
    }
  }, [session, refreshSessions]);

  const handleOpenFolder = async (folderPath: string) => {
    setOpening(true);
    setOpenError(null);
    try {
      const res = await runtime.openSessionFolder(folderPath);
      setSession(res.session);
      setView(res.view);
    } catch (err) {
      setOpenError((err as Error).message);
    } finally {
      setOpening(false);
    }
  };

  const handlePickNativeFolder = async () => {
    if (!runtime.pickAndOpenFolder) return;
    setOpening(true);
    setOpenError(null);
    try {
      const res = await runtime.pickAndOpenFolder();
      if (res) {
        setSession(res.session);
        setView(res.view);
      }
    } catch (err) {
      setOpenError((err as Error).message);
    } finally {
      setOpening(false);
    }
  };

  const handleOpenFilesFromInput = async (files: FileList | File[]) => {
    if (!runtime.openFilesFromInput) return;
    setOpening(true);
    setOpenError(null);
    try {
      const res = await runtime.openFilesFromInput(files);
      if (res) {
        setSession(res.session);
        setView(res.view);
      }
    } catch (err) {
      setOpenError((err as Error).message);
    } finally {
      setOpening(false);
    }
  };

  const handleOpenFolderRef = useRef(handleOpenFolder);
  handleOpenFolderRef.current = handleOpenFolder;

  useEffect(() => {
    if (!runtime.onExternalOpenFolder) return;
    return runtime.onExternalOpenFolder((folderPath) => {
      void handleOpenFolderRef.current(folderPath);
    });
  }, [runtime]);

  const handleBackToLauncher = async () => {
    await runtime.closeSession();
    setSession(null);
    void refreshSessions();
  };

  const handleDeleteSession = async (id: string) => {
    await runtime.deleteSession(id);
    void refreshSessions();
  };

  const filteredPhotos = useMemo(() => {
    if (!session) return [];
    return getFilteredPhotos(session.photos, view.filter, view.subfolder);
  }, [session, view.filter, view.subfolder]);

  const activeIndex = useMemo(
    () => filteredPhotos.findIndex((p) => p.id === view.activePhotoId),
    [filteredPhotos, view.activePhotoId]
  );

  const activePhoto: PhotoItem | null = useMemo(() => {
    if (activeIndex >= 0) return filteredPhotos[activeIndex];
    if (!session || !view.activePhotoId) return null;
    return session.photos.find((p) => p.id === view.activePhotoId) ?? null;
  }, [activeIndex, filteredPhotos, session, view.activePhotoId]);

  const preloadPhotos = useMemo(() => {
    if (activeIndex < 0) return [];
    const items: PhotoItem[] = [];
    for (const offset of [1, 2, -1]) {
      const p = filteredPhotos[activeIndex + offset];
      if (p) items.push(p);
    }
    return items;
  }, [activeIndex, filteredPhotos]);

  const activeCluster = useMemo(() => {
    if (!session || !activePhoto) return null;
    return session.clusters.find((c) => c.photoIds.includes(activePhoto.id)) ?? null;
  }, [session, activePhoto]);

  const activeBurstGroup = useMemo(() => {
    if (!session || activeCluster || !activePhoto?.burstGroupId) return null;
    return session.burstGroups.find((g) => g.id === activePhoto.burstGroupId) ?? null;
  }, [session, activeCluster, activePhoto]);

  const comparingCluster = useMemo(() => {
    if (!session || !view.compareClusterId) return null;
    return session.clusters.find((c) => c.id === view.compareClusterId) ?? null;
  }, [session, view.compareClusterId]);

  const comparingClusterPhotos = useMemo(() => {
    if (!session || !comparingCluster) return [];
    const byId = new Map(session.photos.map((p) => [p.id, p]));
    return comparingCluster.photoIds
      .map((id) => byId.get(id))
      .filter((p): p is PhotoItem => Boolean(p));
  }, [session, comparingCluster]);

  const comparePhotos = useMemo(() => {
    if (!session) return [];
    const byId = new Map(session.photos.map((p) => [p.id, p]));
    return view.comparePhotoIds.map((id) => byId.get(id)).filter((p): p is PhotoItem => Boolean(p));
  }, [session, view.comparePhotoIds]);

  const toggleComparePhoto = useCallback(
    (photoId: string) => {
      const current = view.comparePhotoIds;
      let next: string[];
      if (current.includes(photoId)) {
        next = current.filter((id) => id !== photoId);
      } else {
        next = [...current, photoId].slice(-4);
      }
      send({
        type: 'set_compare',
        enabled: view.compareMode ? next.length > 0 : next.length >= 2,
        photoIds: next,
      });
    },
    [view.comparePhotoIds, view.compareMode, send]
  );

  const handleToggleCompareMode = useCallback(() => {
    if (view.compareMode) {
      send({ type: 'set_compare', enabled: false });
      return;
    }
    if (activeCluster) {
      send({ type: 'compare_cluster', clusterId: activeCluster.id });
      return;
    }
    if (activeBurstGroup) {
      send({ type: 'compare_burst', burstGroupId: activeBurstGroup.id });
      return;
    }
    if (view.comparePhotoIds.length >= 2) {
      send({ type: 'set_compare', enabled: true, photoIds: view.comparePhotoIds });
      return;
    }
    // Default: compare active photo with the next one in filmstrip if available
    const ids: string[] = [];
    if (activePhoto) ids.push(activePhoto.id);
    if (activeIndex >= 0 && filteredPhotos[activeIndex + 1]) {
      ids.push(filteredPhotos[activeIndex + 1].id);
    } else if (activeIndex > 0 && filteredPhotos[activeIndex - 1]) {
      ids.unshift(filteredPhotos[activeIndex - 1].id);
    }
    send({ type: 'set_compare', enabled: true, photoIds: ids });
  }, [
    view.compareMode,
    view.comparePhotoIds,
    activeCluster,
    activeBurstGroup,
    activePhoto,
    activeIndex,
    filteredPhotos,
    send,
  ]);

  const handleTriageActive = useCallback(
    (status: TriageStatus) => {
      if (!activePhoto || view.compareMode) return;
      send({ type: 'triage', photoId: activePhoto.id, status, advance: true });
    },
    [activePhoto, view.compareMode, send]
  );

  const handleKeepWinner = useCallback(
    (winnerId: string, scope: 'visible' | 'cluster') => {
      send({
        type: 'keep_cluster_winner',
        clusterId: comparingCluster?.id,
        winnerPhotoId: winnerId,
        scope,
      });
    },
    [comparingCluster, send]
  );

  useKeyboardShortcuts({
    enabled: Boolean(session) && !pairingOpen && !exportOpen && !settingsOpen,
    onNext: () => send({ type: 'navigate', direction: 'next' }),
    onPrev: () => send({ type: 'navigate', direction: 'prev' }),
    onKeep: () => handleTriageActive('keep'),
    onMaybe: () => handleTriageActive('maybe'),
    onReject: () => handleTriageActive('reject'),
    onUndo: () => send({ type: 'undo' }),
    onToggleZoom: toggleZoom,
    onZoomIn: () => {
      const nextScale = Math.min(MAX_ZOOM, stepZoom(view.zoom.scale, 'in'));
      setZoom({ scale: nextScale, x: view.zoom.x, y: view.zoom.y }, true);
    },
    onZoomOut: () => {
      const nextScale = Math.max(MIN_ZOOM, stepZoom(view.zoom.scale, 'out'));
      if (nextScale <= MIN_ZOOM + 0.01) {
        resetZoom();
      } else {
        setZoom({ scale: nextScale, x: view.zoom.x, y: view.zoom.y }, true);
      }
    },
    onResetZoom: resetZoom,
    onToggleCompare: handleToggleCompareMode,
    onToggleInfo: () => setShowInfo((v) => !v),
    onRotate: () => activePhoto && send({ type: 'rotate', photoId: activePhoto.id, delta: 90 }),
    onExport: () => setExportOpen(true),
    onEscape: () => {
      if (settingsOpen) setSettingsOpen(false);
      else if (exportOpen) setExportOpen(false);
      else if (pairingOpen) setPairingOpen(false);
      else if (isZoomed(view.zoom)) resetZoom();
      else if (view.compareMode) send({ type: 'set_compare', enabled: false });
    },
  });

  if (!session) {
    return (
      <>
        <LauncherView
          sessions={sessions}
          opening={opening}
          error={openError}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenFolder={(dir) => void handleOpenFolder(dir)}
          onPickNativeFolder={() => void handlePickNativeFolder()}
          onOpenFilesFromInput={(files) => void handleOpenFilesFromInput(files)}
          onDeleteSession={(id) => void handleDeleteSession(id)}
        />
        <SettingsModal
          open={settingsOpen}
          settings={settings}
          clusteringStatus={clusteringStatus}
          theme={theme}
          onUpdateSettings={handleUpdateSettings}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onClose={() => setSettingsOpen(false)}
        />
      </>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <TopBar
        session={session}
        view={view}
        theme={theme}
        clusteringRunMode={settings.clustering.runMode}
        onBack={() => void handleBackToLauncher()}
        onFilterChange={(filter, subfolder) => send({ type: 'set_filter', filter, subfolder })}
        onSetTarget={(targetCount) => send({ type: 'set_target_count', targetCount })}
        onToggleCompare={handleToggleCompareMode}
        onSetClusterSensitivity={(sensitivity) =>
          send({ type: 'set_cluster_sensitivity', sensitivity })
        }
        onSetClusterStackMode={(enabled) => send({ type: 'set_cluster_stack_mode', enabled })}
        onControlClustering={(action) => send({ type: 'control_clustering', action })}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenPairing={() => setPairingOpen(true)}
        onOpenExport={() => setExportOpen(true)}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
      />

      {view.compareMode ? (
        <CompareStage
          sessionId={session.id}
          photos={comparePhotos}
          cluster={comparingCluster}
          clusterPhotos={comparingClusterPhotos}
          zoom={view.zoom}
          onZoomChange={setZoom}
          onResetZoom={resetZoom}
          onToggleZoom={toggleZoom}
          onTriage={(photoId, status) => send({ type: 'triage', photoId, status, advance: false })}
          onKeepWinner={handleKeepWinner}
          onSelectCompareIds={(photoIds) => send({ type: 'set_compare', enabled: true, photoIds })}
          onRemovePhoto={(photoId) => {
            const next = view.comparePhotoIds.filter((id) => id !== photoId);
            send({ type: 'set_compare', enabled: next.length > 0, photoIds: next });
          }}
          onDone={() => send({ type: 'set_compare', enabled: false })}
        />
      ) : (
        <PhotoStage
          sessionId={session.id}
          photo={activePhoto}
          preloadPhotos={preloadPhotos}
          index={Math.max(0, activeIndex)}
          total={filteredPhotos.length}
          zoom={view.zoom}
          canUndo={view.canUndo}
          showInfo={showInfo}
          cluster={activeCluster}
          burstGroup={activeBurstGroup}
          isPinnedInCompare={Boolean(activePhoto && view.comparePhotoIds.includes(activePhoto.id))}
          triageFlash={triageFlash}
          onPrev={() => send({ type: 'navigate', direction: 'prev' })}
          onNext={() => send({ type: 'navigate', direction: 'next' })}
          onTriage={handleTriageActive}
          onUndo={() => send({ type: 'undo' })}
          onRotate={() => activePhoto && send({ type: 'rotate', photoId: activePhoto.id, delta: 90 })}
          onZoomChange={setZoom}
          onResetZoom={resetZoom}
          onToggleZoom={toggleZoom}
          onToggleInfo={() => setShowInfo((v) => !v)}
          onTogglePinCompare={() => activePhoto && toggleComparePhoto(activePhoto.id)}
          onCompareCluster={(clusterId) => send({ type: 'compare_cluster', clusterId })}
          onCompareBurst={(burstGroupId) => send({ type: 'compare_burst', burstGroupId })}
          onClearFilter={() => send({ type: 'set_filter', filter: 'all', subfolder: null })}
        />
      )}

      <Filmstrip
        sessionId={session.id}
        photos={filteredPhotos}
        clusters={session.clusters}
        clusterStackMode={view.clusterStackMode}
        activePhotoId={view.activePhotoId}
        comparePhotoIds={view.comparePhotoIds}
        onSelect={(photoId) => send({ type: 'navigate', photoId })}
        onToggleComparePhoto={toggleComparePhoto}
        onCompareCluster={(clusterId) => send({ type: 'compare_cluster', clusterId })}
      />

      <PairingModal
        open={pairingOpen}
        phoneConnected={view.phoneConnected}
        onClose={() => setPairingOpen(false)}
      />

      <ExportModal
        open={exportOpen}
        session={session}
        onClose={() => setExportOpen(false)}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        clusteringStatus={clusteringStatus ?? session.clustering}
        theme={theme}
        onUpdateSettings={handleUpdateSettings}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}

export function App() {
  const isRemote = window.location.pathname.startsWith('/remote');
  return isRemote ? <PhoneRemote /> : <DesktopApp />;
}
