import { Hono } from 'hono';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Locale, Member, Role, ThemePreference, ViewScope } from '../../shared/types';
import {
  familyExchangeRateOverrides,
  inviteTokens,
  members,
  recoveryCodes,
  sessions,
} from '../db/schema';
import {
  generateOpaqueToken,
  generateRecoveryCodes,
  hashSecret,
  normalizeRecoveryCode,
  sha256Hex,
} from '../lib/crypto';
import { logInfo } from '../lib/logger';
import {
  isValidLocale,
  isValidTheme,
  isValidViewScope,
  normalizeNonEmptyName,
  parseForeignCurrency,
  parseJsonObject,
} from '../lib/validation';
import {
  type AppEnv,
  authMiddleware,
  getRequestNow,
  requireAdminOrOwner,
  requireOwner,
  toSessionUser,
} from '../middleware/auth';
import { getEffectiveFamilyRates } from '../services/rates';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function serializeMember(row: typeof members.$inferSelect): Member {
  return {
    id: row.id,
    familyId: row.familyId,
    displayName: row.displayName,
    login: row.login,
    role: row.role,
    viewScope: row.viewScope,
    locale: row.language,
    hasPin: Boolean(row.pinHash),
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    serverUpdatedAt: row.serverUpdatedAt,
    deletedAt: row.deletedAt,
  };
}

export function createFamilyRoutes() {
  const router = new Hono<AppEnv>();

  router.use('*', authMiddleware);

  router.get('/members', async (c) => {
    const session = c.get('session');
    const db = c.get('db');

    const conditions = [
      eq(members.familyId, session.familyId),
      isNull(members.deletedAt),
      eq(members.isActive, true),
    ];

    if (session.role === 'member' && session.viewScope === 'own') {
      conditions.push(eq(members.id, session.memberId));
    }

    const rows = await db
      .select()
      .from(members)
      .where(and(...conditions))
      .orderBy(asc(members.createdAt));

    return c.json({ members: rows.map(serializeMember) }, 200);
  });

  router.post('/members', requireAdminOrOwner, async (c) => {
    const body = await parseJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const displayName = normalizeNonEmptyName(body.displayName);
    if (!displayName) {
      return c.json({ error: 'Valid displayName is required' }, 400);
    }

    let role: Role = 'member';
    if (body.role !== undefined) {
      if (body.role === 'owner') {
        return c.json({ error: 'Cannot assign owner role' }, 403);
      }
      if (body.role !== 'member' && body.role !== 'admin') {
        return c.json({ error: 'Role must be member or admin' }, 400);
      }
      role = body.role;
    }

    let viewScope: ViewScope = 'family';
    if (body.viewScope !== undefined) {
      if (!isValidViewScope(body.viewScope)) {
        return c.json({ error: 'viewScope must be family or own' }, 400);
      }
      viewScope = body.viewScope;
    }

    const rawLocale = body.language ?? body.locale;
    let language: Locale = 'uz';
    if (rawLocale !== undefined) {
      if (!isValidLocale(rawLocale)) {
        return c.json({ error: 'Unsupported language' }, 400);
      }
      language = rawLocale;
    }

    const session = c.get('session');
    const db = c.get('db');

    const existing = await db
      .select({ id: members.id, displayName: members.displayName })
      .from(members)
      .where(
        and(
          eq(members.familyId, session.familyId),
          isNull(members.deletedAt),
          eq(members.isActive, true),
        ),
      );

    const normalizedName = displayName.toLowerCase();
    if (existing.some((m) => m.displayName.trim().toLowerCase() === normalizedName)) {
      return c.json(
        { error: 'A member with this name already exists in the family' },
        409,
      );
    }

    const now = getRequestNow(c);
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + INVITE_TTL_MS).toISOString();
    const memberId = crypto.randomUUID();
    const rawInviteToken = generateOpaqueToken(32);
    const tokenHash = await sha256Hex(rawInviteToken);

    const newMemberRow: typeof members.$inferInsert = {
      id: memberId,
      familyId: session.familyId,
      displayName,
      login: null,
      passwordHash: null,
      pinHash: null,
      role,
      viewScope,
      language,
      theme: 'system',
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      serverUpdatedAt: nowIso,
      deletedAt: null,
    };

    await db.batch([
      db.insert(members).values(newMemberRow),
      db.insert(inviteTokens).values({
        id: crypto.randomUUID(),
        familyId: session.familyId,
        memberId,
        tokenHash,
        purpose: 'invite',
        expiresAt,
        usedAt: null,
        createdAt: nowIso,
      }),
    ]);

    logInfo('family_member_invited', {
      familyId: session.familyId,
      memberId,
      role,
      actorId: session.memberId,
    });

    return c.json(
      {
        member: serializeMember(newMemberRow as typeof members.$inferSelect),
        inviteToken: rawInviteToken,
        invitePath: `/join/${rawInviteToken}`,
      },
      201,
    );
  });

  router.patch('/members/:id', requireAdminOrOwner, async (c) => {
    const body = await parseJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const session = c.get('session');
    const db = c.get('db');
    const targetId = c.req.param('id');

    const [target] = await db
      .select()
      .from(members)
      .where(
        and(
          eq(members.id, targetId),
          eq(members.familyId, session.familyId),
          isNull(members.deletedAt),
        ),
      );

    if (!target) {
      return c.json({ error: 'Member not found' }, 404);
    }

    if (target.role === 'owner' && session.role !== 'owner') {
      return c.json({ error: 'Cannot modify family owner' }, 403);
    }

    if (body.role === 'owner' && target.role !== 'owner') {
      return c.json({ error: 'Cannot promote member to owner' }, 403);
    }

    if (target.role === 'owner' && body.role !== undefined && body.role !== 'owner') {
      return c.json({ error: 'Owner role cannot be demoted' }, 403);
    }

    const updates: Partial<typeof members.$inferInsert> = {};

    if (body.displayName !== undefined) {
      const displayName = normalizeNonEmptyName(body.displayName);
      if (!displayName) {
        return c.json({ error: 'Valid displayName is required' }, 400);
      }
      const siblings = await db
        .select({ id: members.id, displayName: members.displayName })
        .from(members)
        .where(
          and(
            eq(members.familyId, session.familyId),
            isNull(members.deletedAt),
            eq(members.isActive, true),
          ),
        );
      const normalized = displayName.toLowerCase();
      if (
        siblings.some(
          (m) => m.id !== target.id && m.displayName.trim().toLowerCase() === normalized,
        )
      ) {
        return c.json(
          { error: 'A member with this name already exists in the family' },
          409,
        );
      }
      updates.displayName = displayName;
    }

    if (body.role !== undefined) {
      if (body.role !== 'member' && body.role !== 'admin' && body.role !== 'owner') {
        return c.json({ error: 'Invalid role' }, 400);
      }
      updates.role = body.role;
    }

    if (body.viewScope !== undefined) {
      if (!isValidViewScope(body.viewScope)) {
        return c.json({ error: 'Invalid viewScope' }, 400);
      }
      updates.viewScope = body.viewScope;
    }

    const rawLocale = body.language ?? body.locale;
    if (rawLocale !== undefined) {
      if (!isValidLocale(rawLocale)) {
        return c.json({ error: 'Unsupported language' }, 400);
      }
      updates.language = rawLocale;
    }

    if (body.theme !== undefined) {
      if (!isValidTheme(body.theme)) {
        return c.json({ error: 'Invalid theme' }, 400);
      }
      updates.theme = body.theme;
    }

    const nowIso = getRequestNow(c).toISOString();
    updates.updatedAt = nowIso;
    updates.serverUpdatedAt = nowIso;

    await db
      .update(members)
      .set(updates)
      .where(
        and(eq(members.id, target.id), eq(members.familyId, session.familyId)),
      );

    const [updated] = await db
      .select()
      .from(members)
      .where(
        and(eq(members.id, target.id), eq(members.familyId, session.familyId)),
      );

    return c.json({ member: serializeMember(updated) }, 200);
  });

  router.delete('/members/:id', requireAdminOrOwner, async (c) => {
    const session = c.get('session');
    const db = c.get('db');
    const targetId = c.req.param('id');

    const [target] = await db
      .select()
      .from(members)
      .where(
        and(
          eq(members.id, targetId),
          eq(members.familyId, session.familyId),
          isNull(members.deletedAt),
        ),
      );

    if (!target) {
      return c.json({ error: 'Member not found' }, 404);
    }

    if (target.id === session.memberId) {
      return c.json({ error: 'Cannot delete yourself' }, 403);
    }

    if (target.role === 'owner') {
      return c.json({ error: 'Cannot delete family owner' }, 403);
    }

    const nowIso = getRequestNow(c).toISOString();
    await db.batch([
      db
        .update(members)
        .set({
          isActive: false,
          deletedAt: nowIso,
          updatedAt: nowIso,
          serverUpdatedAt: nowIso,
        })
        .where(
          and(eq(members.id, target.id), eq(members.familyId, session.familyId)),
        ),
      db
        .update(sessions)
        .set({ revokedAt: nowIso })
        .where(
          and(
            eq(sessions.familyId, session.familyId),
            eq(sessions.memberId, target.id),
            isNull(sessions.revokedAt),
          ),
        ),
      db
        .update(inviteTokens)
        .set({ usedAt: nowIso })
        .where(
          and(
            eq(inviteTokens.familyId, session.familyId),
            eq(inviteTokens.memberId, target.id),
            isNull(inviteTokens.usedAt),
          ),
        ),
    ]);

    logInfo('family_member_deleted', {
      familyId: session.familyId,
      memberId: target.id,
      actorId: session.memberId,
    });

    return c.json({ ok: true }, 200);
  });

  router.post('/members/:id/reset-pin', requireAdminOrOwner, async (c) => {
    const session = c.get('session');
    const db = c.get('db');
    const targetId = c.req.param('id');

    const [target] = await db
      .select()
      .from(members)
      .where(
        and(
          eq(members.id, targetId),
          eq(members.familyId, session.familyId),
          isNull(members.deletedAt),
          eq(members.isActive, true),
        ),
      );

    if (!target) {
      return c.json({ error: 'Member not found' }, 404);
    }

    if (target.role === 'owner' && session.role !== 'owner') {
      return c.json({ error: 'Cannot reset PIN for family owner' }, 403);
    }

    const now = getRequestNow(c);
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + INVITE_TTL_MS).toISOString();
    const resetToken = generateOpaqueToken(32);
    const tokenHash = await sha256Hex(resetToken);

    await db.batch([
      db
        .update(inviteTokens)
        .set({ usedAt: nowIso })
        .where(
          and(
            eq(inviteTokens.familyId, session.familyId),
            eq(inviteTokens.memberId, target.id),
            eq(inviteTokens.purpose, 'reset_pin'),
            isNull(inviteTokens.usedAt),
          ),
        ),
      db.insert(inviteTokens).values({
        id: crypto.randomUUID(),
        familyId: session.familyId,
        memberId: target.id,
        tokenHash,
        purpose: 'reset_pin',
        expiresAt,
        usedAt: null,
        createdAt: nowIso,
      }),
    ]);

    logInfo('family_member_pin_reset_issued', {
      familyId: session.familyId,
      memberId: target.id,
      actorId: session.memberId,
    });

    return c.json(
      {
        resetToken,
        invitePath: `/join/${resetToken}`,
      },
      200,
    );
  });

  router.patch('/me/preferences', async (c) => {
    const body = await parseJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const rawLocale = body.language ?? body.locale;
    const rawTheme = body.theme;

    if (rawLocale === undefined && rawTheme === undefined) {
      return c.json({ error: 'language or theme is required' }, 400);
    }

    let nextLocale: Locale | undefined;
    if (rawLocale !== undefined) {
      if (!isValidLocale(rawLocale)) {
        return c.json({ error: 'Unsupported language' }, 400);
      }
      nextLocale = rawLocale;
    }

    let nextTheme: ThemePreference | undefined;
    if (rawTheme !== undefined) {
      if (!isValidTheme(rawTheme)) {
        return c.json({ error: 'Invalid theme' }, 400);
      }
      nextTheme = rawTheme;
    }

    const session = c.get('session');
    const db = c.get('db');
    const nowIso = getRequestNow(c).toISOString();

    const updates: Partial<typeof members.$inferInsert> = {
      updatedAt: nowIso,
      serverUpdatedAt: nowIso,
    };
    if (nextLocale !== undefined) updates.language = nextLocale;
    if (nextTheme !== undefined) updates.theme = nextTheme;

    await db
      .update(members)
      .set(updates)
      .where(
        and(eq(members.id, session.memberId), eq(members.familyId, session.familyId)),
      );

    const [updated] = await db
      .select()
      .from(members)
      .where(
        and(eq(members.id, session.memberId), eq(members.familyId, session.familyId)),
      );

    const user = {
      ...toSessionUser(session),
      locale: updated.language,
    };

    return c.json(
      {
        user,
        language: updated.language,
        theme: updated.theme,
      },
      200,
    );
  });

  router.post('/recovery-codes/regenerate', requireOwner, async (c) => {
    const session = c.get('session');
    const db = c.get('db');
    const nowIso = getRequestNow(c).toISOString();

    const plainCodes = generateRecoveryCodes(6);
    const codeHashes = await Promise.all(
      plainCodes.map((code) => hashSecret(normalizeRecoveryCode(code))),
    );

    const newRows = codeHashes.map((codeHash) => ({
      id: crypto.randomUUID(),
      familyId: session.familyId,
      memberId: session.memberId,
      codeHash,
      usedAt: null,
      createdAt: nowIso,
    }));

    await db.batch([
      db
        .update(recoveryCodes)
        .set({ usedAt: nowIso })
        .where(
          and(
            eq(recoveryCodes.familyId, session.familyId),
            eq(recoveryCodes.memberId, session.memberId),
            isNull(recoveryCodes.usedAt),
          ),
        ),
      db.insert(recoveryCodes).values(newRows),
    ]);

    logInfo('owner_recovery_codes_regenerated', {
      familyId: session.familyId,
      memberId: session.memberId,
    });

    return c.json({ recoveryCodes: plainCodes }, 200);
  });

  router.get('/rates', async (c) => {
    const session = c.get('session');
    const db = c.get('db');
    const rates = await getEffectiveFamilyRates(db, session.familyId);
    return c.json({ rates }, 200);
  });

  router.put('/rates/:currency', requireAdminOrOwner, async (c) => {
    const currency = parseForeignCurrency(c.req.param('currency'));
    if (!currency) {
      return c.json({ error: 'Currency must be USD, RUB, or EUR' }, 400);
    }

    const body = await parseJsonObject(c);
    if (!body) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    const rateToUzs = body.rateToUzs;
    if (
      typeof rateToUzs !== 'number' ||
      !Number.isFinite(rateToUzs) ||
      rateToUzs <= 0
    ) {
      return c.json({ error: 'rateToUzs must be a positive finite number' }, 400);
    }

    const session = c.get('session');
    const db = c.get('db');
    const nowIso = getRequestNow(c).toISOString();

    await db
      .insert(familyExchangeRateOverrides)
      .values({
        familyId: session.familyId,
        currency,
        rateToUzs,
        updatedAt: nowIso,
        serverUpdatedAt: nowIso,
        deletedAt: null,
      })
      .onConflictDoUpdate({
        target: [
          familyExchangeRateOverrides.familyId,
          familyExchangeRateOverrides.currency,
        ],
        set: {
          rateToUzs,
          updatedAt: nowIso,
          serverUpdatedAt: nowIso,
          deletedAt: null,
        },
      });

    const rates = await getEffectiveFamilyRates(db, session.familyId);
    return c.json({ rates }, 200);
  });

  router.delete('/rates/:currency', requireAdminOrOwner, async (c) => {
    const currency = parseForeignCurrency(c.req.param('currency'));
    if (!currency) {
      return c.json({ error: 'Currency must be USD, RUB, or EUR' }, 400);
    }

    const session = c.get('session');
    const db = c.get('db');
    const nowIso = getRequestNow(c).toISOString();

    await db
      .update(familyExchangeRateOverrides)
      .set({
        deletedAt: nowIso,
        updatedAt: nowIso,
        serverUpdatedAt: nowIso,
      })
      .where(
        and(
          eq(familyExchangeRateOverrides.familyId, session.familyId),
          eq(familyExchangeRateOverrides.currency, currency),
          isNull(familyExchangeRateOverrides.deletedAt),
        ),
      );

    const rates = await getEffectiveFamilyRates(db, session.familyId);
    return c.json({ rates }, 200);
  });

  return router;
}
