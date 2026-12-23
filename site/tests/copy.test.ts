import { describe, expect, it } from 'vitest';
import { copy } from '../src/core/copy';
import { readFileSync } from 'node:fs';

const spec = readFileSync(new URL('../../docs/superpowers/specs/2026-12-23-gazna-brand-design.md', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

describe('copy', () => {
  it.each(['uz', 'ru'] as const)('has 6 sections in %s, word for word from the design', (lang) => {
    expect(copy[lang]).toHaveLength(6);
    for (const s of copy[lang]) {
      expect(spec).toContain(s.title);
      expect(spec).toContain(s.line);
    }
  });

  it('writes Uzbek with U+02BB, never a plain apostrophe', () => {
    for (const s of copy.uz) expect(`${s.title}${s.line}`).not.toMatch(/['’‘`]/);
  });

  it('is in the page itself, so it can be read without JavaScript', () => {
    expect(html.match(/<section/g)).toHaveLength(6);
    expect(html.match(/<h1/g)).toHaveLength(1);
    for (const s of copy.uz) {
      expect(html).toContain(s.title);
      expect(html).toContain(s.line);
    }
  });
});
