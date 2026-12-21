import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Moon,
  Sun,
} from 'lucide-react';
import type { Locale, SessionUser } from '../../shared/types';
import { useSession } from '../context/SessionContext';
import { useTheme } from '../context/ThemeContext';
import { useI18n } from '../i18n/use-i18n';
import { ApiError } from '../sync/api-client';
import { BrandMark } from '../components/layout/AppShell';
import {
  getTurnstileSiteKey,
  TURNSTILE_DEV_BYPASS_TOKEN,
  TurnstileWidget,
} from '../components/layout/TurnstileWidget';
import { Badge, Button, Card, Input, Select, Tabs } from '../components/ui';

type AuthTab = 'signin' | 'register' | 'recover';
type SignInMethod = 'password' | 'pin';

const AUTH_COPY: Record<
  Locale,
  {
    downloadTxt: string;
    passwordHint: string;
    pinHint: string;
    loginHint: string;
    specimenPeriod: string;
    specimenStatus: string;
    specimenBalanceLabel: string;
    specimenBalanceValue: string;
    specimenRows: Array<{ title: string; meta: string; amount: string; eq?: string }>;
    specimenFoot: string;
  }
> = {
  uz: {
    downloadTxt: 'Yuklab olish (.txt)',
    passwordHint: 'Kamida 8 ta belgi',
    pinHint: '4–6 ta raqam',
    loginHint: "Bo'sh joylarsiz kamida 2 ta belgi",
    specimenPeriod: 'Namuna: dekabr daftari',
    specimenStatus: 'Oflayn tayyor',
    specimenBalanceLabel: "Oy qoldig'i",
    specimenBalanceValue: "6 420 000 so'm",
    specimenRows: [
      { title: 'Oziq-ovqat', meta: 'Chorsu bozor · Naqd', amount: "-185 000 so'm" },
      { title: "Muddatli to'lov", meta: 'Uzum Nasiya · 3/6', amount: "-420 000 so'm" },
      {
        title: "Yozgi ta'til",
        meta: 'Oila maqsadi · Karta',
        amount: '-$150.00',
        eq: "≈ 1 927 500 so'm",
      },
    ],
    specimenFoot: 'Oflayn IndexedDB sinxronlash, Markaziy bank va shaxsiy kurslar, PIN taklifnoma',
  },
  ru: {
    downloadTxt: 'Скачать (.txt)',
    passwordHint: 'Минимум 8 символов',
    pinHint: '4–6 цифр',
    loginHint: 'Минимум 2 символа без пробелов',
    specimenPeriod: 'Пример: бюджет за декабрь',
    specimenStatus: 'Работает офлайн',
    specimenBalanceLabel: 'Остаток месяца',
    specimenBalanceValue: '6 420 000 сум',
    specimenRows: [
      { title: 'Продукты', meta: 'Базар Чорсу · Наличные', amount: '-185 000 сум' },
      { title: 'Рассрочка', meta: 'Uzum Nasiya · 3/6', amount: '-420 000 сум' },
      {
        title: 'Летний отпуск',
        meta: 'Цель семьи · Карта',
        amount: '-$150.00',
        eq: '≈ 1 927 500 сум',
      },
    ],
    specimenFoot: 'Офлайн-база IndexedDB, курсы ЦБ РУз и свои, вход семьи по PIN',
  },
  en: {
    downloadTxt: 'Download (.txt)',
    passwordHint: 'At least 8 characters',
    pinHint: '4–6 digits',
    loginHint: 'At least 2 characters, no spaces',
    specimenPeriod: 'Sample: December ledger',
    specimenStatus: 'Offline ready',
    specimenBalanceLabel: 'Monthly Remaining',
    specimenBalanceValue: '6,420,000 UZS',
    specimenRows: [
      { title: 'Groceries', meta: 'Chorsu market · Cash', amount: '-185,000 UZS' },
      { title: 'Installment', meta: 'Uzum Nasiya · 3/6', amount: '-420,000 UZS' },
      {
        title: 'Summer trip',
        meta: 'Family goal · Card',
        amount: '-$150.00',
        eq: '≈ 1,927,500 UZS',
      },
    ],
    specimenFoot: 'Offline IndexedDB sync, CBU and custom family rates, single-use PIN invites',
  },
};

function mapAuthError(
  err: unknown,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (err instanceof ApiError) {
    if (err.status === 429) {
      const secs = err.retryAfter ?? 60;
      if (secs >= 60) {
        return t('errors.rateLimitedMinutes', { minutes: Math.ceil(secs / 60) });
      }
      return t('errors.rateLimited', { seconds: secs });
    }
    if (err.status === 401) {
      return t('auth.invalidCredentials');
    }
    if (err.status === 403) {
      return t('auth.turnstileRequired');
    }
    if (err.status === 409) {
      return t('errors.loginTaken');
    }
    return err.message;
  }
  return t('errors.generic');
}

export function AuthPage(): React.ReactElement {
  const { registerOwner, activatePendingRegistration, login, loginPin, recoverOwner } =
    useSession();
  const { resolvedTheme, setTheme } = useTheme();
  const { locale, setLocale, t } = useI18n();
  const copy = AUTH_COPY[locale] ?? AUTH_COPY.uz;

  const [activeTab, setActiveTab] = useState<AuthTab>('signin');
  const [signInMethod, setSignInMethod] = useState<SignInMethod>('password');

  // Sign In fields
  const [signInLogin, setSignInLogin] = useState('');
  const [signInPassword, setSignInPassword] = useState('');
  const [pinFamilyCode, setPinFamilyCode] = useState('');
  const [pinDisplayName, setPinDisplayName] = useState('');
  const [pinCode, setPinCode] = useState('');

  // Register Owner fields
  const [familyName, setFamilyName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerLogin, setOwnerLogin] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');

  // Recovery fields
  const [recoverLogin, setRecoverLogin] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [recoverNewPassword, setRecoverNewPassword] = useState('');

  // Turnstile & UI status
  const [turnstileToken, setTurnstileToken] = useState(() =>
    getTurnstileSiteKey() ? '' : TURNSTILE_DEV_BYPASS_TOKEN,
  );
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPinFamilyCode, setShowPinFamilyCode] = useState(false);
  const [showRecoveryCode, setShowRecoveryCode] = useState(false);
  const [showRegisteredFamilyCode, setShowRegisteredFamilyCode] = useState(false);

  // Recovery codes confirmation gate
  const [pendingRegistration, setPendingRegistration] = useState<{
    user: SessionUser;
    recoveryCodes: string[];
  } | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);

  const switchTab = (next: AuthTab) => {
    setActiveTab(next);
    setError(null);
    setTurnstileResetKey((k) => k + 1);
  };

  const resolveTurnstileToken = (): string | null => {
    if (getTurnstileSiteKey() && !turnstileToken) {
      setError(t('auth.turnstileRequired'));
      return null;
    }
    return turnstileToken || TURNSTILE_DEV_BYPASS_TOKEN;
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const token = resolveTurnstileToken();
    if (!token) return;

    setSubmitting(true);
    try {
      if (signInMethod === 'password') {
        await login({
          login: signInLogin.trim(),
          password: signInPassword,
          turnstileToken: token,
        });
      } else {
        await loginPin({
          familyCode: pinFamilyCode.trim().toUpperCase(),
          displayName: pinDisplayName.trim(),
          pin: pinCode.trim(),
          turnstileToken: token,
        });
      }
    } catch (err) {
      setTurnstileResetKey((k) => k + 1);
      setError(mapAuthError(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedFamily = familyName.trim();
    const trimmedName = ownerName.trim();
    const trimmedLogin = ownerLogin.trim().toLowerCase();

    if (!trimmedFamily || !trimmedName) {
      setError(t('errors.requiredField'));
      return;
    }
    if (trimmedLogin.length < 2 || /\s/.test(trimmedLogin)) {
      setError(t('errors.loginInvalid'));
      return;
    }
    if (ownerPassword.length < 8) {
      setError(t('errors.passwordTooShort'));
      return;
    }

    const token = resolveTurnstileToken();
    if (!token) return;

    setSubmitting(true);
    try {
      const result = await registerOwner(
        {
          familyName: trimmedFamily,
          displayName: trimmedName,
          login: trimmedLogin,
          password: ownerPassword,
          language: locale,
          turnstileToken: token,
        },
        { deferSessionActivation: true },
      );
      setPendingRegistration(result);
    } catch (err) {
      setTurnstileResetKey((k) => k + 1);
      setError(mapAuthError(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (recoverNewPassword.length < 8) {
      setError(t('errors.passwordTooShort'));
      return;
    }
    const token = resolveTurnstileToken();
    if (!token) return;

    setSubmitting(true);
    try {
      await recoverOwner({
        login: recoverLogin.trim(),
        recoveryCode: recoveryCode.trim(),
        newPassword: recoverNewPassword,
        turnstileToken: token,
      });
    } catch (err) {
      setTurnstileResetKey((k) => k + 1);
      setError(mapAuthError(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyRecoveryCodes = async () => {
    if (!pendingRegistration) return;
    const text = pendingRegistration.recoveryCodes.join('\n');
    try {
      if (!navigator.clipboard?.writeText) return;
      await navigator.clipboard.writeText(text);
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 2000);
    } catch {
      setCopiedCodes(false);
    }
  };

  const handleDownloadRecoveryCodes = () => {
    if (!pendingRegistration) return;
    const lines = [
      `Oilaviy G'azna — ${pendingRegistration.user.familyName}`,
      `${t('family.familyCode')}: ${pendingRegistration.user.familyCode}`,
      `${t('auth.displayName')}: ${pendingRegistration.user.displayName}`,
      '',
      `${t('auth.recoveryCodesTitle')}:`,
      ...pendingRegistration.recoveryCodes.map((code, idx) => `${idx + 1}. ${code}`),
      '',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'oilaviy-gazna-recovery-codes.txt';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  };

  const handleConfirmSavedCodes = async () => {
    if (!pendingRegistration) return;
    setSubmitting(true);
    try {
      await activatePendingRegistration(pendingRegistration.user);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="og-shell">
      <header className="og-header">
        <div className="og-header__inner">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <BrandMark />
            <span
              style={{
                fontWeight: 600,
                fontSize: '15px',
                color: 'var(--text-heading)',
              }}
            >
              {t('app.name')}
            </span>
          </div>

          <div className="og-header-controls">
            <select
              aria-label={t('family.language')}
              className="og-select-compact"
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
            >
              <option value="uz">UZ</option>
              <option value="ru">RU</option>
              <option value="en">EN</option>
            </select>

            <button
              type="button"
              className="og-icon-btn"
              data-testid="theme-toggle"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              aria-label={t('family.theme')}
            >
              {resolvedTheme === 'dark' ? (
                <Sun size={16} strokeWidth={1.75} />
              ) : (
                <Moon size={16} strokeWidth={1.75} />
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="og-auth-layout">
        {/* Headline + factual supporting line stay first on every viewport (§2) */}
        <div
          className="og-auth-head"
          style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
        >
          <h1 className="og-display-hero" style={{ maxWidth: '22ch' }}>
            {t('app.tagline')}
          </h1>
          <p
            style={{
              fontSize: '15px',
              lineHeight: 1.5,
              color: 'var(--text-secondary)',
              maxWidth: '48ch',
            }}
          >
            {t('app.taglineSupporting')}
          </p>
        </div>

        {/* Sample Household Ledger Specimen (side-by-side on desktop, below auth form on phones) */}
        <section
          className="og-auth-specimen"
          style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}
        >
          {/* Real Product Ledger Specimen (theme-aware Shares Light / Slash Dark) */}
          <div
            className="og-card og-card--bordered og-auth-specimen-card"
            aria-hidden="true"
            style={{
              padding: '24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-heading)' }}>
                {copy.specimenPeriod}
              </span>
              <span
                className="tabular-nums"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontFamily: 'var(--font-mono)',
                  fontSize: '12px',
                  color: 'var(--text-muted)',
                }}
              >
                <span>UZS</span>
                <span>USD</span>
                <span>RUB</span>
                <span>EUR</span>
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'space-between',
                gap: '16px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  {copy.specimenBalanceLabel}
                </span>
                <span
                  className="og-display-kpi tabular-nums"
                  style={{ fontSize: '28px' }}
                >
                  {copy.specimenBalanceValue}
                </span>
              </div>

              <svg
                width="132"
                height="40"
                viewBox="0 0 132 40"
                fill="none"
                style={{ flexShrink: 0 }}
              >
                <line
                  x1="0"
                  y1="36"
                  x2="132"
                  y2="8"
                  stroke="var(--chart-pace)"
                  strokeWidth="1.25"
                  strokeDasharray="4 4"
                />
                <path
                  d="M2 35 L24 31 L46 27 L68 23 L90 17 L112 14 L130 10"
                  stroke="var(--chart-stroke)"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx="130"
                  cy="10"
                  r="3.5"
                  fill="var(--chart-dot-fill)"
                  stroke="var(--chart-dot-stroke)"
                  strokeWidth="1.5"
                />
              </svg>
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                borderTop: '1px solid var(--border-hairline)',
              }}
            >
              {copy.specimenRows.map((row, idx) => (
                <div
                  key={row.title}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    padding: '12px 0',
                    borderTop:
                      idx > 0 ? '1px solid var(--border-hairline)' : undefined,
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                    <span style={{ fontSize: '14px', fontWeight: 500, color: 'var(--text-heading)' }}>
                      {row.title}
                    </span>
                    <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                      {row.meta}
                    </span>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-end',
                      gap: '2px',
                      flexShrink: 0,
                    }}
                  >
                    <span
                      className="tabular-nums"
                      style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-heading)' }}
                    >
                      {row.amount}
                    </span>
                    {row.eq ? (
                      <span
                        className="tabular-nums"
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '11px',
                          color: 'var(--text-muted)',
                        }}
                      >
                        {row.eq}
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                paddingTop: '12px',
                borderTop: '1px solid var(--border-hairline)',
                fontSize: '12px',
                color: 'var(--text-secondary)',
              }}
            >
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '9999px',
                  backgroundColor: 'var(--sem-positive)',
                  flexShrink: 0,
                }}
              />
              <span>{copy.specimenStatus}</span>
            </div>
          </div>

          <p style={{ fontSize: '13px', color: 'var(--text-muted)', maxWidth: '60ch' }}>
            {copy.specimenFoot}
          </p>
        </section>

        {/* Auth Card — above the fold on phones & right column on desktop */}
        <section className="og-auth-form">
          <Card padding="lg">
            {pendingRegistration ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <h2 className="og-heading">{t('auth.recoveryCodesTitle')}</h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <Badge tone="neutral" size="md">
                      {pendingRegistration.user.familyName}
                    </Badge>
                    <Badge tone="accent" size="md">
                      {t('family.familyCode')}:{' '}
                      {showRegisteredFamilyCode
                        ? pendingRegistration.user.familyCode
                        : '••••••'}
                    </Badge>
                    <button
                      type="button"
                      className="og-icon-btn og-icon-btn--compact"
                      aria-pressed={showRegisteredFamilyCode}
                      aria-label={
                        showRegisteredFamilyCode
                          ? t('family.hideCode')
                          : t('family.showCode')
                      }
                      onClick={() => setShowRegisteredFamilyCode((prev) => !prev)}
                    >
                      {showRegisteredFamilyCode ? (
                        <EyeOff size={14} strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <Eye size={14} strokeWidth={1.75} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  <p style={{ fontSize: '14px', color: 'var(--text-secondary)', maxWidth: '65ch' }}>
                    {t('auth.recoveryCodesWarning')}
                  </p>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: '10px',
                  }}
                >
                  {pendingRegistration.recoveryCodes.map((code) => (
                    <div
                      key={code}
                      className="tabular-nums"
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-input-box)',
                        border: '1px solid var(--border-hairline)',
                        backgroundColor: 'var(--bg-page)',
                        fontFamily:
                          'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                        fontSize: '13px',
                        fontWeight: 600,
                        textAlign: 'center',
                        color: 'var(--text-heading)',
                        letterSpacing: '0.04em',
                      }}
                    >
                      {code}
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleCopyRecoveryCodes()}
                    icon={
                      copiedCodes ? (
                        <Check size={14} strokeWidth={1.75} />
                      ) : (
                        <Copy size={14} strokeWidth={1.75} />
                      )
                    }
                  >
                    {copiedCodes ? t('app.copied') : t('app.copy')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleDownloadRecoveryCodes}
                    icon={<Download size={14} strokeWidth={1.75} />}
                  >
                    {copy.downloadTxt}
                  </Button>
                </div>

                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  loading={submitting}
                  onClick={() => void handleConfirmSavedCodes()}
                >
                  {t('auth.recoveryCodesSaved')}
                </Button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <Tabs
                  fullWidth
                  variant="pill"
                  activeTab={activeTab}
                  onChange={(id) => switchTab(id as AuthTab)}
                  tabs={[
                    { id: 'signin', label: t('auth.login') },
                    { id: 'register', label: t('auth.register') },
                    { id: 'recover', label: t('auth.recoverTab') },
                  ]}
                />

                {activeTab === 'signin' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <Tabs
                      fullWidth
                      variant="underline"
                      activeTab={signInMethod}
                      onChange={(id) => {
                        setSignInMethod(id as SignInMethod);
                        setError(null);
                      }}
                      tabs={[
                        { id: 'password', label: t('auth.loginWithPassword') },
                        { id: 'pin', label: t('auth.loginWithPin') },
                      ]}
                    />

                    <form
                      onSubmit={handleSignInSubmit}
                      style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
                    >
                      {signInMethod === 'password' ? (
                        <>
                          <Input
                            label={t('auth.username')}
                            value={signInLogin}
                            onChange={(e) => setSignInLogin(e.target.value)}
                            autoComplete="username"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            required
                          />
                          <Input
                            label={t('auth.password')}
                            type="password"
                            value={signInPassword}
                            onChange={(e) => setSignInPassword(e.target.value)}
                            autoComplete="current-password"
                            required
                          />
                        </>
                      ) : (
                        <>
                          <Input
                            label={t('auth.familyCode')}
                            type={showPinFamilyCode ? 'text' : 'password'}
                            value={pinFamilyCode}
                            onChange={(e) =>
                              setPinFamilyCode(e.target.value.toUpperCase())
                            }
                            monospace
                            placeholder="••••••"
                            autoComplete="off"
                            autoCapitalize="characters"
                            autoCorrect="off"
                            spellCheck={false}
                            enterKeyHint="next"
                            rightSlot={
                              <button
                                type="button"
                                className="og-icon-btn og-icon-btn--compact og-input__clear-btn"
                                aria-pressed={showPinFamilyCode}
                                aria-label={
                                  showPinFamilyCode
                                    ? t('family.hideCode')
                                    : t('family.showCode')
                                }
                                onClick={() => setShowPinFamilyCode((prev) => !prev)}
                              >
                                {showPinFamilyCode ? (
                                  <EyeOff size={15} strokeWidth={1.75} aria-hidden="true" />
                                ) : (
                                  <Eye size={15} strokeWidth={1.75} aria-hidden="true" />
                                )}
                              </button>
                            }
                            required
                          />
                          <Input
                            label={t('auth.displayName')}
                            value={pinDisplayName}
                            onChange={(e) => setPinDisplayName(e.target.value)}
                            autoComplete="name"
                            enterKeyHint="next"
                            required
                          />
                          <Input
                            label={t('auth.pin')}
                            type="password"
                            inputMode="numeric"
                            autoComplete="current-password"
                            autoCorrect="off"
                            spellCheck={false}
                            enterKeyHint="done"
                            maxLength={6}
                            value={pinCode}
                            onChange={(e) =>
                              setPinCode(e.target.value.replace(/\D/g, ''))
                            }
                            monospace
                            hint={copy.pinHint}
                            required
                          />
                        </>
                      )}

                      <TurnstileWidget
                        onToken={setTurnstileToken}
                        resetKey={turnstileResetKey}
                      />

                      {error ? (
                        <p
                          role="alert"
                          style={{ fontSize: '13px', color: 'var(--sem-danger)' }}
                        >
                          {error}
                        </p>
                      ) : null}

                      <Button
                        type="submit"
                        variant="primary"
                        size="lg"
                        fullWidth
                        loading={submitting}
                      >
                        {t('auth.login')}
                      </Button>
                    </form>
                  </div>
                ) : null}

                {activeTab === 'register' ? (
                  <form
                    onSubmit={handleRegisterSubmit}
                    style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
                  >
                    <Input
                      label={t('auth.familyName')}
                      value={familyName}
                      onChange={(e) => setFamilyName(e.target.value)}
                      autoComplete="organization"
                      enterKeyHint="next"
                      required
                    />
                    <Input
                      label={t('auth.displayName')}
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      autoComplete="name"
                      enterKeyHint="next"
                      required
                    />
                    <Input
                      label={t('auth.username')}
                      value={ownerLogin}
                      onChange={(e) => setOwnerLogin(e.target.value)}
                      hint={copy.loginHint}
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      required
                    />
                    <Input
                      label={t('auth.password')}
                      type="password"
                      value={ownerPassword}
                      onChange={(e) => setOwnerPassword(e.target.value)}
                      hint={copy.passwordHint}
                      autoComplete="new-password"
                      minLength={8}
                      required
                    />
                    <Select
                      label={t('family.language')}
                      value={locale}
                      onChange={(e) => setLocale(e.target.value as Locale)}
                    >
                      <option value="uz">O&apos;zbek (Lotin)</option>
                      <option value="ru">Русский</option>
                      <option value="en">English</option>
                    </Select>

                    <TurnstileWidget
                      onToken={setTurnstileToken}
                      resetKey={turnstileResetKey}
                    />

                    {error ? (
                      <p
                        role="alert"
                        style={{ fontSize: '13px', color: 'var(--sem-danger)' }}
                      >
                        {error}
                      </p>
                    ) : null}

                    <Button
                      type="submit"
                      variant="primary"
                      size="lg"
                      fullWidth
                      loading={submitting}
                    >
                      {t('auth.registerOwner')}
                    </Button>
                  </form>
                ) : null}

                {activeTab === 'recover' ? (
                  <form
                    onSubmit={handleRecoverSubmit}
                    style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
                  >
                    <Input
                      label={t('auth.username')}
                      value={recoverLogin}
                      onChange={(e) => setRecoverLogin(e.target.value)}
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      required
                    />
                    <Input
                      label={t('auth.recoveryCode')}
                      type={showRecoveryCode ? 'text' : 'password'}
                      value={recoveryCode}
                      onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                      placeholder="••••-••••-••••-••••"
                      monospace
                      autoComplete="off"
                      autoCapitalize="characters"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="next"
                      rightSlot={
                        <button
                          type="button"
                          className="og-icon-btn og-icon-btn--compact og-input__clear-btn"
                          aria-pressed={showRecoveryCode}
                          aria-label={
                            showRecoveryCode
                              ? t('family.hideCode')
                              : t('family.showCode')
                          }
                          onClick={() => setShowRecoveryCode((prev) => !prev)}
                        >
                          {showRecoveryCode ? (
                            <EyeOff size={15} strokeWidth={1.75} aria-hidden="true" />
                          ) : (
                            <Eye size={15} strokeWidth={1.75} aria-hidden="true" />
                          )}
                        </button>
                      }
                      required
                    />
                    <Input
                      label={t('auth.newPassword')}
                      type="password"
                      value={recoverNewPassword}
                      onChange={(e) => setRecoverNewPassword(e.target.value)}
                      hint={copy.passwordHint}
                      autoComplete="new-password"
                      minLength={8}
                      required
                    />

                    <TurnstileWidget
                      onToken={setTurnstileToken}
                      resetKey={turnstileResetKey}
                    />

                    {error ? (
                      <p
                        role="alert"
                        style={{ fontSize: '13px', color: 'var(--sem-danger)' }}
                      >
                        {error}
                      </p>
                    ) : null}

                    <Button
                      type="submit"
                      variant="primary"
                      size="lg"
                      fullWidth
                      loading={submitting}
                    >
                      {t('auth.recoverOwner')}
                    </Button>
                  </form>
                ) : null}
              </div>
            )}
          </Card>
        </section>
      </main>
    </div>
  );
}
