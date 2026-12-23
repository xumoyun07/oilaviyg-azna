import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/worker/index';
import type { WorkerEnv } from '../../src/worker/env';
import { SESSION_COOKIE_NAME } from '../../src/worker/middleware/auth';
import { createMockD1 } from '../helpers/mock-d1';

const TURNSTILE = { turnstileToken: 'bypass-ok' };

function makeTestEnv(d1: D1Database): WorkerEnv {
  return {
    DB: d1,
    ASSETS: { fetch: async () => new Response('Not found', { status: 404 }) } as unknown as Fetcher,
    TURNSTILE_SECRET_KEY: 'test-bypass',
    TURNSTILE_BYPASS_IN_TEST: 'true',
  };
}

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie');
  if (!raw) throw new Error('Missing set-cookie');
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(raw);
  if (!match) throw new Error('Missing session cookie');
  return `${SESSION_COOKIE_NAME}=${match[1]}`;
}

async function request(
  app: ReturnType<typeof createApp>,
  env: WorkerEnv,
  method: string,
  path: string,
  body?: unknown,
  cookie?: string,
): Promise<Response> {
  return app.request(
    path,
    {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    env,
  );
}

async function registerOwner(app: ReturnType<typeof createApp>, env: WorkerEnv, login = 'owner-1') {
  const res = await request(app, env, 'POST', '/api/auth/register-owner', {
    familyName: 'Test Family',
    displayName: 'Owner One',
    login,
    password: 'password123',
    language: 'uz',
    ...TURNSTILE,
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as {
    user: { memberId: string; familyId: string; familyCode: string; role: string };
    recoveryCodes: string[];
  };
  return { body, cookie: extractCookie(res) };
}

describe('family lifecycle and member credentials', () => {
  it('soft-deletes a family, blocks access, supports restore, and does not reveal status without valid credentials', async () => {
    const env = makeTestEnv(createMockD1());
    const app = createApp();
    const { cookie } = await registerOwner(app, env);

    const wrongName = await request(
      app,
      env,
      'POST',
      '/api/family/delete',
      { password: 'password123', confirmFamilyName: 'Wrong Family' },
      cookie,
    );
    expect(wrongName.status).toBe(400);

    const deleted = await request(
      app,
      env,
      'POST',
      '/api/family/delete',
      { password: 'password123', confirmFamilyName: 'Test Family' },
      cookie,
    );
    expect(deleted.status).toBe(200);
    const deletedBody = (await deleted.json()) as { ok: boolean; purgeAfter: string | null };
    expect(deletedBody.ok).toBe(true);
    expect(deletedBody.purgeAfter).toBeTruthy();

    const meAfterDelete = await request(app, env, 'GET', '/api/auth/me', undefined, cookie);
    expect(meAfterDelete.status).toBe(401);

    const wrongPassword = await request(app, env, 'POST', '/api/auth/login', {
      login: 'owner-1',
      password: 'wrong-password',
      ...TURNSTILE,
    });
    expect(wrongPassword.status).toBe(401);

    const pending = await request(app, env, 'POST', '/api/auth/login', {
      login: 'owner-1',
      password: 'password123',
      ...TURNSTILE,
    });
    expect(pending.status).toBe(403);
    const pendingBody = (await pending.json()) as { code: string; canRestore: boolean };
    expect(pendingBody.code).toBe('family_pending_deletion');
    expect(pendingBody.canRestore).toBe(true);

    const restored = await request(app, env, 'POST', '/api/auth/restore-family', {
      login: 'owner-1',
      password: 'password123',
      ...TURNSTILE,
    });
    expect(restored.status).toBe(200);
    const restoredCookie = extractCookie(restored);
    const meAfterRestore = await request(app, env, 'GET', '/api/auth/me', undefined, restoredCookie);
    expect(meAfterRestore.status).toBe(200);
  });

  it('sets a member login at invite, supports password join/login, and transfers ownership', async () => {
    const env = makeTestEnv(createMockD1());
    const app = createApp();
    const { cookie: ownerCookie } = await registerOwner(app, env);

    const invite = await request(
      app,
      env,
      'POST',
      '/api/family/members',
      { displayName: 'Madina', role: 'member', viewScope: 'family', login: 'madina.login' },
      ownerCookie,
    );
    expect(invite.status).toBe(201);
    const inviteBody = (await invite.json()) as {
      member: { id: string };
      inviteToken: string;
    };

    const joined = await request(app, env, 'POST', '/api/auth/join', {
      token: inviteBody.inviteToken,
      password: 'madina-pass-123',
    });
    expect(joined.status).toBe(200);
    const memberCookie = extractCookie(joined);

    const login = await request(app, env, 'POST', '/api/auth/login', {
      login: 'madina.login',
      password: 'madina-pass-123',
      ...TURNSTILE,
    });
    expect(login.status).toBe(200);

    const transfer = await request(
      app,
      env,
      'POST',
      '/api/family/transfer-ownership',
      { targetMemberId: inviteBody.member.id, password: 'password123' },
      ownerCookie,
    );
    expect(transfer.status).toBe(200);
    const transferBody = (await transfer.json()) as {
      user: { role: string };
      newOwner: { role: string };
      recoveryCodes: string[];
    };
    expect(transferBody.user.role).toBe('admin');
    expect(transferBody.newOwner.role).toBe('owner');
    expect(transferBody.recoveryCodes).toHaveLength(6);

    const oldOwnerMe = await request(app, env, 'GET', '/api/auth/me', undefined, ownerCookie);
    expect(((await oldOwnerMe.json()) as { user: { role: string } }).user.role).toBe('admin');
    const newOwnerMe = await request(app, env, 'GET', '/api/auth/me', undefined, memberCookie);
    expect(((await newOwnerMe.json()) as { user: { role: string } }).user.role).toBe('owner');

    const secondTransfer = await request(
      app,
      env,
      'POST',
      '/api/family/transfer-ownership',
      { targetMemberId: inviteBody.member.id, password: 'password123' },
      ownerCookie,
    );
    expect(secondTransfer.status).toBe(403);
  });

  it('lets a member choose login and password on the join page and blocks transfer to a PIN-only member', async () => {
    const env = makeTestEnv(createMockD1());
    const app = createApp();
    const { cookie: ownerCookie } = await registerOwner(app, env, 'owner-2');

    const invite = await request(
      app,
      env,
      'POST',
      '/api/family/members',
      { displayName: 'Aziz', role: 'member', viewScope: 'family' },
      ownerCookie,
    );
    const inviteBody = (await invite.json()) as {
      member: { id: string };
      inviteToken: string;
    };

    const joined = await request(app, env, 'POST', '/api/auth/join', {
      token: inviteBody.inviteToken,
      login: 'aziz.login',
      password: 'aziz-pass-123',
    });
    expect(joined.status).toBe(200);
    const login = await request(app, env, 'POST', '/api/auth/login', {
      login: 'aziz.login',
      password: 'aziz-pass-123',
      ...TURNSTILE,
    });
    expect(login.status).toBe(200);

    const pinOnlyInvite = await request(
      app,
      env,
      'POST',
      '/api/family/members',
      { displayName: 'Dilnoza', role: 'member', viewScope: 'family' },
      ownerCookie,
    );
    const pinOnlyBody = (await pinOnlyInvite.json()) as {
      member: { id: string };
      inviteToken: string;
    };
    const pinJoined = await request(app, env, 'POST', '/api/auth/join', {
      token: pinOnlyBody.inviteToken,
      pin: '1234',
    });
    expect(pinJoined.status).toBe(200);

    const transfer = await request(
      app,
      env,
      'POST',
      '/api/family/transfer-ownership',
      { targetMemberId: pinOnlyBody.member.id, password: 'password123' },
      ownerCookie,
    );
    expect(transfer.status).toBe(409);
    expect(((await transfer.json()) as { code?: string }).code).toBe('target_missing_credentials');
  });
});
