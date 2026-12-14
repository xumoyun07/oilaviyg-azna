import type { WorkerEnv } from '../env';
import { logWarn } from './logger';

export const TURNSTILE_SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const TEST_BYPASS_SECRET = 'test-bypass';
const TEST_BYPASS_TOKEN = 'bypass-ok';

export async function verifyTurnstile(
  token: string | undefined,
  env: WorkerEnv,
  remoteIp?: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (typeof token !== 'string') {
    return false;
  }
  const trimmedToken = token.trim();
  if (trimmedToken.length === 0 || trimmedToken.length > 2048) {
    return false;
  }

  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  const useBypassMode =
    env.TURNSTILE_BYPASS_IN_TEST === 'true' ||
    !secret ||
    secret === TEST_BYPASS_SECRET;

  if (useBypassMode) {
    return trimmedToken === TEST_BYPASS_TOKEN;
  }

  const body = new URLSearchParams({
    secret,
    response: trimmedToken,
  });
  if (remoteIp) {
    body.set('remoteip', remoteIp);
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 10_000) : null;

  try {
    const response = await fetcher(TURNSTILE_SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: controller?.signal,
    });

    if (!response.ok) {
      logWarn('turnstile_siteverify_http_error', { status: response.status });
      return false;
    }

    const result = (await response.json()) as { success?: unknown } | null;
    return result?.success === true;
  } catch (error) {
    logWarn('turnstile_siteverify_failed', { error });
    return false;
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}
