import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { render } from './src/page/render';
import { LANGS } from './src/words';

/** index.html is one form; this writes a finished page for each language into its own folder: /, /uz-cyrl/, /ru/, /en/. */
function pages(): Plugin {
  let base = '/';
  let out = '';
  const langOf = (url = '') => {
    const path = url.split(/[?#]/)[0].slice(base.length);
    return LANGS.find((l) => l.path && `${path}/`.startsWith(l.path)) ?? LANGS[0];
  };
  return {
    name: 'gazna-pages',
    configResolved(config) { base = config.base; out = join(config.root, config.build.outDir); },
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const lang = langOf(req.originalUrl);
        if (lang.path && req.url?.split(/[?#]/)[0].replace(/\/?$/, '/') === `/${lang.path}`) req.url = '/index.html';
        next();
      });
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html, ctx) => (ctx.server && ctx.path.endsWith('index.html') ? render(html, langOf(ctx.originalUrl).id, base) : html),
    },
    writeBundle() {
      const html = readFileSync(join(out, 'index.html'), 'utf8');
      for (const lang of LANGS) {
        mkdirSync(join(out, lang.path), { recursive: true });
        writeFileSync(join(out, lang.path, 'index.html'), render(html, lang.id, base));
      }
    },
  };
}

// `--mode app` puts the page into the build of the app: the worker shows it to guests at the address /
export default defineConfig(({ mode }) => {
  const insideApp = mode === 'app';
  return {
    base: insideApp ? '/sayt/' : '/',
    plugins: [pages()],
    server: { port: 5190, strictPort: true },
    build: {
      ...(insideApp ? { outDir: '../dist/sayt', emptyOutDir: true } : {}),
      rolldownOptions: { input: insideApp ? ['index.html'] : ['index.html', 'preview.html'] },
      target: 'es2022',
      chunkSizeWarningLimit: 900,
    },
  };
});
