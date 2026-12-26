import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/theme.css';
import { App } from './App';
import { RuntimeProvider } from './runtime/RuntimeContext';
import type { PickloupeRuntime } from './runtime/types';

async function bootstrap(): Promise<PickloupeRuntime> {
  if (__PICKLOUPE_RUNTIME__ === 'web') {
    const isRemote = window.location.pathname.startsWith('/remote');
    const mode = new URLSearchParams(window.location.search).get('mode');
    if (isRemote && mode === 'webrtc') {
      const { createWebRtcRemoteRuntime } = await import(
        './runtime/webRuntime/webrtc/webrtcRemote'
      );
      return createWebRtcRemoteRuntime();
    }
    const { createWebLocalRuntime } = await import('./runtime/webRuntime/webLocalRuntime');
    const { WebRtcHostAdapter } = await import('./runtime/webRuntime/webrtc/webrtcHost');
    return createWebLocalRuntime({
      createPairingAdapter: (deps) => new WebRtcHostAdapter(deps),
    });
  }
  const { createServerRuntime } = await import('./runtime/serverRuntime');
  return createServerRuntime();
}

void bootstrap().then((runtime) => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <RuntimeProvider runtime={runtime}>
        <App />
      </RuntimeProvider>
    </React.StrictMode>
  );
});
