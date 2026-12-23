import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5190, strictPort: true },
  build: {
    rolldownOptions: { input: ['index.html', 'preview.html'] },
    target: 'es2022', chunkSizeWarningLimit: 900,
  },
});
