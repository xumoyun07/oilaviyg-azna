import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { Category, Locale } from '../../shared/types';
import {
  CATEGORY_TRANSLATIONS,
  MONTH_NAMES_FULL,
  MONTH_NAMES_SHORT,
  type TranslationKey,
  translations,
} from './translations';

const LOCALE_STORAGE_KEY = 'oilaviy_gazna_locale';

export type TranslationParams = Record<string, string | number>;

export type CategoryLabelInput = Pick<Category, 'name'> & {
  i18nKey?: string | null;
};

export interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey | (string & {}), params?: TranslationParams) => string;
  formatDate: (iso: string) => string;
  formatDateRange: (startIso: string, endIso: string) => string;
  formatMonth: (monthKey: string) => string;
  getCategoryLabel: (cat: CategoryLabelInput) => string;
}

function isSupportedLocale(value: unknown): value is Locale {
  return value === 'uz' || value === 'ru' || value === 'en';
}

function readStoredLocale(): Locale | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isSupportedLocale(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredLocale(locale: Locale): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function translate(
  locale: Locale,
  key: TranslationKey | (string & {}),
  params?: TranslationParams,
): string {
  const dict = translations[locale] as Record<string, string>;
  const fallback = translations.uz as Record<string, string>;
  let template =
    dict[key] ??
    CATEGORY_TRANSLATIONS[locale][key] ??
    fallback[key] ??
    CATEGORY_TRANSLATIONS.uz[key] ??
    String(key);

  if (params) {
    template = template.replace(/\{\{(\w+)\}\}|\{(\w+)\}/g, (match, k1, k2) => {
      const paramKey = (k1 ?? k2) as string;
      const value = params[paramKey];
      return value !== undefined ? String(value) : match;
    });
  }

  return template;
}

export function formatLocalizedDate(iso: string, locale: Locale = 'uz'): string {
  if (!iso || typeof iso !== 'string') return '';

  let year: number;
  let monthIdx: number;
  let day: number;

  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (dateMatch) {
    year = Number(dateMatch[1]);
    monthIdx = Number(dateMatch[2]) - 1;
    day = Number(dateMatch[3]);
  } else {
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    year = parsed.getUTCFullYear();
    monthIdx = parsed.getUTCMonth();
    day = parsed.getUTCDate();
  }

  if (monthIdx < 0 || monthIdx > 11 || !Number.isFinite(day)) {
    return iso;
  }

  const shortMonth = MONTH_NAMES_SHORT[locale][monthIdx];
  if (locale === 'en') {
    return `${shortMonth} ${day}, ${year}`;
  }
  return `${day} ${shortMonth} ${year}`;
}

/** Two dates in one line, without saying the same month and year twice. */
export function formatLocalizedDateRange(
  startIso: string,
  endIso: string,
  locale: Locale = 'uz',
): string {
  const start = formatLocalizedDate(startIso, locale);
  const end = formatLocalizedDate(endIso, locale);
  if (startIso.slice(0, 4) !== endIso.slice(0, 4)) return `${start} – ${end}`;

  const year = startIso.slice(0, 4);
  if (startIso.slice(0, 7) === endIso.slice(0, 7)) {
    const endDay = Number(endIso.slice(8, 10));
    return locale === 'en'
      ? `${start.replace(`, ${year}`, '')}–${endDay}, ${year}`
      : `${Number(startIso.slice(8, 10))}–${end}`;
  }
  return `${start.replace(locale === 'en' ? `, ${year}` : ` ${year}`, '')} – ${end}`;
}

export function formatLocalizedMonth(
  monthKey: string,
  locale: Locale = 'uz',
): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!match) return monthKey;

  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return monthKey;

  return `${MONTH_NAMES_FULL[locale][monthIdx]} ${year}`;
}

export function getLocalizedCategoryLabel(
  cat: CategoryLabelInput,
  locale: Locale = 'uz',
): string {
  if (cat.i18nKey) {
    const catLabel = CATEGORY_TRANSLATIONS[locale][cat.i18nKey];
    if (typeof catLabel === 'string') {
      return catLabel;
    }
    const dict = translations[locale] as Record<string, string>;
    if (typeof dict[cat.i18nKey] === 'string') {
      return dict[cat.i18nKey];
    }
  }
  return cat.name;
}

export function createI18nHelpers(
  locale: Locale,
  setLocale: (next: Locale) => void = () => {},
): I18nContextValue {
  return {
    locale,
    setLocale,
    t: (key, params) => translate(locale, key, params),
    formatDate: (iso) => formatLocalizedDate(iso, locale),
    formatDateRange: (startIso, endIso) =>
      formatLocalizedDateRange(startIso, endIso, locale),
    formatMonth: (monthKey) => formatLocalizedMonth(monthKey, locale),
    getCategoryLabel: (cat) => getLocalizedCategoryLabel(cat, locale),
  };
}

const defaultHelpers = createI18nHelpers('uz');

const I18nContext = createContext<I18nContextValue>(defaultHelpers);

export interface I18nProviderProps {
  initialLocale?: Locale;
  children: React.ReactNode;
}

export function I18nProvider({
  initialLocale,
  children,
}: I18nProviderProps): React.ReactElement {
  const [locale, setLocaleState] = useState<Locale>(
    () => initialLocale ?? readStoredLocale() ?? 'uz',
  );

  const setLocale = useCallback((next: Locale) => {
    if (!isSupportedLocale(next)) return;
    setLocaleState(next);
    writeStoredLocale(next);
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t: (key, params) => translate(locale, key, params),
      formatDate: (iso) => formatLocalizedDate(iso, locale),
      formatDateRange: (startIso, endIso) =>
        formatLocalizedDateRange(startIso, endIso, locale),
      formatMonth: (monthKey) => formatLocalizedMonth(monthKey, locale),
      getCategoryLabel: (cat) => getLocalizedCategoryLabel(cat, locale),
    }),
    [locale, setLocale],
  );

  return React.createElement(I18nContext.Provider, { value }, children);
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
