import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { AlertCircle, KeyRound, Moon, RefreshCw, Sun, UserCheck } from 'lucide-react';
import type { Locale } from '../../shared/types';
import { BrandMark } from '../components/layout/AppShell';
import { Badge, Button, Card, Input, Tabs } from '../components/ui';
import { useSession } from '../context/SessionContext';
import { useTheme } from '../context/ThemeContext';
import { useI18n } from '../i18n/use-i18n';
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
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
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

  const allowPasswordMode = !inviteInfo || inviteInfo.hasLogin !== false;
  const activeMode: 'pin' | 'password' = allowPasswordMode ? credentialMode : 'pin';

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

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
          ? { token: activeToken, pin: pin.trim() }
          : { token: activeToken, password },
      );
      setLocation('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 404 || err.status === 410) {
          setSubmitError(t('auth.inviteExpired'));
        } else {
          setSubmitError(err.message);
        }
      } else {
        setSubmitError(t('errors.generic'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="og-shell">
      <header className="og-header">
        <div className="og-header__inner">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
            <BrandMark />
            <span
              style={{
                fontWeight: 700,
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

      <main
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '32px 16px 64px',
        }}
      >
        <div style={{ width: '100%', maxWidth: '460px' }}>
          <Card padding="lg">
            {loading ? (
              <div
                role="status"
                aria-label={t('app.loading')}
                style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}
              >
                <div className="og-skel-line" style={{ width: '68%', height: '24px' }} />
                <div style={{ display: 'flex', gap: '8px' }}>
                  <div className="og-skel-line" style={{ width: '96px', height: '24px', borderRadius: '99px' }} />
                  <div className="og-skel-line" style={{ width: '84px', height: '24px', borderRadius: '99px' }} />
                </div>
                <div className="og-skel-line" style={{ width: '100%', height: '48px', borderRadius: 'var(--radius-input)' }} />
                <div className="og-skel-line" style={{ width: '100%', height: '48px', borderRadius: '99px' }} />
              </div>
            ) : loadError || !inviteInfo ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--sem-danger)' }}>
                  <AlertCircle size={20} strokeWidth={1.75} />
                  <h1 className="og-subheading" style={{ color: 'var(--text-heading)' }}>
                    {loadError ?? t('auth.inviteExpired')}
                  </h1>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {canRetryLoad ? (
                    <Button
                      variant="primary"
                      fullWidth
                      onClick={() => setLoadTick((n) => n + 1)}
                      icon={<RefreshCw size={15} strokeWidth={1.75} />}
                    >
                      {t('app.retry')}
                    </Button>
                  ) : null}
                  <Button
                    variant="secondary"
                    fullWidth
                    onClick={() => setLocation('/', { replace: true })}
                  >
                    {t('auth.login')}
                  </Button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <h1 className="og-heading">
                    {t('auth.inviteTitle', { familyName: inviteInfo.familyName })}
                  </h1>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <Badge tone="accent" size="md">
                      {inviteInfo.purpose === 'reset_pin'
                        ? t('family.resetPin')
                        : t('auth.joinFamily')}
                    </Badge>
                    <Badge tone="neutral" size="md">
                      <UserCheck size={14} strokeWidth={1.75} aria-hidden="true" />
                      <span>{inviteInfo.displayName}</span>
                    </Badge>
                  </div>
                </div>

                {allowPasswordMode ? (
                  <Tabs
                    fullWidth
                    variant="pill"
                    activeTab={activeMode}
                    onChange={(id) => {
                      setCredentialMode(id as 'pin' | 'password');
                      setSubmitError(null);
                    }}
                    tabs={[
                      { id: 'pin', label: t('auth.setPin') },
                      { id: 'password', label: t('auth.setPassword') },
                    ]}
                  />
                ) : null}

                <form
                  onSubmit={handleJoinSubmit}
                  style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
                >
                  {activeMode === 'pin' ? (
                    <Input
                      label={t('auth.pin')}
                      type="password"
                      inputMode="numeric"
                      autoComplete="new-password"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="done"
                      maxLength={6}
                      value={pin}
                      onChange={(e) => {
                        setPin(e.target.value.replace(/\D/g, ''));
                        if (submitError) setSubmitError(null);
                      }}
                      hint={t('errors.pinInvalid')}
                      monospace
                      required
                    />
                  ) : (
                    <Input
                      label={t('auth.password')}
                      type="password"
                      minLength={8}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (submitError) setSubmitError(null);
                      }}
                      hint={t('errors.passwordTooShort')}
                      autoComplete="new-password"
                      enterKeyHint="done"
                      required
                    />
                  )}

                  {submitError ? (
                    <p
                      role="alert"
                      style={{ fontSize: '13px', color: 'var(--sem-danger)' }}
                    >
                      {submitError}
                    </p>
                  ) : null}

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
                </form>
              </div>
            )}
          </Card>
        </div>
      </main>
    </div>
  );
}
