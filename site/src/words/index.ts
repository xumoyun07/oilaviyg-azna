import { allToCyrillic } from './cyrillic';
import { en } from './en';
import { ru } from './ru';
import type { Words } from './types';
import { uz } from './uz';

export type Lang = 'uz' | 'uz-cyrl' | 'ru' | 'en';

export const words: Record<Lang, Words> = { uz, 'uz-cyrl': allToCyrillic(uz), ru, en };

/**
 * path: the folder of the page. tag: what browsers and search engines call the language. app: the language of the app and
 * of its screens, which has no Cyrillic Uzbek.
 */
export const LANGS: { id: Lang; path: string; tag: string; name: string; short: string; app: 'uz' | 'ru' | 'en' }[] = [
  { id: 'uz', path: '', tag: 'uz', name: 'Oʻzbekcha', short: 'Oʻz', app: 'uz' },
  { id: 'uz-cyrl', path: 'uz-cyrl/', tag: 'uz-Cyrl', name: 'Ўзбекча', short: 'Ўз', app: 'uz' },
  { id: 'ru', path: 'ru/', tag: 'ru', name: 'Русский', short: 'Ru', app: 'ru' },
  { id: 'en', path: 'en/', tag: 'en', name: 'English', short: 'En', app: 'en' },
];
export type { Words };
