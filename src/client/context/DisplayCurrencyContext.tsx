import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { SUPPORTED_CURRENCIES } from '../../shared/money';
import type { CurrencyCode } from '../../shared/types';
import { localDb, type OilaviyLocalDb } from '../db/local-db';

const CURRENCY_STORAGE_KEY = 'oilaviy_display_currency';
const CURRENCY_META_KEY = 'display_currency';

export interface DisplayCurrencyContextValue {
  displayCurrency: CurrencyCode;
  setDisplayCurrency: (currency: CurrencyCode) => void;
}

function isSupportedCurrency(value: unknown): value is CurrencyCode {
  return (
    typeof value === 'string' &&
    SUPPORTED_CURRENCIES.includes(value as CurrencyCode)
  );
}

function readStoredCurrency(): CurrencyCode | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
    return isSupportedCurrency(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredCurrency(currency: CurrencyCode): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(CURRENCY_STORAGE_KEY, currency);
  } catch {
    // Ignore storage errors
  }
}

const DisplayCurrencyContext = createContext<DisplayCurrencyContextValue>({
  displayCurrency: 'UZS',
  setDisplayCurrency: () => {},
});

export interface DisplayCurrencyProviderProps {
  db?: OilaviyLocalDb;
  initialCurrency?: CurrencyCode;
  children: React.ReactNode;
}

export function DisplayCurrencyProvider({
  db = localDb,
  initialCurrency,
  children,
}: DisplayCurrencyProviderProps): React.ReactElement {
  const [displayCurrency, setDisplayCurrencyState] = useState<CurrencyCode>(() => {
    if (initialCurrency && isSupportedCurrency(initialCurrency)) {
      return initialCurrency;
    }
    return readStoredCurrency() ?? 'UZS';
  });

  useEffect(() => {
    let active = true;
    if (initialCurrency || readStoredCurrency() !== null) return;
    void db.meta
      .get(CURRENCY_META_KEY)
      .then((item) => {
        if (!active || !item?.value) return;
        if (isSupportedCurrency(item.value)) {
          setDisplayCurrencyState(item.value);
          writeStoredCurrency(item.value);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [db, initialCurrency]);

  const setDisplayCurrency = useCallback(
    (currency: CurrencyCode) => {
      if (!isSupportedCurrency(currency)) return;
      setDisplayCurrencyState(currency);
      writeStoredCurrency(currency);
      void db.meta
        .put({ key: CURRENCY_META_KEY, value: currency })
        .catch(() => undefined);
    },
    [db],
  );

  const value = useMemo<DisplayCurrencyContextValue>(
    () => ({
      displayCurrency,
      setDisplayCurrency,
    }),
    [displayCurrency, setDisplayCurrency],
  );

  return (
    <DisplayCurrencyContext.Provider value={value}>
      {children}
    </DisplayCurrencyContext.Provider>
  );
}

export function useDisplayCurrency(): DisplayCurrencyContextValue {
  return useContext(DisplayCurrencyContext);
}
