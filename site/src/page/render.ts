import { LANGS, words, type Lang, type Words } from '../words';
import { basics, esc, foot, top } from './parts';

/** The live address. Links for search engines and link previews have to be complete. */
export const SITE = 'https://oilaviy-gazna.oilaviy-gazna.workers.dev';

/** What the scripts of the page need: the words that are drawn on the canvas or change while the page is read. */
export type PageWords = Pick<Words, 'petal' | 'petals' | 'entries' | 'copied'> & { lang: Lang; app: 'uz' | 'ru' | 'en' };

/** The address people see and share: the main one for Uzbek, the folder of the public site for the other languages. */
const address = (path: string) => (path ? `${SITE}/sayt/${path}` : `${SITE}/`);

function head(id: Lang): string {
  const lang = LANGS.find((l) => l.id === id)!;
  const w = words[id];
  return [
    `<title>${esc(w.title)}</title>`,
    `<meta name="description" content="${esc(w.about)}" />`,
    `<link rel="canonical" href="${address(lang.path)}" />`,
    ...LANGS.map((l) => `<link rel="alternate" hreflang="${l.tag}" href="${address(l.path)}" />`),
    `<link rel="alternate" hreflang="x-default" href="${address('')}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="Gʻazna" />',
    `<meta property="og:title" content="${esc(w.title)}" />`,
    `<meta property="og:description" content="${esc(w.about)}" />`,
    `<meta property="og:url" content="${address(lang.path)}" />`,
    `<meta property="og:image" content="${SITE}/sayt/og/${id}.jpg" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta name="twitter:card" content="summary_large_image" />',
  ].join('\n    ');
}

/** index.html is a form with blanks. base: / while developing, /sayt/ inside the app. */
export function render(html: string, id: Lang, base: string): string {
  const w = words[id];
  const lang = LANGS.find((l) => l.id === id)!;
  const page: PageWords = { lang: id, app: lang.app, petal: w.petal, petals: w.petals, entries: w.entries, copied: w.copied };
  const blanks: Record<string, string> = {
    tag: lang.tag,
    open: esc(w.open),
    more: esc(w.more),
    help: esc(w.help),
    ...Object.fromEntries(w.story.flatMap((s, i) => [[`title${i + 1}`, esc(s.title)], [`line${i + 1}`, esc(s.line)]])),
  };
  return html
    .replace('<!--head-->', () => head(id))
    .replace('<!--top-->', () => top(w, lang, base))
    .replace('<!--basics-->', () => basics(w, lang, base))
    .replace('<!--foot-->', () => foot(w, lang, base))
    .replace('<!--words-->', () => `<script type="application/json" id="words">${JSON.stringify(page).replace(/</g, '\\u003c')}</script>`)
    .replace(/\{\{(\w+)\}\}/g, (_m, name: string) => {
      if (!(name in blanks)) throw new Error(`index.html asks for "${name}", and there is no such text`);
      return blanks[name];
    });
}
