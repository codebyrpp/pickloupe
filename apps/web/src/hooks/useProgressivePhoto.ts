import { useEffect, useState } from 'react';
import { photoUrl } from '../api';

interface ProgressivePhotoResult {
  src: string | null;
  isFullLoaded: boolean;
}

export function useProgressivePhoto(
  sessionId: string,
  photoId: string | null,
  needFull: boolean,
  token?: string | null
): ProgressivePhotoResult {
  const [loadedFullKey, setLoadedFullKey] = useState<string | null>(null);
  const currentKey = photoId ? `${sessionId}:${photoId}` : null;

  useEffect(() => {
    if (!photoId || !currentKey || !needFull || loadedFullKey === currentKey) {
      return;
    }

    let cancelled = false;
    const fullUrl = photoUrl(sessionId, photoId, 'full', token ?? undefined);
    const img = new Image();
    img.src = fullUrl;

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
  }, [sessionId, photoId, currentKey, needFull, token, loadedFullKey]);

  if (!photoId || !currentKey) {
    return { src: null, isFullLoaded: false };
  }

  const isFullLoaded = loadedFullKey === currentKey;
  const variant = isFullLoaded ? 'full' : 'preview';
  return {
    src: photoUrl(sessionId, photoId, variant, token ?? undefined),
    isFullLoaded,
  };
}
