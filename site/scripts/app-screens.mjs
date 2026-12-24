/**
 * Photographs the real app for the phone of section 5. The family is invented, the server answers are given here,
 * the new entry goes through the real form while the browser is offline.
 * Before: `npx vite --port 5174` in the project root. Run from site/: node scripts/app-screens.mjs [uz|ru|en]
 * Then textures.sh puts them on the phone: public/textures/app-*.webp.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { APP, SAID, openApp } from './family.mjs';

const { chromium } = createRequire(new URL('../../package.json', import.meta.url))('playwright-core');
const lang = process.argv[2] ?? 'uz';
const out = lang === 'uz' ? 'textures-src/app' : `textures-src/app/${lang}`;
const [petrol, , , , bazaar] = SAID[lang].notes;
const groceries = { uz: 'Oziq-ovqat va bozor', ru: 'Продукты и базар', en: 'Groceries & Bazaar' }[lang];
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const { context, page } = await openApp(browser, { lang });
const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: `${out}/${name}.png` }); };
await page.goto(`${APP}/feed`);
await page.waitForSelector(`text=${petrol}`, { timeout: 30000 });
await shot('feed-online');
await context.setOffline(true);
await shot('feed-offline');

await page.locator('.og-mobile-fab').click();
await page.waitForSelector('[role=dialog]');
await shot('form');
await page.locator('[role=dialog] input[inputmode], [role=dialog] input').first().fill('250000');
await page.locator('[role=dialog]').getByText(groceries).first().click();
await page.getByLabel(/izoh|заметка|note/i).last().fill(bazaar);
await shot('form-filled');
await page.locator('[role=dialog] button[type=submit]').click();
await page.waitForSelector('[role=dialog]', { state: 'detached' });
await page.waitForTimeout(6000);
await shot('feed-waiting');
await context.setOffline(false);
await page.waitForSelector('.og-header .lucide-wifi-off', { state: 'detached', timeout: 20000 });
await shot('feed-sent');
await browser.close();
console.log('done');
