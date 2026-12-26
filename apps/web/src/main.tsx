import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/theme.css';
import { App } from './App';
import { RuntimeProvider } from './runtime/RuntimeContext';
import { createServerRuntime } from './runtime/serverRuntime';

const runtime = createServerRuntime();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RuntimeProvider runtime={runtime}>
      <App />
    </RuntimeProvider>
  </React.StrictMode>
);
