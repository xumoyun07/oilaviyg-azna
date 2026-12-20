import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { AlertCircle, KeyRound, Loader2, Moon, Sun, UserCheck } from 'lucide-react';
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

  const [credentialMode, setCredentialMode] = useState<'pin' | 'password'>('pin');
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    setInviteInfo(null);

    void authApiInstance
      .getInvite(token)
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
      .catch(() => {
        if (!active) return;
        setLoadError(tRef.current('auth.inviteExpired'));
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [authApiInstance, token]);

  const allowPasswordMode = !inviteInfo || inviteInfo.hasLogin !== false;
  const activeMode: 'pin' | 'password' = allowPasswordMode ? credentialMode : 'pin';

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (activeMode === 'pin' && !/^\d{4,6}$/.test(pin.trim())) {
      setSubmitError(t('errors.validation'));
      return;
    }
    if (activeMode === 'password' && password.length < 8) {
      setSubmitError(t('errors.validation'));
      return;
    }

    setSubmitting(true);
    try {
      await joinInvite(
        activeMode === 'pin'
          ? { token, pin: pin.trim() }
          : { token, password },
      );
      setLocation('/');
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
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '12px',
                  padding: '24px 0',
                }}
              >
                <Loader2
                  size={24}
                  strokeWidth={1.75}
                  className="og-spin"
                  style={{ color: 'var(--accent-editorial)' }}
                />
                <p style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                  {t('app.loading')}
                </p>
              </div>
            ) : loadError || !inviteInfo ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--sem-danger)' }}>
                  <AlertCircle size={20} strokeWidth={1.75} />
                  <h1 className="og-subheading" style={{ color: 'var(--text-heading)' }}>
                    {t('auth.inviteExpired')}
                  </h1>
                </div>
                <Button
                  variant="secondary"
                  fullWidth
                  onClick={() => setLocation('/')}
                >
                  {t('auth.login')}
                </Button>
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
                      maxLength={6}
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                      monospace
                      required
                    />
                  ) : (
                    <Input
                      label={t('auth.password')}
                      type="password"
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="new-password"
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
