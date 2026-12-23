import { describe, it, expect, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import workerEntry, { createApp } from '../../src/worker/index';
import type { WorkerEnv } from '../../src/worker/env';
import {
  generateFamilyCode,
  generateOpaqueToken,
  generateRecoveryCodes,
  hashRecoveryCode,
  hashSecret,
  sha256Hex,
  verifyRecoveryCode,
  verifySecret,
} from '../../src/worker/lib/crypto';
import { verifyTurnstile } from '../../src/worker/lib/turnstile';
import { SESSION_COOKIE_NAME } from '../../src/worker/middleware/auth';
import { createDb } from '../../src/worker/db/client';
import {
  authAttempts,
  categories,
  cbuExchangeRates,
  members,
  sessions,
  transactions,
} from '../../src/worker/db/schema';
import { createMockD1 } from '../helpers/mock-d1';

function makeTestEnv(
  d1: D1Database,
  overrides: Partial<WorkerEnv> = {},
): WorkerEnv {
  return {
    DB: d1,
    ASSETS: {
      fetch: async () => new Response('Not found', { status: 404 }),
    } as unknown as Fetcher,
    TURNSTILE_SECRET_KEY: 'test-bypass',
    TURNSTILE_BYPASS_IN_TEST: 'true',
    ...overrides,
  };
}

function extractSessionCookie(res: Response): string | null {
  const setCookie = res.headers.get('set-cookie');
  if (!setCookie) return null;
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  return match ? `${SESSION_COOKIE_NAME}=${match[1]}` : null;
}

async function jsonPost(
  app: ReturnType<typeof createApp>,
  path: string,
  body: unknown,
  env: WorkerEnv,
  cookie?: string,
  extraHeaders?: Record<string, string>,
): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extraHeaders,
  };
  if (cookie) {
    headers.Cookie = cookie;
  }
  return app.request(
    path,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    },
    env,
  );
}

describe('crypto, Turnstile, auth, recovery, rate-limiting & family RBAC', () => {
  it('hashes secrets with PBKDF2-SHA256 100k iterations + unique salts and generates unambiguous codes', async () => {
    const hash1 = await hashSecret('strong-pass-123');
    const hash2 = await hashSecret('strong-pass-123');

    expect(hash1).not.toBe(hash2);
    expect(hash1).toContain('100000');
    expect(await verifySecret('strong-pass-123', hash1)).toBe(true);
    expect(await verifySecret('wrong-pass-123', hash1)).toBe(false);
    expect(await verifySecret('strong-pass-123', 'malformed-hash')).toBe(false);

    const rawToken = generateOpaqueToken(32);
    expect(rawToken.length).toBeGreaterThanOrEqual(40);
    const digest = await sha256Hex(rawToken);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);

    for (let i = 0; i < 20; i++) {
      const code = generateFamilyCode();
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
      expect(code).not.toMatch(/[0O1I]/);
    }

    const recoveryCodes = generateRecoveryCodes(6);
    expect(recoveryCodes).toHaveLength(6);
    for (const rc of recoveryCodes) {
      expect(rc).toMatch(
        /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/,
      );
    }

    const rcHash1 = await hashRecoveryCode(recoveryCodes[0]);
    const rcHash2 = await hashRecoveryCode(recoveryCodes[0]);
    expect(rcHash1).not.toBe(rcHash2);
    expect(rcHash1).toMatch(/^sha256\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(await verifyRecoveryCode(recoveryCodes[0], rcHash1)).toBe(true);
    expect(
      await verifyRecoveryCode(recoveryCodes[0].toLowerCase().replaceAll('-', ''), rcHash1),
    ).toBe(true);
    expect(await verifyRecoveryCode('AAAA-BBBB-CCCC-DDDD', rcHash1)).toBe(false);
    expect(await verifyRecoveryCode(recoveryCodes[0], 'sha256$bad$hash')).toBe(false);
  });

  it('owner registration creates family, seeds 18 categories, sets HttpOnly cookie, and returns 6 recovery codes', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const res = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'Karimovlar',
        displayName: 'Akmal',
        login: '  Akmal@Example.COM ',
        password: 'password123',
        language: 'uz',
        turnstileToken: 'bypass-ok',
      },
      env,
    );

    expect(res.status).toBe(201);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Max-Age=2592000');

    const httpsRes = await app.request(
      'https://gazna.example.com/api/auth/register-owner',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          familyName: 'Sobirovlar',
          displayName: 'Nodira',
          login: 'nodira@example.com',
          password: 'password123',
          turnstileToken: 'bypass-ok',
        }),
      },
      env,
    );
    expect(httpsRes.status).toBe(201);
    expect(httpsRes.headers.get('set-cookie')).toContain('Secure');

    const data = (await res.json()) as {
      user: {
        memberId: string;
        familyId: string;
        familyCode: string;
        familyName: string;
        role: string;
        viewScope: string;
        displayName: string;
        locale: string;
      };
      recoveryCodes: string[];
    };

    expect(data.user.familyName).toBe('Karimovlar');
    expect(data.user.displayName).toBe('Akmal');
    expect(data.user.role).toBe('owner');
    expect(data.user.viewScope).toBe('family');
    expect(data.user.locale).toBe('uz');
    expect(data.user.familyCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(data.recoveryCodes).toHaveLength(6);

    const db = createDb(d1);
    const seeded = await db
      .select()
      .from(categories)
      .where(eq(categories.familyId, data.user.familyId));
    expect(seeded).toHaveLength(18);

    // Duplicate login (case-insensitive) must be rejected with 409
    const dupRes = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'Another Family',
        displayName: 'Clone',
        login: 'akmal@example.com',
        password: 'password123',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(dupRes.status).toBe(409);

    // /api/auth/me works with the issued cookie
    const cookie = extractSessionCookie(res)!;
    const meRes = await app.request(
      '/api/auth/me',
      { headers: { Cookie: cookie } },
      env,
    );
    expect(meRes.status).toBe(200);
    const meData = (await meRes.json()) as { user: typeof data.user };
    expect(meData.user.memberId).toBe(data.user.memberId);
  });

  it('Turnstile failure rejects owner registration with 403', async () => {
    const d1 = createMockD1();
    const envWithBypass = makeTestEnv(d1);
    const appNoSiteverify = createApp();

    // Missing/invalid token rejected even in test-bypass mode
    const badBypassRes = await jsonPost(
      appNoSiteverify,
      '/api/auth/register-owner',
      {
        familyName: 'Test Family',
        displayName: 'Owner',
        login: 'owner@test.uz',
        password: 'password123',
        turnstileToken: 'invalid-token',
      },
      envWithBypass,
    );
    expect(badBypassRes.status).toBe(403);

    // Real Turnstile secret invokes siteverify fetch and rejects when siteverify returns success: false
    const failingFetcher = vi.fn(async () =>
      new Response(JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch;

    const appWithVerifier = createApp({ turnstileFetcher: failingFetcher });
    const prodLikeEnv = makeTestEnv(d1, {
      TURNSTILE_SECRET_KEY: 'real-turnstile-secret',
      TURNSTILE_BYPASS_IN_TEST: 'true', // Must NOT override real non-bypass secret
    });

    // Missing TURNSTILE_SECRET_KEY without TURNSTILE_BYPASS_IN_TEST must fail closed even with 'bypass-ok'
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unconfiguredEnv = makeTestEnv(d1, {
      TURNSTILE_SECRET_KEY: undefined,
      TURNSTILE_BYPASS_IN_TEST: undefined,
    });
    const missingSecretRes = await jsonPost(
      appNoSiteverify,
      '/api/auth/register-owner',
      {
        familyName: 'Test Family',
        displayName: 'Owner',
        login: 'owner-missing-secret@test.uz',
        password: 'password123',
        turnstileToken: 'bypass-ok',
      },
      unconfiguredEnv,
    );
    expect(missingSecretRes.status).toBe(403);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();

    // Missing TURNSTILE_SECRET_KEY WITH TURNSTILE_BYPASS_IN_TEST='true' must still fail closed
    const explicitBypassEnv = makeTestEnv(d1, {
      TURNSTILE_SECRET_KEY: undefined,
      TURNSTILE_BYPASS_IN_TEST: 'true',
    });
    expect(await verifyTurnstile('bypass-ok', explicitBypassEnv)).toBe(false);
    expect(await verifyTurnstile('wrong', explicitBypassEnv)).toBe(false);

    const rejectedRes = await jsonPost(
      appWithVerifier,
      '/api/auth/register-owner',
      {
        familyName: 'Test Family',
        displayName: 'Owner',
        login: 'owner@test.uz',
        password: 'password123',
        turnstileToken: 'bypass-ok', // Must NOT bypass when real secret is configured
      },
      prodLikeEnv,
    );
    expect(rejectedRes.status).toBe(403);
    expect(failingFetcher).toHaveBeenCalledTimes(1);

    // Direct verifyTurnstile passes when siteverify returns success: true
    const okFetcher = vi.fn(async () =>
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch;
    expect(
      await verifyTurnstile('real-widget-token', prodLikeEnv, '1.2.3.4', okFetcher),
    ).toBe(true);

    // Ensure no family or member was created on rejected requests
    const db = createDb(d1);
    expect(await db.select().from(members)).toHaveLength(0);
  });

  it('member invite link sets 4-6 digit PIN and authenticates into the family', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const regRes = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'Toshmatovlar',
        displayName: 'Sardor',
        login: 'sardor',
        password: 'password123',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    const ownerCookie = extractSessionCookie(regRes)!;
    const regBody = (await regRes.json()) as {
      user: { familyId: string; familyCode: string };
    };

    const inviteRes = await jsonPost(
      app,
      '/api/family/members',
      {
        displayName: 'Malika',
        role: 'member',
        viewScope: 'family',
        language: 'ru',
      },
      env,
      ownerCookie,
    );
    expect(inviteRes.status).toBe(201);
    const inviteData = (await inviteRes.json()) as {
      member: { id: string; displayName: string; role: string; hasPin: boolean; locale: string };
      inviteToken: string;
      invitePath: string;
    };
    expect(inviteData.invitePath).toBe(`/join/${inviteData.inviteToken}`);
    expect(inviteData.member.hasPin).toBe(false);
    expect(inviteData.member.locale).toBe('ru');

    // Invite preview is safe and does not leak other family data
    const previewRes = await app.request(
      `/api/auth/invite/${inviteData.inviteToken}`,
      {},
      env,
    );
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as Record<string, unknown>;
    expect(preview).toEqual({
      valid: true,
      familyName: 'Toshmatovlar',
      displayName: 'Malika',
      purpose: 'invite',
      hasLogin: false,
    });

    // Rejects invalid non-numeric or <4 digit PIN
    const badPinRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: inviteData.inviteToken, pin: '12' },
      env,
    );
    expect(badPinRes.status).toBe(400);

    // Valid 4-6 digit PIN joins and authenticates
    const joinRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: inviteData.inviteToken, pin: '4829' },
      env,
    );
    expect(joinRes.status).toBe(200);
    const memberCookie = extractSessionCookie(joinRes)!;
    expect(memberCookie).toBeTruthy();

    const joinBody = (await joinRes.json()) as {
      user: {
        memberId: string;
        familyId: string;
        familyCode: string;
        role: string;
        displayName: string;
        locale: string;
      };
    };
    expect(joinBody.user.memberId).toBe(inviteData.member.id);
    expect(joinBody.user.familyId).toBe(regBody.user.familyId);
    expect(joinBody.user.role).toBe('member');
    expect(joinBody.user.locale).toBe('ru');

    // Invite token cannot be reused
    const reuseRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: inviteData.inviteToken, pin: '9999' },
      env,
    );
    expect(reuseRes.status).toBe(410);

    // Returning sign-in via familyCode + case-insensitive displayName + PIN works
    const pinLoginRes = await jsonPost(
      app,
      '/api/auth/login-pin',
      {
        familyCode: regBody.user.familyCode.toLowerCase(),
        displayName: '  malika ',
        pin: '4829',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(pinLoginRes.status).toBe(200);
    expect(extractSessionCookie(pinLoginRes)).toBeTruthy();
  });

  it('five failed PIN attempts lock out for 15 minutes with 429 and retryAfter', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    let currentTimeMs = Date.parse('2026-12-14T10:00:00.000Z');
    const app = createApp({ now: () => new Date(currentTimeMs) });

    const regRes = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'LockTest',
        displayName: 'Owner',
        login: 'lockowner',
        password: 'password123',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    const ownerCookie = extractSessionCookie(regRes)!;
    const { user } = (await regRes.json()) as { user: { familyCode: string } };

    const invRes = await jsonPost(
      app,
      '/api/family/members',
      { displayName: 'Dilnoza', role: 'member' },
      env,
      ownerCookie,
    );
    const { inviteToken } = (await invRes.json()) as { inviteToken: string };
    await jsonPost(app, '/api/auth/join', { token: inviteToken, pin: '1357' }, env);

    // 5 consecutive wrong PIN attempts return 401
    for (let i = 0; i < 5; i++) {
      const failRes = await jsonPost(
        app,
        '/api/auth/login-pin',
        {
          familyCode: user.familyCode,
          displayName: 'Dilnoza',
          pin: '0000',
          turnstileToken: 'bypass-ok',
        },
        env,
      );
      expect(failRes.status).toBe(401);
    }

    // 6th attempt — even with the CORRECT PIN — is locked out with 429 and retryAfter (~900s)
    const lockedRes = await jsonPost(
      app,
      '/api/auth/login-pin',
      {
        familyCode: user.familyCode,
        displayName: 'Dilnoza',
        pin: '1357',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(lockedRes.status).toBe(429);
    const lockedBody = (await lockedRes.json()) as { error: string; retryAfter: number };
    expect(lockedBody.retryAfter).toBe(900);

    // After 15 minutes + 1 second, login succeeds cleanly
    currentTimeMs += 901 * 1000;
    const unlockedRes = await jsonPost(
      app,
      '/api/auth/login-pin',
      {
        familyCode: user.familyCode,
        displayName: 'Dilnoza',
        pin: '1357',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(unlockedRes.status).toBe(200);
  });

  it('reset-pin reuses existing member_id, preserves transaction history, and revokes previous sessions', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const regRes = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'ResetFam',
        displayName: 'Owner',
        login: 'resetowner',
        password: 'password123',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    const ownerCookie = extractSessionCookie(regRes)!;
    const { user: owner } = (await regRes.json()) as {
      user: { familyId: string; familyCode: string };
    };

    const invRes = await jsonPost(
      app,
      '/api/family/members',
      { displayName: 'Aziz', role: 'member' },
      env,
      ownerCookie,
    );
    const { member, inviteToken } = (await invRes.json()) as {
      member: { id: string };
      inviteToken: string;
    };

    const joinRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: inviteToken, pin: '1111' },
      env,
    );
    const oldMemberCookie = extractSessionCookie(joinRes)!;

    // Seed a transaction tied to Aziz's member_id to verify history preservation
    const db = createDb(d1);
    const [firstCat] = await db
      .select()
      .from(categories)
      .where(eq(categories.familyId, owner.familyId));
    const nowIso = new Date().toISOString();
    await db.insert(transactions).values({
      id: 'tx_aziz_1',
      familyId: owner.familyId,
      memberId: member.id,
      type: 'expense',
      amountMinor: 5000000,
      currency: 'UZS',
      rateToUzs: 1,
      uzsEquivalentMinor: 5000000,
      categoryId: firstCat.id,
      occurredOn: '2026-12-14',
      note: 'Bazaar',
      paymentMethod: 'cash',
      sourceType: 'manual',
      sourceId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      serverUpdatedAt: nowIso,
      deletedAt: null,
    });

    // Owner triggers reset-pin for Aziz
    const resetReqRes = await jsonPost(
      app,
      `/api/family/members/${member.id}/reset-pin`,
      {},
      env,
      ownerCookie,
    );
    expect(resetReqRes.status).toBe(200);
    const resetData = (await resetReqRes.json()) as {
      resetToken: string;
      invitePath: string;
    };
    expect(resetData.invitePath).toBe(`/join/${resetData.resetToken}`);

    const previewRes = await app.request(
      `/api/auth/invite/${resetData.resetToken}`,
      {},
      env,
    );
    expect(previewRes.status).toBe(200);
    expect(await previewRes.json()).toEqual({
      valid: true,
      familyName: 'ResetFam',
      displayName: 'Aziz',
      purpose: 'reset_pin',
      hasLogin: false,
    });

    // Aziz completes reset-pin with new 6-digit PIN
    const completeRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: resetData.resetToken, pin: '654321' },
      env,
    );
    expect(completeRes.status).toBe(200);
    const newMemberCookie = extractSessionCookie(completeRes)!;
    const completeData = (await completeRes.json()) as {
      user: { memberId: string };
    };
    expect(completeData.user.memberId).toBe(member.id);

    // Previous session must be revoked
    const oldMeRes = await app.request(
      '/api/auth/me',
      { headers: { Cookie: oldMemberCookie } },
      env,
    );
    expect(oldMeRes.status).toBe(401);

    // New session is valid
    const newMeRes = await app.request(
      '/api/auth/me',
      { headers: { Cookie: newMemberCookie } },
      env,
    );
    expect(newMeRes.status).toBe(200);

    // Old PIN no longer works; new PIN works
    const oldPinRes = await jsonPost(
      app,
      '/api/auth/login-pin',
      {
        familyCode: owner.familyCode,
        displayName: 'Aziz',
        pin: '1111',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(oldPinRes.status).toBe(401);

    const newPinRes = await jsonPost(
      app,
      '/api/auth/login-pin',
      {
        familyCode: owner.familyCode,
        displayName: 'Aziz',
        pin: '654321',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(newPinRes.status).toBe(200);

    // Transaction history still references the exact same member_id
    const memberTxs = await db
      .select()
      .from(transactions)
      .where(eq(transactions.memberId, member.id));
    expect(memberTxs).toHaveLength(1);
    expect(memberTxs[0].id).toBe('tx_aziz_1');
  });

  it('owner recovery code resets password, revokes old sessions, and cannot be reused', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const regRes = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'RecoverFam',
        displayName: 'Owner',
        login: 'recover.owner',
        password: 'old-password-123',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    const oldOwnerCookie = extractSessionCookie(regRes)!;
    const { recoveryCodes } = (await regRes.json()) as {
      recoveryCodes: string[];
    };

    const recoverRes = await jsonPost(
      app,
      '/api/auth/recover-owner',
      {
        login: 'RECOVER.OWNER',
        recoveryCode: recoveryCodes[0],
        newPassword: 'new-password-456',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(recoverRes.status).toBe(200);
    const recoveredCookie = extractSessionCookie(recoverRes)!;
    expect(recoveredCookie).toBeTruthy();

    // Old session revoked
    const oldSessionCheck = await app.request(
      '/api/auth/me',
      { headers: { Cookie: oldOwnerCookie } },
      env,
    );
    expect(oldSessionCheck.status).toBe(401);

    // New session valid
    const newSessionCheck = await app.request(
      '/api/auth/me',
      { headers: { Cookie: recoveredCookie } },
      env,
    );
    expect(newSessionCheck.status).toBe(200);

    // Same recovery code cannot be reused
    const reuseCodeRes = await jsonPost(
      app,
      '/api/auth/recover-owner',
      {
        login: 'recover.owner',
        recoveryCode: recoveryCodes[0],
        newPassword: 'third-password-789',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(reuseCodeRes.status).toBe(401);

    // Old password rejected, new password accepted
    const oldPassLogin = await jsonPost(
      app,
      '/api/auth/login',
      {
        login: 'recover.owner',
        password: 'old-password-123',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(oldPassLogin.status).toBe(401);

    const newPassLogin = await jsonPost(
      app,
      '/api/auth/login',
      {
        login: 'recover.owner',
        password: 'new-password-456',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(newPassLogin.status).toBe(200);

    // Regenerating recovery codes invalidates old unused codes and produces 6 new ones
    const regenRes = await jsonPost(
      app,
      '/api/family/recovery-codes/regenerate',
      {},
      env,
      recoveredCookie,
    );
    expect(regenRes.status).toBe(200);
    const regenBody = (await regenRes.json()) as { recoveryCodes: string[] };
    expect(regenBody.recoveryCodes).toHaveLength(6);

    // Unused code from the first batch (index 1) is now invalidated
    const staleCodeRes = await jsonPost(
      app,
      '/api/auth/recover-owner',
      {
        login: 'recover.owner',
        recoveryCode: recoveryCodes[1],
        newPassword: 'fourth-password-000',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(staleCodeRes.status).toBe(401);
  });

  it("admin cannot demote/delete/reset-pin on owner and cannot access another family's members or rates", async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    // Family A setup
    const regARes = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'Family A',
        displayName: 'Owner A',
        login: 'ownera',
        password: 'password123',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    const ownerACookie = extractSessionCookie(regARes)!;
    const { user: ownerA } = (await regARes.json()) as {
      user: { memberId: string; familyId: string };
    };

    // Invite an admin and a normal own-scoped member in Family A
    const invAdminRes = await jsonPost(
      app,
      '/api/family/members',
      { displayName: 'Admin A', role: 'admin', viewScope: 'family' },
      env,
      ownerACookie,
    );
    const adminInv = (await invAdminRes.json()) as {
      member: { id: string };
      inviteToken: string;
    };
    const joinAdminRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: adminInv.inviteToken, pin: '2222' },
      env,
    );
    const adminACookie = extractSessionCookie(joinAdminRes)!;

    const invMemberRes = await jsonPost(
      app,
      '/api/family/members',
      { displayName: 'Member A', role: 'member', viewScope: 'own' },
      env,
      ownerACookie,
    );
    const memberInv = (await invMemberRes.json()) as {
      member: { id: string };
      inviteToken: string;
    };
    const joinMemberRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: memberInv.inviteToken, pin: '3333' },
      env,
    );
    const memberACookie = extractSessionCookie(joinMemberRes)!;

    // Family B setup
    const regBRes = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'Family B',
        displayName: 'Owner B',
        login: 'ownerb',
        password: 'password123',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    const ownerBCookie = extractSessionCookie(regBRes)!;
    const { user: ownerB } = (await regBRes.json()) as {
      user: { memberId: string; familyId: string };
    };

    // Admin A CANNOT demote, edit, delete, reset-pin on Owner A, or regenerate Owner A's recovery codes
    const demoteOwnerRes = await app.request(
      `/api/family/members/${ownerA.memberId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: adminACookie },
        body: JSON.stringify({ role: 'member' }),
      },
      env,
    );
    expect(demoteOwnerRes.status).toBe(403);

    const deleteOwnerRes = await app.request(
      `/api/family/members/${ownerA.memberId}`,
      {
        method: 'DELETE',
        headers: { Cookie: adminACookie },
      },
      env,
    );
    expect(deleteOwnerRes.status).toBe(403);

    const resetOwnerPinRes = await jsonPost(
      app,
      `/api/family/members/${ownerA.memberId}/reset-pin`,
      {},
      env,
      adminACookie,
    );
    expect(resetOwnerPinRes.status).toBe(403);

    const regenByAdminRes = await jsonPost(
      app,
      '/api/family/recovery-codes/regenerate',
      {},
      env,
      adminACookie,
    );
    expect(regenByAdminRes.status).toBe(403);

    // Admin A CANNOT promote anyone to owner
    const promoteToOwnerRes = await app.request(
      `/api/family/members/${memberInv.member.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: adminACookie },
        body: JSON.stringify({ role: 'owner' }),
      },
      env,
    );
    expect(promoteToOwnerRes.status).toBe(403);

    // Admin A CANNOT access or mutate Family B's members (404 to prevent ID enumeration)
    const crossPatchRes = await app.request(
      `/api/family/members/${ownerB.memberId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: adminACookie },
        body: JSON.stringify({ displayName: 'Hacked' }),
      },
      env,
    );
    expect(crossPatchRes.status).toBe(404);

    const crossDeleteRes = await app.request(
      `/api/family/members/${ownerB.memberId}`,
      {
        method: 'DELETE',
        headers: { Cookie: adminACookie },
      },
      env,
    );
    expect(crossDeleteRes.status).toBe(404);

    const crossResetRes = await jsonPost(
      app,
      `/api/family/members/${ownerB.memberId}/reset-pin`,
      {},
      env,
      adminACookie,
    );
    expect(crossResetRes.status).toBe(404);

    // Family A members list never includes Family B members, never leaks secret hashes or other members' logins,
    // and enforces strict no-store + anti-leak security headers on /api/*
    const listARes = await app.request(
      '/api/family/members',
      { headers: { Cookie: adminACookie } },
      env,
    );
    expect(listARes.status).toBe(200);
    expect(listARes.headers.get('cache-control')).toContain('no-store');
    expect(listARes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(listARes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(listARes.headers.get('x-frame-options')).toBe('DENY');
    const listABody = (await listARes.json()) as {
      members: Array<Record<string, unknown>>;
    };
    expect(listABody.members).toHaveLength(3);
    expect(listABody.members.every((m) => m.familyId === ownerA.familyId)).toBe(true);
    for (const m of listABody.members) {
      expect('passwordHash' in m).toBe(false);
      expect('pinHash' in m).toBe(false);
      if (m.id === ownerA.memberId) {
        expect(m.login).toBeNull();
      }
    }

    // Owner still receives their own login on their own row
    const ownerListRes = await app.request(
      '/api/family/members',
      { headers: { Cookie: ownerACookie } },
      env,
    );
    expect(ownerListRes.status).toBe(200);
    const ownerListBody = (await ownerListRes.json()) as {
      members: Array<{ id: string; login: string | null }>;
    };
    expect(
      ownerListBody.members.find((m) => m.id === ownerA.memberId)?.login,
    ).toBe('ownera');

    // Own-scoped member sees ONLY self in GET /api/family/members
    const ownListRes = await app.request(
      '/api/family/members',
      { headers: { Cookie: memberACookie } },
      env,
    );
    expect(ownListRes.status).toBe(200);
    const ownListBody = (await ownListRes.json()) as {
      members: Array<{ id: string }>;
    };
    expect(ownListBody.members).toHaveLength(1);
    expect(ownListBody.members[0].id).toBe(memberInv.member.id);

    // Member cannot access admin endpoints
    const memberInviteAttempt = await jsonPost(
      app,
      '/api/family/members',
      { displayName: 'Unauthorized' },
      env,
      memberACookie,
    );
    expect(memberInviteAttempt.status).toBe(403);

    const memberRatePutAttempt = await app.request(
      '/api/family/rates/USD',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: memberACookie },
        body: JSON.stringify({ rateToUzs: 15000 }),
      },
      env,
    );
    expect(memberRatePutAttempt.status).toBe(403);

    // Member CAN update own preferences
    const prefRes = await app.request(
      '/api/family/me/preferences',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: memberACookie },
        body: JSON.stringify({ language: 'en', theme: 'dark' }),
      },
      env,
    );
    expect(prefRes.status).toBe(200);
    const prefData = (await prefRes.json()) as {
      user: { locale: string };
      theme: string;
    };
    expect(prefData.user.locale).toBe('en');
    expect(prefData.theme).toBe('dark');

    // Family A manual rate override never leaks into Family B rates
    const db = createDb(d1);
    const now = new Date().toISOString();
    await db.insert(cbuExchangeRates).values([
      { currency: 'USD', rateToUzs: 12800, effectiveDate: '2026-12-14', updatedAt: now },
      { currency: 'EUR', rateToUzs: 13900, effectiveDate: '2026-12-14', updatedAt: now },
      { currency: 'RUB', rateToUzs: 130, effectiveDate: '2026-12-14', updatedAt: now },
    ]);

    const putRateARes = await app.request(
      '/api/family/rates/USD',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminACookie },
        body: JSON.stringify({ rateToUzs: 13100 }),
      },
      env,
    );
    expect(putRateARes.status).toBe(200);

    const getRateBRes = await app.request(
      '/api/family/rates',
      { headers: { Cookie: ownerBCookie } },
      env,
    );
    expect(getRateBRes.status).toBe(200);
    const ratesB = (await getRateBRes.json()) as {
      rates: Array<{ currency: string; rateToUzs: number; source: string }>;
    };
    expect(ratesB.rates.find((r) => r.currency === 'USD')?.rateToUzs).toBe(12800);
    expect(ratesB.rates.find((r) => r.currency === 'USD')?.source).toBe('cbu');

    // Clearing Family A override reverts Family A to CBU
    const delRateARes = await app.request(
      '/api/family/rates/USD',
      {
        method: 'DELETE',
        headers: { Cookie: adminACookie },
      },
      env,
    );
    expect(delRateARes.status).toBe(200);
    const ratesAAfterReset = (await delRateARes.json()) as {
      rates: Array<{ currency: string; rateToUzs: number; source: string }>;
    };
    expect(ratesAAfterReset.rates.find((r) => r.currency === 'USD')?.rateToUzs).toBe(12800);
    expect(ratesAAfterReset.rates.find((r) => r.currency === 'USD')?.source).toBe('cbu');

    // Deleting Member A soft-deletes and revokes Member A's session
    const delMemberRes = await app.request(
      `/api/family/members/${memberInv.member.id}`,
      {
        method: 'DELETE',
        headers: { Cookie: adminACookie },
      },
      env,
    );
    expect(delMemberRes.status).toBe(200);

    const deletedMeRes = await app.request(
      '/api/auth/me',
      { headers: { Cookie: memberACookie } },
      env,
    );
    expect(deletedMeRes.status).toBe(401);

    // Logout revokes current session
    const logoutRes = await jsonPost(app, '/api/auth/logout', {}, env, adminACookie);
    expect(logoutRes.status).toBe(200);
    const afterLogoutMe = await app.request(
      '/api/auth/me',
      { headers: { Cookie: adminACookie } },
      env,
    );
    expect(afterLogoutMe.status).toBe(401);

    const adminSessions = await db
      .select()
      .from(sessions)
      .where(eq(sessions.memberId, adminInv.member.id));
    expect(adminSessions.every((s) => s.revokedAt !== null)).toBe(true);

    // Scheduled handler updates CBU rates cleanly (verify exported default object shape & behavior)
    expect(typeof workerEntry.fetch).toBe('function');
    expect(typeof workerEntry.scheduled).toBe('function');

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify([
          { Ccy: 'USD', Rate: '12900.00', Date: '14.12.2026' },
          { Ccy: 'EUR', Rate: '14000.00', Date: '14.12.2026' },
          { Ccy: 'RUB', Rate: '135.00', Date: '14.12.2026' },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    try {
      await workerEntry.scheduled(
        {} as ScheduledController,
        env,
        {} as ExecutionContext,
      );
      const updatedCbu = await db.select().from(cbuExchangeRates);
      expect(updatedCbu.find((r) => r.currency === 'USD')?.rateToUzs).toBe(12900);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('handles invite expiry, password join, login rate limits, recovery normalization, and validation edges', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    let currentTimeMs = Date.parse('2026-12-14T12:00:00.000Z');
    const app = createApp({ now: () => new Date(currentTimeMs) });

    // Rejects short password on owner registration
    const shortPassRes = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'EdgeFam',
        displayName: 'Owner',
        login: 'edgeowner',
        password: 'short',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(shortPassRes.status).toBe(400);

    const regRes = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'EdgeFam',
        displayName: 'Owner',
        login: 'edgeowner',
        password: 'valid-password-1',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(regRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(regRes)!;
    const { user: owner, recoveryCodes } = (await regRes.json()) as {
      user: { memberId: string };
      recoveryCodes: string[];
    };

    // Unknown invite returns 404
    const missingInvRes = await app.request('/api/auth/invite/nonexistent-token', {}, env);
    expect(missingInvRes.status).toBe(404);

    // Create invite, expire it after 8 days -> preview & join return 410
    const inv1Res = await jsonPost(
      app,
      '/api/family/members',
      { displayName: 'ExpiredMember', role: 'member' },
      env,
      ownerCookie,
    );
    const inv1 = (await inv1Res.json()) as { inviteToken: string };
    currentTimeMs += 8 * 24 * 60 * 60 * 1000;

    const expiredPreview = await app.request(
      `/api/auth/invite/${inv1.inviteToken}`,
      {},
      env,
    );
    expect(expiredPreview.status).toBe(410);

    const expiredJoin = await jsonPost(
      app,
      '/api/auth/join',
      { token: inv1.inviteToken, pin: '1234' },
      env,
    );
    expect(expiredJoin.status).toBe(410);

    // Login-less member submitting password-only MUST be rejected with 400 without burning the token
    const inv2Res = await jsonPost(
      app,
      '/api/family/members',
      { displayName: 'AdminTwo', role: 'member' },
      env,
      ownerCookie,
    );
    const inv2 = (await inv2Res.json()) as {
      member: { id: string };
      inviteToken: string;
    };

    const loginlessPwRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: inv2.inviteToken, password: 'member-pass-99' },
      env,
    );
    expect(loginlessPwRes.status).toBe(400);

    // Member WITH a login can join using password-only (>= 8 chars) and preview reports hasLogin: true
    const db = createDb(d1);
    await db
      .update(members)
      .set({ login: 'admintwo' })
      .where(eq(members.id, inv2.member.id));

    const pwPreviewRes = await app.request(
      `/api/auth/invite/${inv2.inviteToken}`,
      {},
      env,
    );
    expect(pwPreviewRes.status).toBe(200);
    expect(await pwPreviewRes.json()).toMatchObject({
      valid: true,
      hasLogin: true,
    });

    const joinWithPassRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: inv2.inviteToken, password: 'member-pass-99' },
      env,
    );
    expect(joinWithPassRes.status).toBe(200);

    // Owner updates member role, viewScope, displayName, and cannot self-delete
    const patchRes = await app.request(
      `/api/family/members/${inv2.member.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          displayName: 'PromotedAdmin',
          role: 'admin',
          viewScope: 'own',
          language: 'en',
          theme: 'light',
        }),
      },
      env,
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      member: { displayName: string; role: string; viewScope: string; locale: string };
    };
    expect(patched.member).toMatchObject({
      displayName: 'PromotedAdmin',
      role: 'admin',
      viewScope: 'own',
      locale: 'en',
    });

    const selfDeleteRes = await app.request(
      `/api/family/members/${owner.memberId}`,
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env,
    );
    expect(selfDeleteRes.status).toBe(403);

    // Invalid rate currency (UZS) and non-positive rate rejected with 400
    const uzsRateRes = await app.request(
      '/api/family/rates/UZS',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ rateToUzs: 1 }),
      },
      env,
    );
    expect(uzsRateRes.status).toBe(400);

    const negRateRes = await app.request(
      '/api/family/rates/USD',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ rateToUzs: -100 }),
      },
      env,
    );
    expect(negRateRes.status).toBe(400);

    // Turnstile failure blocks login and recover-owner with 403
    const loginTurnstileFail = await jsonPost(
      app,
      '/api/auth/login',
      { login: 'edgeowner', password: 'valid-password-1', turnstileToken: 'bad' },
      env,
    );
    expect(loginTurnstileFail.status).toBe(403);

    const recoverTurnstileFail = await jsonPost(
      app,
      '/api/auth/recover-owner',
      {
        login: 'edgeowner',
        recoveryCode: recoveryCodes[0],
        newPassword: 'new-valid-password-2',
        turnstileToken: 'bad',
      },
      env,
    );
    expect(recoverTurnstileFail.status).toBe(403);

    // Login rate-limit locks account after 5 failures on CF-Connecting-IP: 203.0.113.10
    for (let i = 0; i < 5; i++) {
      const failLogin = await jsonPost(
        app,
        '/api/auth/login',
        { login: 'edgeowner', password: 'wrong-password', turnstileToken: 'bypass-ok' },
        env,
        undefined,
        { 'CF-Connecting-IP': '203.0.113.10' },
      );
      expect(failLogin.status).toBe(401);
    }

    const lockedLogin = await jsonPost(
      app,
      '/api/auth/login',
      { login: 'edgeowner', password: 'valid-password-1', turnstileToken: 'bypass-ok' },
      env,
      undefined,
      { 'CF-Connecting-IP': '203.0.113.10' },
    );
    expect(lockedLogin.status).toBe(429);
    expect(lockedLogin.headers.get('retry-after')).toBe('900');

    // Separate second owner from the same IP logs in validly — must NOT clear ip:login:203.0.113.10
    await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'OtherFam',
        displayName: 'Other',
        login: 'otherowner',
        password: 'other-password-1',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    const otherLoginOk = await jsonPost(
      app,
      '/api/auth/login',
      { login: 'otherowner', password: 'other-password-1', turnstileToken: 'bypass-ok' },
      env,
      undefined,
      { 'CF-Connecting-IP': '203.0.113.10' },
    );
    expect(otherLoginOk.status).toBe(200);

    const [ipAttemptRow] = await db
      .select()
      .from(authAttempts)
      .where(eq(authAttempts.key, 'ip:login:203.0.113.10'));
    expect(ipAttemptRow?.failures).toBe(5);
    expect(ipAttemptRow?.lockedUntil).toBeNull();

    // 5 failed /api/auth/login attempts with CF-Connecting-IP: 203.0.113.10 still permit /api/auth/recover-owner from that same IP
    const normalizedCode = recoveryCodes[2].toLowerCase().replaceAll('-', '');
    const recoverOk = await jsonPost(
      app,
      '/api/auth/recover-owner',
      {
        login: 'edgeowner',
        recoveryCode: normalizedCode,
        newPassword: 'recovered-password-2',
        turnstileToken: 'bypass-ok',
      },
      env,
      undefined,
      { 'CF-Connecting-IP': '203.0.113.10' },
    );
    expect(recoverOk.status).toBe(200);

    // After 15 more failed logins (total 20 on ip:login:203.0.113.10) across different accounts, the IP itself locks at 429
    for (let i = 0; i < 15; i++) {
      const failAcross = await jsonPost(
        app,
        '/api/auth/login',
        { login: `unknown-${i}`, password: 'wrong-password', turnstileToken: 'bypass-ok' },
        env,
        undefined,
        { 'CF-Connecting-IP': '203.0.113.10' },
      );
      expect(failAcross.status).toBe(401);
    }

    const ipLockedOtherLogin = await jsonPost(
      app,
      '/api/auth/login',
      { login: 'otherowner', password: 'other-password-1', turnstileToken: 'bypass-ok' },
      env,
      undefined,
      { 'CF-Connecting-IP': '203.0.113.10' },
    );
    expect(ipLockedOtherLogin.status).toBe(429);
  });

  it('reset_pin completed with password-only clears old pinHash and pin rate-limit failures', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const regRes = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'PinResetPwFam',
        displayName: 'Owner',
        login: 'pinresetpwowner',
        password: 'password123',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    const ownerCookie = extractSessionCookie(regRes)!;
    const { user: owner } = (await regRes.json()) as {
      user: { familyId: string; familyCode: string };
    };

    const invRes = await jsonPost(
      app,
      '/api/family/members',
      { displayName: 'Kamola', role: 'member' },
      env,
      ownerCookie,
    );
    const { member, inviteToken } = (await invRes.json()) as {
      member: { id: string };
      inviteToken: string;
    };

    await jsonPost(app, '/api/auth/join', { token: inviteToken, pin: '2468' }, env);

    // Record failed PIN attempts to confirm they get cleared too
    await jsonPost(
      app,
      '/api/auth/login-pin',
      {
        familyCode: owner.familyCode,
        displayName: 'Kamola',
        pin: '0000',
        turnstileToken: 'bypass-ok',
      },
      env,
    );

    const db = createDb(d1);
    const pinKey = `pin:${owner.familyCode}:kamola`;
    const [attemptBefore] = await db
      .select()
      .from(authAttempts)
      .where(eq(authAttempts.key, pinKey));
    expect(attemptBefore?.failures).toBe(1);

    const resetReqRes = await jsonPost(
      app,
      `/api/family/members/${member.id}/reset-pin`,
      {},
      env,
      ownerCookie,
    );
    expect(resetReqRes.status).toBe(200);
    const { resetToken } = (await resetReqRes.json()) as { resetToken: string };

    // Login-less member attempting password-only reset_pin is rejected with 400 and token stays usable
    const rejectResetPwRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: resetToken, password: 'new-strong-password-99' },
      env,
    );
    expect(rejectResetPwRes.status).toBe(400);

    // Assign login to Kamola so password-only reset_pin is allowed and clears old pinHash
    await db
      .update(members)
      .set({ login: 'kamola' })
      .where(eq(members.id, member.id));

    // Complete reset_pin with password-only (no PIN field)
    const completeRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: resetToken, password: 'new-strong-password-99' },
      env,
    );
    expect(completeRes.status).toBe(200);

    const [updatedMember] = await db
      .select()
      .from(members)
      .where(eq(members.id, member.id));
    expect(updatedMember?.pinHash).toBeNull();

    const [attemptAfter] = await db
      .select()
      .from(authAttempts)
      .where(eq(authAttempts.key, pinKey));
    expect(attemptAfter).toBeUndefined();

    // Old PIN must no longer authenticate
    const oldPinRes = await jsonPost(
      app,
      '/api/auth/login-pin',
      {
        familyCode: owner.familyCode,
        displayName: 'Kamola',
        pin: '2468',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    expect(oldPinRes.status).toBe(401);
  });

  it('decays auth_attempts failures older than 15 minutes back to 1 instead of locking out', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    let currentTimeMs = Date.parse('2026-12-14T10:00:00.000Z');
    const app = createApp({ now: () => new Date(currentTimeMs) });

    await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'DecayFam',
        displayName: 'Owner',
        login: 'decayowner',
        password: 'password123',
        turnstileToken: 'bypass-ok',
      },
      env,
    );

    // 4 failed login attempts within window
    for (let i = 0; i < 4; i++) {
      const res = await jsonPost(
        app,
        '/api/auth/login',
        { login: 'decayowner', password: 'wrong', turnstileToken: 'bypass-ok' },
        env,
      );
      expect(res.status).toBe(401);
      currentTimeMs += 60 * 1000;
    }

    const db = createDb(d1);
    const [beforeDecay] = await db
      .select()
      .from(authAttempts)
      .where(eq(authAttempts.key, 'login:decayowner'));
    expect(beforeDecay?.failures).toBe(4);
    expect(beforeDecay?.lockedUntil).toBeNull();

    // Advance 16 minutes past last failure (> 15-minute decay window)
    currentTimeMs += 16 * 60 * 1000;

    const afterDecayRes = await jsonPost(
      app,
      '/api/auth/login',
      { login: 'decayowner', password: 'wrong', turnstileToken: 'bypass-ok' },
      env,
    );
    expect(afterDecayRes.status).toBe(401);

    const [afterDecay] = await db
      .select()
      .from(authAttempts)
      .where(eq(authAttempts.key, 'login:decayowner'));
    expect(afterDecay?.failures).toBe(1);
    expect(afterDecay?.lockedUntil).toBeNull();
  });

  it('rolls back single-use invite token usedAt if post-claim db.batch throws', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const regRes = await jsonPost(
      app,
      '/api/auth/register-owner',
      {
        familyName: 'RollbackFam',
        displayName: 'Owner',
        login: 'rollbackowner',
        password: 'password123',
        turnstileToken: 'bypass-ok',
      },
      env,
    );
    const ownerCookie = extractSessionCookie(regRes)!;

    const invRes = await jsonPost(
      app,
      '/api/family/members',
      { displayName: 'Nargiza', role: 'member' },
      env,
      ownerCookie,
    );
    const { inviteToken } = (await invRes.json()) as { inviteToken: string };

    const originalBatch = d1.batch.bind(d1);
    const batchSpy = vi
      .spyOn(d1, 'batch')
      .mockRejectedValueOnce(new Error('Transient D1 failure'));

    const failedJoinRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: inviteToken, pin: '5555' },
      env,
    );
    expect(failedJoinRes.status).toBe(500);
    expect(batchSpy).toHaveBeenCalledTimes(1);

    // Token must still be usable after rollback
    batchSpy.mockImplementation(originalBatch);
    const previewRes = await app.request(`/api/auth/invite/${inviteToken}`, {}, env);
    expect(previewRes.status).toBe(200);

    const retryJoinRes = await jsonPost(
      app,
      '/api/auth/join',
      { token: inviteToken, pin: '5555' },
      env,
    );
    expect(retryJoinRes.status).toBe(200);
  });
});