import type { Context } from 'hono';
import type { Locale, ThemePreference, ViewScope } from '../../shared/types';
import type { ForeignCurrencyCode } from '../db/schema';

const VALID_LOCALES = new Set<Locale>(['uz', 'ru', 'en']);
const VALID_THEMES = new Set<ThemePreference>(['light', 'dark', 'system']);
const VALID_VIEW_SCOPES = new Set<ViewScope>(['family', 'own']);
const VALID_FOREIGN_CURRENCIES = new Set<ForeignCurrencyCode>(['USD', 'RUB', 'EUR']);

export async function parseJsonObject(
  c: Context,
): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await c.req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function isValidLocale(value: unknown): value is Locale {
  return typeof value === 'string' && VALID_LOCALES.has(value as Locale);
}

export function isValidTheme(value: unknown): value is ThemePreference {
  return typeof value === 'string' && VALID_THEMES.has(value as ThemePreference);
}

export function isValidViewScope(value: unknown): value is ViewScope {
  return typeof value === 'string' && VALID_VIEW_SCOPES.has(value as ViewScope);
}

export function parseForeignCurrency(value: string): ForeignCurrencyCode | null {
  const upper = value.trim().toUpperCase();
  return VALID_FOREIGN_CURRENCIES.has(upper as ForeignCurrencyCode)
    ? (upper as ForeignCurrencyCode)
    : null;
}

export function isValidPin(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4,6}$/.test(value);
}

export function isValidPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 8 && value.length <= 256;
}

export function normalizeNonEmptyName(
  value: unknown,
  maxLength = 80,
): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) return null;
  return trimmed;
}

export function normalizeLogin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized.length < 2 || normalized.length > 120 || /\s/.test(normalized)) {
    return null;
  }
  return normalized;
}

export function extractClientIp(request: Request): string | undefined {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;

  const forwardedFor = request.headers.get('x-forwarded-for');
  if (forwardedFor) {
    const first = forwardedFor.split(',')[0]?.trim();
    if (first) return first;
  }
  return undefined;
}
