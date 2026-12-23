import type {
  CurrencyCode,
  EffectiveRateRow,
  Locale,
  Member,
  Role,
  SessionUser,
  SyncOperation,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
  ThemePreference,
  ViewScope,
} from '../../shared/types';

export class ApiError extends Error {
  status: number;
  retryAfter?: number;
  code?: string;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    retryAfter?: number,
    code?: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    if (retryAfter !== undefined) {
      this.retryAfter = retryAfter;
    }
    if (code !== undefined) {
      this.code = code;
    }
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export type ApiFetchOptions = Omit<RequestInit, 'body' | 'fetcher'> & {
  body?: unknown;
  fetcher?: typeof fetch;
  timeoutMs?: number;
};

/** A dead connection often stays open without an answer. After this the request counts as failed. */
const DEFAULT_TIMEOUT_MS = 45_000;
/** The first load brings the whole family book, so it may take longer. */
const PULL_TIMEOUT_MS = 90_000;

function parseRetryAfterHeader(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function isRawBody(body: unknown): body is BodyInit {
  return (
    typeof body === 'string' ||
    body instanceof FormData ||
    body instanceof Blob ||
    body instanceof ArrayBuffer ||
    ArrayBuffer.isView(body) ||
    body instanceof URLSearchParams
  );
}

async function parseResponseBody(res: Response): Promise<unknown> {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const {
    body,
    fetcher,
    headers: rawHeaders,
    credentials,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    ...rest
  } = options;
  const headers = new Headers(rawHeaders);

  let serializedBody: BodyInit | undefined;
  if (body !== undefined) {
    if (isRawBody(body)) {
      serializedBody = body;
    } else {
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      serializedBody = JSON.stringify(body);
    }
  }

  const doFetch = fetcher ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  let parsed: unknown;
  try {
    res = await doFetch(path, {
      signal: controller.signal,
      ...rest,
      headers,
      body: serializedBody,
      credentials: credentials ?? 'include',
    });
    parsed = await parseResponseBody(res);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const obj =
      parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : null;
    const message =
      (typeof obj?.error === 'string' && obj.error) ||
      (typeof obj?.message === 'string' && obj.message) ||
      (typeof parsed === 'string' && parsed.trim()) ||
      res.statusText ||
      `HTTP ${res.status}`;
    const retryAfter =
      typeof obj?.retryAfter === 'number'
        ? obj.retryAfter
        : parseRetryAfterHeader(res.headers.get('Retry-After'));
    const code = typeof obj?.code === 'string' ? obj.code : undefined;
    throw new ApiError(
      res.status,
      message,
      retryAfter,
      code,
      obj ?? undefined,
    );
  }

  return parsed as T;
}

export async function syncPushApi(
  operations: SyncOperation[],
  fetcher?: typeof fetch,
): Promise<SyncPushResponse> {
  const payload: SyncPushRequest = { operations };
  return apiFetch<SyncPushResponse>('/api/sync/push', {
    method: 'POST',
    body: payload,
    fetcher,
  });
}

export async function syncPullApi(
  since?: string | null,
  fetcher?: typeof fetch,
): Promise<SyncPullResponse> {
  const query =
    since && since.trim().length > 0
      ? `?since=${encodeURIComponent(since)}`
      : '';
  return apiFetch<SyncPullResponse>(`/api/sync/pull${query}`, {
    method: 'GET',
    fetcher,
    timeoutMs: PULL_TIMEOUT_MS,
  });
}

export interface RegisterOwnerInput {
  familyName: string;
  displayName: string;
  login: string;
  password: string;
  language?: Locale;
  turnstileToken?: string;
}

export interface LoginInput {
  login: string;
  password: string;
  turnstileToken?: string;
}

export interface LoginPinInput {
  familyCode: string;
  displayName: string;
  pin: string;
  turnstileToken?: string;
}

export interface JoinInviteInput {
  token: string;
  pin?: string;
  password?: string;
  login?: string;
}

export interface RecoverOwnerInput {
  login: string;
  recoveryCode: string;
  newPassword: string;
  turnstileToken?: string;
}

export interface InviteInfoResponse {
  valid: boolean;
  familyName: string;
  displayName: string;
  purpose: 'invite' | 'reset_pin';
  hasLogin?: boolean;
  login?: string | null;
}

export interface RestoreFamilyInput {
  login: string;
  password: string;
  turnstileToken?: string;
}

export function createAuthApi(fetcher?: typeof fetch) {
  return {
    registerOwner(input: RegisterOwnerInput) {
      return apiFetch<{ user: SessionUser; recoveryCodes: string[] }>(
        '/api/auth/register-owner',
        { method: 'POST', body: input, fetcher },
      );
    },
    login(input: LoginInput) {
      return apiFetch<{ user: SessionUser }>('/api/auth/login', {
        method: 'POST',
        body: input,
        fetcher,
      });
    },
    loginPin(input: LoginPinInput) {
      return apiFetch<{ user: SessionUser }>('/api/auth/login-pin', {
        method: 'POST',
        body: input,
        fetcher,
      });
    },
    getInvite(token: string) {
      return apiFetch<InviteInfoResponse>(
        `/api/auth/invite/${encodeURIComponent(token)}`,
        { method: 'GET', fetcher },
      );
    },
    join(input: JoinInviteInput) {
      return apiFetch<{ user: SessionUser }>('/api/auth/join', {
        method: 'POST',
        body: input,
        fetcher,
      });
    },
    recoverOwner(input: RecoverOwnerInput) {
      return apiFetch<{ user: SessionUser }>('/api/auth/recover-owner', {
        method: 'POST',
        body: input,
        fetcher,
      });
    },
    restoreFamily(input: RestoreFamilyInput) {
      return apiFetch<{ user: SessionUser }>('/api/auth/restore-family', {
        method: 'POST',
        body: input,
        fetcher,
      });
    },
    me() {
      return apiFetch<{ user: SessionUser }>('/api/auth/me', {
        method: 'GET',
        fetcher,
      });
    },
    logout() {
      return apiFetch<{ ok: boolean }>('/api/auth/logout', {
        method: 'POST',
        fetcher,
      });
    },
  };
}

export const authApi = createAuthApi();

export interface CreateMemberInput {
  displayName: string;
  role?: 'member' | 'admin';
  viewScope?: ViewScope;
  language?: Locale;
  login?: string;
}

export interface UpdateMemberInput {
  displayName?: string;
  role?: Role;
  viewScope?: ViewScope;
  language?: Locale;
  theme?: ThemePreference;
  login?: string;
}

export interface UpdatePreferencesInput {
  language?: Locale;
  theme?: ThemePreference;
}

export function createFamilyApi(fetcher?: typeof fetch) {
  return {
    getMembers() {
      return apiFetch<{ members: Member[] }>('/api/family/members', {
        method: 'GET',
        fetcher,
      });
    },
    createMember(input: CreateMemberInput) {
      return apiFetch<{
        member: Member;
        inviteToken: string;
        invitePath: string;
      }>('/api/family/members', { method: 'POST', body: input, fetcher });
    },
    updateMember(id: string, input: UpdateMemberInput) {
      return apiFetch<{ member: Member }>(
        `/api/family/members/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: input, fetcher },
      );
    },
    deleteMember(id: string) {
      return apiFetch<{ ok: boolean }>(
        `/api/family/members/${encodeURIComponent(id)}`,
        { method: 'DELETE', fetcher },
      );
    },
    resetMemberPin(id: string) {
      return apiFetch<{ resetToken: string; invitePath: string }>(
        `/api/family/members/${encodeURIComponent(id)}/reset-pin`,
        { method: 'POST', fetcher },
      );
    },
    updatePreferences(input: UpdatePreferencesInput) {
      return apiFetch<{
        user: SessionUser;
        language: Locale;
        theme: ThemePreference;
      }>('/api/family/me/preferences', {
        method: 'PATCH',
        body: input,
        fetcher,
      });
    },
    deleteFamily(input: { password: string; confirmFamilyName: string }) {
      return apiFetch<{ ok: boolean; purgeAfter: string | null }>('/api/family/delete', {
        method: 'POST',
        body: input,
        fetcher,
      });
    },
    transferOwnership(input: { targetMemberId: string; password: string }) {
      return apiFetch<{ user: SessionUser; newOwner: Member; recoveryCodes: string[] }>(
        '/api/family/transfer-ownership',
        { method: 'POST', body: input, fetcher },
      );
    },
    regenerateRecoveryCodes() {
      return apiFetch<{ recoveryCodes: string[] }>(
        '/api/family/recovery-codes/regenerate',
        { method: 'POST', fetcher },
      );
    },
    getRates() {
      return apiFetch<{ rates: EffectiveRateRow[] }>('/api/family/rates', {
        method: 'GET',
        fetcher,
      });
    },
    setRateOverride(
      currency: Exclude<CurrencyCode, 'UZS'>,
      rateToUzs: number,
    ) {
      return apiFetch<{ rates: EffectiveRateRow[] }>(
        `/api/family/rates/${encodeURIComponent(currency)}`,
        { method: 'PUT', body: { rateToUzs }, fetcher },
      );
    },
    deleteRateOverride(currency: Exclude<CurrencyCode, 'UZS'>) {
      return apiFetch<{ rates: EffectiveRateRow[] }>(
        `/api/family/rates/${encodeURIComponent(currency)}`,
        { method: 'DELETE', fetcher },
      );
    },
  };
}

export const familyApi = createFamilyApi();