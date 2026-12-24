/**
 * Three screens of the real app for the part «What is in the app», in the three languages of the app.
 * Before: `npx vite --port 5174` in the project root. Run from site/: node scripts/part-screens.mjs
 */
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { APP, SAID, day, familyId, openApp, stamp } from './family.mjs';

const { chromium } = createRequire(new URL('../../package.json', import.meta.url))('playwright-core');
const monthKey = day(0).slice(0, 7);
const limit = (id, categoryId, sum) => ({ id, familyId, monthKey, categoryId, limitMinor: sum * 100, currency: 'UZS', ...stamp });
const goal = (id, title, target, current, back) => ({ id, familyId, title, targetAmountMinor: target * 100, currentAmountMinor: current * 100, currency: 'UZS', targetDate: day(back), status: 'active', ...stamp });

const browser = await chromium.launch({ channel: 'chrome' });
await Promise.all(['uz', 'ru', 'en'].map(async (lang) => {
  const { goals, debt } = SAID[lang];
  const extra = {
    budgets: [limit('b0', null, 3500000), limit('b1', 'cat_groceries', 900000), limit('b2', 'cat_utilities', 800000), limit('b3', 'cat_transport', 300000), limit('b4', 'cat_education', 700000)],
    savingsGoals: [goal('g1', goals[0], 7000000, 4480000, -120), goal('g2', goals[1], 12000000, 1500000, -200)],
    debts: [{ id: 'd1', familyId, kind: 'i_owe', debtType: 'personal', counterpartyName: debt[0], title: debt[1], totalAmountMinor: 3e8, paidAmountMinor: 1.2e8, currency: 'UZS', installmentMonths: null, monthlyPaymentMinor: null, dueDate: day(-40), nextPaymentDate: day(-9), status: 'active', note: null, ...stamp }],
  };
  const { page } = await openApp(browser, { lang, extra, viewport: { width: 390, height: 900 } });
  mkdirSync(`public/screens/${lang}`, { recursive: true });
  for (const [i, path] of ['/feed', '/planning', '/analytics'].entries()) {
    await page.goto(APP + path);
    await page.waitForTimeout(1800);
    const png = `public/screens/${lang}/${i + 1}.png`;
    // The list from its top, the other two scrolled to what the words next to them are about: the limits and the categories.
    if (i) await page.addStyleTag({ content: '.og-header, .og-bottom-nav, .og-mobile-fab { display: none !important }' });
    const y = i ? (await page.locator(i === 1 ? 'main .lucide-pencil' : 'main [data-testid^=analytics-category-row]').first().boundingBox()).y - (i === 1 ? 48 : 84) : 0;
    await page.screenshot({ path: png, fullPage: true, clip: { x: 0, y, width: 390, height: 620 } });
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', png, '-c:v', 'libwebp', '-quality', '82', '-compression_level', '6', '-frames:v', '1', png.replace('.png', '.webp')]);
    rmSync(png);
  }
}));
await browser.close();
console.log('done');
