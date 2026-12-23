import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // Local dev: the UI runs on Vite, the API runs on `wrangler dev` (npm run dev:worker).
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false },
    },
  },
  build: {
    manifest: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            {
              name: 'dexie-vendor',
              test: /node_modules[\\/](dexie|dexie-react-hooks)[\\/]/,
            },
          ],
        },
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/client',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      // src/client/pwa/register.ts does it: it also reloads an untouched page after a release
      injectRegister: false,
      includeManifestIcons: false,
      manifest: {
        name: 'Gʻazna',
        short_name: 'Gʻazna',
        description: "Oilangizning puli bir joyda. Internetsiz ham ishlaydi, bepul.",
        lang: 'uz',
        id: '/',
        categories: ['finance'],
        theme_color: '#2f5a52',
        background_color: '#e1dbcf',
        display: 'standalone',
        // Never /: without a sign-in that address shows the public site
        start_url: '/kirish',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        // Shown by the install window of Chrome. Not in globPatterns, so phones do not store them.
        screenshots: [
          {
            src: '/install/telefon.webp',
            sizes: '786x1704',
            type: 'image/webp',
            form_factor: 'narrow',
            label: 'Amallar tarixi',
          },
          {
            src: '/install/kompyuter.webp',
            sizes: '1440x900',
            type: 'image/webp',
            form_factor: 'wide',
            label: 'Asosiy',
          },
        ],
      },
      injectManifest: {
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,woff2,svg,png}'],
      },
    }),
  ],
});