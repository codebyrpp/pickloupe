import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ImageSize } from '@pickloupe/shared';
import type { PhotoSrcResult, PickloupeRuntime } from './types';

const RuntimeContext = createContext<PickloupeRuntime | null>(null);

export function RuntimeProvider({
  runtime,
  children,
}: {
  runtime: PickloupeRuntime;
  children: ReactNode;
}) {
  return <RuntimeContext.Provider value={runtime}>{children}</RuntimeContext.Provider>;
}

export function useRuntime(): PickloupeRuntime {
  const ctx = useContext(RuntimeContext);
  if (!ctx) {
    throw new Error('useRuntime() must be used within a <RuntimeProvider>');
  }
  return ctx;
}

const IDLE_RESULT: PhotoSrcResult = { src: null, status: 'idle' };
const LOADING_RESULT: PhotoSrcResult = { src: null, status: 'loading' };

export function usePhotoSrc(
  sessionId: string,
  photoId: string | null,
  size: ImageSize,
  token?: string | null
): PhotoSrcResult {
  const runtime = useRuntime();
  const syncUrl =
    sessionId && photoId && runtime.resolvePhotoUrlSync
      ? runtime.resolvePhotoUrlSync(sessionId, photoId, size, token)
      : null;

  const [asyncState, setAsyncState] = useState<{ key: string; result: PhotoSrcResult } | null>(
    null
  );

  const key = sessionId && photoId ? `${sessionId}:${photoId}:${size}:${token ?? ''}` : '';

  useEffect(() => {
    if (!sessionId || !photoId || syncUrl !== null) {
      return;
    }

    let cancelled = false;
    runtime
      .getPhotoSrc(sessionId, photoId, size, token)
      .then((res) => {
        if (!cancelled) {
          setAsyncState({ key, result: res });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAsyncState({
            key,
            result: {
              src: null,
              status: 'error',
              error: err instanceof Error ? err.message : String(err),
            },
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [runtime, sessionId, photoId, size, token, syncUrl, key]);

  if (!sessionId || !photoId) {
    return IDLE_RESULT;
  }

  if (syncUrl !== null) {
    return { src: syncUrl, status: 'ready' };
  }

  if (asyncState && asyncState.key === key) {
    return asyncState.result;
  }

  return LOADING_RESULT;
}
