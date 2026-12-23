import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/worker/index';
import type { WorkerEnv } from '../../src/worker/env';
import { SESSION_COOKIE_NAME } from '../../src/worker/middleware/auth';
import type { SyncOperation, SyncPullResponse, SyncPushResponse } from '../../src/shared/types';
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

async function request(app: ReturnType<typeof createApp>, env: WorkerEnv, method: string, path: string, body?: unknown, cookie?: string): Promise<Response> {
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

async function setup(app: ReturnType<typeof createApp>, env: WorkerEnv) {
  const reg = await request(app, env, 'POST', '/api/auth/register-owner', {
    familyName: 'Sync Family',
    displayName: 'Owner',
    login: 'sync-owner',
    password: 'password123',
    language: 'uz',
    ...TURNSTILE,
  });
  expect(reg.status).toBe(201);
  const cookie = extractCookie(reg);
  const body = (await reg.json()) as { user: { memberId: string; familyId: string } };
  const pull = await request(app, env, 'GET', '/api/sync/pull', undefined, cookie);
  const pullBody = (await pull.json()) as SyncPullResponse;
  return { cookie, user: body.user, pull: pullBody };
}

async function push(app: ReturnType<typeof createApp>, env: WorkerEnv, cookie: string, ops: SyncOperation[]) {
  const res = await request(app, env, 'POST', '/api/sync/push', { ops }, cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as SyncPushResponse;
}

async function pull(app: ReturnType<typeof createApp>, env: WorkerEnv, cookie: string, since?: string) {
  const res = await request(app, env, 'GET', since ? `/api/sync/pull?since=${encodeURIComponent(since)}` : '/api/sync/pull', undefined, cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as SyncPullResponse;
}

describe('versioned sync, new entities, and server guards', () => {
  it('rejects stale baseVersion updates, accepts matching versions, and syncs preferences and rate overrides', async () => {
    const env = makeTestEnv(createMockD1());
    const app = createApp();
    const { cookie, user, pull: initial } = await setup(app, env);
    const category = initial.categories[0];
    expect(category).toBeTruthy();
    const selfMember = initial.members.find((m) => m.id === user.memberId);
    expect(selfMember).toBeTruthy();
    const now = '2026-12-21T10:00:00.000Z';

    const categoryOp = (opId: string, baseVersion: string, name: string): SyncOperation => ({
      opId,
      entityType: 'category',
      entityId: category.id,
      action: 'upsert',
      payload: { ...category, name, updatedAt: now, familyId: user.familyId },
      clientUpdatedAt: now,
      baseVersion,
    });
    const first = await push(app, env, cookie, [categoryOp('cat-1', category.serverUpdatedAt!, 'Renamed')]);
    expect(first.results).toEqual([{ opId: 'cat-1', status: 'applied' }]);
    const stale = await push(app, env, cookie, [categoryOp('cat-2', category.serverUpdatedAt!, 'Stale')]);
    expect(stale.results[0]?.status).toBe('conflict');
    const fresh = await push(app, env, cookie, [categoryOp('cat-3', first.serverCursor, 'Fresh')]);
    expect(fresh.results[0]?.status).toBe('applied');

    const ratePush = await push(app, env, cookie, [
      {
        opId: 'rate-1',
        entityType: 'rate_override',
        entityId: 'USD',
        action: 'upsert',
        payload: { currency: 'USD', rateToUzs: 13000, updatedAt: now, deletedAt: null },
        clientUpdatedAt: now,
        baseVersion: null,
      },
    ]);
    expect(ratePush.results[0]?.status).toBe('applied');
    const afterRate = await pull(app, env, cookie);
    const usdOverride = afterRate.rateOverrides?.find((row) => row.currency === 'USD');
    expect(usdOverride?.rateToUzs).toBe(13000);
    expect(Array.isArray(afterRate.cbuRates)).toBe(true);
    const rateDelete = await push(app, env, cookie, [
      {
        opId: 'rate-2',
        entityType: 'rate_override',
        entityId: 'USD',
        action: 'delete',
        payload: { updatedAt: '2026-12-21T10:05:00.000Z', deletedAt: '2026-12-21T10:05:00.000Z' },
        clientUpdatedAt: '2026-12-21T10:05:00.000Z',
        baseVersion: usdOverride?.serverUpdatedAt ?? null,
      },
    ]);
    expect(rateDelete.results[0]?.status).toBe('applied');

    const prefPush = await push(app, env, cookie, [
      {
        opId: 'pref-1',
        entityType: 'member_preferences',
        entityId: user.memberId,
        action: 'upsert',
        payload: { memberId: user.memberId, language: 'ru', theme: 'dark', updatedAt: now },
        clientUpdatedAt: now,
        baseVersion: selfMember!.serverUpdatedAt!,
      },
      {
        opId: 'pref-2',
        entityType: 'member_preferences',
        entityId: 'someone-else',
        action: 'upsert',
        payload: { memberId: 'someone-else', language: 'en', theme: 'light', updatedAt: now },
        clientUpdatedAt: now,
        baseVersion: null,
      },
    ]);
    expect(prefPush.results[0]?.status).toBe('applied');
    expect(prefPush.results[1]?.status).toBe('rejected');
    const afterPrefs = await pull(app, env, cookie);
    const updatedSelf = afterPrefs.members.find((m) => m.id === user.memberId);
    expect(updatedSelf?.locale).toBe('ru');
    expect(updatedSelf?.theme).toBe('dark');
  });

  it('rejects debt overpayments, debt total reductions below paid, and over-withdrawals from goals', async () => {
    const env = makeTestEnv(createMockD1());
    const app = createApp();
    const { cookie, user } = await setup(app, env);
    const now = '2026-12-21T11:00:00.000Z';
    const debtId = 'debt-guard-1';
    const debt = {
      id: debtId,
      familyId: user.familyId,
      kind: 'i_owe',
      debtType: 'personal',
      counterpartyName: 'Lender',
      title: 'Loan',
      totalAmountMinor: 10000000,
      currency: 'UZS',
      paidAmountMinor: 0,
      installmentMonths: null,
      monthlyPaymentMinor: null,
      dueDate: null,
      nextPaymentDate: null,
      status: 'active',
      note: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    const created = await push(app, env, cookie, [
      {
        opId: 'debt-1',
        entityType: 'debt',
        entityId: debtId,
        action: 'upsert',
        payload: debt,
        clientUpdatedAt: now,
        baseVersion: null,
      },
    ]);
    expect(created.results[0]?.status).toBe('applied');

    const payment = (id: string, applied: number, amount: number): SyncOperation => ({
      opId: id,
      entityType: 'debt_payment',
      entityId: id,
      action: 'upsert',
      payload: {
        id,
        familyId: user.familyId,
        debtId,
        memberId: user.memberId,
        amountMinor: amount,
        currency: 'UZS',
        rateToUzs: 1,
        appliedParentAmountMinor: applied,
        paidOn: '2026-12-21',
        linkedTransactionId: null,
        note: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      clientUpdatedAt: now,
      baseVersion: null,
    });
    const payments = await push(app, env, cookie, [
      payment('pay-1', 5000000, 5000000),
      payment('pay-2', 6000000, 6000000),
    ]);
    expect(payments.results[0]?.status).toBe('applied');
    expect(payments.results[1]?.status).toBe('rejected');
    expect(payments.results[1]?.reason).toContain('remaining debt');

    const reduction = await push(app, env, cookie, [
      {
        opId: 'debt-2',
        entityType: 'debt',
        entityId: debtId,
        action: 'upsert',
        payload: { ...debt, totalAmountMinor: 4000000, updatedAt: now },
        clientUpdatedAt: now,
        baseVersion: payments.serverCursor,
      },
    ]);
    expect(reduction.results[0]?.status).toBe('rejected');
    expect(reduction.results[0]?.reason).toContain('paid amount');

    const goalId = 'goal-guard-1';
    const goal = {
      id: goalId,
      familyId: user.familyId,
      title: 'Holiday',
      targetAmountMinor: 10000000,
      currency: 'UZS',
      currentAmountMinor: 0,
      targetDate: null,
      status: 'active',
      note: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    const goalCreated = await push(app, env, cookie, [
      {
        opId: 'goal-1',
        entityType: 'savings_goal',
        entityId: goalId,
        action: 'upsert',
        payload: goal,
        clientUpdatedAt: now,
        baseVersion: null,
      },
    ]);
    expect(goalCreated.results[0]?.status).toBe('applied');
    const contribution = (id: string, direction: 'deposit' | 'withdraw', amount: number): SyncOperation => ({
      opId: id,
      entityType: 'goal_contribution',
      entityId: id,
      action: 'upsert',
      payload: {
        id,
        familyId: user.familyId,
        goalId,
        memberId: user.memberId,
        direction,
        amountMinor: amount,
        currency: 'UZS',
        rateToUzs: 1,
        appliedParentAmountMinor: amount,
        contributedOn: '2026-12-21',
        linkedTransactionId: null,
        note: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      clientUpdatedAt: now,
      baseVersion: null,
    });
    const contributions = await push(app, env, cookie, [
      contribution('contrib-1', 'withdraw', 100000),
      contribution('contrib-2', 'deposit', 500000),
    ]);
    expect(contributions.results[0]?.status).toBe('rejected');
    expect(contributions.results[1]?.status).toBe('applied');
  });
});
