import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render } from '../src/page/render';
import { LANGS, words } from '../src/words';
import { toCyrillic } from '../src/words/cyrillic';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const spec = read('../../docs/superpowers/specs/2026-12-23-gazna-brand-design.md');
const form = read('../index.html');
const page = (id: (typeof LANGS)[number]['id'], base = '/sayt/') => render(form, id, base);
const texts = (value: unknown): string[] => (typeof value === 'string' ? [value] : Object.values(value as object).flatMap(texts));
/** The same lists of the same length, whatever is written in them. */
const shape = (value: unknown): unknown => (typeof value === 'string' ? 'text' : Array.isArray(value) ? value.map(shape) : Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, shape(v)])));

describe('words', () => {
  it.each(['uz', 'ru'] as const)('tells the story in %s word for word from the design', (lang) => {
    expect(words[lang].story).toHaveLength(6);
    for (const s of words[lang].story) {
      expect(spec).toContain(s.title);
      expect(spec).toContain(s.line);
    }
  });

  it.each(LANGS.map((l) => l.id))('has every text in %s', (lang) => {
    expect(shape(words[lang])).toEqual(shape(words.uz));
    expect(texts(words[lang]).filter((t) => !t.trim())).toEqual([]);
    expect(words[lang].petals).toHaveLength(9);
    expect(words[lang].entries).toHaveLength(6);
    for (const blank of ['{spent}', '{of}']) expect(words[lang].petal).toContain(blank);
  });

  it('writes Uzbek with U+02BB, never a plain apostrophe', () => {
    for (const t of texts(words.uz)) expect(t.replace('Google Play’da', '')).not.toMatch(/['’‘`]/);
  });

  it('names the categories as the app does', () => {
    const app = read('../../src/shared/default-categories.ts').replaceAll("\\'", "'");
    const same = (s: string) => s.replace(/[ʻʼ]/g, "'");
    for (const lang of ['uz', 'ru', 'en'] as const) for (const name of words[lang].petals.slice(0, 8)) expect(app).toContain(same(name));
  });
});

describe('Cyrillic Uzbek', () => {
  it.each([
    ['Gʻazna, oʻquvchi, yoʻq', 'Ғазна, ўқувчи, йўқ'],
    ['Ega yevroni eslaydi', 'Эга еврони эслайди'],
    ['Taʼlim, shahar, choy, yangi, yigʻim', 'Таълим, шаҳар, чой, янги, йиғим'],
    ['aeroport, poeziya', 'аэропорт, поэзия'],
    ['Excel yoki PDF, «Oʻrnatish» va {of} soʻm', 'Excel ёки PDF, «Oʻrnatish» ва {of} сўм'],
  ])('%s', (latin, cyrillic) => expect(toCyrillic(latin)).toBe(cyrillic));

  it('leaves no Latin letters except names and the words of the app', () => {
    const left = texts(words['uz-cyrl']).join(' ').replace(/«[^»]*»|\{\w+\}|App Store|Google Play|iPhone|Android|Safari|Chrome|Edge|Excel|PDF|PIN|Cloudflare|Telegram/g, '');
    expect(left.match(/[a-zʻʼ’]+/gi)).toBeNull();
  });
});

describe('the page', () => {
  it.each(LANGS)('is finished in $id and can be read without scripts', ({ id, tag, path }) => {
    const html = page(id);
    expect(html).not.toMatch(/\{\{|<!--(head|top|basics|foot|words)-->/);
    expect(html).toContain(`<html lang="${tag}">`);
    expect(html.match(/<h1/g)).toHaveLength(1);
    const plain = html.replaceAll('&amp;', '&').replaceAll('&quot;', '"');
    for (const s of words[id].story) expect(plain).toContain(s.title);
    for (const x of words[id].questions.list) expect(plain).toContain(x.a);
    expect(html).toContain(`rel="canonical" href="https://oilaviy-gazna.oilaviy-gazna.workers.dev/${path ? `sayt/${path}` : ''}"`);
  });

  it('leads to every language and marks the one that is open', () => {
    const html = page('ru');
    for (const l of LANGS) expect(html).toContain(`href="/sayt/${l.path}" lang="${l.tag}"`);
    expect(html.match(/aria-current="true">[^<]+/g)).toEqual(['aria-current="true">Русский', 'aria-current="true">Русский']);
  });

  it('has a place for every link inside it', () => {
    const html = page('uz');
    for (const [, id] of html.matchAll(/href="#([\w-]+)"/g)) expect(html).toContain(`id="${id}"`);
  });

  it('has the pictures it shows', () => {
    const missing = LANGS.flatMap(({ id, app }) => [`og/${id}.jpg`, ...[1, 2, 3].map((i) => `screens/${app}/${i}.webp`)])
      .filter((f) => !existsSync(new URL(`../public/${f}`, import.meta.url)));
    expect(missing).toEqual([]);
  });

  it('speaks the languages the worker knows', () => {
    const worker = read('../../src/shared/paths.ts');
    for (const l of LANGS) if (l.path) expect(worker).toContain(`'${l.id}'`);
  });
});
