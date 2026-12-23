import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, LogOut } from 'lucide-react';
import { useSession } from '../../context/SessionContext';
import { useI18n } from '../../i18n/use-i18n';
import { serverErrorText } from '../../i18n/server-error';
import { ApiError } from '../../sync/api-client';
import { Badge, Button, Input, Modal, Tabs } from '../ui';
import {
  getTurnstileSiteKey,
  TURNSTILE_DEV_BYPASS_TOKEN,
  TurnstileWidget,
} from './TurnstileWidget';

export function ReauthModal(): React.ReactElement | null {
  const { user, needsReauth, syncSnapshot, login, loginPin, logout } = useSession();
  const { t } = useI18n();

  const defaultMode = user?.role === 'owner' ? 'password' : 'pin';
  const [mode, setMode] = useState<'pin' | 'password'>(defaultMode);
  const [loginValue, setLoginValue] = useState('');
  const [password, setPassword] = useState('');
  const [familyCode, setFamilyCode] = useState(user?.familyCode ?? '');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [pin, setPin] = useState('');
  const [turnstileToken, setTurnstileToken] = useState(() =>
    getTurnstileSiteKey() ? '' : TURNSTILE_DEV_BYPASS_TOKEN,
  );
  const [resetTick, setResetTick] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [showFamilyCode, setShowFamilyCode] = useState(false);

  useEffect(() => {
    if (!user) return;
    setMode(user.role === 'owner' ? 'password' : 'pin');
    setFamilyCode(user.familyCode);
    setDisplayName(user.displayName);
    setPin('');
    setPassword('');
    setError(null);
    setConfirmLogout(false);
  }, [needsReauth, user]);

  if (!user || !needsReauth) {
    return null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (getTurnstileSiteKey() && !turnstileToken) {
      setError(t('auth.turnstileRequired'));
      return;
    }

    const tokenToSend = turnstileToken || TURNSTILE_DEV_BYPASS_TOKEN;
    setSubmitting(true);

    try {
      if (mode === 'password') {
        await login({
          login: loginValue.trim(),
          password,
          turnstileToken: tokenToSend,
        });
      } else {
        await loginPin({
          familyCode: familyCode.trim().toUpperCase(),
          displayName: displayName.trim(),
          pin: pin.trim(),
          turnstileToken: tokenToSend,
        });
      }
      setPassword('');
      setPin('');
    } catch (err) {
      setResetTick((n) => n + 1);
      if (err instanceof ApiError) {
        if (err.status === 429) {
          const secs = err.retryAfter ?? 60;
          setError(
            secs >= 60
              ? t('errors.rateLimitedMinutes', { minutes: Math.ceil(secs / 60) })
              : t('errors.rateLimited', { seconds: secs }),
          );
        } else if (err.status === 401) {
          setError(t('auth.invalidCredentials'));
        } else if (err.status === 403) {
          setError(t('auth.turnstileRequired'));
        } else {
          setError(serverErrorText(err, t));
        }
      } else {
        setError(serverErrorText(err, t));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={needsReauth}
      dismissible={false}
      size="sm"
      title={t('auth.sessionExpired')}
      subtitle={t('auth.reauthPrompt')}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {syncSnapshot.pendingCount > 0 ? (
          <div>
            <Badge tone="warning" dot>
              {t('sync.pendingCount', { count: syncSnapshot.pendingCount })}
            </Badge>
          </div>
        ) : null}

        <Tabs
          fullWidth
          variant="pill"
          activeTab={mode}
          onChange={(id) => {
            setMode(id as 'pin' | 'password');
            setError(null);
          }}
          tabs={[
            { id: 'pin', label: t('auth.pin') },
            { id: 'password', label: t('auth.password') },
          ]}
        />

        <form
          onSubmit={handleSubmit}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          {mode === 'password' ? (
            <>
              <Input
                label={t('auth.username')}
                value={loginValue}
                onChange={(e) => setLoginValue(e.target.value)}
                autoComplete="username"
                required
              />
              <Input
                label={t('auth.password')}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </>
          ) : (
            <>
              <Input
                label={t('auth.familyCode')}
                type={showFamilyCode ? 'text' : 'password'}
                value={familyCode}
                onChange={(e) => setFamilyCode(e.target.value.toUpperCase())}
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                monospace
                rightSlot={
                  <button
                    type="button"
                    className="og-icon-btn og-icon-btn--compact og-input__clear-btn"
                    aria-pressed={showFamilyCode}
                    aria-label={showFamilyCode ? t('family.hideCode') : t('family.showCode')}
                    onClick={() => setShowFamilyCode((prev) => !prev)}
                  >
                    {showFamilyCode ? (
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
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="off"
                spellCheck={false}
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
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                monospace
                required
              />
            </>
          )}

          <TurnstileWidget onToken={setTurnstileToken} resetKey={resetTick} />

          {error ? (
            <p role="alert" style={{ fontSize: 'var(--fs-small)', color: 'var(--sem-danger)' }}>
              {error}
            </p>
          ) : null}

          <Button
            type="submit"
            variant="primary"
            fullWidth
            loading={submitting}
            icon={<Lock size={15} strokeWidth={1.75} />}
          >
            {t('auth.login')}
          </Button>
        </form>

        <div
          style={{
            borderTop: '1px solid var(--border-hairline)',
            paddingTop: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          {confirmLogout ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <p style={{ fontSize: 'var(--fs-small)', color: 'var(--sem-danger)' }}>
                {syncSnapshot.pendingCount > 0
                  ? `${t('sync.pendingCount', { count: syncSnapshot.pendingCount })}. ${t('auth.logoutWarning')}`
                  : t('auth.logoutWarning')}
              </p>
              <div style={{ display: 'flex', gap: '12px' }}>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmLogout(false)}
                >
                  {t('app.cancel')}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    void logout();
                  }}
                >
                  {t('auth.logout')}
                </Button>
              </div>
            </div>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              icon={<LogOut size={14} strokeWidth={1.75} />}
              onClick={() => setConfirmLogout(true)}
            >
              {t('auth.logout')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
