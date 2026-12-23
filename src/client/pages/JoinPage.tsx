import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Moon,
  RefreshCw,
  Sun,
  UserCheck,
} from 'lucide-react';
import type { Locale } from '../../shared/types';
import { BrandMark } from '../components/layout/AppShell';
import { Badge, Button, Input } from '../components/ui';
import { useSession } from '../context/SessionContext';
import { useTheme } from '../context/ThemeContext';
import { useI18n } from '../i18n/use-i18n';
import { serverErrorText } from '../i18n/server-error';
import { SIGN_IN_PATH } from '../../shared/paths';
import {
  ApiError,
  authApi,
  type createAuthApi,
  type InviteInfoResponse,
} from '../sync/api-client';

export interface JoinPageProps {
  token: string;
  authApiInstance?: ReturnType<typeof createAuthApi>;
}

export function JoinPage({
  token,
  authApiInstance = authApi,
}: JoinPageProps): React.ReactElement {
  const [, setLocation] = useLocation();
  const { joinInvite } = useSession();
  const { resolvedTheme, setTheme } = useTheme();
  const { locale, setLocale, t } = useI18n();

  const [loading, setLoading] = useState(true);
  const [inviteInfo, setInviteInfo] = useState<InviteInfoResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [canRetryLoad, setCanRetryLoad] = useState(false);
  const [loadTick, setLoadTick] = useState(0);

  const [credentialMode, setCredentialMode] = useState<'pin' | 'password'>('pin');
  const [login, setLogin] = useState('');
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
  const [showOptionalLogin, setShowOptionalLogin] = useState(false);
  const [showPin, setShowPin] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const tRef = useRef(t);
  tRef.current = t;
  // Capture single-use secret token in memory and immediately scrub it from the browser URL bar
  const tokenRef = useRef(token);
  if (token && token !== tokenRef.current) {
    tokenRef.current = token;
  }
  const resolvedToken = token || tokenRef.current;

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      typeof window.history?.replaceState === 'function' &&
      window.location.pathname.startsWith('/join/')
    ) {
      try {
        window.history.replaceState(null, '', '/join');
      } catch {
        // Ignore restricted history environments
      }
    }
  }, [resolvedToken]);

  useEffect(() => {
    let active = true;
    if (!resolvedToken) {
      setInviteInfo(null);
      setLoadError(tRef.current('auth.inviteExpired'));
      setCanRetryLoad(false);
      setLoading(false);
      return () => {
        active = false;
      };
    }

    setLoading(true);
    setLoadError(null);
    setCanRetryLoad(false);
    setInviteInfo(null);

    void authApiInstance
      .getInvite(resolvedToken)
      .then((res) => {
        if (!active) return;
        if (!res.valid) {
          setLoadError(tRef.current('auth.inviteExpired'));
        } else {
          setInviteInfo(res);
          setLogin(res.login ?? '');
          if (res.hasLogin === false) {
            setCredentialMode('pin');
          }
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
          setLoadError(tRef.current('auth.inviteExpired'));
          setCanRetryLoad(false);
        } else {
          setLoadError(tRef.current('auth.inviteLoadError'));
          setCanRetryLoad(true);
        }
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [authApiInstance, resolvedToken, loadTick]);

  const allowPasswordMode = inviteInfo !== null;
  const activeMode: 'pin' | 'password' = allowPasswordMode ? credentialMode : 'pin';
  const hasInviteLogin = Boolean(inviteInfo?.login);
  const showLoginField =
    activeMode === 'password' || hasInviteLogin || showOptionalLogin;
  const inviteTitle = inviteInfo
    ? t('auth.inviteTitle', { familyName: inviteInfo.familyName })
    : t('auth.joinFamily');

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const loginValue = login.trim();
    if (activeMode === 'password' && loginValue.length === 0) {
      setSubmitError(t('auth.loginRequired'));
      return;
    }
    if (
      (activeMode === 'password' || loginValue.length > 0) &&
      (loginValue.length < 2 || /\s/.test(loginValue))
    ) {
      setSubmitError(t('errors.loginInvalid'));
      return;
    }

    if (activeMode === 'pin' && !/^\d{4,6}$/.test(pin.trim())) {
      setSubmitError(t('errors.pinInvalid'));
      return;
    }
    if (activeMode === 'password' && password.length < 8) {
      setSubmitError(t('errors.passwordTooShort'));
      return;
    }

    setSubmitting(true);
    try {
      const activeToken = tokenRef.current;
      await joinInvite(
        activeMode === 'pin'
          ? {
              token: activeToken,
              pin: pin.trim(),
              ...(loginValue ? { login: loginValue } : {}),
            }
          : {
              token: activeToken,
              login: loginValue,
              password,
            },
      );
      setLocation('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 404 || err.status === 410) {
          setSubmitError(t('auth.inviteExpired'));
        } else {
          setSubmitError(serverErrorText(err, t));
        }
      } else {
        setSubmitError(serverErrorText(err, t));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="og-auth">
      <header className="og-auth-topbar">
        <div className="og-auth-brand">
          <BrandMark />
          <span>{t('app.name')}</span>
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
            onClick={() =>
              setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')
            }
            aria-label={t('family.theme')}
          >
            {resolvedTheme === 'dark' ? (
              <Sun size={16} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Moon size={16} strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      <main className="og-auth-main">
        <section className="og-auth-intro">
          <h1 className="og-auth-title">{inviteTitle}</h1>
          {inviteInfo ? (
            <div
              className="og-auth-badges"
              style={{ marginTop: '16px' }}
            >
              <Badge tone="neutral" size="md">
                <UserCheck size={13} strokeWidth={1.75} aria-hidden="true" />
                {inviteInfo.displayName}
              </Badge>
              <Badge tone="neutral" size="md">
                {inviteInfo.purpose === 'reset_pin'
                  ? t('family.resetPin')
                  : t('auth.joinFamily')}
              </Badge>
            </div>
          ) : null}
        </section>

        <section className="og-auth-panel">
          {loading ? (
            <div
              className="og-auth-form"
              role="status"
              aria-label={t('app.loading')}
            >
              <div className="og-skel-line" style={{ width: '42%' }} />
              <div
                className="og-skeleton"
                style={{ height: '52px', borderRadius: 'var(--radius-input)' }}
              />
              <div
                className="og-skel-line"
                style={{ width: '32%', marginTop: '8px' }}
              />
              <div
                className="og-skeleton"
                style={{ height: '52px', borderRadius: 'var(--radius-input)' }}
              />
              <div
                className="og-skeleton"
                style={{ height: '52px', borderRadius: 'var(--radius-pill)' }}
              />
            </div>
          ) : loadError ? (
            <div className="og-auth-form">
              <p className="og-auth-error" role="alert">
                <AlertCircle size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>{loadError}</span>
              </p>
              {canRetryLoad ? (
                <Button
                  type="button"
                  variant="primary"
                  size="lg"
                  fullWidth
                  onClick={() => setLoadTick((tick) => tick + 1)}
                  icon={<RefreshCw size={15} strokeWidth={1.75} />}
                >
                  {t('app.retry')}
                </Button>
              ) : null}
              <Button
                type="button"
                variant={canRetryLoad ? 'secondary' : 'primary'}
                size="lg"
                fullWidth
                onClick={() => setLocation(SIGN_IN_PATH, { replace: true })}
              >
                {t('auth.login')}
              </Button>
            </div>
          ) : (
            <>
              <form
                className="og-auth-form"
                onSubmit={handleJoinSubmit}
                noValidate
              >
                {showLoginField ? (
                  <Input
                    label={
                      activeMode === 'password'
                        ? t('auth.username')
                        : t('family.loginOptional')
                    }
                    hint={
                      activeMode === 'pin'
                        ? t('family.loginOptionalHint')
                        : undefined
                    }
                    value={login}
                    onChange={(e) => {
                      setLogin(e.target.value);
                      setSubmitError(null);
                    }}
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                    required={activeMode === 'password'}
                  />
                ) : null}

                {activeMode === 'pin' ? (
                  <Input
                    label={t('auth.pin')}
                    type={showPin ? 'text' : 'password'}
                    value={pin}
                    onChange={(e) => {
                      setPin(e.target.value.replace(/[^0-9]/g, ''));
                      setSubmitError(null);
                    }}
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="new-password"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    rightSlot={
                      <button
                        type="button"
                        className="og-icon-btn og-icon-btn--compact og-input__clear-btn"
                        aria-pressed={showPin}
                        aria-label={
                          showPin
                            ? t('family.hideCode')
                            : t('family.showCode')
                        }
                        onClick={() => setShowPin((prev) => !prev)}
                      >
                        {showPin ? (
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
                ) : (
                  <>
                    <Input
                      label={t('auth.password')}
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setSubmitError(null);
                      }}
                      autoComplete="new-password"
                      enterKeyHint="done"
                      rightSlot={
                        <button
                          type="button"
                          className="og-icon-btn og-icon-btn--compact og-input__clear-btn"
                          aria-pressed={showPassword}
                          aria-label={
                            showPassword
                              ? t('auth.hidePassword')
                              : t('auth.showPassword')
                          }
                          onClick={() =>
                            setShowPassword((prev) => !prev)
                          }
                        >
                          {showPassword ? (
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
                    <p
                      className={
                        password.length >= 8
                          ? 'og-auth-rule og-auth-rule--valid'
                          : 'og-auth-rule'
                      }
                    >
                      <span
                        className="og-auth-rule__mark"
                        aria-hidden="true"
                      >
                        {password.length >= 8 ? (
                          <Check size={14} strokeWidth={1.75} />
                        ) : null}
                      </span>
                      <span>{t('auth.passwordHint')}</span>
                    </p>
                    {password.length >= 8 ? (
                      <span className="og-auth-sr" role="status">
                        {t('auth.passwordRuleMet')}
                      </span>
                    ) : null}
                  </>
                )}

                <div className="og-auth-footer">
                  <p
                    className="og-auth-error"
                    role={submitError ? 'alert' : undefined}
                  >
                    {submitError ? (
                      <>
                        <AlertCircle
                          size={15}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span>{submitError}</span>
                      </>
                    ) : null}
                  </p>
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    fullWidth
                    loading={submitting}
                    icon={<KeyRound size={16} strokeWidth={1.75} />}
                  >
                    {activeMode === 'pin'
                      ? t('auth.setPin')
                      : t('auth.setPassword')}
                  </Button>
                </div>
              </form>

              <div className="og-auth-links">
                {allowPasswordMode ? (
                  <button
                    type="button"
                    className="og-auth-link"
                    onClick={() => {
                      setCredentialMode(
                        activeMode === 'pin' ? 'password' : 'pin',
                      );
                      setSubmitError(null);
                    }}
                  >
                    {activeMode === 'pin'
                      ? t('auth.joinWithPassword')
                      : t('auth.joinWithPin')}
                  </button>
                ) : null}
                {activeMode === 'pin' &&
                !hasInviteLogin &&
                !showOptionalLogin ? (
                  <button
                    type="button"
                    className="og-auth-link"
                    onClick={() => setShowOptionalLogin(true)}
                  >
                    {t('auth.addLogin')}
                  </button>
                ) : null}
                {activeMode === 'pin' &&
                !hasInviteLogin &&
                showOptionalLogin ? (
                  <button
                    type="button"
                    className="og-auth-link"
                    onClick={() => {
                      setShowOptionalLogin(false);
                      setLogin('');
                    }}
                  >
                    {t('auth.hideLogin')}
                  </button>
                ) : null}
              </div>
              <div className="og-auth-switch">
                <button
                  type="button"
                  className="og-auth-link"
                  onClick={() => setLocation(SIGN_IN_PATH, { replace: true })}
                >
                  {t('auth.login')}
                </button>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}