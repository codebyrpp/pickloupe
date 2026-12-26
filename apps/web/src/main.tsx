import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/theme.css';
import { App } from './App';
import { RuntimeProvider } from './runtime/RuntimeContext';
import type { PickloupeRuntime } from './runtime/types';

async function bootstrap(): Promise<PickloupeRuntime> {
  if (__PICKLOUPE_RUNTIME__ === 'web') {
    const { createWebLocalRuntime } = await import('./runtime/webRuntime/webLocalRuntime');
    return createWebLocalRuntime();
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
