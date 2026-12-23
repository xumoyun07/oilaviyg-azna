import { defineConfig } from 'vite';

// `--mode app` puts the page into the build of the app: the worker shows it to guests at the address /
export default defineConfig(({ mode }) => {
  const insideApp = mode === 'app';
  return {
    base: insideApp ? '/sayt/' : '/',
    server: { port: 5190, strictPort: true },
    build: {
      ...(insideApp ? { outDir: '../dist/sayt', emptyOutDir: true } : {}),
      rolldownOptions: { input: insideApp ? ['index.html'] : ['index.html', 'preview.html'] },
      target: 'es2022',
      chunkSizeWarningLimit: 900,
    },
  };
});
