/** The picture that Telegram shows next to a link, one for each language. Run from site/ with the dev server on: node scripts/previews.mjs */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const { chromium } = createRequire(new URL('../../package.json', import.meta.url))('playwright-core');
mkdirSync('public/og', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const lang of ['uz', 'uz-cyrl', 'ru', 'en']) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(`http://localhost:5190/${lang === 'uz' ? '' : `${lang}/`}`);
  await page.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 20000 });
  // The preview is small on a phone: larger words, no buttons.
  await page.addStyleTag({ content: '.bar, .top, .lead a { display: none !important } .live .s1 .lead { bottom: 9vh !important; width: 30vw } .live .s1 .lead p { margin: 0 !important; font-size: 34px !important; font-weight: 600; line-height: 1.25 !important; text-wrap: balance }' });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `public/og/${lang}.jpg`, type: 'jpeg', quality: 84 });
  await page.close();
}
await browser.close();
