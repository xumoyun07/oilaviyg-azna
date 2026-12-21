import type { CurrencyCode, Locale } from './types';

export const SUPPORTED_CURRENCIES: readonly CurrencyCode[] = [
  'UZS',
  'USD',
  'RUB',
  'EUR',
] as const;

/** Safe upper bound for integer minor units (9 trillion major units) so conversions never overflow MAX_SAFE_INTEGER. */
export const MAX_SAFE_MINOR = 900_000_000_000_000;

/** Returns true when a minor-unit amount is a safe integer within supported bounds. */
export function isSafeMinorAmount(minor: number): boolean {
  return Number.isSafeInteger(minor) && minor > 0 && minor <= MAX_SAFE_MINOR;
}

/** Convert a major currency amount (e.g. 19.99) into integer minor units (1999). */
export function toMinor(amount: number): number {
  if (!Number.isFinite(amount)) {
    throw new RangeError('Amount must be a finite number');
  }
  const minor = Math.round(amount * 100);
  return minor === 0 ? 0 : minor;
}

/** Convert integer minor units (1999) back into major currency units (19.99). */
export function fromMinor(minor: number): number {
  if (!Number.isFinite(minor)) {
    throw new RangeError('Minor amount must be a finite number');
  }
  return minor / 100;
}

type Token =
  | { kind: 'number'; value: number }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' }
  | { kind: 'paren'; value: '(' | ')' };

function tokenizeExpression(expr: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }

    if (ch === '(' || ch === ')') {
      tokens.push({ kind: 'paren', value: ch });
      i++;
      continue;
    }

    if ((ch >= '0' && ch <= '9') || ch === '.') {
      const start = i;
      let dotCount = 0;
      let digitCount = 0;
      while (i < expr.length) {
        const c = expr[i];
        if (c >= '0' && c <= '9') {
          digitCount++;
          i++;
        } else if (c === '.') {
          dotCount++;
          if (dotCount > 1) return null;
          i++;
        } else {
          break;
        }
      }
      if (digitCount === 0) return null;
      const num = Number(expr.slice(start, i));
      if (!Number.isFinite(num)) return null;
      tokens.push({ kind: 'number', value: num });
      continue;
    }

    // Reject any identifier, function call, or unexpected character
    return null;
  }

  return tokens;
}

/**
 * Safely evaluate a basic arithmetic expression (+, -, *, /, parentheses)
 * using a recursive-descent parser with zero dynamic code execution.
 */
export function evaluateAmountExpression(expr: string): number | null {
  // Normalize UZ/RU decimal commas and strip thousand-separator spaces between digits (e.g. "100 000" or "12,50")
  const normalized = expr
    .trim()
    .replace(/,/g, '.')
    .replace(/(\d)[ \u00A0\u202F]+(?=\d)/g, '$1');
  if (normalized.length === 0) return null;

  const parsedTokens = tokenizeExpression(normalized);
  if (!parsedTokens || parsedTokens.length === 0) return null;
  const tokens: Token[] = parsedTokens;

  let pos = 0;

  function parseExpression(): number | null {
    let left = parseTerm();
    if (left === null) return null;

    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
        pos++;
        const right = parseTerm();
        if (right === null) return null;
        left = tok.value === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number | null {
    let left = parseFactor();
    if (left === null) return null;

    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.kind === 'op' && (tok.value === '*' || tok.value === '/')) {
        pos++;
        const right = parseFactor();
        if (right === null) return null;
        if (tok.value === '/') {
          if (right === 0) return null;
          left = left / right;
        } else {
          left = left * right;
        }
      } else {
        break;
      }
    }
    return left;
  }

  function parseFactor(): number | null {
    if (pos >= tokens.length) return null;
    const tok = tokens[pos];

    if (tok.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
      pos++;
      const operand = parseFactor();
      if (operand === null) return null;
      return tok.value === '-' ? -operand : operand;
    }

    if (tok.kind === 'paren' && tok.value === '(') {
      pos++;
      const inner = parseExpression();
      if (inner === null) return null;
      const close = tokens[pos];
      if (!close || close.kind !== 'paren' || close.value !== ')') {
        return null;
      }
      pos++;
      return inner;
    }

    if (tok.kind === 'number') {
      pos++;
      return tok.value;
    }

    return null;
  }

  const result = parseExpression();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return result === 0 ? 0 : result;
}

function assertPositiveRate(rate: number, label: string): void {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new RangeError(`${label} must be a positive finite number`);
  }
}

/** Convert minor units of a source currency into UZS minor units. */
export function convertMinorToUzs(amountMinor: number, rateToUzs: number): number {
  assertPositiveRate(rateToUzs, 'rateToUzs');
  const uzsMinor = Math.round(amountMinor * rateToUzs);
  return uzsMinor === 0 ? 0 : uzsMinor;
}

/** Convert UZS minor units into minor units of a target currency. */
export function convertUzsMinorToCurrency(
  uzsMinor: number,
  targetRateToUzs: number,
): number {
  assertPositiveRate(targetRateToUzs, 'targetRateToUzs');
  const targetMinor = Math.round(uzsMinor / targetRateToUzs);
  return targetMinor === 0 ? 0 : targetMinor;
}

/**
 * Compute frozen parent-currency minor credit/debit for a debt payment or goal
 * contribution made in any currency.
 */
export function computeAppliedParentMinor(
  amountMinor: number,
  paymentRateToUzs: number,
  parentRateToUzs: number,
): number {
  assertPositiveRate(paymentRateToUzs, 'paymentRateToUzs');
  assertPositiveRate(parentRateToUzs, 'parentRateToUzs');

  if (paymentRateToUzs === parentRateToUzs) {
    const exact = Math.round(amountMinor);
    return exact === 0 ? 0 : exact;
  }

  const applied = Math.round((amountMinor * paymentRateToUzs) / parentRateToUzs);
  return applied === 0 ? 0 : applied;
}

function formatSpaceGroupedInteger(intValue: number): string {
  return String(intValue).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/**
 * Format minor units using space thousand separators:
 * - UZS: 0 decimal places ("1 250 000 so'm" in uz, "1 250 000 сум" in ru, "1 250 000 UZS" in en)
 * - USD / RUB / EUR: 2 decimal places ("$120.50", "4 500.00 ₽", "€85.00")
 */
export function formatMoney(
  amountMinor: number,
  currency: CurrencyCode,
  locale: Locale = 'uz',
): string {
  if (!Number.isFinite(amountMinor)) {
    throw new RangeError('amountMinor must be a finite number');
  }

  const rounded = Math.round(amountMinor);
  const sign = rounded < 0 ? '-' : '';
  const absMinor = Math.abs(rounded);

  if (currency === 'UZS') {
    const major = Math.round(absMinor / 100);
    const grouped = formatSpaceGroupedInteger(major);
    const unit = locale === 'ru' ? 'сум' : locale === 'en' ? 'UZS' : "so'm";
    return `${sign}${grouped} ${unit}`;
  }

  const whole = Math.floor(absMinor / 100);
  const frac = String(absMinor % 100).padStart(2, '0');
  const formatted = `${formatSpaceGroupedInteger(whole)}.${frac}`;

  if (currency === 'USD') return `${sign}$${formatted}`;
  if (currency === 'EUR') return `${sign}€${formatted}`;
  return `${sign}${formatted} ₽`;
}
