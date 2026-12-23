import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { ThemePreference } from '../../shared/types';
import { localDb, type OilaviyLocalDb } from '../db/local-db';

export type ThemeMode = ThemePreference;
export type ResolvedTheme = 'light' | 'dark';

const THEME_STORAGE_KEY = 'oilaviy_theme';
const THEME_META_KEY = 'ui_theme';

export interface ThemeContextValue {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setTheme: (mode: ThemeMode) => void;
}

function isValidThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system';
}

function getSystemTheme(): ResolvedTheme {
  try {
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    ) {
      return 'dark';
    }
  } catch {
    // Ignore matchMedia errors in restricted environments
  }
  return 'light';
}

function resolveTheme(mode: ThemeMode): ResolvedTheme {
  return mode === 'system' ? getSystemTheme() : mode;
}

function readStoredTheme(): ThemeMode | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isValidThemeMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredTheme(mode: ThemeMode): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

/** True when the user explicitly picked a theme on this device. */
export function hasExplicitThemePreference(): boolean {
  return readStoredTheme() !== null;
}

function applyThemeToDom(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = resolved;
  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.setAttribute(
      'content',
      resolved === 'dark' ? '#254841' : '#2f5a52',
    );
  }
  const appleStatusBar = document.querySelector(
    'meta[name="apple-mobile-web-app-status-bar-style"]',
  );
  if (appleStatusBar) {
    appleStatusBar.setAttribute('content', 'black-translucent');
  }
}

const defaultThemeContext: ThemeContextValue = {
  theme: 'light',
  resolvedTheme: 'light',
  setTheme: () => {},
};

const ThemeContext = createContext<ThemeContextValue>(defaultThemeContext);

export interface ThemeProviderProps {
  db?: OilaviyLocalDb;
  initialTheme?: ThemeMode;
  children: React.ReactNode;
}

export function ThemeProvider({
  db = localDb,
  initialTheme,
  children,
}: ThemeProviderProps): React.ReactElement {
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    if (initialTheme && isValidThemeMode(initialTheme)) return initialTheme;
    const stored = readStoredTheme();
    if (stored) return stored;
    if (typeof document !== 'undefined') {
      const attr = document.documentElement.dataset.theme;
      if (attr === 'dark' || attr === 'light') return attr;
    }
    return 'light';
  });

  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getSystemTheme());
  const resolvedTheme: ResolvedTheme = theme === 'system' ? systemTheme : theme;

  // Apply synchronously on render/commit and keep DOM attribute synced
  useEffect(() => {
    applyThemeToDom(resolvedTheme);
  }, [resolvedTheme]);

  // Hydrate from IndexedDB meta only if localStorage had no explicit choice
  useEffect(() => {
    let active = true;
    if (initialTheme || readStoredTheme() !== null) return;
    void db.meta
      .get(THEME_META_KEY)
      .then((item) => {
        if (!active || !item?.value) return;
        if (isValidThemeMode(item.value)) {
          setThemeState(item.value);
          writeStoredTheme(item.value);
          applyThemeToDom(resolveTheme(item.value));
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [db, initialTheme]);

  // Watch OS color-scheme changes when theme === 'system'
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      setSystemTheme(mq.matches ? 'dark' : 'light');
    };
    handleChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    return undefined;
  }, []);

  const setTheme = useCallback(
    (mode: ThemeMode) => {
      if (!isValidThemeMode(mode)) return;
      setThemeState(mode);
      writeStoredTheme(mode);
      applyThemeToDom(resolveTheme(mode));
      void db.meta.put({ key: THEME_META_KEY, value: mode }).catch(() => undefined);
    },
    [db],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      resolvedTheme,
      setTheme,
    }),
    [theme, resolvedTheme, setTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
