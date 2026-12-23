/**
 * Looks at the page the way a visitor scrolls it.
 *   node scripts/walk.mjs shots 0 1.9 5.6      stills at these screens of scrolling, one contact sheet
 *   node scripts/walk.mjs film 5 7.6 40        40 stills between two places, a video and a contact sheet
 *   node scripts/walk.mjs speed                frame times: slow and fast, down and up (or: speed 1 4)
 * Options: URL=..., SIZE=1512x945, OUT=walk, COLS=3, DPR=2, SLOW=4 (processor that many times slower)
 * SIZE below 768 px wide is a phone: touch, no mouse.
 */
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';

const { chromium } = createRequire(new URL('../../package.json', import.meta.url))('playwright-core');
const [mode = 'shots', ...args] = process.argv.slice(2);
const [width, height] = (process.env.SIZE ?? '1512x945').split('x').map(Number);
const out = process.env.OUT ?? 'walk';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', `--window-size=${width + 20},${height + 140}`] });
const page = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: Number(process.env.DPR ?? 1), isMobile: width < 768, hasTouch: width < 768 })).newPage();
const problems = [];
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
page.on('pageerror', (e) => problems.push(e.message));
await page.goto(process.env.URL ?? 'http://localhost:5190/');
await page.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 40000 });
await page.waitForTimeout(900);
if (process.env.SLOW) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.SLOW) });
const end = await page.evaluate(() => gazna.story.duration());
const go = (t) => page.evaluate(async (y) => { scrollTo(0, y * innerHeight); for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame); }, t);
const sheet = (names, file, cols) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...names.flatMap((n) => ['-i', n]), '-filter_complex',
  `${names.map((_, i) => `[${i}]scale=${Math.round(1800 / cols)}:-2[s${i}]`).join(';')};${names.map((_, i) => `[s${i}]`).join('')}${names.length > 1 ? `xstack=inputs=${names.length}:fill=black:layout=${names.map((_, i) => `${Array.from({ length: i % cols }, () => 'w0').join('+') || 0}_${Array.from({ length: Math.floor(i / cols) }, () => 'h0').join('+') || 0}`).join('|')}` : 'null'}`, '-frames:v', '1', file]);

if (mode === 'speed') {
  for (const [name, from, to, ms] of args.length ? [['part', +args[0], +args[1], 5000], ['again', +args[1], +args[0], 5000]] : [['slow down', 0, end, 14000], ['fast up', end, 0, 1600], ['fast down', 0, end, 1600], ['slow up', end, 0, 14000]]) {
    const r = await page.evaluate(([a, b, time]) => new Promise((done) => {
      const t = [];
      let last = performance.now();
      const start = last;
      requestAnimationFrame(function f(n) {
        t.push([n - last, scrollY / innerHeight]);
        last = n;
        const k = Math.min(1, (n - start) / time);
        scrollTo(0, (a + (b - a) * k) * innerHeight);
        if (k < 1) return requestAnimationFrame(f);
        t.shift();
        const ms = t.map((x) => x[0]).sort((x, y) => x - y);
        done({ frames: t.length, p50: ms[t.length >> 1], p95: ms[Math.floor(t.length * 0.95)], max: ms.at(-1), over33: t.filter((x) => x[0] > 34).length, over20: t.filter((x) => x[0] > 20).length, worst: t.filter((x) => x[0] > 30).map((x) => x.map((v) => +v.toFixed(1))) });
      });
    }), [from, to, ms]);
    console.log(name, JSON.stringify(r));
  }
} else {
  const places = mode === 'film' ? Array.from({ length: +args[2] }, (_, i) => +args[0] + ((args[1] - args[0]) * i) / (args[2] - 1)) : args.map(Number);
  const names = [];
  for (const [i, t] of places.entries()) {
    await go(t);
    names.push(`${out}/${mode}-${String(i).padStart(3, '0')}.png`);
    await page.screenshot({ path: names[i] });
  }
  if (mode === 'film') {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '12', '-i', `${out}/film-%03d.png`, '-pix_fmt', 'yuv420p', '-vf', 'crop=trunc(iw/2)*2:trunc(ih/2)*2', `${out}/film.mp4`]);
    sheet(names.filter((_, i) => i % Math.ceil(names.length / 12) === 0), `${out}/film.png`, 4);
    names.forEach((n) => rmSync(n));
  } else sheet(names, `${out}/shots.png`, Number(process.env.COLS ?? Math.min(3, names.length)));
}
console.log('gpu', await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); return g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL); }));
console.log('info', JSON.stringify(await page.evaluate(() => ({ ...window.gazna?.scene.info(), sideways: document.documentElement.scrollWidth > innerWidth }))));
console.log('problems', JSON.stringify([...new Set(problems)]));
await browser.close();
