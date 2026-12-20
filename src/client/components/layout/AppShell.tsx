import React, { useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  CalendarClock,
  LayoutGrid,
  Lock,
  Moon,
  Plus,
  RefreshCw,
  Sun,
  User,
  Users,
  WifiOff,
} from 'lucide-react';
import { SUPPORTED_CURRENCIES } from '../../../shared/money';
import type { CurrencyCode, Locale } from '../../../shared/types';
import { useDisplayCurrency } from '../../context/DisplayCurrencyContext';
import { useSession } from '../../context/SessionContext';
import { useTheme } from '../../context/ThemeContext';
import { useI18n } from '../../i18n/use-i18n';
import { familyApi } from '../../sync/api-client';
import { Button } from '../ui';
import { ReauthModal } from './ReauthModal';

const PLANNING_LABELS: Record<Locale, { desktop: string; mobile: string }> = {
  uz: { desktop: 'Rejalashtirish', mobile: 'Reja' },
  ru: { desktop: 'Планирование', mobile: 'План' },
  en: { desktop: 'Planning', mobile: 'Plan' },
};

const LOCALE_OPTIONS: Array<{ value: Locale; label: string }> = [
  { value: 'uz', label: 'UZ' },
  { value: 'ru', label: 'RU' },
  { value: 'en', label: 'EN' },
];

export function BrandMark(): React.ReactElement {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <rect
        x="2.5"
        y="3.5"
        width="19"
        height="17"
        rx="4"
        stroke="var(--accent-editorial)"
        strokeWidth="1.75"
      />
      <path
        d="M7 14.5L10.5 11L13.5 13.5L17 9.5"
        stroke="var(--text-heading)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export interface AppShellProps {
  onQuickAdd: () => void;
  children: React.ReactNode;
}

export function AppShell({
  onQuickAdd,
  children,
}: AppShellProps): React.ReactElement {
  const [location] = useLocation();
  const { user, syncSnapshot, syncNow, updateLocalPreferences } = useSession();
  const { resolvedTheme, setTheme } = useTheme();
  const { displayCurrency, setDisplayCurrency } = useDisplayCurrency();
  const { locale, setLocale, t } = useI18n();

  const planningLabel = PLANNING_LABELS[locale] ?? PLANNING_LABELS.uz;

  const navItems = [
    { href: '/', label: t('nav.dashboard'), icon: LayoutGrid },
    { href: '/feed', label: t('nav.feed'), icon: ArrowLeftRight },
    { href: '/planning', label: planningLabel.desktop, icon: CalendarClock },
    { href: '/analytics', label: t('nav.analytics'), icon: BarChart3 },
    { href: '/family', label: t('nav.family'), icon: Users },
  ];

  const mobileNavLeft = [
    { href: '/', label: t('nav.dashboard'), icon: LayoutGrid },
    { href: '/feed', label: t('nav.feed'), icon: ArrowLeftRight },
  ];

  const mobileNavRight = [
    { href: '/planning', label: planningLabel.mobile, icon: CalendarClock },
    { href: '/analytics', label: t('nav.analytics'), icon: BarChart3 },
  ];

  const isRouteActive = (href: string) =>
    href === '/' ? location === '/' : location.startsWith(href);

  const toggleTheme = () => {
    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (event.key !== 'n' && event.key !== 'N' && event.key !== '+') {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) {
        return;
      }
      event.preventDefault();
      onQuickAdd();
    };
    window.addEventListener('keydown', handleGlobalShortcut);
    return () => window.removeEventListener('keydown', handleGlobalShortcut);
  }, [onQuickAdd]);

  const handleLocaleChange = (nextLocale: Locale) => {
    setLocale(nextLocale);
    void updateLocalPreferences({ locale: nextLocale });
    if (
      user &&
      (typeof navigator === 'undefined' || navigator.onLine !== false) &&
      syncSnapshot.status !== 'offline'
    ) {
      void familyApi.updatePreferences({ language: nextLocale }).catch(() => undefined);
    }
  };

  const renderSyncPill = () => {
    const status = syncSnapshot.status;

    if (status === 'syncing') {
      return (
        <span className="og-pill-control" title={t('sync.syncing')}>
          <RefreshCw size={13} strokeWidth={1.75} className="og-spin" aria-hidden="true" />
          <span>{t('sync.syncing')}</span>
        </span>
      );
    }

    if (status === 'needs_reauth') {
      return (
        <span
          className="og-pill-control"
          style={{
            color: 'var(--sem-warning)',
            borderColor: 'var(--sem-warning-border)',
          }}
        >
          <Lock size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>{t('sync.needsReauth')}</span>
        </span>
      );
    }

    if ((syncSnapshot.failedCount ?? 0) > 0) {
      const failedLabel = t('sync.failed', { count: syncSnapshot.failedCount });
      return (
        <Link
          href="/family"
          className="og-pill-control"
          data-testid="sync-failed-badge"
          title={syncSnapshot.lastError ?? failedLabel}
          style={{
            color: 'var(--sem-danger)',
            borderColor: 'var(--sem-danger-border)',
            backgroundColor: 'var(--sem-danger-bg)',
          }}
        >
          <AlertTriangle size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>{failedLabel}</span>
        </Link>
      );
    }

    if (status === 'offline') {
      return (
        <span className="og-pill-control" title={t('sync.offline')}>
          <WifiOff size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>{t('sync.offline')}</span>
        </span>
      );
    }

    if (status === 'pending') {
      return (
        <button
          type="button"
          className="og-pill-control"
          onClick={() => void syncNow()}
          title={t('sync.syncNow')}
          style={{
            color: 'var(--sem-warning)',
            borderColor: 'var(--sem-warning-border)',
          }}
        >
          <RefreshCw size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>{t('sync.pending', { count: syncSnapshot.pendingCount })}</span>
        </button>
      );
    }

    return (
      <button
        type="button"
        className="og-pill-control"
        onClick={() => void syncNow()}
        title={t('sync.syncNow')}
      >
        <span
          style={{
            width: '6px',
            height: '6px',
            borderRadius: '9999px',
            backgroundColor: 'var(--sem-positive)',
          }}
          aria-hidden="true"
        />
        <span>{t('sync.synced')}</span>
      </button>
    );
  };

  return (
    <div className="og-shell">
      <a href="#og-main-content" className="og-skip-link">
        {t('app.skipToContent')}
      </a>
      <header className="og-header">
        <div className="og-header__inner">
          {/* Brand */}
          <Link
            href="/"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '10px',
              minWidth: 0,
            }}
          >
            <BrandMark />
            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <span
                style={{
                  fontWeight: 700,
                  fontSize: '15px',
                  letterSpacing: '-0.01em',
                  color: 'var(--text-heading)',
                  whiteSpace: 'nowrap',
                }}
              >
                {t('app.name')}
              </span>
              {user ? (
                <span
                  className="og-mobile-only"
                  style={{
                    fontSize: '11px',
                    color: 'var(--text-muted)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {user.familyName}
                </span>
              ) : null}
            </div>
          </Link>

          {/* Desktop Center Navigation */}
          <nav
            aria-label={t('nav.primaryLabel')}
            className="og-nav-desktop og-desktop-only"
          >
            {navItems.map((item) => {
              const active = isRouteActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`og-nav-link ${active ? 'og-nav-link--active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Desktop Controls */}
          <div className="og-header-controls og-desktop-only">
            {renderSyncPill()}

            <select
              aria-label={t('tx.currency')}
              className="og-select-compact tabular-nums"
              value={displayCurrency}
              onChange={(e) => setDisplayCurrency(e.target.value as CurrencyCode)}
            >
              {SUPPORTED_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>

            <select
              aria-label={t('family.language')}
              className="og-select-compact"
              value={locale}
              onChange={(e) => handleLocaleChange(e.target.value as Locale)}
            >
              {LOCALE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="og-icon-btn"
              data-testid="theme-toggle"
              onClick={toggleTheme}
              aria-label={t('family.theme')}
              title={
                resolvedTheme === 'dark'
                  ? t('family.themeLight')
                  : t('family.themeDark')
              }
            >
              {resolvedTheme === 'dark' ? (
                <Sun size={16} strokeWidth={1.75} />
              ) : (
                <Moon size={16} strokeWidth={1.75} />
              )}
            </button>

            <Button
              variant="primary"
              size="sm"
              onClick={onQuickAdd}
              title={`${t('app.add')} (N)`}
              icon={<Plus size={15} strokeWidth={2} />}
            >
              {t('app.add')}
            </Button>
          </div>

          {/* Mobile Compact Header Controls */}
          <div className="og-header-controls og-mobile-only">
            {renderSyncPill()}

            <button
              type="button"
              className="og-icon-btn"
              onClick={toggleTheme}
              aria-label={t('family.theme')}
            >
              {resolvedTheme === 'dark' ? (
                <Sun size={16} strokeWidth={1.75} />
              ) : (
                <Moon size={16} strokeWidth={1.75} />
              )}
            </button>

            <Link
              href="/family"
              aria-label={t('nav.family')}
              className="og-pill-control"
              title={user?.displayName ?? t('nav.family')}
              style={{
                padding: '0 10px',
                maxWidth: '132px',
                minWidth: 0,
                color: isRouteActive('/family')
                  ? 'var(--text-heading)'
                  : 'var(--text-secondary)',
              }}
            >
              <User size={14} strokeWidth={1.75} style={{ flexShrink: 0 }} aria-hidden="true" />
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {user?.displayName ?? t('nav.family')}
              </span>
            </Link>
          </div>
        </div>
      </header>

      <main id="og-main-content" tabIndex={-1} className="og-main">
        {children}
      </main>

      {/* Mobile Bottom Navigation */}
      <div role="region" aria-label={t('nav.mobileLabel')} className="og-bottom-nav">
        {mobileNavLeft.map((item) => {
          const Icon = item.icon;
          const active = isRouteActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`og-bottom-nav__item ${
                active ? 'og-bottom-nav__item--active' : ''
              }`}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          className="og-bottom-nav__fab"
          onClick={onQuickAdd}
          aria-label={t('nav.quickAdd')}
        >
          <Plus size={20} strokeWidth={2} aria-hidden="true" />
        </button>

        {mobileNavRight.map((item) => {
          const Icon = item.icon;
          const active = isRouteActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`og-bottom-nav__item ${
                active ? 'og-bottom-nav__item--active' : ''
              }`}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>

      <ReauthModal />
    </div>
  );
}
