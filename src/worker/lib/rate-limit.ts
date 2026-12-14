import { eq } from 'drizzle-orm';
import type { DrizzleD1 } from '../db/client';
import { authAttempts } from '../db/schema';

export const MAX_AUTH_FAILURES = 5;
export const LOCKOUT_SECONDS = 900;

export interface RateLimitStatus {
  allowed: boolean;
  retryAfter: number;
}

export interface AuthFailureResult {
  failures: number;
  locked: boolean;
  retryAfter: number;
}

export async function checkRateLimit(
  db: DrizzleD1,
  key: string,
  now: Date = new Date(),
): Promise<RateLimitStatus> {
  const [row] = await db
    .select()
    .from(authAttempts)
    .where(eq(authAttempts.key, key));

  if (!row || !row.lockedUntil) {
    return { allowed: true, retryAfter: 0 };
  }

  const lockedUntilMs = Date.parse(row.lockedUntil);
  const nowMs = now.getTime();
  if (Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs) {
    const retryAfter = Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000));
    return { allowed: false, retryAfter };
  }

  // Lockout expired — reset so subsequent attempts start with a clean slate
  await db.delete(authAttempts).where(eq(authAttempts.key, key));
  return { allowed: true, retryAfter: 0 };
}

export async function recordAuthFailure(
  db: DrizzleD1,
  key: string,
  now: Date = new Date(),
): Promise<AuthFailureResult> {
  const [row] = await db
    .select()
    .from(authAttempts)
    .where(eq(authAttempts.key, key));

  const nowMs = now.getTime();
  let priorFailures = 0;

  if (row) {
    if (row.lockedUntil) {
      const lockedUntilMs = Date.parse(row.lockedUntil);
      if (Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs) {
        return {
          failures: row.failures,
          locked: true,
          retryAfter: Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000)),
        };
      }
      // Expired lockout resets failure count
      priorFailures = 0;
    } else {
      priorFailures = row.failures;
    }
  }

  const nextFailures = priorFailures + 1;
  const locked = nextFailures >= MAX_AUTH_FAILURES;
  const lockedUntil = locked
    ? new Date(nowMs + LOCKOUT_SECONDS * 1000).toISOString()
    : null;
  const nowIso = now.toISOString();

  await db
    .insert(authAttempts)
    .values({
      key,
      failures: nextFailures,
      lockedUntil,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: authAttempts.key,
      set: {
        failures: nextFailures,
        lockedUntil,
        updatedAt: nowIso,
      },
    });

  return {
    failures: nextFailures,
    locked,
    retryAfter: locked ? LOCKOUT_SECONDS : 0,
  };
}

export async function clearAuthFailures(db: DrizzleD1, key: string): Promise<void> {
  await db.delete(authAttempts).where(eq(authAttempts.key, key));
}

export async function checkRateLimits(
  db: DrizzleD1,
  keys: readonly string[],
  now: Date = new Date(),
): Promise<RateLimitStatus> {
  let maxRetryAfter = 0;
  for (const key of keys) {
    const status = await checkRateLimit(db, key, now);
    if (!status.allowed && status.retryAfter > maxRetryAfter) {
      maxRetryAfter = status.retryAfter;
    }
  }
  return maxRetryAfter > 0
    ? { allowed: false, retryAfter: maxRetryAfter }
    : { allowed: true, retryAfter: 0 };
}

export async function recordAuthFailures(
  db: DrizzleD1,
  keys: readonly string[],
  now: Date = new Date(),
): Promise<void> {
  for (const key of keys) {
    await recordAuthFailure(db, key, now);
  }
}

export async function clearAuthFailuresMany(
  db: DrizzleD1,
  keys: readonly string[],
): Promise<void> {
  for (const key of keys) {
    await clearAuthFailures(db, key);
  }
}
