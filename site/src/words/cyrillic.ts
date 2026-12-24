/** Uzbek Latin to Uzbek Cyrillic. The site is read by grandparents as well, and one text is easier to keep right than two. */

/** Names, and the words of the app itself: its screens are in Latin letters, so «Oʻrnatish» has to look the same here. */
const KEEP = /«[^»]*»|\{\w+\}|App Store|Google Play|iPhone|Android|Safari|Chrome|Edge|Excel|PDF|PIN|Cloudflare|Telegram/g;
/** Words that are not written the way they sound. */
const WORDS: [RegExp, string][] = [[/byudjet/g, 'бюджет'], [/Byudjet/g, 'Бюджет'], [/kompyuter/g, 'компьютер'], [/Kompyuter/g, 'Компьютер'], [/rubl/g, 'рубль']];
const PAIRS: [string, string][] = [
  ['yoʻ', 'йў'], ['oʻ', 'ў'], ['gʻ', 'ғ'], ['sh', 'ш'], ['ch', 'ч'], ['yo', 'ё'], ['yu', 'ю'], ['ya', 'я'], ['ye', 'е'], ['ʼ', 'ъ'], ['’', ''],
  ...[...'abdefghijklmnopqrstuvxyz'].map((c, i): [string, string] => [c, [...'абдефгҳижклмнопқрстувхйз'][i]]),
];

const big = (s: string) => s[0].toUpperCase() + s.slice(1);

function letters(text: string): string {
  let out = text;
  for (const [from, to] of WORDS) out = out.replace(from, to);
  // E at the start of a word or after a vowel is another letter.
  out = out.replace(/(^|[^\p{L}ʻʼ])([eE])|([aouiʻ])(e)/gu, (_m, before, e, vowel) => (e ? `${before}${e === 'E' ? 'Э' : 'э'}` : `${vowel}э`));
  for (const [from, to] of PAIRS) {
    out = out.replaceAll(from, to);
    if (/^[a-z]/.test(from)) out = out.replaceAll(big(from), to ? big(to) : '');
  }
  return out;
}

export function toCyrillic(text: string): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(KEEP)) {
    out += letters(text.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + letters(text.slice(last));
}

export function allToCyrillic<T>(value: T): T {
  if (typeof value === 'string') return toCyrillic(value) as T;
  if (Array.isArray(value)) return value.map(allToCyrillic) as T;
  return Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, allToCyrillic(v)])) as T;
}
