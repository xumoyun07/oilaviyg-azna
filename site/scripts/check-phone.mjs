/** Phone page at 393x852 with touch: gestures, page without motion, crossing 768 px, reload, /preview. URL=... for another server. */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const { chromium } = createRequire(new URL('../../package.json', import.meta.url))('playwright-core');
mkdirSync('walk/check', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const url = process.env.URL ?? 'http://localhost:5190/';
const PHONE = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
let failed = 0;
const say = (what, ok, more = '') => { failed += !ok; console.log(ok ? 'ok  ' : 'FAIL', what, more); };
const open = async (options, at = url) => {
  const page = await (await browser.newContext(options)).newPage();
  page.errors = [];
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && page.errors.push(m.text()));
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(at);
  return page;
};
const ready = (page) => page.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 40000 });
const settle = (page, y) => page.evaluate(async (t) => { if (t !== undefined) scrollTo(0, t * innerHeight); for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame); }, y);
const state = (page) => page.evaluate(() => JSON.parse(JSON.stringify(gazna.state, (k, v) => (k === '_gsap' ? undefined : v))));

await Promise.all([
  (async () => {
    const page = await open(PHONE);
    await ready(page);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });

    // Sideways: the chest turns, the page stays.
    const before = await page.screenshot();
    await touch('touchStart', 120, 540);
    for (let x = 130; x <= 300; x += 17) await touch('touchMove', x, 540);
    await page.waitForTimeout(700);
    const turned = await page.screenshot();
    const stayed = await page.evaluate(() => scrollY === 0);
    await touch('touchEnd');
    say('sideways swipe turns the chest and does not scroll', stayed && !before.equals(turned));

    // A finger drags the page, down and back.
    const drag = async (from, to, times) => {
      for (let k = 0; k < times; k++) {
        await touch('touchStart', 196, from);
        for (let i = 1; i <= 20; i++) { await touch('touchMove', 196, from + ((to - from) * i) / 20); await page.waitForTimeout(8); }
        await touch('touchEnd');
        await page.waitForTimeout(120);
      }
    };
    await drag(720, 160, 4);
    await page.waitForTimeout(500);
    const there = await page.evaluate(() => [scrollY / innerHeight, gazna.story.time(), gazna.state.chest.size]);
    say('finger scrolls the story', there[0] > 2 && Math.abs(there[0] - there[1]) < 0.02, there.map((n) => n.toFixed(2)).join(' '));
    await drag(160, 760, 6);
    await page.waitForTimeout(700);
    say('and brings it back to the start', await page.evaluate(() => scrollY === 0 && Math.abs(gazna.state.chest.size - 96) < 0.01));

    // Petals by tap.
    await settle(page, 7.3);
    const names = new Set();
    for (let a = 0; a < 8; a++) {
      const t = (a * Math.PI) / 4 + 0.39;
      await page.touchscreen.tap(196 + Math.cos(t) * 82, 358 + Math.sin(t) * 82);
      await settle(page);
      names.add(await page.textContent('.petal b'));
    }
    say('tap names all petals', names.size === 8, [...names].join(', '));
    await settle(page, 7.62);
    say('the name goes on with the story', (await page.textContent('.petal b')).length > 0);

    await settle(page, 9.8);
    const held = JSON.stringify(await state(page));
    await page.reload();
    await ready(page);
    await settle(page);
    say('reload in the middle keeps the picture', JSON.stringify(await state(page)) === held);
    for (const [i, t] of [0, 2.5, 4.9, 7.3, 9.2, 12].entries()) {
      await settle(page, t);
      const r = await page.evaluate((k) => {
        const s = document.querySelectorAll('section')[k];
        const boxes = [...s.querySelectorAll('h1, h2, p, .plate, .quiet')].filter((e) => e.textContent).map((e) => e.getBoundingClientRect());
        const taps = [...s.querySelectorAll('.plate, .quiet')].map((e) => e.getBoundingClientRect().height);
        return { inside: boxes.every((b) => b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight), taps };
      }, i);
      say(`section ${i + 1}: words inside the screen, buttons at least 44 px`, r.inside && r.taps.every((h) => h >= 44));
    }
    say('page is clean and does not move sideways', page.errors.length === 0 && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), page.errors.join('; '));
  })(),
  (async () => {
    const page = await open({ ...PHONE, reducedMotion: 'reduce' });
    await page.waitForLoadState('networkidle');
    const r = await page.evaluate(() => ({ live: document.documentElement.classList.contains('live'), wide: document.documentElement.scrollWidth > innerWidth, pictures: performance.getEntriesByType('resource').filter((e) => e.name.includes('/stills/')).map((e) => e.name.split('/').pop()), model: performance.getEntriesByType('resource').some((e) => e.name.endsWith('.glb')) }));
    say('less motion: six upright pictures, no 3D', !r.live && !r.wide && !r.model && r.pictures.length === 6 && r.pictures.every((n) => n.startsWith('m')), JSON.stringify(r.pictures));
    await page.screenshot({ path: 'walk/check/phone-still.png', fullPage: true });
  })(),
  (async () => {
    const page = await open({ viewport: { width: 1000, height: 852 } });
    await ready(page);
    await settle(page, 8.9);
    const seen = [];
    for (const width of [393, 1000, 393]) {
      await page.setViewportSize({ width, height: 852 });
      await page.waitForTimeout(300);
      await ready(page);
      await settle(page);
      seen.push(await page.evaluate(() => [gazna.story.duration(), gazna.scene.info().triangles > 0, document.querySelectorAll('canvas').length].join()));
    }
    // Turned over again before the 3D has come.
    await page.setViewportSize({ width: 1000, height: 852 });
    await page.setViewportSize({ width: 393, height: 852 });
    await page.waitForTimeout(400);
    await ready(page);
    seen.push(await page.evaluate(() => gazna.story.duration()));
    say('crossing 768 px swaps the versions', seen.join(' ') === '12,true,1 14,true,1 12,true,1 12', seen.join(' '));
    say('and leaves no errors', page.errors.length === 0, page.errors.join('; '));
  })(),
  (async () => {
    const page = await open({ viewport: { width: 1512, height: 945 }, reducedMotion: 'reduce' }, `${url}preview.html`);
    const inner = async () => {
      const f = await (await page.waitForSelector('iframe')).contentFrame();
      await f.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 40000 });
      return f.evaluate(() => [innerWidth, innerHeight].join('x'));
    };
    const first = await inner();
    await page.screenshot({ path: 'walk/check/preview-desktop.png' });
    await page.click('text=Mobile 393x852');
    await page.waitForTimeout(300);
    const second = await inner();
    await page.mouse.move(756, 500);
    await page.mouse.wheel(0, 2100);
    await page.waitForTimeout(900);
    await page.screenshot({ path: 'walk/check/preview-phone.png' });
    say('preview switches 1512x945 and 393x852 with motion on', first === '1512x945' && second === '393x852', `${first} ${second}`);
    const phone = await open(PHONE, `${url}preview.html`);
    await phone.waitForURL(/\?motion=on$/);
    say('on a phone the preview is the page itself', true);
  })(),
]);
await browser.close();
process.exit(failed ? 1 : 0);
