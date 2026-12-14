import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import '@fontsource/playfair-display/400.css';
import '@fontsource/playfair-display/500.css';
import './styles/global.css';

import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
