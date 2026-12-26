import { useEffect, useState } from 'react';
import { usePhotoSrc, useRuntime } from '../runtime/RuntimeContext';
import type { PhotoSrcResult } from '../runtime/types';

interface ProgressivePhotoResult {
  src: string | null;
  status: PhotoSrcResult['status'];
  error?: string;
  isFullLoaded: boolean;
}

export function useProgressivePhoto(
  sessionId: string,
  photoId: string | null,
  needFull: boolean,
  token?: string | null
): ProgressivePhotoResult {
  const runtime = useRuntime();
  const [loadedFullKey, setLoadedFullKey] = useState<string | null>(null);
  const currentKey = photoId ? `${sessionId}:${photoId}` : null;

  const preview = usePhotoSrc(sessionId, photoId, 'preview', token);
  const full = usePhotoSrc(
    needFull ? sessionId : '',
    needFull ? photoId : null,
    'full',
    token
  );

  const syncFullUrl =
    runtime.resolvePhotoUrlSync && photoId
      ? runtime.resolvePhotoUrlSync(sessionId, photoId, 'full', token)
      : null;

  const targetFullSrc = syncFullUrl ?? (full.status === 'ready' ? full.src : null);

  useEffect(() => {
    if (!photoId || !currentKey || !needFull || !targetFullSrc || loadedFullKey === currentKey) {
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.src = targetFullSrc;

    const finalize = () => {
      if (!cancelled) {
        setLoadedFullKey(currentKey);
      }
    };

    const handleLoad = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(finalize, finalize);
      } else {
        finalize();
      }
    };

    img.addEventListener('load', handleLoad);
    return () => {
      cancelled = true;
      img.removeEventListener('load', handleLoad);
    };
  }, [photoId, currentKey, needFull, targetFullSrc, loadedFullKey]);

  if (!photoId || !currentKey) {
    return { src: null, status: 'idle', isFullLoaded: false };
  }

  const isFullLoaded = loadedFullKey === currentKey && targetFullSrc !== null;
  if (isFullLoaded && targetFullSrc) {
    return { src: targetFullSrc, status: 'ready', isFullLoaded: true };
  }

  return {
    src: preview.src,
    status: preview.status,
    error: preview.error,
    isFullLoaded: false,
  };
}
