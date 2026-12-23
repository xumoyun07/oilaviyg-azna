/** The own scroll bar: native one gone, star follows the page, drag, press on the groove, keys, phone. */
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../../package.json', import.meta.url))('playwright-core');
// Playwright hides the bars of the browser; without this flag the check would prove nothing.
const browser = await chromium.launch({ channel: 'chrome', ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const say = (what, ok, more = '') => { if (!ok) process.exitCode = 1; console.log(ok ? 'ok  ' : 'FAIL', what, more); };
const url = process.env.URL ?? 'http://localhost:5190/';
const open = async (o) => {
  const page = await (await browser.newContext(o)).newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(url);
  await page.waitForFunction(() => document.documentElement.dataset.ready || !document.documentElement.classList.contains('live'), null, { timeout: 40000 });
  return page;
};
const k = (page) => page.evaluate(() => scrollY / (document.documentElement.scrollHeight - innerHeight));
const star = async (page) => { const b = await page.locator('.bar__star').evaluate((e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); return b; };
const settle = (page) => page.waitForTimeout(250);
await Promise.all([
  (async () => {
    const page = await open({ viewport: { width: 1512, height: 945 } });
    say('the bar of the browser takes no room', await page.evaluate(() => innerWidth === document.documentElement.clientWidth));
    let [x, y] = await star(page);
    say('the star starts at the top', y < 40, `${x} ${y}`);
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 60, 472, { steps: 12 }); await settle(page);
    const half = await k(page); const held = await star(page);
    say('dragging moves the page and the star stays in the hand', Math.abs(half - 0.5) < 0.01 && Math.abs(held[1] - 472) < 3, `${half.toFixed(3)} ${held[1].toFixed(0)}`);
    await page.screenshot({ path: 'walk/bar-half.png', clip: { x: 1212, y: 300, width: 300, height: 300 } });
    await page.mouse.up(); await page.mouse.move(400, 400); await settle(page);
    say('and lets go', Math.abs((await k(page)) - half) < 0.001);
    await page.mouse.click(x, 900); await settle(page);
    say('a press on the groove brings the star there', (await k(page)) > 0.9, (await k(page)).toFixed(3));
    await page.keyboard.press('Home'); await page.waitForTimeout(900);
    say('keys scroll as before', (await k(page)) === 0);
    for (const [i, t] of [0, 3.1, 8.9, 11.05, 14].entries()) { await page.evaluate((v) => scrollTo(0, v * innerHeight), t); await settle(page); await page.screenshot({ path: `walk/bar${i}.png` }); }
    say('no errors', !page.errors.length, page.errors.join());
  })(),
  (async () => {
    const page = await open({ viewport: { width: 1512, height: 945 }, reducedMotion: 'reduce' });
    await page.evaluate(() => scrollTo(0, 1e6)); await settle(page);
    say('works on the page with pictures', (await star(page))[1] > 900);
  })(),
  (async () => {
    const page = await open({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const o = () => page.locator('.bar').evaluate((e) => [getComputedStyle(e).opacity, getComputedStyle(e).pointerEvents].join());
    const before = await o();
    await page.evaluate(() => scrollTo(0, 6 * innerHeight));
    // The bar comes in over 0.12 s and leaves after a pause: wait for it to be fully there, at most a second
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.bar')).opacity === '1', null, { timeout: 1000 }).catch(() => {});
    const moving = await o(); await page.screenshot({ path: 'walk/bar-phone.png' }); await page.waitForTimeout(1500);
    say('phone: shows while the page moves and never takes the finger', before === '0,none' && moving === '1,none' && (await o()) === '0,none', `${before} ${moving}`);
  })(),
]);
await browser.close();
