import { eq, sql } from 'drizzle-orm';
import type { DrizzleD1 } from '../db/client';
import { authAttempts } from '../db/schema';

export const MAX_AUTH_FAILURES = 5;
export const MAX_IP_AUTH_FAILURES = 20;
export const LOCKOUT_SECONDS = 900;
export const LOCKOUT_DURATION_MS = LOCKOUT_SECONDS * 1000;

export interface RateLimitStatus {
  allowed: boolean;
  retryAfter: number;
}

export interface AuthFailureResult {
  failures: number;
  locked: boolean;
  retryAfter: number;
}

export interface RateLimitTarget {
  key: string;
  maxFailures?: number;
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
  maxFailures: number = MAX_AUTH_FAILURES,
): Promise<AuthFailureResult> {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const windowCutoffIso = new Date(nowMs - LOCKOUT_DURATION_MS).toISOString();
  const lockoutIso = new Date(nowMs + LOCKOUT_DURATION_MS).toISOString();
  const initialLockedUntil = maxFailures <= 1 ? lockoutIso : null;

  const [updated] = await db
    .insert(authAttempts)
    .values({
      key,
      failures: 1,
      lockedUntil: initialLockedUntil,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: authAttempts.key,
      set: {
        failures: sql`CASE
          WHEN ${authAttempts.lockedUntil} IS NOT NULL AND ${authAttempts.lockedUntil} > excluded.updated_at THEN ${authAttempts.failures}
          WHEN ${authAttempts.lockedUntil} IS NOT NULL AND ${authAttempts.lockedUntil} <= excluded.updated_at THEN 1
          WHEN ${authAttempts.updatedAt} <= ${windowCutoffIso} THEN 1
          ELSE ${authAttempts.failures} + 1
        END`,
        lockedUntil: sql`CASE
          WHEN ${authAttempts.lockedUntil} IS NOT NULL AND ${authAttempts.lockedUntil} > excluded.updated_at THEN ${authAttempts.lockedUntil}
          WHEN ${authAttempts.lockedUntil} IS NOT NULL AND ${authAttempts.lockedUntil} <= excluded.updated_at THEN ${initialLockedUntil}
          WHEN ${authAttempts.updatedAt} <= ${windowCutoffIso} THEN ${initialLockedUntil}
          WHEN ${authAttempts.failures} + 1 >= ${maxFailures} THEN ${lockoutIso}
          ELSE NULL
        END`,
        updatedAt: sql`excluded.updated_at`,
      },
    })
    .returning();

  const lockedUntilMs = updated.lockedUntil ? Date.parse(updated.lockedUntil) : Number.NaN;
  const locked = Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs;

  return {
    failures: updated.failures,
    locked,
    retryAfter: locked ? Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000)) : 0,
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
  targets: ReadonlyArray<RateLimitTarget>,
  now: Date = new Date(),
): Promise<void> {
  for (const target of targets) {
    await recordAuthFailure(db, target.key, now, target.maxFailures ?? MAX_AUTH_FAILURES);
  }
}
