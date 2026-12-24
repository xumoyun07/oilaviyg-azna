import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Moon,
  Sun,
  WifiOff,
} from 'lucide-react';
import type { Locale, SessionUser } from '../../shared/types';
import { useSession } from '../context/SessionContext';
import { useTheme } from '../context/ThemeContext';
import { useI18n } from '../i18n/use-i18n';
import { serverErrorText } from '../i18n/server-error';
import { ApiError } from '../sync/api-client';
import { siteFromSignIn } from '../pwa/guest';
import { BrandMark } from '../components/layout/AppShell';
import {
  getTurnstileSiteKey,
  TURNSTILE_DEV_BYPASS_TOKEN,
  TurnstileWidget,
} from '../components/layout/TurnstileWidget';
import { Badge, Button, Input, type InputProps } from '../components/ui';

type AuthTab = 'signin' | 'register' | 'recover';
type SignInMethod = 'password' | 'pin';
type AuthField =
  | 'signInLogin'
  | 'signInPassword'
  | 'pinFamilyCode'
  | 'pinDisplayName'
  | 'pinCode'
  | 'familyName'
  | 'ownerName'
  | 'ownerLogin'
  | 'ownerPassword'
  | 'recoverLogin'
  | 'recoveryCode'
  | 'recoverNewPassword';
type AuthValidationKind =
  | 'login'
  | 'required'
  | 'newPassword'
  | 'pin'
  | 'familyCode'
  | 'recoveryCode';

const AUTH_COPY: Record<
  Locale,
  {
    downloadTxt: string;
    passwordHint: string;
    loginHint: string;
  }
> = {
  uz: {
    downloadTxt: 'Yuklab olish (.txt)',
    passwordHint: 'Kamida 8 ta belgi',
    loginHint: "Bo'sh joylarsiz kamida 2 ta belgi",
  },
  ru: {
    downloadTxt: 'Скачать (.txt)',
    passwordHint: 'Минимум 8 символов',
    loginHint: 'Минимум 2 символа без пробелов',
  },
  en: {
    downloadTxt: 'Download (.txt)',
    passwordHint: 'At least 8 characters',
    loginHint: 'At least 2 characters, no spaces',
  },
};

function mapAuthError(
  err: unknown,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (err instanceof TypeError) {
    return t('auth.networkError');
  }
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
    return serverErrorText(err, t);
  }
  return t('errors.generic');
}

function RevealPasswordInput({
  revealLabel,
  hideLabel,
  ...props
}: Omit<InputProps, 'type' | 'rightSlot'> & {
  revealLabel: string;
  hideLabel: string;
}): React.ReactElement {
  const [revealed, setRevealed] = useState(false);
  return (
    <Input
      {...props}
      type={revealed ? 'text' : 'password'}
      rightSlot={
        <button
          type="button"
          className="og-icon-btn og-icon-btn--compact og-input__clear-btn"
          aria-pressed={revealed}
          aria-label={revealed ? hideLabel : revealLabel}
          onClick={() => setRevealed((prev) => !prev)}
        >
          {revealed ? (
            <EyeOff size={15} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Eye size={15} strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>
      }
    />
  );
}

export function AuthPage(): React.ReactElement {
  const {
    registerOwner,
    activatePendingRegistration,
    login,
    loginPin,
    recoverOwner,
    restoreFamily,
  } = useSession();
  const { resolvedTheme, setTheme } = useTheme();
  const { locale, setLocale, t } = useI18n();
  const copy = AUTH_COPY[locale] ?? AUTH_COPY.uz;

  const [activeTab, setActiveTab] = useState<AuthTab>(() =>
    // «Yangi oila ochish» on the public site leads straight to the form it names
    new URLSearchParams(window.location.search).has('yangi') ? 'register' : 'signin',
  );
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
  const [pendingDeletion, setPendingDeletion] = useState<{
    canRestore: boolean;
    recoverableUntil: string | null;
  } | null>(null);
  const [restoring, setRestoring] = useState(false);

  // Recovery codes confirmation gate
  const [pendingRegistration, setPendingRegistration] = useState<{
    user: SessionUser;
    recoveryCodes: string[];
  } | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<AuthField, string>>>({});
  const [isOnline, setIsOnline] = useState(
    () => typeof navigator === 'undefined' || navigator.onLine !== false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const switchTab = (next: AuthTab) => {
    setActiveTab(next);
    setError(null);
    setPendingDeletion(null);
    setFieldErrors({});
    setTurnstileResetKey((k) => k + 1);
  };

  const validateField = (
    kind: AuthValidationKind,
    value: string,
  ): string | undefined => {
    const trimmed = value.trim();
    if (kind === 'login') {
      if (!trimmed) return t('errors.requiredField');
      if (trimmed.length < 2 || /\s/.test(trimmed)) return t('errors.loginInvalid');
      return undefined;
    }
    if (kind === 'newPassword') {
      if (!value) return t('errors.requiredField');
      if (value.length < 8) return t('errors.passwordTooShort');
      return undefined;
    }
    if (kind === 'pin') {
      if (!trimmed) return t('errors.requiredField');
      if (!/^\d{4,6}$/.test(trimmed)) return t('errors.pinInvalid');
      return undefined;
    }
    if (!trimmed) return t('errors.requiredField');
    return undefined;
  };

  const validateFields = (
    entries: Array<[AuthField, string, AuthValidationKind]>,
  ): boolean => {
    const next: Partial<Record<AuthField, string>> = {};
    for (const [field, value, kind] of entries) {
      const message = validateField(kind, value);
      if (message) next[field] = message;
    }
    setFieldErrors(next);
    return Object.keys(next).length === 0;
  };

  const setFieldValue = (
    field: AuthField,
    value: string,
    setter: (next: string) => void,
    kind: AuthValidationKind,
  ) => {
    setter(value);
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const message = validateField(kind, value);
      if (!message) {
        const next = { ...prev };
        delete next[field];
        return next;
      }
      return { ...prev, [field]: message };
    });
  };

  const touchField = (
    field: AuthField,
    value: string,
    kind: AuthValidationKind,
  ) => {
    const message = validateField(kind, value);
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (message) next[field] = message;
      else delete next[field];
      return next;
    });
  };

  const handleBack = () => {
    if (activeTab !== 'signin') {
      switchTab('signin');
      return;
    }
    setSignInMethod('password');
    setError(null);
    setPendingDeletion(null);
    setFieldErrors({});
    setTurnstileResetKey((k) => k + 1);
  };

  const toggleSignInMethod = () => {
    setSignInMethod((prev) => (prev === 'password' ? 'pin' : 'password'));
    setError(null);
    setPendingDeletion(null);
    setFieldErrors({});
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
    setPendingDeletion(null);
    const valid =
      signInMethod === 'password'
        ? validateFields([
            ['signInLogin', signInLogin, 'login'],
            ['signInPassword', signInPassword, 'required'],
          ])
        : validateFields([
            ['pinFamilyCode', pinFamilyCode, 'familyCode'],
            ['pinDisplayName', pinDisplayName, 'required'],
            ['pinCode', pinCode, 'pin'],
          ]);
    if (!valid) return;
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
      if (err instanceof ApiError && err.code === 'family_pending_deletion') {
        setPendingDeletion({
          canRestore: signInMethod === 'password' && Boolean(err.details?.canRestore),
          recoverableUntil:
            typeof err.details?.recoverableUntil === 'string'
              ? err.details.recoverableUntil
              : null,
        });
        setError(
          t(
            signInMethod === 'password'
              ? 'auth.familyPendingDeletion'
              : 'auth.familyPendingDeletionPin',
          ),
        );
      } else {
        setError(mapAuthError(err, t));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRestoreFamily = async () => {
    if (!pendingDeletion || restoring) return;
    setError(null);
    if (
      !validateFields([
        ['signInLogin', signInLogin, 'login'],
        ['signInPassword', signInPassword, 'required'],
      ])
    ) {
      return;
    }
    const token = resolveTurnstileToken();
    if (!token) return;
    setRestoring(true);
    try {
      await restoreFamily({
        login: signInLogin.trim(),
        password: signInPassword,
        turnstileToken: token,
      });
    } catch (err) {
      setTurnstileResetKey((k) => k + 1);
      setError(mapAuthError(err, t));
      if (!(err instanceof ApiError && err.code === 'family_pending_deletion')) {
        setPendingDeletion(null);
      }
    } finally {
      setRestoring(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedFamily = familyName.trim();
    const trimmedName = ownerName.trim();
    const trimmedLogin = ownerLogin.trim().toLowerCase();

    if (
      !validateFields([
        ['familyName', trimmedFamily, 'required'],
        ['ownerName', trimmedName, 'required'],
        ['ownerLogin', ownerLogin, 'login'],
        ['ownerPassword', ownerPassword, 'newPassword'],
      ])
    ) {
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
    if (
      !validateFields([
        ['recoverLogin', recoverLogin, 'login'],
        ['recoveryCode', recoveryCode, 'recoveryCode'],
        ['recoverNewPassword', recoverNewPassword, 'newPassword'],
      ])
    ) {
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
      setError(
        err instanceof ApiError && err.code === 'family_pending_deletion'
          ? t('auth.familyPendingDeletionRecovered')
          : mapAuthError(err, t),
      );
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
    setError(null);
    try {
      await activatePendingRegistration(pendingRegistration.user);
    } catch (err) {
      setError(mapAuthError(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  const clearSignInNotice = () => {
    setError(null);
  };

  const renderHeaderControls = (): React.ReactElement => (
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
  );

  const renderAuthScreen = (): React.ReactElement => {
    const isPin = activeTab === 'signin' && signInMethod === 'pin';
    const heading = pendingRegistration
      ? t('auth.recoveryCodesTitle')
      : activeTab === 'signin'
        ? isPin
          ? t('auth.mobileTitlePin')
          : t('auth.mobileTitleSignin')
        : activeTab === 'register'
          ? t('auth.mobileTitleRegister')
          : t('auth.mobileTitleRecover');
    const subtitle = pendingRegistration
      ? t('auth.recoveryCodesWarning')
      : activeTab === 'signin'
        ? isPin
          ? t('auth.mobileSubtitlePin')
          : t('auth.mobileSubtitleSignin')
        : activeTab === 'register'
          ? t('auth.mobileSubtitleRegister')
          : t('auth.mobileSubtitleRecover');
    const showBack = !pendingRegistration && (activeTab !== 'signin' || isPin);
    // The site is not kept on the phone, and the recovery codes are shown only once
    const showSiteLink = !pendingRegistration && isOnline;
    const canRestore =
      signInMethod === 'password' && Boolean(pendingDeletion?.canRestore);

    const renderError = (): React.ReactElement => (
      <p
        className="og-auth-error"
        role={error ? 'alert' : undefined}
        aria-live={error ? 'assertive' : undefined}
      >
        {error ? (
          <>
            <AlertCircle size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>{error}</span>
          </>
        ) : null}
      </p>
    );

    const renderOffline = (): React.ReactElement | null =>
      !isOnline ? (
        <div className="og-auth-offline" role="status">
          <WifiOff size={15} strokeWidth={1.75} aria-hidden="true" />
          <span>{t('auth.offlineNotice')}</span>
        </div>
      ) : null;

    const renderPasswordRule = (value: string): React.ReactElement => {
      const valid = value.length >= 8;
      return (
        <>
          <p
            className={
              valid
                ? 'og-auth-rule og-auth-rule--valid'
                : 'og-auth-rule'
            }
          >
            <span className="og-auth-rule__mark" aria-hidden="true">
              {valid ? <Check size={14} strokeWidth={1.75} /> : null}
            </span>
            <span>{copy.passwordHint}</span>
          </p>
          {valid ? (
            <span className="og-auth-sr" role="status">
              {t('auth.passwordRuleMet')}
            </span>
          ) : null}
        </>
      );
    };

    return (
      <div className="og-auth">
        <header className="og-auth-topbar">
          {showSiteLink ? (
            <a className="og-auth-brand" href={siteFromSignIn(locale)}>
              <BrandMark />
              <span>{t('app.name')}</span>
            </a>
          ) : (
            <div className="og-auth-brand">
              <BrandMark />
              <span>{t('app.name')}</span>
            </div>
          )}
          {renderHeaderControls()}
        </header>

        <main className="og-auth-main">
          <section className="og-auth-intro">
            {showBack ? (
              <button
                type="button"
                className="og-auth-back"
                onClick={handleBack}
              >
                <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>{t('auth.back')}</span>
              </button>
            ) : showSiteLink ? (
              <a className="og-auth-back" href={siteFromSignIn(locale)}>
                <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>{t('auth.toSite')}</span>
              </a>
            ) : null}
            <h1 className="og-auth-title">{heading}</h1>
            <p className="og-auth-subtitle">{subtitle}</p>
          </section>

          <section className="og-auth-panel">
            {pendingRegistration ? (
              <>
                <div className="og-auth-badges">
                  <Badge tone="neutral" size="md">
                    {pendingRegistration.user.familyName}
                  </Badge>
                  <span className="og-auth-code-badge">
                    <Badge tone="neutral" size="md">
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
                      onClick={() =>
                        setShowRegisteredFamilyCode((prev) => !prev)
                      }
                    >
                      {showRegisteredFamilyCode ? (
                        <EyeOff
                          size={14}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      ) : (
                        <Eye size={14} strokeWidth={1.75} aria-hidden="true" />
                      )}
                    </button>
                  </span>
                </div>

                <div
                  className="og-auth-codes"
                  role="list"
                  aria-label={t('auth.recoveryCodesTitle')}
                >
                  {pendingRegistration.recoveryCodes.map((code, idx) => (
                    <div
                      key={code}
                      className="og-auth-code"
                      role="listitem"
                    >
                      <span
                        className="og-auth-code__idx tabular-nums"
                        aria-hidden="true"
                      >
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="tabular-nums">{code}</span>
                    </div>
                  ))}
                </div>

                <div className="og-auth-code-actions">
                  <Button
                    variant="secondary"
                    size="md"
                    fullWidth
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
                    size="md"
                    fullWidth
                    onClick={handleDownloadRecoveryCodes}
                    icon={<Download size={14} strokeWidth={1.75} />}
                  >
                    {copy.downloadTxt}
                  </Button>
                </div>

                <div className="og-auth-footer">
                  {renderError()}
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
              </>
            ) : (
              <>
                {renderOffline()}

                {activeTab === 'signin' ? (
                  <>
                    <form
                      className="og-auth-form"
                      onSubmit={handleSignInSubmit}
                      noValidate
                    >
                      {isPin ? (
                        <>
                          <Input
                            label={t('auth.familyCode')}
                            type={showPinFamilyCode ? 'text' : 'password'}
                            value={pinFamilyCode}
                            onChange={(e) => {
                              setFieldValue(
                                'pinFamilyCode',
                                e.target.value.toUpperCase(),
                                setPinFamilyCode,
                                'familyCode',
                              );
                              clearSignInNotice();
                            }}
                            onBlur={() =>
                              touchField(
                                'pinFamilyCode',
                                pinFamilyCode,
                                'familyCode',
                              )
                            }
                            error={fieldErrors.pinFamilyCode}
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
                                onClick={() =>
                                  setShowPinFamilyCode((prev) => !prev)
                                }
                              >
                                {showPinFamilyCode ? (
                                  <EyeOff
                                    size={15}
                                    strokeWidth={1.75}
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Eye
                                    size={15}
                                    strokeWidth={1.75}
                                    aria-hidden="true"
                                  />
                                )}
                              </button>
                            }
                            required
                          />
                          <Input
                            label={t('auth.displayName')}
                            value={pinDisplayName}
                            onChange={(e) => {
                              setFieldValue(
                                'pinDisplayName',
                                e.target.value,
                                setPinDisplayName,
                                'required',
                              );
                              clearSignInNotice();
                            }}
                            onBlur={() =>
                              touchField(
                                'pinDisplayName',
                                pinDisplayName,
                                'required',
                              )
                            }
                            error={fieldErrors.pinDisplayName}
                            autoComplete="name"
                            enterKeyHint="next"
                            required
                          />
                          <RevealPasswordInput
                            label={t('auth.pin')}
                            value={pinCode}
                            onChange={(e) => {
                              const next = e.target.value.replace(/[^0-9]/g, '');
                              setFieldValue('pinCode', next, setPinCode, 'pin');
                              clearSignInNotice();
                            }}
                            onBlur={() =>
                              touchField('pinCode', pinCode, 'pin')
                            }
                            error={fieldErrors.pinCode}
                            inputMode="numeric"
                            maxLength={6}
                            monospace
                            autoComplete="current-password"
                            autoCorrect="off"
                            spellCheck={false}
                            enterKeyHint="done"
                            revealLabel={t('family.showCode')}
                            hideLabel={t('family.hideCode')}
                            required
                          />
                        </>
                      ) : (
                        <>
                          <Input
                            label={t('auth.username')}
                            value={signInLogin}
                            onChange={(e) => {
                              setFieldValue(
                                'signInLogin',
                                e.target.value,
                                setSignInLogin,
                                'login',
                              );
                              clearSignInNotice();
                            }}
                            onBlur={() =>
                              touchField('signInLogin', signInLogin, 'login')
                            }
                            error={fieldErrors.signInLogin}
                            autoComplete="username"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            enterKeyHint="next"
                            labelHint={copy.loginHint}
                            required
                          />
                          <RevealPasswordInput
                            label={t('auth.password')}
                            value={signInPassword}
                            onChange={(e) => {
                              setFieldValue(
                                'signInPassword',
                                e.target.value,
                                setSignInPassword,
                                'required',
                              );
                              clearSignInNotice();
                            }}
                            onBlur={() =>
                              touchField(
                                'signInPassword',
                                signInPassword,
                                'required',
                              )
                            }
                            error={fieldErrors.signInPassword}
                            autoComplete="current-password"
                            enterKeyHint="done"
                            revealLabel={t('auth.showPassword')}
                            hideLabel={t('auth.hidePassword')}
                            required
                          />
                        </>
                      )}

                      <div className="og-auth-turnstile">
                        <TurnstileWidget
                          onToken={setTurnstileToken}
                          resetKey={turnstileResetKey}
                          size="flexible"
                        />
                      </div>

                      <div className="og-auth-footer">
                        {canRestore ? (
                          <div className="og-auth-restore" role="alert">
                            <div className="og-auth-restore__text">
                              <AlertCircle
                                size={15}
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                              <span>
                                {error ?? t('auth.familyPendingDeletion')}
                              </span>
                            </div>
                            <Button
                              type="button"
                              variant="primary"
                              size="lg"
                              fullWidth
                              loading={restoring}
                              onClick={() => void handleRestoreFamily()}
                              icon={<KeyRound size={15} strokeWidth={1.75} />}
                            >
                              {t('auth.restoreFamily')}
                            </Button>
                          </div>
                        ) : (
                          <>
                            {renderError()}
                            <Button
                              type="submit"
                              variant="primary"
                              size="lg"
                              fullWidth
                              loading={submitting}
                            >
                              {t('auth.login')}
                            </Button>
                          </>
                        )}
                      </div>
                    </form>

                    <div className="og-auth-links">
                      <button
                        type="button"
                        className="og-auth-link"
                        onClick={toggleSignInMethod}
                      >
                        {isPin
                          ? t('auth.switchToPassword')
                          : t('auth.switchToPin')}
                      </button>
                      {!isPin ? (
                        <button
                          type="button"
                          className="og-auth-link"
                          onClick={() => switchTab('recover')}
                        >
                          {t('auth.forgotPassword')}
                        </button>
                      ) : null}
                    </div>
                    <div className="og-auth-switch">
                      <button
                        type="button"
                        className="og-auth-link"
                        onClick={() => switchTab('register')}
                      >
                        {t('auth.registerLink')}
                      </button>
                    </div>
                  </>
                ) : null}

                {activeTab === 'register' ? (
                  <>
                    <form
                      className="og-auth-form"
                      onSubmit={handleRegisterSubmit}
                      noValidate
                    >
                      <Input
                        label={t('auth.familyName')}
                        value={familyName}
                        onChange={(e) => {
                          setFieldValue(
                            'familyName',
                            e.target.value,
                            setFamilyName,
                            'required',
                          );
                          setError(null);
                        }}
                        onBlur={() =>
                          touchField('familyName', familyName, 'required')
                        }
                        error={fieldErrors.familyName}
                        autoComplete="organization"
                        enterKeyHint="next"
                        required
                      />
                      <Input
                        label={t('auth.displayName')}
                        value={ownerName}
                        onChange={(e) => {
                          setFieldValue(
                            'ownerName',
                            e.target.value,
                            setOwnerName,
                            'required',
                          );
                          setError(null);
                        }}
                        onBlur={() =>
                          touchField('ownerName', ownerName, 'required')
                        }
                        error={fieldErrors.ownerName}
                        autoComplete="name"
                        enterKeyHint="next"
                        required
                      />
                      <Input
                        label={t('auth.username')}
                        value={ownerLogin}
                        onChange={(e) => {
                          setFieldValue(
                            'ownerLogin',
                            e.target.value,
                            setOwnerLogin,
                            'login',
                          );
                          setError(null);
                        }}
                        onBlur={() =>
                          touchField('ownerLogin', ownerLogin, 'login')
                        }
                        error={fieldErrors.ownerLogin}
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="next"
                        labelHint={copy.loginHint}
                        required
                      />
                      <RevealPasswordInput
                        label={t('auth.password')}
                        value={ownerPassword}
                        onChange={(e) => {
                          setFieldValue(
                            'ownerPassword',
                            e.target.value,
                            setOwnerPassword,
                            'newPassword',
                          );
                          setError(null);
                        }}
                        onBlur={() =>
                          touchField(
                            'ownerPassword',
                            ownerPassword,
                            'newPassword',
                          )
                        }
                        error={fieldErrors.ownerPassword}
                        autoComplete="new-password"
                        enterKeyHint="done"
                        revealLabel={t('auth.showPassword')}
                        hideLabel={t('auth.hidePassword')}
                        required
                      />
                      {renderPasswordRule(ownerPassword)}

                      <div className="og-auth-turnstile">
                        <TurnstileWidget
                          onToken={setTurnstileToken}
                          resetKey={turnstileResetKey}
                          size="flexible"
                        />
                      </div>

                      <div className="og-auth-footer">
                        {renderError()}
                        <Button
                          type="submit"
                          variant="primary"
                          size="lg"
                          fullWidth
                          loading={submitting}
                        >
                          {t('auth.registerOwner')}
                        </Button>
                      </div>
                    </form>
                    <div className="og-auth-switch">
                      <span>{t('auth.haveFamily')}</span>
                      <button
                        type="button"
                        className="og-auth-link"
                        onClick={() => switchTab('signin')}
                      >
                        {t('auth.login')}
                      </button>
                    </div>
                  </>
                ) : null}

                {activeTab === 'recover' ? (
                  <>
                    <form
                      className="og-auth-form"
                      onSubmit={handleRecoverSubmit}
                      noValidate
                    >
                      <Input
                        label={t('auth.username')}
                        value={recoverLogin}
                        onChange={(e) => {
                          setFieldValue(
                            'recoverLogin',
                            e.target.value,
                            setRecoverLogin,
                            'login',
                          );
                          setError(null);
                        }}
                        onBlur={() =>
                          touchField('recoverLogin', recoverLogin, 'login')
                        }
                        error={fieldErrors.recoverLogin}
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="next"
                        labelHint={copy.loginHint}
                        required
                      />
                      <Input
                        label={t('auth.recoveryCode')}
                        type={showRecoveryCode ? 'text' : 'password'}
                        value={recoveryCode}
                        onChange={(e) => {
                          setFieldValue(
                            'recoveryCode',
                            e.target.value.toUpperCase(),
                            setRecoveryCode,
                            'recoveryCode',
                          );
                          setError(null);
                        }}
                        onBlur={() =>
                          touchField(
                            'recoveryCode',
                            recoveryCode,
                            'recoveryCode',
                          )
                        }
                        error={fieldErrors.recoveryCode}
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
                            onClick={() =>
                              setShowRecoveryCode((prev) => !prev)
                            }
                          >
                            {showRecoveryCode ? (
                              <EyeOff
                                size={15}
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            ) : (
                              <Eye
                                size={15}
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        }
                        required
                      />
                      <RevealPasswordInput
                        label={t('auth.newPassword')}
                        value={recoverNewPassword}
                        onChange={(e) => {
                          setFieldValue(
                            'recoverNewPassword',
                            e.target.value,
                            setRecoverNewPassword,
                            'newPassword',
                          );
                          setError(null);
                        }}
                        onBlur={() =>
                          touchField(
                            'recoverNewPassword',
                            recoverNewPassword,
                            'newPassword',
                          )
                        }
                        error={fieldErrors.recoverNewPassword}
                        autoComplete="new-password"
                        enterKeyHint="done"
                        revealLabel={t('auth.showPassword')}
                        hideLabel={t('auth.hidePassword')}
                        required
                      />
                      {renderPasswordRule(recoverNewPassword)}

                      <div className="og-auth-turnstile">
                        <TurnstileWidget
                          onToken={setTurnstileToken}
                          resetKey={turnstileResetKey}
                          size="flexible"
                        />
                      </div>

                      <div className="og-auth-footer">
                        {renderError()}
                        <Button
                          type="submit"
                          variant="primary"
                          size="lg"
                          fullWidth
                          loading={submitting}
                        >
                          {t('auth.recoverOwner')}
                        </Button>
                      </div>
                    </form>
                    <div className="og-auth-switch">
                      <button
                        type="button"
                        className="og-auth-link"
                        onClick={() => switchTab('signin')}
                      >
                        {t('auth.login')}
                      </button>
                    </div>
                  </>
                ) : null}
              </>
            )}
          </section>
        </main>
      </div>
    );
  };

  return renderAuthScreen();
}
