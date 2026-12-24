/** The invented family of the site and the answers of a server that is not there. The app itself is real. */
const now = new Date();
const day = (back) => {
  const d = new Date(now.getTime() - back * 864e5);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const stamp = { createdAt: now.toISOString(), updatedAt: now.toISOString(), serverUpdatedAt: now.toISOString(), deletedAt: null };
const familyId = 'fam';
const members = [['m1', 'Nodira', 'owner'], ['m2', 'Jasur', 'admin'], ['m3', 'Buvijon', 'member']].map(([id, displayName, role]) => ({
  id, familyId, displayName, login: null, role, viewScope: 'family', locale: 'uz', theme: 'light', hasPin: true, isActive: true, ...stamp,
}));
const user = { memberId: 'm1', familyId, familyCode: 'NAMUNA', familyName: 'Karimovlar', role: 'owner', viewScope: 'family', displayName: 'Nodira', locale: 'uz', theme: 'light' };
const cats = [
  ['cat_groceries', 'expense', 'ShoppingBag', 'Oziq-ovqat va bozor'], ['cat_utilities', 'expense', 'Zap', 'Kommunal xizmatlar'],
  ['cat_transport', 'expense', 'Car', 'Transport va benzin'], ['cat_health', 'expense', 'HeartPulse', "Sog'liq va dorixona"],
  ['cat_education', 'expense', 'GraduationCap', "Ta'lim va kurslar"], ['cat_salary', 'income', 'Wallet', 'Oylik maosh'],
].map(([id, type, icon, name], i) => ({ id, familyId, type, name, i18nKey: id, icon, isArchived: false, sortOrder: i + 1, ...stamp }));
const tx = (id, memberId, categoryId, sum, back, note, type = 'expense') => ({
  id, familyId, memberId, type, amountMinor: sum * 100, currency: 'UZS', rateToUzs: 1, uzsEquivalentMinor: sum * 100, categoryId,
  occurredOn: day(back), note, paymentMethod: 'card', sourceType: 'manual', sourceId: null, ...stamp,
});
/** What the family writes in each language of the app. The sums are the same. */
const SAID = {
  uz: { who: ['Nodira', 'Jasur', 'Buvijon'], family: 'Karimovlar', notes: ['Benzin', 'Dorixona', 'Svet va gaz', 'Ingliz tili kursi', 'Bozor'], goals: ['Yangi muzlatgich', 'Yozgi taʼtil'], debt: ['Akmal aka', 'Taʼmir uchun'] },
  ru: { who: ['Нодира', 'Жасур', 'Бабушка'], family: 'Каримовы', notes: ['Бензин', 'Аптека', 'Свет и газ', 'Курс английского', 'Базар'], goals: ['Новый холодильник', 'Летний отпуск'], debt: ['Акмал', 'На ремонт'] },
  en: { who: ['Nodira', 'Jasur', 'Grandma'], family: 'The Karimovs', notes: ['Petrol', 'Pharmacy', 'Power and gas', 'English course', 'Bazaar'], goals: ['A new fridge', 'Summer holiday'], debt: ['Akmal', 'For repairs'] },
};
const transactionsIn = ({ notes }) => [
  tx('t1', 'm2', 'cat_transport', 120000, 1, notes[0]), tx('t2', 'm3', 'cat_health', 86000, 1, notes[1]),
  tx('t3', 'm2', 'cat_salary', 9500000, 2, null, 'income'), tx('t4', 'm1', 'cat_utilities', 412000, 3, notes[2]),
  tx('t5', 'm1', 'cat_education', 650000, 4, notes[3]), tx('t6', 'm3', 'cat_groceries', 178000, 5, notes[4]),
];
const empty = { budgets: [], debts: [], debtPayments: [], recurringPayments: [], recurringInstances: [], savingsGoals: [], goalContributions: [] };


export const APP = 'http://127.0.0.1:5174';

/**
 * Opens the app signed in as Nodira. extra: more rows for the first sync, theme: light or dark, lang: uz, ru or en,
 * who: other names for the family, signedOut: the sign-in page, css: a look laid over the real screens.
 */
export async function openApp(browser, { theme = 'light', css = '', extra = {}, lang = 'uz', who = {}, signedOut = false, path = '/', ...options } = {}) {
  const said = SAID[lang];
  const transactions = transactionsIn(said);
  const people = members.map((m, i) => ({ ...m, displayName: said.who[i], locale: lang }));
  const me = { ...user, theme, locale: lang, displayName: said.who[0], familyName: said.family, ...who };
  const context = await browser.newContext({ viewport: { width: 390, height: 797 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'uz-UZ', serviceWorkers: 'block', reducedMotion: 'reduce', ...options });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('page error:', e.message));
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    const json = (body) => route.fulfill({ json: body });
    if (url.includes('/auth/me')) return signedOut ? route.fulfill({ status: 401, json: { error: 'none' } }) : json({ user: me });
    if (url.includes('/sync/push')) {
      const { operations } = route.request().postDataJSON();
      return json({ results: operations.map((o) => ({ opId: o.opId, status: 'applied', serverUpdatedAt: new Date().toISOString() })), serverCursor: new Date().toISOString() });
    }
    if (url.includes('/sync/pull')) {
      const first = !url.includes('since') && !url.includes('cursor');
      return json({ serverCursor: now.toISOString(), fullBootstrap: first, members: first ? people : [], categories: first ? cats : [], transactions: first ? transactions : [], ...empty, ...(first ? extra : {}), rates: [{ currency: 'UZS', rateToUzs: 1, source: 'cbu', effectiveDate: day(0) }] });
    }
    return route.fulfill({ status: 404, json: { error: 'none' } });
  });
  if (css) await page.addInitScript((text) => {
    const put = () => document.head.append(Object.assign(document.createElement('style'), { textContent: text }));
    document.head ? put() : addEventListener('DOMContentLoaded', put);
  }, css);
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('oilaviy_theme', t); localStorage.setItem('oilaviy_gazna_locale', l); } catch { /* private */ } }, [theme, lang]);
  await page.goto(APP + path);
  await page.waitForSelector('.og-header:visible, .og-rail:visible, .og-auth:visible, main:visible', { timeout: 15000 });
  await page.waitForTimeout(1500);
  return { context, page };
}
export { SAID, day, stamp, familyId };
