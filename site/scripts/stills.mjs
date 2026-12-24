/** Six pictures for the page without motion, taken from the scene itself. Run from site/ with the dev server on: stills.mjs [phone] [ru|en|uz-cyrl]
 * Only the third and the fifth picture have words in them, so the other languages take the rest from Uzbek. */
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';

const { chromium } = createRequire(new URL('../../package.json', import.meta.url))('playwright-core');
const phone = process.argv.includes('phone');
const lang = ['ru', 'en', 'uz-cyrl'].find((l) => process.argv.includes(l));
const out = 'public/stills';
const name = (i) => `${out}/${phone ? 'm' : ''}${i + 1}${lang ? `-${lang}` : ''}`;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: phone ? { width: 393, height: 852 } : { width: 1512, height: 945 }, deviceScaleFactor: phone ? 2 : 1.5, isMobile: phone, hasTouch: phone });
await page.goto(`http://localhost:5190/${lang ? `${lang}/` : ''}`);
await page.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 40000 });
await page.addStyleTag({ content: '.bar, .top { display: none !important } section *, .s2::before { visibility: hidden !important } #scene { transition: none !important }' });
for (const [i, t] of (phone ? [0, 2.5, 4.9, 7.78, 9.2, 12] : [0, 3.1, 5.9, 9.18, 11.05, 14]).entries()) {
  if (lang && i !== 2 && i !== 4) continue;
  await page.evaluate(async (y) => { scrollTo(0, y * innerHeight); for (let k = 0; k < 5; k++) await new Promise(requestAnimationFrame); }, t);
  // The first one lies over the name, so everything around the chest stays clear.
  if (i === 0) await page.addStyleTag({ content: '.first-still, .first-still body, .first-still .stage { background: none !important } .first-still .plaster { display: none }' });
  await page.evaluate((on) => document.documentElement.classList.toggle('first-still', on), i === 0);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${name(i)}.png`, omitBackground: i === 0 });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', `${name(i)}.png`, '-c:v', 'libwebp', '-quality', '80', '-compression_level', '6', '-frames:v', '1', `${name(i)}.webp`]);
  rmSync(`${name(i)}.png`);
}
await browser.close();
