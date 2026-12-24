/** The line at the top, the languages and the parts under the story. Run from site/ with the dev server on: check-page.mjs [folder for pictures] [address] */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const { chromium } = createRequire(new URL('../../package.json', import.meta.url))('playwright-core');
const out = process.argv[2] ?? 'walk/page';
const url = process.argv[3] ?? 'http://localhost:5190/';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const say = (what, ok, more = '') => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more); if (!ok) process.exitCode = 1; };
const open = async (width, height, path = '', options = {}) => {
  const page = await (await browser.newContext({ viewport: { width, height }, isMobile: width < 768, hasTouch: width < 768, ...options })).newPage();
  page.errors = [];
  page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(url + path);
  if (!options.reducedMotion && options.javaScriptEnabled !== false) await page.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 25000 });
  return page;
};
const rest = (page) => page.evaluate(async () => { for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame); });
const top = (page, id) => page.evaluate((i) => Math.round(document.querySelector(i).getBoundingClientRect().top), id);

await Promise.all([
  (async () => {
    const page = await open(1512, 945);
    for (const [i, id] of ['#ilova', '#huquqlar', '#boshlash', '#savollar'].entries()) {
      await page.locator('.top__nav a').nth(i).click();
      await rest(page);
      const h = await page.evaluate((s) => document.querySelector(`${s} h2`).getBoundingClientRect().top, id);
      say(`desktop: ${id} opens with its heading under the line`, h > 70 && h < 260, String(h));
    }
    await page.locator('.answers summary').nth(1).click();
    say('desktop: an answer opens', await page.locator('.answers details').nth(1).locator('p').isVisible());
    await page.locator('.top__name').click();
    await rest(page);
    say('desktop: the name leads to the beginning', (await page.evaluate(() => scrollY)) < 2);

    await page.locator('.drop--lang summary').click();
    say('desktop: four languages', (await page.locator('.drop--lang li:visible').count()) === 4);
    await page.screenshot({ path: `${out}/lang.png` });
    await page.keyboard.press('Escape');
    say('desktop: Esc closes the list and gives the focus back', await page.evaluate(() => !document.querySelector('.drop--lang').open && document.activeElement.matches('.drop--lang summary')));
    await page.locator('.drop--lang summary').click();
    await page.mouse.click(300, 600);
    say('desktop: a press outside closes the list', !(await page.locator('.drop--lang').evaluate((d) => d.open)));

    // In the middle of the story, then under it: the other language opens at the same place.
    for (const [what, go] of [['story', () => scrollTo(0, 8.9 * innerHeight)], ['questions', () => document.querySelector('#savollar').scrollIntoView()]]) {
      await page.evaluate(go);
      await rest(page);
      const before = what === 'story' ? await page.evaluate(() => scrollY) : await top(page, '#savollar');
      const target = (await page.evaluate(() => document.documentElement.lang)) === 'ru' ? 'en' : 'ru';
      await page.locator('.drop--lang summary').click();
      await page.locator(`.drop--lang a[data-lang=${target}]`).click();
      await page.waitForFunction((l) => document.documentElement.lang === l && document.documentElement.dataset.ready, target, { timeout: 25000 });
      await rest(page);
      const after = what === 'story' ? await page.evaluate(() => scrollY) : await top(page, '#savollar');
      say(`desktop: ${what} stays in place in another language`, Math.abs(before - after) < 40, `${before} ${after}`);
    }
    const kept = await page.evaluate(() => [localStorage.getItem('oilaviy_gazna_locale'), document.cookie]);
    say('desktop: the choice is kept for the app and for the worker', kept[0] === 'en' && kept[1].includes('gazna_lang=en'), kept.join(' '));
    say('desktop: no errors', page.errors.length === 0, page.errors.join(' | '));
  })(),
  (async () => {
    const page = await open(393, 852, 'ru/');
    await page.locator('.drop--menu summary').tap();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${out}/menu.png` });
    const box = await page.locator('.drop--menu li a').first().boundingBox();
    say('phone: lines of the menu are wide enough for a finger', box.height >= 48 && box.width > 300, JSON.stringify(box));
    await page.locator('.drop--menu li a').nth(2).tap();
    await rest(page);
    say('phone: the menu closes and the part opens', !(await page.locator('.drop--menu').evaluate((d) => d.open)) && Math.abs(await top(page, '#boshlash')) < 90, String(await top(page, '#boshlash')));
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator('.more').tap();
    await rest(page);
    say('phone: «more» skips the story', Math.abs(await top(page, '#ilova')) < 90, String(await top(page, '#ilova')));
    await page.locator('.top__in').evaluate((a) => a.addEventListener('click', (e) => e.preventDefault()));
    await page.locator('.top__in').tap();
    say('phone: a Russian link opens the sign-in page in Russian', (await page.evaluate(() => localStorage.getItem('oilaviy_gazna_locale'))) === 'ru');
    say('phone: no errors', page.errors.length === 0, page.errors.join(' | '));
  })(),
  ...[[320, 568], [360, 740], [430, 932], [820, 1180], [1024, 768], [1280, 720], [1920, 1080]].map(async ([w, h], n) => {
    const path = ['ru/', 'en/', 'uz-cyrl/', '', 'ru/', 'uz-cyrl/', 'ru/'][n];
    const page = await open(w, h, path, { reducedMotion: 'reduce' });
    const small = await page.evaluate(() => {
      const wide = document.documentElement.scrollWidth - innerWidth;
      const tight = [...document.querySelectorAll('.top :is(a, summary), .foot :is(a, button), .answers summary, .go a')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && b.height < 43.5; }).map((e) => e.outerHTML.slice(0, 80));
      const cut = [...document.querySelectorAll('.top > *, .basics h2, .basics h3, .foot *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && getComputedStyle(e).display !== 'none' && (b.right > innerWidth + 1 || e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display === 'block'); }).map((e) => e.outerHTML.slice(0, 80));
      const name = document.querySelector('.top__name').getBoundingClientRect();
      const next = [...document.querySelectorAll('.top > :not(.top__name)')].map((e) => e.getBoundingClientRect()).filter((b) => b.width).map((b) => b.left);
      return { wide, tight, cut, clash: name.right > Math.min(...next) };
    });
    say(`${w}x${h} ${path || 'uz'}: nothing sticks out, everything is large enough to press`, small.wide <= 0 && !small.tight.length && !small.cut.length && !small.clash, JSON.stringify(small));
    if (w === 320 || w === 820 || w === 1024) await page.screenshot({ path: `${out}/w${w}.png`, fullPage: true });
  }),
  (async () => {
    const page = await open(393, 852, 'ru/', { javaScriptEnabled: false });
    await page.locator('.drop--lang summary').tap();
    say('without scripts: the languages open', await page.locator('.drop--lang li').first().isVisible());
  })(),
]);
await browser.close();
