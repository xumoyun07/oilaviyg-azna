import { LANGS, type Words } from '../words';

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

type Language = (typeof LANGS)[number];
const STAR = 'M9.3 -0.0L11.0 -4.5L6.4 -5.9L4.6 -9.7L0.0 -8.0L-4.6 -9.7L-6.4 -5.9L-11.0 -4.5L-9.3 -0.0L-11.0 4.5L-6.4 5.9L-4.6 9.7L0.0 8.0L4.6 9.7L6.4 5.9L11.0 4.5Z';
const star = `<svg viewBox="-12 -12 24 24" aria-hidden="true"><path d="${STAR}"/></svg>`;

const contents = (w: Words) => ([['ilova', w.nav.app], ['huquqlar', w.nav.roles], ['boshlash', w.nav.start], ['savollar', w.nav.questions]] as const)
  .map(([id, name]) => `<li><a href="#${id}">${esc(name)}</a></li>`).join('');

const languages = (now: Language, base: string) => LANGS
  .map((l) => `<li><a href="${base}${l.path}" lang="${l.tag}" hreflang="${l.tag}" data-lang="${l.id}"${l === now ? ' aria-current="true"' : ''}>${l.name}</a></li>`).join('');

/** The line at the top: it stays on the screen in the story and under it. Everything opens without scripts. */
export function top(w: Words, lang: Language, base: string): string {
  return `<a class="skip" href="#ilova">${esc(w.nav.skip)}</a>
    <header class="top">
      <a class="top__name" href="#story" aria-label="${esc(w.story[0].title)}">${star}<span>${esc(w.story[0].title)}</span></a>
      <nav class="top__nav" aria-label="${esc(w.nav.menu)}"><ul>${contents(w)}</ul></nav>
      <details class="drop drop--lang">
        <summary aria-label="${esc(w.nav.language)}: ${lang.name}"><span class="drop__long">${lang.name}</span><span class="drop__short">${lang.short}</span></summary>
        <ul>${languages(lang, base)}</ul>
      </details>
      <a class="top__in" href="/kirish">${esc(w.nav.signIn)}</a>
      <details class="drop drop--menu">
        <summary aria-label="${esc(w.nav.menu)}"><i></i></summary>
        <ul>${contents(w)}</ul>
      </details>
    </header>`;
}

/** What a visitor looks for after the story: what the app does, who sees what, how to begin, answers. */
export function basics(w: Words, lang: Language, base: string): string {
  const { app, roles, start, questions } = w;
  return `<div class="basics">
      <section id="ilova" class="part" data-tone="plaster">
        <h2>${esc(app.title)}</h2>
        <div class="part__body">
          ${app.parts.map((p, i) => `<article class="shelf">
            <div><h3>${esc(p.title)}</h3><p>${esc(p.text)}</p></div>
            <div class="shelf__phone"><img src="${base}screens/${lang.app}/${i + 1}.webp" width="780" height="1240" loading="lazy" decoding="async" alt="${esc(p.alt)}" /></div>
          </article>`).join('\n          ')}
          <dl class="facts">${app.facts.map((f) => `<div><dt>${esc(f.name)}</dt><dd>${esc(f.text)}</dd></div>`).join('')}</dl>
        </div>
      </section>
      <section id="huquqlar" class="part" data-tone="turquoise">
        <h2>${esc(roles.title)}</h2>
        <div class="part__body">
          <p class="part__lead">${esc(roles.text)}</p>
          <dl class="roles">${roles.list.map((r) => `<div><dt>${esc(r.name)}</dt><dd>${esc(r.text)}</dd></div>`).join('')}</dl>
        </div>
      </section>
      <section id="boshlash" class="part" data-tone="plaster">
        <h2>${esc(start.title)}</h2>
        <div class="part__body">
          <ol class="steps">${start.steps.map((s) => `<li><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></li>`).join('')}</ol>
          <p class="go"><a class="plate" href="/kirish?yangi=1">${esc(start.create)}</a><a class="quiet" href="/kirish">${esc(start.have)}</a></p>
          <div id="ornatish" class="install">
            <h3>${esc(start.install)}</h3>
            <p>${esc(start.installText)}</p>
            <dl class="facts">${start.ways.map((f) => `<div><dt>${esc(f.name)}</dt><dd>${esc(f.text)}</dd></div>`).join('')}</dl>
          </div>
        </div>
      </section>
      <section id="savollar" class="part" data-tone="plaster">
        <h2>${esc(questions.title)}</h2>
        <div class="part__body answers">
          ${questions.list.map((x) => `<details><summary>${esc(x.q)}</summary><p>${esc(x.a)}</p></details>`).join('\n          ')}
        </div>
      </section>
    </div>`;
}

export function foot(w: Words, lang: Language, base: string): string {
  return `<footer class="foot" data-tone="walnut">
      <div class="foot__name"><p>${esc(w.story[0].title)}</p><p>${esc(w.foot.line)}</p></div>
      <nav aria-label="${esc(w.nav.menu)}"><ul>${contents(w)}<li><a href="/kirish">${esc(w.nav.signIn)}</a></li></ul></nav>
      <nav aria-label="${esc(w.nav.language)}"><ul>${languages(lang, base)}</ul></nav>
      <button class="quiet" type="button" data-share>${esc(w.foot.share)}</button>
    </footer>`;
}
