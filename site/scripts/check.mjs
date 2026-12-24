/** The things a scroll does not show: page without motion, petals under the pointer, keyboard, reload in the middle. */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const { chromium } = createRequire(new URL('../../package.json', import.meta.url))('playwright-core');
mkdirSync('walk/check', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const url = 'http://localhost:5190/';
const say = (what, ok, more = '') => console.log(ok ? 'ok  ' : 'FAIL', what, more);
const open = async (options = {}, prepare) => {
  const page = await (await browser.newContext({ viewport: { width: 1512, height: 945 }, ...options })).newPage();
  page.errors = [];
  page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
  page.on('pageerror', (e) => page.errors.push(e.message));
  await prepare?.(page);
  await page.goto(options.at ?? url);
  return page;
};
const ready = (page) => page.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 40000 });
const settle = (page, y) => page.evaluate(async (t) => { if (t !== undefined) scrollTo(0, t * innerHeight); for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame); }, y);

await Promise.all([
  (async () => {
    const page = await open({ reducedMotion: 'reduce' });
    await page.waitForLoadState('networkidle');
    const r = await page.evaluate(() => ({ live: document.documentElement.classList.contains('live'), h: document.querySelector('#story').getBoundingClientRect().height / innerHeight, wide: document.documentElement.scrollWidth > innerWidth, pictures: performance.getEntriesByType('resource').filter((e) => e.name.includes('/stills/')).length, model: performance.getEntriesByType('resource').some((e) => e.name.endsWith('.glb')) }));
    say('less motion: six pictures, no 3D', !r.live && Math.round(r.h) === 6 && r.pictures === 6 && !r.model && !r.wide, JSON.stringify(r));
    await page.screenshot({ path: 'walk/check/still.png', fullPage: true });
    const forced = await open({ reducedMotion: 'reduce', at: `${url}?motion=on` });
    await ready(forced);
    say('?motion=on starts the 3D', true);
  })(),
  (async () => {
    const page = await open({}, (p) => p.route('**/sandiq.glb', (r) => r.abort()));
    await page.waitForFunction(() => !document.documentElement.classList.contains('live'), null, { timeout: 20000 });
    const styled = await page.evaluate(() => [...document.querySelectorAll('section[style]:not([style=""]), section > [style]:not([style=""])')].map((e) => e.outerHTML.slice(0, 160)));
    say('model lost: page with pictures', styled.length === 0, styled.join(' '));
  })(),
  (async () => {
    const page = await open();
    await ready(page);
    await settle(page, 8.9);
    const before = await page.textContent('.petal b');
    const names = new Set();
    for (let a = 0; a < 8; a++) {
      await page.mouse.move(1512 * 0.66 + Math.cos((a * Math.PI) / 4 + 0.39) * 165, 945 * 0.47 + Math.sin((a * Math.PI) / 4 + 0.39) * 165);
      await settle(page);
      names.add(await page.textContent('.petal b'));
    }
    say('pointer names all petals', names.size === 8, `${before} | ${[...names].join(', ')}`);
    await page.mouse.move(20, 20);

    await settle(page, 8.4);
    const chest = () => page.evaluate(() => JSON.stringify([gazna.state.girih.fill, gazna.state.chest.size, scrollY]));
    const there = await chest();
    await page.reload();
    await ready(page);
    await settle(page);
    say('reload in the middle keeps the picture', (await chest()) === there, there);

    await settle(page, 0);
    await page.focus('.s6 .plate');
    await page.waitForTimeout(400);
    say('Tab to the last button scrolls to it', await page.evaluate(() => gazna.state.copy[5].o > 0.9));
    await settle(page, 0);
    say('page is clean', page.errors.length === 0, page.errors.join('; '));
    const links = await page.$$eval('#story .plate', (all) => all.map((a) => a.pathname));
    say('buttons lead to the app', links.length === 2 && links.every((l) => l === '/kirish'), links.join());
  })(),
  ...[[1920, 945], [1280, 720], [1024, 768], [2560, 1300]].map(async ([width, height]) => {
    const page = await open({ viewport: { width, height } });
    await ready(page);
    for (const t of [0, 5.8, 8.9, 14]) {
      await settle(page, t);
      if (!t) await page.waitForTimeout(800);
      await page.screenshot({ path: `walk/check/${width}-${t}.png` });
    }
    say(`${width}x${height} does not move sideways`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }),
]);
await browser.close();
