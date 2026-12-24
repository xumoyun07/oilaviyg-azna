/** The line at the top, the languages and the links under the story. Works the same with the 3D scene and without it. */
import type { PageWords } from '../page/render';

export const pageWords: PageWords = JSON.parse(document.querySelector('#words')!.textContent!);

/** The app keeps its language here (src/client/i18n/use-i18n.ts), the worker reads the cookie to answer at / (src/worker/index.ts). */
const APP_LANGUAGE = 'oilaviy_gazna_locale';
const COOKIE = 'gazna_lang';
const PLACE = 'gazna_place';

const root = document.documentElement;
const story = document.querySelector<HTMLElement>('#story')!;

const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* Private window: the choice lives until the page is closed. */ } };
const stored = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };

/** Which part is under the top edge of the window and how much of it has gone by, so a page of another height can open at the same words. */
export function placeNow(): [part: number, share: number] {
  const parts = [story, ...document.querySelectorAll<HTMLElement>('.basics > *, .foot')];
  const at = Math.max(0, parts.filter((el) => el.getBoundingClientRect().top <= 1).length - 1);
  const box = parts[at].getBoundingClientRect();
  return [at, -box.top / (at ? box.height : Math.max(1, box.height - innerHeight))];
}
export function goTo([at, share]: [number, number]): void {
  const parts = [story, ...document.querySelectorAll<HTMLElement>('.basics > *, .foot')];
  const box = parts[at]?.getBoundingClientRect();
  if (box) scrollTo({ top: scrollY + box.top + share * (at ? box.height : box.height - innerHeight), behavior: 'instant' });
}

export function createPage(): void {
  const { lang, app } = pageWords;

  // A new language opens where the reader was.
  try {
    const place = sessionStorage.getItem(PLACE);
    sessionStorage.removeItem(PLACE);
    if (place && !location.hash) goTo(JSON.parse(place));
  } catch { /* The page opens from the top. */ }

  document.addEventListener('click', (e) => {
    const link = (e.target as Element).closest?.('a');
    if (link?.dataset.lang) {
      const secure = location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `${COOKIE}=${link.dataset.lang}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
      remember(APP_LANGUAGE, link.dataset.lang.startsWith('uz') ? 'uz' : link.dataset.lang);
      try { sessionStorage.setItem(PLACE, JSON.stringify(placeNow())); } catch { /* See above. */ }
    }
    // Somebody who came by a Russian link gets the sign-in page in Russian as well.
    if (link?.pathname === '/kirish' && (lang !== 'uz' || !stored(APP_LANGUAGE))) remember(APP_LANGUAGE, app);
  });

  // The two lists close like any menu: a press outside, Esc, a chosen line, the other list.
  const drops = [...document.querySelectorAll<HTMLDetailsElement>('.drop')];
  document.addEventListener('click', (e) => {
    const inside = e.target as Element;
    for (const d of drops) if (d.open && (!d.contains(inside) || inside.closest('a'))) d.open = false;
  });
  document.addEventListener('keydown', (e) => {
    const open = e.key === 'Escape' && drops.find((d) => d.open);
    if (!open) return;
    open.open = false;
    open.querySelector('summary')!.focus();
  });
  for (const d of drops) d.addEventListener('focusout', (e) => { if (e.relatedTarget && !d.contains(e.relatedTarget as Node)) d.open = false; });

  // Until there is anything to pay for, help means telling the relatives. They get the page in the language of the sender.
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-share]')) {
    button.addEventListener('click', async () => {
      const path = new URL(document.querySelector<HTMLLinkElement>('link[rel=canonical]')!.href).pathname;
      const page = { title: document.title, url: location.origin + path };
      try {
        if (navigator.share) await navigator.share(page);
        else if (!navigator.clipboard) button.textContent = page.url; // Only a secure address may copy.
        else {
          await navigator.clipboard.writeText(page.url);
          button.textContent = pageWords.copied;
        }
      } catch { /* The visitor closed the share sheet. */ }
    });
  }

  // Under the story the line at the top takes the colour of the part it lies on. In the story main.ts tells it.
  const parts = [...document.querySelectorAll<HTMLElement>('[data-tone]')];
  let asked = 0;
  const look = () => {
    asked = 0;
    const part = parts.filter((el) => el.getBoundingClientRect().top <= 40).pop();
    if (part) root.dataset.part = part.dataset.tone;
    // The chest is on its way out under the line.
    else if (story.getBoundingClientRect().bottom < innerHeight * 0.96) root.dataset.part = 'plaster';
    else delete root.dataset.part;
    root.toggleAttribute('data-named', scrollY > innerHeight * 0.75);
  };
  const ask = () => { asked ||= requestAnimationFrame(look); };
  addEventListener('scroll', ask, { passive: true });
  addEventListener('resize', ask);
  look();
}
