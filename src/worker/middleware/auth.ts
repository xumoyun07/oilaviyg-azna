import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { eq } from 'drizzle-orm';
import type { Member, SessionUser } from '../../shared/types';
import type { AppVariables, SessionContextData, WorkerEnv } from '../env';
import { families, members, sessions } from '../db/schema';
import { generateOpaqueToken, sha256Hex } from '../lib/crypto';

export const SESSION_COOKIE_NAME = 'oilaviy_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const SESSION_RENEWAL_THRESHOLD_MS = (SESSION_TTL_SECONDS * 1000) / 2;

export type AppEnv = {
  Bindings: WorkerEnv;
  Variables: AppVariables & {
    getNow?: () => Date;
  };
};

export function getRequestNow(c: Context<AppEnv>): Date {
  const provider = c.get('getNow');
  return provider ? provider() : new Date();
}

export function shouldUseSecureCookie(reqUrl: string, headers?: Headers): boolean {
  const url = new URL(reqUrl);
  const forwardedProto = headers
    ?.get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  if (url.protocol === 'https:' || forwardedProto === 'https') {
    return true;
  }
  const isLocalHttp =
    url.protocol === 'http:' &&
    (url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '[::1]');
  return !isLocalHttp;
}

export function setSessionCookie(c: Context<AppEnv>, rawToken: string): void {
  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: shouldUseSecureCookie(c.req.url, c.req.raw.headers),
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: shouldUseSecureCookie(c.req.url, c.req.raw.headers),
    sameSite: 'Lax',
    path: '/',
  });
}

export async function buildNewSessionRecord(
  familyId: string,
  memberId: string,
  now: Date,
) {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();

  return {
    rawToken,
    row: {
      id: crypto.randomUUID(),
      familyId,
      memberId,
      tokenHash,
      expiresAt,
      createdAt: nowIso,
      revokedAt: null,
    },
  };
}

export function serializeMember(
  row: typeof members.$inferSelect,
  viewerMemberId?: string,
): Member {
  return {
    id: row.id,
    familyId: row.familyId,
    displayName: row.displayName,
    login: viewerMemberId && row.id === viewerMemberId ? row.login : null,
    role: row.role,
    viewScope: row.viewScope,
    locale: row.language,
    theme: row.theme,
    hasPin: Boolean(row.pinHash),
    hasLogin: Boolean(row.login),
    hasPassword: Boolean(row.passwordHash),
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    serverUpdatedAt: row.serverUpdatedAt,
    deletedAt: row.deletedAt,
  };
}

export function toSessionUser(session: SessionContextData): SessionUser {
  return {
    memberId: session.memberId,
    familyId: session.familyId,
    familyCode: session.familyCode,
    familyName: session.familyName,
    role: session.role,
    viewScope: session.viewScope,
    displayName: session.displayName,
    locale: session.locale,
    theme: session.theme,
  };
}

export const authMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawToken) {
    return c.json({ error: 'Authentication required' }, 401);
  }

  const db = c.get('db');
  const tokenHash = await sha256Hex(rawToken);
  const rows = await db
    .select({
      session: sessions,
      member: members,
      family: families,
    })
    .from(sessions)
    .innerJoin(members, eq(sessions.memberId, members.id))
    .innerJoin(families, eq(sessions.familyId, families.id))
    .where(eq(sessions.tokenHash, tokenHash));

  const record = rows[0];
  const now = getRequestNow(c);
  const nowMs = now.getTime();

  if (!record) {
    return c.json({ error: 'Invalid or expired session' }, 401);
  }

  const expiresAtMs = Date.parse(record.session.expiresAt);
  if (
    record.session.revokedAt !== null ||
    !Number.isFinite(expiresAtMs) ||
    expiresAtMs <= nowMs ||
    record.family.deletedAt !== null ||
    record.member.deletedAt !== null ||
    !record.member.isActive ||
    record.member.familyId !== record.session.familyId
  ) {
    return c.json({ error: 'Invalid or expired session' }, 401);
  }

  // Sliding 30-day renewal only once remaining lifetime drops below 15 days
  if (expiresAtMs - nowMs < SESSION_RENEWAL_THRESHOLD_MS) {
    const newExpiresAt = new Date(nowMs + SESSION_TTL_SECONDS * 1000).toISOString();
    await db
      .update(sessions)
      .set({ expiresAt: newExpiresAt })
      .where(eq(sessions.id, record.session.id));
    setSessionCookie(c, rawToken);
  }

  c.set('session', {
    sessionId: record.session.id,
    memberId: record.member.id,
    familyId: record.family.id,
    familyCode: record.family.familyCode,
    familyName: record.family.name,
    role: record.member.role,
    viewScope: record.member.viewScope,
    displayName: record.member.displayName,
    locale: record.member.language,
    theme: record.member.theme,
  });

  await next();
};

export const requireAdminOrOwner: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = c.get('session');
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return c.json({ error: 'Admin or owner permission required' }, 403);
  }
  await next();
};

export const requireOwner: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = c.get('session');
  if (!session || session.role !== 'owner') {
    return c.json({ error: 'Owner permission required' }, 403);
  }
  await next();
};
