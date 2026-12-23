/**
 * Photographs the real app for the phone of section 5. The family is invented, the server answers are given here,
 * the new entry goes through the real form while the browser is offline.
 * Before: `npx vite --port 5174` in the project root. Run from site/: node scripts/app-screens.mjs [out folder]
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { APP, openApp } from './family.mjs';

const { chromium } = createRequire(new URL('../../package.json', import.meta.url))('playwright-core');
const out = process.argv[2] ?? 'textures-src/app';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const { context, page } = await openApp(browser);
const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: `${out}/${name}.png` }); };
await page.goto(`${APP}/feed`);
await page.waitForSelector('text=Benzin', { timeout: 30000 });
await shot('feed-online');
await context.setOffline(true);
await shot('feed-offline');

await page.getByRole('button', { name: /qo'shish/i }).last().click();
await page.waitForSelector('[role=dialog]');
await shot('form');
await page.locator('[role=dialog] input[inputmode], [role=dialog] input').first().fill('250000');
await page.locator('[role=dialog]').getByText('Oziq-ovqat va bozor').first().click();
await page.getByLabel(/izoh/i).last().fill('Bozor');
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
