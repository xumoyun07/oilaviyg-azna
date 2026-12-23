import './styles/global.css';

import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { watchInstall } from './pwa/install';
import { recoverFromMissingFiles, registerServiceWorker } from './pwa/register';

watchInstall();
recoverFromMissingFiles();
if (import.meta.env.PROD) registerServiceWorker();

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
