import { ApiError } from '../sync/api-client';
import type { TranslationKey } from './translations';

type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string;

/** The worker answers in English. People see the reason in their own language, never the raw answer. */
const BY_MESSAGE: ReadonlyArray<[RegExp, TranslationKey]> = [
  [/member with this name already exists/i, 'errors.memberExists'],
  [/login is already taken/i, 'errors.loginTaken'],
  [/^login must be/i, 'errors.loginInvalid'],
  [/password must be between/i, 'errors.passwordTooShort'],
  [/PIN must be|digit PIN|PIN is required/i, 'errors.pinInvalid'],
  [/^invalid (password|login|family code)/i, 'auth.invalidCredentials'],
  [/turnstile/i, 'auth.turnstileRequired'],
  [/scheduled for deletion/i, 'auth.familyPendingDeletionPin'],
  [/invite.*(not found|expired|used)/i, 'auth.inviteExpired'],
];

const BY_STATUS: Readonly<Record<number, TranslationKey>> = {
  400: 'errors.validation',
  401: 'errors.unauthorized',
  403: 'errors.forbidden',
  404: 'errors.notFound',
};

export function serverErrorText(err: unknown, t: Translate): string {
  if (!(err instanceof ApiError)) {
    const isNetwork =
      err instanceof TypeError || (err instanceof Error && err.name === 'AbortError');
    return t(isNetwork ? 'auth.networkError' : 'errors.generic');
  }
  if (err.status === 429) {
    const seconds = err.retryAfter ?? 60;
    return seconds >= 60
      ? t('errors.rateLimitedMinutes', { minutes: Math.ceil(seconds / 60) })
      : t('errors.rateLimited', { seconds });
  }
  if (err.status >= 500) return t('sync.serverError');
  const known = BY_MESSAGE.find(([pattern]) => pattern.test(err.message));
  return t(known?.[1] ?? BY_STATUS[err.status] ?? 'errors.generic');
}
