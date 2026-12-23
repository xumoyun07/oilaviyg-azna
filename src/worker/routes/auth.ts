import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { and, eq, isNull } from 'drizzle-orm';
import type { Locale, SessionUser } from '../../shared/types';
import { buildSeedCategories } from '../../shared/default-categories';
import {
  categories,
  families,
  inviteTokens,
  members,
  recoveryCodes,
  sessions,
} from '../db/schema';
import {
  generateFamilyCode,
  generateRecoveryCodes,
  hashRecoveryCode,
  hashSecret,
  sha256Hex,
  verifyRecoveryCode,
  verifySecret,
} from '../lib/crypto';
import { logError, logInfo } from '../lib/logger';
import { getFamilyRecoverableUntil } from '../lib/family-deletion';
import {
  MAX_AUTH_FAILURES,
  MAX_IP_AUTH_FAILURES,
  type RateLimitTarget,
  checkRateLimits,
  clearAuthFailures,
  recordAuthFailures,
} from '../lib/rate-limit';
import { verifyTurnstile } from '../lib/turnstile';
import {
  extractClientIp,
  isValidLocale,
  isValidPassword,
  isValidPin,
  normalizeLogin,
  normalizeNonEmptyName,
  parseJsonObject,
} from '../lib/validation';
import {
  type AppEnv,
  SESSION_COOKIE_NAME,
  authMiddleware,
  buildNewSessionRecord,
  clearSessionCookie,
  getRequestNow,
  setSessionCookie,
  toSessionUser,
} from '../middleware/auth';

export interface RouteDeps {
  turnstileFetcher?: typeof fetch;
}

function isUniqueConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('UNIQUE constraint failed');
}

function buildRateLimitTargets(
  flow: 'login' | 'pin' | 'recover' | 'restore',
  accountKey: string,
  remoteIp?: string,
): RateLimitTarget[] {
  const targets: RateLimitTarget[] = [
    { key: accountKey, maxFailures: MAX_AUTH_FAILURES },
  ];
  if (remoteIp) {
    targets.push({ key: `ip:${flow}:${remoteIp}`, maxFailures: MAX_IP_AUTH_FAILURES });
  }
  return targets;
}

function getTurnstileTokenFromBody(body: Record<string, unknown>): string | undefined {
  const raw = body.turnstileToken ?? body['cf-turnstile-response'];
  return typeof raw === 'string' ? raw : undefined;
}

export function createAuthRoutes(deps: RouteDeps = {}) {
  const router = new Hono<AppEnv>();

  router.post('/register-owner', async (c) => {
    const body = await parseJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const remoteIp = extractClientIp(c.req.raw);
    const turnstileOk = await verifyTurnstile(
      getTurnstileTokenFromBody(body),
      c.env,
      remoteIp,
      deps.turnstileFetcher,
    );
    if (!turnstileOk) {
      return c.json({ error: 'Turnstile verification failed' }, 403);
    }

    const familyName = normalizeNonEmptyName(body.familyName);
    const displayName = normalizeNonEmptyName(body.displayName);
    const login = normalizeLogin(body.login);
    const password = body.password;
    const rawLocale = body.language ?? body.locale;
    const language: Locale = rawLocale === undefined ? 'uz' : isValidLocale(rawLocale) ? rawLocale : (undefined as unknown as Locale);

    if (!familyName || !displayName || !login) {
      return c.json({ error: 'Valid familyName, displayName, and login are required' }, 400);
    }
    if (!isValidPassword(password)) {
      return c.json({ error: 'Password must be between 8 and 256 characters' }, 400);
    }
    if (!language) {
      return c.json({ error: 'Unsupported language' }, 400);
    }

    const db = c.get('db');
    const existingMember = await db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.login, login));
    if (existingMember.length > 0) {
      return c.json({ error: 'Login is already taken' }, 409);
    }

    let familyCode = '';
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = generateFamilyCode();
      const collision = await db
        .select({ id: families.id })
        .from(families)
        .where(eq(families.familyCode, candidate));
      if (collision.length === 0) {
        familyCode = candidate;
        break;
      }
    }
    if (!familyCode) {
      return c.json({ error: 'Could not allocate family code' }, 500);
    }

    const now = getRequestNow(c);
    const nowIso = now.toISOString();
    const familyId = crypto.randomUUID();
    const memberId = crypto.randomUUID();
    const plainRecoveryCodes = generateRecoveryCodes(6);

    const [passwordHash, codeHashes, sessionRecord] = await Promise.all([
      hashSecret(password),
      Promise.all(plainRecoveryCodes.map((code) => hashRecoveryCode(code))),
      buildNewSessionRecord(familyId, memberId, now),
    ]);

    const seededCategories = buildSeedCategories(familyId, nowIso, language).map(
      (cat) => ({
        ...cat,
        serverUpdatedAt: cat.serverUpdatedAt ?? nowIso,
      }),
    );
    const recoveryRows = codeHashes.map((codeHash) => ({
      id: crypto.randomUUID(),
      familyId,
      memberId,
      codeHash,
      usedAt: null,
      createdAt: nowIso,
    }));

    try {
      await db.batch([
        db.insert(families).values({
          id: familyId,
          name: familyName,
          familyCode,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        }),
        db.insert(members).values({
          id: memberId,
          familyId,
          displayName,
          login,
          passwordHash,
          pinHash: null,
          role: 'owner',
          viewScope: 'family',
          language,
          theme: 'system',
          isActive: true,
          createdAt: nowIso,
          updatedAt: nowIso,
          serverUpdatedAt: nowIso,
          deletedAt: null,
        }),
        // D1 allows at most 100 bound parameters per statement, so seed one row per statement.
        ...seededCategories.map((category) => db.insert(categories).values(category)),
        db.insert(recoveryCodes).values(recoveryRows),
        db.insert(sessions).values(sessionRecord.row),
      ]);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return c.json({ error: 'Login is already taken' }, 409);
      }
      logError('auth_register_owner_failed', { error });
      throw error;
    }

    setSessionCookie(c, sessionRecord.rawToken);
    logInfo('auth_owner_registered', { familyId, memberId });

    const user: SessionUser = {
      memberId,
      familyId,
      familyCode,
      familyName,
      role: 'owner',
      viewScope: 'family',
      displayName,
      locale: language,
      theme: 'system',
    };

    return c.json({ user, recoveryCodes: plainRecoveryCodes }, 201);
  });

  router.post('/login', async (c) => {
    const body = await parseJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const remoteIp = extractClientIp(c.req.raw);
    const turnstileOk = await verifyTurnstile(
      getTurnstileTokenFromBody(body),
      c.env,
      remoteIp,
      deps.turnstileFetcher,
    );
    if (!turnstileOk) {
      return c.json({ error: 'Turnstile verification failed' }, 403);
    }

    const login = normalizeLogin(body.login);
    const password = body.password;
    if (!login || typeof password !== 'string' || password.length === 0 || password.length > 256) {
      return c.json({ error: 'Login and password are required' }, 400);
    }

    const db = c.get('db');
    const now = getRequestNow(c);
    const accountKey = `login:${login}`;
    const rateTargets = buildRateLimitTargets('login', accountKey, remoteIp);
    const rateStatus = await checkRateLimits(
      db,
      rateTargets.map((t) => t.key),
      now,
    );
    if (!rateStatus.allowed) {
      c.header('Retry-After', String(rateStatus.retryAfter));
      return c.json(
        {
          error: 'Too many failed login attempts. Try again later.',
          retryAfter: rateStatus.retryAfter,
        },
        429,
      );
    }

    const rows = await db
      .select({
        member: members,
        family: families,
      })
      .from(members)
      .innerJoin(families, eq(members.familyId, families.id))
      .where(
        and(
          eq(members.login, login),
          isNull(members.deletedAt),
          eq(members.isActive, true),
        ),
      );

    const record = rows[0];
    const passwordOk =
      Boolean(record?.member.passwordHash) &&
      (await verifySecret(password, record!.member.passwordHash!));

    if (!record || !passwordOk) {
      await recordAuthFailures(db, rateTargets, now);
      return c.json({ error: 'Invalid login or password' }, 401);
    }

    if (record.family.deletedAt !== null) {
      await clearAuthFailures(db, accountKey);
      return c.json(
        {
          error: 'Family is scheduled for deletion',
          code: 'family_pending_deletion',
          recoverableUntil: getFamilyRecoverableUntil(record.family.deletedAt),
          canRestore: record.member.role === 'owner',
        },
        403,
      );
    }

    await clearAuthFailures(db, accountKey);

    const sessionRecord = await buildNewSessionRecord(
      record.family.id,
      record.member.id,
      now,
    );
    await db.insert(sessions).values(sessionRecord.row);

    setSessionCookie(c, sessionRecord.rawToken);
    logInfo('auth_login_success', {
      familyId: record.family.id,
      memberId: record.member.id,
    });

    const user: SessionUser = {
      memberId: record.member.id,
      familyId: record.family.id,
      familyCode: record.family.familyCode,
      familyName: record.family.name,
      role: record.member.role,
      viewScope: record.member.viewScope,
      displayName: record.member.displayName,
      locale: record.member.language,
      theme: record.member.theme,
    };

    return c.json({ user }, 200);
  });

  router.post('/login-pin', async (c) => {
    const body = await parseJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const remoteIp = extractClientIp(c.req.raw);
    const turnstileOk = await verifyTurnstile(
      getTurnstileTokenFromBody(body),
      c.env,
      remoteIp,
      deps.turnstileFetcher,
    );
    if (!turnstileOk) {
      return c.json({ error: 'Turnstile verification failed' }, 403);
    }

    const rawFamilyCode =
      typeof body.familyCode === 'string' ? body.familyCode.trim().toUpperCase() : '';
    const rawDisplayName = normalizeNonEmptyName(body.displayName);
    const pin = body.pin;

    if (
      rawFamilyCode.length === 0 ||
      !rawDisplayName ||
      typeof pin !== 'string' ||
      pin.length === 0 ||
      pin.length > 64
    ) {
      return c.json({ error: 'familyCode, displayName, and pin are required' }, 400);
    }

    const normalizedName = rawDisplayName.toLowerCase();
    const db = c.get('db');
    const now = getRequestNow(c);
    const accountKey = `pin:${rawFamilyCode}:${normalizedName}`;
    const rateTargets = buildRateLimitTargets('pin', accountKey, remoteIp);

    const rateStatus = await checkRateLimits(
      db,
      rateTargets.map((t) => t.key),
      now,
    );
    if (!rateStatus.allowed) {
      c.header('Retry-After', String(rateStatus.retryAfter));
      return c.json(
        {
          error: 'Too many failed PIN attempts. Try again later.',
          retryAfter: rateStatus.retryAfter,
        },
        429,
      );
    }

    const [family] = await db
      .select()
      .from(families)
      .where(eq(families.familyCode, rawFamilyCode));

    let matchedMember: typeof members.$inferSelect | null = null;
    if (family) {
      const familyMembers = await db
        .select()
        .from(members)
        .where(
          and(
            eq(members.familyId, family.id),
            isNull(members.deletedAt),
            eq(members.isActive, true),
          ),
        );

      for (const candidate of familyMembers) {
        if (candidate.displayName.trim().toLowerCase() !== normalizedName) {
          continue;
        }
        if (candidate.pinHash && (await verifySecret(pin, candidate.pinHash))) {
          matchedMember = candidate;
          break;
        }
      }
    }

    if (!family || !matchedMember) {
      await recordAuthFailures(db, rateTargets, now);
      return c.json({ error: 'Invalid family code, name, or PIN' }, 401);
    }

    if (family.deletedAt !== null) {
      await clearAuthFailures(db, accountKey);
      return c.json(
        {
          error: 'Family is scheduled for deletion',
          code: 'family_pending_deletion',
          recoverableUntil: getFamilyRecoverableUntil(family.deletedAt),
          canRestore: matchedMember.role === 'owner',
        },
        403,
      );
    }

    await clearAuthFailures(db, accountKey);

    const sessionRecord = await buildNewSessionRecord(
      family.id,
      matchedMember.id,
      now,
    );
    await db.insert(sessions).values(sessionRecord.row);

    setSessionCookie(c, sessionRecord.rawToken);
    logInfo('auth_pin_login_success', {
      familyId: family.id,
      memberId: matchedMember.id,
    });

    const user: SessionUser = {
      memberId: matchedMember.id,
      familyId: family.id,
      familyCode: family.familyCode,
      familyName: family.name,
      role: matchedMember.role,
      viewScope: matchedMember.viewScope,
      displayName: matchedMember.displayName,
      locale: matchedMember.language,
      theme: matchedMember.theme,
    };

    return c.json({ user }, 200);
  });

  router.get('/invite/:token', async (c) => {
    const rawToken = c.req.param('token');
    if (!rawToken || rawToken.trim().length === 0) {
      return c.json({ valid: false, error: 'Invite not found' }, 404);
    }

    const db = c.get('db');
    const tokenHash = await sha256Hex(rawToken);
    const rows = await db
      .select({
        invite: inviteTokens,
        family: families,
        member: members,
      })
      .from(inviteTokens)
      .innerJoin(families, eq(inviteTokens.familyId, families.id))
      .innerJoin(members, eq(inviteTokens.memberId, members.id))
      .where(eq(inviteTokens.tokenHash, tokenHash));

    const record = rows[0];
    if (!record) {
      return c.json({ valid: false, error: 'Invite not found' }, 404);
    }

    const nowMs = getRequestNow(c).getTime();
    const expiresAtMs = Date.parse(record.invite.expiresAt);
    if (
      record.invite.usedAt !== null ||
      !Number.isFinite(expiresAtMs) ||
      expiresAtMs <= nowMs ||
      record.family.deletedAt !== null ||
      record.member.deletedAt !== null ||
      !record.member.isActive
    ) {
      return c.json({ valid: false, error: 'Invite is expired or already used' }, 410);
    }

    return c.json(
      {
        valid: true,
        familyName: record.family.name,
        displayName: record.member.displayName,
        purpose: record.invite.purpose,
        hasLogin: Boolean(record.member.login),
        ...(record.member.login ? { login: record.member.login } : {}),
      },
      200,
    );
  });

  router.post('/join', async (c) => {
    const body = await parseJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
    if (!rawToken) {
      return c.json({ error: 'Invite token is required' }, 400);
    }

    const hasPinField =
      body.pin !== undefined && body.pin !== null && body.pin !== '';
    const hasPasswordField =
      body.password !== undefined && body.password !== null && body.password !== '';

    let submittedLogin: string | undefined;
    if (body.login !== undefined && body.login !== null && body.login !== '') {
      const normalized = normalizeLogin(body.login);
      if (!normalized) {
        return c.json(
          { error: 'Login must be 2-120 characters without spaces' },
          400,
        );
      }
      submittedLogin = normalized;
    }

    if (!hasPinField && !hasPasswordField) {
      return c.json({ error: 'A 4-6 digit PIN or password is required' }, 400);
    }
    if (hasPinField && !isValidPin(body.pin)) {
      return c.json({ error: 'PIN must be 4 to 6 digits' }, 400);
    }
    if (hasPasswordField && !isValidPassword(body.password)) {
      return c.json({ error: 'Password must be between 8 and 256 characters' }, 400);
    }

    const db = c.get('db');
    const tokenHash = await sha256Hex(rawToken);
    const rows = await db
      .select({
        invite: inviteTokens,
        family: families,
        member: members,
      })
      .from(inviteTokens)
      .innerJoin(families, eq(inviteTokens.familyId, families.id))
      .innerJoin(members, eq(inviteTokens.memberId, members.id))
      .where(eq(inviteTokens.tokenHash, tokenHash));

    const record = rows[0];
    if (!record) {
      return c.json({ error: 'Invite token not found' }, 404);
    }

    const now = getRequestNow(c);
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const expiresAtMs = Date.parse(record.invite.expiresAt);

    if (
      record.invite.usedAt !== null ||
      !Number.isFinite(expiresAtMs) ||
      expiresAtMs <= nowMs ||
      record.family.deletedAt !== null ||
      record.member.deletedAt !== null ||
      !record.member.isActive ||
      record.member.familyId !== record.invite.familyId
    ) {
      return c.json({ error: 'Invite token is expired or already used' }, 410);
    }

    const effectiveLogin =
      submittedLogin !== undefined ? submittedLogin : record.member.login;
    if (hasPasswordField && !effectiveLogin) {
      return c.json({ error: 'Login is required for password sign-in' }, 400);
    }
    if (!effectiveLogin && !hasPinField) {
      return c.json(
        { error: 'PIN is required for members without a login' },
        400,
      );
    }
    if (submittedLogin !== undefined && submittedLogin !== record.member.login) {
      const collision = await db
        .select({ id: members.id })
        .from(members)
        .where(eq(members.login, submittedLogin));
      if (collision.some((row) => row.id !== record.member.id)) {
        return c.json({ error: 'Login is already taken' }, 409);
      }
    }

    const [pinHash, passwordHash, sessionRecord] = await Promise.all([
      hasPinField ? hashSecret(body.pin as string) : Promise.resolve(null),
      hasPasswordField ? hashSecret(body.password as string) : Promise.resolve(null),
      buildNewSessionRecord(record.family.id, record.member.id, now),
    ]);

    // Atomically mark invite single-use before updating credentials
    const claimResult = await db
      .update(inviteTokens)
      .set({ usedAt: nowIso })
      .where(
        and(eq(inviteTokens.id, record.invite.id), isNull(inviteTokens.usedAt)),
      )
      .run();

    if ((claimResult.meta?.changes ?? 0) === 0) {
      return c.json({ error: 'Invite token already used' }, 410);
    }

    const memberUpdates: Partial<typeof members.$inferInsert> = {
      updatedAt: nowIso,
      serverUpdatedAt: nowIso,
    };
    if (submittedLogin !== undefined) {
      memberUpdates.login = submittedLogin;
    }
    const isPasswordOnlyPinReset =
      record.invite.purpose === 'reset_pin' &&
      passwordHash !== null &&
      pinHash === null;
    if (pinHash !== null) {
      memberUpdates.pinHash = pinHash;
    } else if (isPasswordOnlyPinReset) {
      memberUpdates.pinHash = null;
    }
    if (passwordHash !== null) {
      memberUpdates.passwordHash = passwordHash;
    }

    try {
      await db.batch([
        db
          .update(members)
          .set(memberUpdates)
          .where(
            and(
              eq(members.id, record.member.id),
              eq(members.familyId, record.family.id),
            ),
          ),
        db
          .update(sessions)
          .set({ revokedAt: nowIso })
          .where(
            and(
              eq(sessions.familyId, record.family.id),
              eq(sessions.memberId, record.member.id),
              isNull(sessions.revokedAt),
            ),
          ),
        db.insert(sessions).values(sessionRecord.row),
      ]);
    } catch (error) {
      try {
        await db
          .update(inviteTokens)
          .set({ usedAt: null })
          .where(eq(inviteTokens.id, record.invite.id));
      } catch (rollbackError) {
        logError('auth_join_invite_rollback_failed', {
          inviteId: record.invite.id,
          error: rollbackError,
        });
      }
      logError('auth_join_batch_failed', {
        familyId: record.family.id,
        memberId: record.member.id,
        error,
      });
      throw error;
    }

    if (pinHash !== null || isPasswordOnlyPinReset) {
      const pinKey = `pin:${record.family.familyCode}:${record.member.displayName
        .trim()
        .toLowerCase()}`;
      await clearAuthFailures(db, pinKey);
    }

    setSessionCookie(c, sessionRecord.rawToken);
    logInfo('auth_member_joined', {
      familyId: record.family.id,
      memberId: record.member.id,
      purpose: record.invite.purpose,
    });

    const user: SessionUser = {
      memberId: record.member.id,
      familyId: record.family.id,
      familyCode: record.family.familyCode,
      familyName: record.family.name,
      role: record.member.role,
      viewScope: record.member.viewScope,
      displayName: record.member.displayName,
      locale: record.member.language,
      theme: record.member.theme,
    };

    return c.json({ user }, 200);
  });

  router.post('/recover-owner', async (c) => {
    const body = await parseJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const remoteIp = extractClientIp(c.req.raw);
    const turnstileOk = await verifyTurnstile(
      getTurnstileTokenFromBody(body),
      c.env,
      remoteIp,
      deps.turnstileFetcher,
    );
    if (!turnstileOk) {
      return c.json({ error: 'Turnstile verification failed' }, 403);
    }

    const login = normalizeLogin(body.login);
    const rawCode = typeof body.recoveryCode === 'string' ? body.recoveryCode : '';
    const newPassword = body.newPassword;

    if (!login || rawCode.trim().length === 0) {
      return c.json({ error: 'Login and recoveryCode are required' }, 400);
    }
    if (!isValidPassword(newPassword)) {
      return c.json({ error: 'newPassword must be between 8 and 256 characters' }, 400);
    }

    const db = c.get('db');
    const now = getRequestNow(c);
    const nowIso = now.toISOString();
    const accountKey = `recover:${login}`;
    const rateTargets = buildRateLimitTargets('recover', accountKey, remoteIp);

    const rateStatus = await checkRateLimits(
      db,
      rateTargets.map((t) => t.key),
      now,
    );
    if (!rateStatus.allowed) {
      c.header('Retry-After', String(rateStatus.retryAfter));
      return c.json(
        {
          error: 'Too many failed recovery attempts. Try again later.',
          retryAfter: rateStatus.retryAfter,
        },
        429,
      );
    }

    const rows = await db
      .select({
        member: members,
        family: families,
      })
      .from(members)
      .innerJoin(families, eq(members.familyId, families.id))
      .where(
        and(
          eq(members.login, login),
          eq(members.role, 'owner'),
          isNull(members.deletedAt),
          eq(members.isActive, true),
        ),
      );

    const record = rows[0];
    let matchedCodeRow: typeof recoveryCodes.$inferSelect | null = null;

    if (record) {
      const unusedCodes = await db
        .select()
        .from(recoveryCodes)
        .where(
          and(
            eq(recoveryCodes.familyId, record.family.id),
            eq(recoveryCodes.memberId, record.member.id),
            isNull(recoveryCodes.usedAt),
          ),
        );

      for (const row of unusedCodes) {
        if (await verifyRecoveryCode(rawCode, row.codeHash)) {
          matchedCodeRow = row;
          break;
        }
      }
    }

    if (!record || !matchedCodeRow) {
      await recordAuthFailures(db, rateTargets, now);
      return c.json({ error: 'Invalid login or recovery code' }, 401);
    }

    const claimResult = await db
      .update(recoveryCodes)
      .set({ usedAt: nowIso })
      .where(
        and(eq(recoveryCodes.id, matchedCodeRow.id), isNull(recoveryCodes.usedAt)),
      )
      .run();

    if ((claimResult.meta?.changes ?? 0) === 0) {
      return c.json({ error: 'Invalid login or recovery code' }, 401);
    }

    const familyPendingDeletion = record.family.deletedAt !== null;
    let sessionRecord: Awaited<ReturnType<typeof buildNewSessionRecord>> | null = null;
    try {
      const [newPasswordHash, newSession] = await Promise.all([
        hashSecret(newPassword),
        buildNewSessionRecord(record.family.id, record.member.id, now),
      ]);
      if (!familyPendingDeletion) {
        sessionRecord = newSession;
      }

      const memberUpdate = db
        .update(members)
        .set({
          passwordHash: newPasswordHash,
          updatedAt: nowIso,
          serverUpdatedAt: nowIso,
        })
        .where(
          and(
            eq(members.id, record.member.id),
            eq(members.familyId, record.family.id),
          ),
        );
      const revokeSessions = db
        .update(sessions)
        .set({ revokedAt: nowIso })
        .where(
          and(
            eq(sessions.familyId, record.family.id),
            eq(sessions.memberId, record.member.id),
            isNull(sessions.revokedAt),
          ),
        );

      if (familyPendingDeletion || sessionRecord === null) {
        await db.batch([memberUpdate, revokeSessions]);
      } else {
        await db.batch([
          memberUpdate,
          revokeSessions,
          db.insert(sessions).values(sessionRecord.row),
        ]);
      }
    } catch (error) {
      try {
        await db
          .update(recoveryCodes)
          .set({ usedAt: null })
          .where(eq(recoveryCodes.id, matchedCodeRow.id));
      } catch (rollbackError) {
        logError('auth_recover_code_rollback_failed', {
          recoveryCodeId: matchedCodeRow.id,
          error: rollbackError,
        });
      }
      logError('auth_recover_batch_failed', {
        familyId: record.family.id,
        memberId: record.member.id,
        error,
      });
      throw error;
    }

    await clearAuthFailures(db, accountKey);

    if (familyPendingDeletion || sessionRecord === null) {
      return c.json(
        {
          error: 'Family is scheduled for deletion',
          code: 'family_pending_deletion',
          recoverableUntil: getFamilyRecoverableUntil(record.family.deletedAt),
          canRestore: true,
        },
        403,
      );
    }

    setSessionCookie(c, sessionRecord.rawToken);
    logInfo('auth_owner_recovered', {
      familyId: record.family.id,
      memberId: record.member.id,
    });

    const user: SessionUser = {
      memberId: record.member.id,
      familyId: record.family.id,
      familyCode: record.family.familyCode,
      familyName: record.family.name,
      role: record.member.role,
      viewScope: record.member.viewScope,
      displayName: record.member.displayName,
      locale: record.member.language,
      theme: record.member.theme,
    };

    return c.json({ user }, 200);
  });


  router.post('/restore-family', async (c) => {
    const body = await parseJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const remoteIp = extractClientIp(c.req.raw);
    const turnstileOk = await verifyTurnstile(
      getTurnstileTokenFromBody(body),
      c.env,
      remoteIp,
      deps.turnstileFetcher,
    );
    if (!turnstileOk) {
      return c.json({ error: 'Turnstile verification failed' }, 403);
    }

    const login = normalizeLogin(body.login);
    const password = body.password;
    if (
      !login ||
      typeof password !== 'string' ||
      password.length === 0 ||
      password.length > 256
    ) {
      return c.json({ error: 'Login and password are required' }, 400);
    }

    const db = c.get('db');
    const now = getRequestNow(c);
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const accountKey = `restore:${login}`;
    const rateTargets = buildRateLimitTargets('restore', accountKey, remoteIp);
    const rateStatus = await checkRateLimits(
      db,
      rateTargets.map((t) => t.key),
      now,
    );
    if (!rateStatus.allowed) {
      c.header('Retry-After', String(rateStatus.retryAfter));
      return c.json(
        {
          error: 'Too many failed restore attempts. Try again later.',
          retryAfter: rateStatus.retryAfter,
        },
        429,
      );
    }

    const rows = await db
      .select({
        member: members,
        family: families,
      })
      .from(members)
      .innerJoin(families, eq(members.familyId, families.id))
      .where(
        and(
          eq(members.login, login),
          eq(members.role, 'owner'),
          isNull(members.deletedAt),
          eq(members.isActive, true),
        ),
      );
    const record = rows[0];
    const passwordOk =
      Boolean(record?.member.passwordHash) &&
      (await verifySecret(password, record!.member.passwordHash!));
    if (!record || !passwordOk) {
      await recordAuthFailures(db, rateTargets, now);
      return c.json({ error: 'Invalid login or password' }, 401);
    }

    if (record.family.deletedAt === null) {
      return c.json({ error: 'Family is not scheduled for deletion' }, 409);
    }
    const recoverableUntil = getFamilyRecoverableUntil(record.family.deletedAt);
    if (!recoverableUntil || Date.parse(recoverableUntil) <= nowMs) {
      return c.json(
        {
          error: 'Family deletion is final',
          code: 'family_purged',
          recoverableUntil,
        },
        410,
      );
    }

    const sessionRecord = await buildNewSessionRecord(
      record.family.id,
      record.member.id,
      now,
    );
    await db.batch([
      db
        .update(families)
        .set({ deletedAt: null, updatedAt: nowIso })
        .where(eq(families.id, record.family.id)),
      db.insert(sessions).values(sessionRecord.row),
    ]);
    await clearAuthFailures(db, accountKey);
    setSessionCookie(c, sessionRecord.rawToken);
    logInfo('auth_family_restored', {
      familyId: record.family.id,
      memberId: record.member.id,
    });

    const user: SessionUser = {
      memberId: record.member.id,
      familyId: record.family.id,
      familyCode: record.family.familyCode,
      familyName: record.family.name,
      role: record.member.role,
      viewScope: record.member.viewScope,
      displayName: record.member.displayName,
      locale: record.member.language,
      theme: record.member.theme,
    };
    return c.json({ user }, 200);
  });

  router.get('/me', authMiddleware, (c) => {
    const session = c.get('session');
    return c.json({ user: toSessionUser(session) }, 200);
  });

  router.post('/logout', async (c) => {
    const rawToken = getCookie(c, SESSION_COOKIE_NAME);
    if (rawToken) {
      const db = c.get('db');
      const tokenHash = await sha256Hex(rawToken);
      const nowIso = getRequestNow(c).toISOString();
      await db
        .update(sessions)
        .set({ revokedAt: nowIso })
        .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)));
    }

    clearSessionCookie(c);
    return c.json({ ok: true }, 200);
  });

  return router;
}
