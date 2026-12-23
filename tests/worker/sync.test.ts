import { describe, it, expect, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createApp } from '../../src/worker/index';
import type { WorkerEnv } from '../../src/worker/env';
import { createDb } from '../../src/worker/db/client';
import {
  budgets,
  categories,
  cbuExchangeRates,
  debtPayments,
  debts,
  goalContributions,
  savingsGoals,
  syncProcessedOps,
  transactions,
} from '../../src/worker/db/schema';
import { SESSION_COOKIE_NAME } from '../../src/worker/middleware/auth';
import type {
  SyncOperation,
  SyncPullResponse,
  SyncPushResponse,
} from '../../src/shared/types';
import { createMockD1 } from '../helpers/mock-d1';

function makeTestEnv(d1: D1Database): WorkerEnv {
  return {
    DB: d1,
    ASSETS: {
      fetch: async () => new Response('Not found', { status: 404 }),
    } as unknown as Fetcher,
    TURNSTILE_SECRET_KEY: 'test-bypass',
    TURNSTILE_BYPASS_IN_TEST: 'true',
  };
}

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie');
  if (!setCookie) throw new Error('Missing set-cookie header');
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  if (!match) throw new Error('Missing session cookie');
  return `${SESSION_COOKIE_NAME}=${match[1]}`;
}

async function jsonRequest(
  app: ReturnType<typeof createApp>,
  method: string,
  path: string,
  body: unknown,
  env: WorkerEnv,
  cookie?: string,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (cookie) {
    headers.Cookie = cookie;
  }
  return app.request(
    path,
    {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    env,
  );
}

interface TestActor {
  memberId: string;
  familyId: string;
  cookie: string;
}

async function setupFamily(
  app: ReturnType<typeof createApp>,
  env: WorkerEnv,
  login: string,
  familyName: string,
): Promise<{ owner: TestActor; categories: Array<{ id: string; type: string; i18nKey: string | null }> }> {
  const regRes = await jsonRequest(
    app,
    'POST',
    '/api/auth/register-owner',
    {
      familyName,
      displayName: `${familyName} Owner`,
      login,
      password: 'password123',
      language: 'uz',
      turnstileToken: 'bypass-ok',
    },
    env,
  );
  expect(regRes.status).toBe(201);
  const ownerCookie = extractSessionCookie(regRes);
  const { user } = (await regRes.json()) as {
    user: { memberId: string; familyId: string };
  };

  const db = createDb(env.DB);
  const cats = await db
    .select({
      id: categories.id,
      type: categories.type,
      i18nKey: categories.i18nKey,
    })
    .from(categories)
    .where(eq(categories.familyId, user.familyId));

  return {
    owner: {
      memberId: user.memberId,
      familyId: user.familyId,
      cookie: ownerCookie,
    },
    categories: cats,
  };
}

async function inviteAndJoin(
  app: ReturnType<typeof createApp>,
  env: WorkerEnv,
  ownerCookie: string,
  familyId: string,
  opts: { displayName: string; role: 'member' | 'admin'; viewScope: 'family' | 'own' },
): Promise<TestActor> {
  const invRes = await jsonRequest(
    app,
    'POST',
    '/api/family/members',
    opts,
    env,
    ownerCookie,
  );
  expect(invRes.status).toBe(201);
  const invBody = (await invRes.json()) as {
    member: { id: string };
    inviteToken: string;
  };

  const joinRes = await jsonRequest(
    app,
    'POST',
    '/api/auth/join',
    { token: invBody.inviteToken, pin: '4829' },
    env,
  );
  expect(joinRes.status).toBe(200);
  return {
    memberId: invBody.member.id,
    familyId,
    cookie: extractSessionCookie(joinRes),
  };
}

describe('server sync engine (/api/sync/push & /api/sync/pull)', () => {
  it('push is idempotent on duplicate op_id (returns status: duplicate and writes only once)', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const famA = await setupFamily(app, env, 'sync-idemp-a', 'IdempA');
    const famB = await setupFamily(app, env, 'sync-idemp-b', 'IdempB');
    const expenseCat = famA.categories.find((c) => c.type === 'expense')!;
    const ts = '2026-12-14T10:00:00.000Z';

    const op: SyncOperation = {
      opId: 'op-idemp-1',
      entityType: 'transaction',
      entityId: 'tx-idemp-1',
      action: 'upsert',
      clientUpdatedAt: ts,
      payload: {
        id: 'tx-idemp-1',
        memberId: famA.owner.memberId,
        type: 'expense',
        amountMinor: 4500000,
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 4500000,
        categoryId: expenseCat.id,
        occurredOn: '2026-12-14',
        note: 'Non va choy',
        paymentMethod: 'cash',
        sourceType: 'manual',
        sourceId: null,
        createdAt: ts,
        updatedAt: ts,
        deletedAt: null,
      },
    };

    // First push (also duplicate opId in the same batch) -> first applied, second duplicate
    const push1 = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      { ops: [op, op] },
      env,
      famA.owner.cookie,
    );
    expect(push1.status).toBe(200);
    const body1 = (await push1.json()) as SyncPushResponse;
    expect(body1.results).toEqual([
      { opId: 'op-idemp-1', status: 'applied' },
      { opId: 'op-idemp-1', status: 'duplicate' },
    ]);
    expect(Number.isFinite(Date.parse(body1.serverCursor))).toBe(true);

    // Retry push with same opId -> duplicate
    const push2 = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      { ops: [op] },
      env,
      famA.owner.cookie,
    );
    expect(push2.status).toBe(200);
    const body2 = (await push2.json()) as SyncPushResponse;
    // The repeated answer names the version the first one made, in case that answer was lost
    expect(body2.results).toEqual([
      {
        opId: 'op-idemp-1',
        status: 'duplicate',
        serverUpdatedAt: (body1.results[0] as { serverUpdatedAt?: string }).serverUpdatedAt ?? body1.serverCursor,
      },
    ]);

    const db = createDb(d1);
    const rows = await db
      .select()
      .from(transactions)
      .where(eq(transactions.familyId, famA.owner.familyId));
    expect(rows).toHaveLength(1);
    const processedRows = await db
      .select()
      .from(syncProcessedOps)
      .where(eq(syncProcessedOps.familyId, famA.owner.familyId));
    expect(processedRows).toHaveLength(1);

    // Another family reusing the same opId must be rejected without leaking or crashing
    const famBExpenseCat = famB.categories.find((c) => c.type === 'expense')!;
    const crossOpRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            ...op,
            entityId: 'tx-idemp-b',
            payload: {
              ...op.payload,
              id: 'tx-idemp-b',
              memberId: famB.owner.memberId,
              categoryId: famBExpenseCat.id,
            },
          },
        ],
      },
      env,
      famB.owner.cookie,
    );
    expect(crossOpRes.status).toBe(200);
    const crossOpBody = (await crossOpRes.json()) as SyncPushResponse;
    expect(crossOpBody.results[0].status).toBe('rejected');
  });

  it('push rejects spoofed family_id and cross-family entity_id without overwriting or leaking', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const famA = await setupFamily(app, env, 'tenant-a', 'FamilyA');
    const famB = await setupFamily(app, env, 'tenant-b', 'FamilyB');
    const catA = famA.categories.find((c) => c.type === 'expense')!;
    const catB = famB.categories.find((c) => c.type === 'expense')!;
    const ts = '2026-12-14T10:05:00.000Z';

    // Family B creates a transaction, debt, goal, and recurring template
    const famBSeed = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'b-tx-op',
            entityType: 'transaction',
            entityId: 'b-tx-1',
            action: 'upsert',
            clientUpdatedAt: ts,
            payload: {
              id: 'b-tx-1',
              memberId: famB.owner.memberId,
              type: 'expense',
              amountMinor: 100000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 100000,
              categoryId: catB.id,
              occurredOn: '2026-12-14',
              note: 'Secret B',
              sourceType: 'manual',
              createdAt: ts,
              updatedAt: ts,
              deletedAt: null,
            },
          },
          {
            opId: 'b-debt-op',
            entityType: 'debt',
            entityId: 'b-debt-1',
            action: 'upsert',
            clientUpdatedAt: ts,
            payload: {
              id: 'b-debt-1',
              kind: 'i_owe',
              debtType: 'personal',
              counterpartyName: 'Ali',
              title: 'B Debt',
              totalAmountMinor: 5000,
              currency: 'USD',
              paidAmountMinor: 0,
              status: 'active',
              createdAt: ts,
              updatedAt: ts,
              deletedAt: null,
            },
          },
          {
            opId: 'b-goal-op',
            entityType: 'savings_goal',
            entityId: 'b-goal-1',
            action: 'upsert',
            clientUpdatedAt: ts,
            payload: {
              id: 'b-goal-1',
              title: 'B Goal',
              targetAmountMinor: 10000,
              currentAmountMinor: 0,
              currency: 'USD',
              status: 'active',
              createdAt: ts,
              updatedAt: ts,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      famB.owner.cookie,
    );
    expect(famBSeed.status).toBe(200);

    // Family A attempts:
    // 1. Spoofed familyId in payload
    // 2. Overwrite Family B's existing transaction ID ('b-tx-1')
    // 3. Delete Family B's existing transaction ID ('b-tx-1') vs deleting a nonexistent ID ('nonexistent-tx')
    // 4. Cross-family FK injection (categoryId from B, debtId from B, goalId from B, memberId from B)
    // 5. One valid op in the same batch (must still succeed!)
    const tsAttack = '2026-12-14T11:00:00.000Z';
    const attackRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'atk-spoof-fam',
            entityType: 'transaction',
            entityId: 'a-tx-spoof',
            action: 'upsert',
            clientUpdatedAt: tsAttack,
            payload: {
              id: 'a-tx-spoof',
              familyId: famB.owner.familyId,
              memberId: famA.owner.memberId,
              type: 'expense',
              amountMinor: 50000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 50000,
              categoryId: catA.id,
              occurredOn: '2026-12-14',
              createdAt: tsAttack,
              updatedAt: tsAttack,
              deletedAt: null,
            },
          },
          {
            opId: 'atk-cross-entity',
            entityType: 'transaction',
            entityId: 'b-tx-1',
            action: 'upsert',
            clientUpdatedAt: tsAttack,
            payload: {
              id: 'b-tx-1',
              memberId: famA.owner.memberId,
              type: 'expense',
              amountMinor: 999,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 999,
              categoryId: catA.id,
              occurredOn: '2026-12-14',
              note: 'Overwritten',
              createdAt: tsAttack,
              updatedAt: tsAttack,
              deletedAt: null,
            },
          },
          {
            opId: 'atk-cross-delete',
            entityType: 'transaction',
            entityId: 'b-tx-1',
            action: 'delete',
            clientUpdatedAt: tsAttack,
            payload: {},
          },
          {
            opId: 'atk-nonexistent-delete',
            entityType: 'transaction',
            entityId: 'nonexistent-tx',
            action: 'delete',
            clientUpdatedAt: tsAttack,
            payload: {},
          },
          {
            opId: 'atk-fk-cat',
            entityType: 'transaction',
            entityId: 'a-tx-bad-cat',
            action: 'upsert',
            clientUpdatedAt: tsAttack,
            payload: {
              id: 'a-tx-bad-cat',
              memberId: famA.owner.memberId,
              type: 'expense',
              amountMinor: 1000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 1000,
              categoryId: catB.id,
              occurredOn: '2026-12-14',
              createdAt: tsAttack,
              updatedAt: tsAttack,
              deletedAt: null,
            },
          },
          {
            opId: 'atk-fk-debt',
            entityType: 'debt_payment',
            entityId: 'a-dp-bad',
            action: 'upsert',
            clientUpdatedAt: tsAttack,
            payload: {
              id: 'a-dp-bad',
              debtId: 'b-debt-1',
              memberId: famA.owner.memberId,
              amountMinor: 1000,
              currency: 'USD',
              rateToUzs: 12800,
              appliedParentAmountMinor: 1000,
              paidOn: '2026-12-14',
              createdAt: tsAttack,
              updatedAt: tsAttack,
              deletedAt: null,
            },
          },
          {
            opId: 'atk-fk-goal',
            entityType: 'goal_contribution',
            entityId: 'a-gc-bad',
            action: 'upsert',
            clientUpdatedAt: tsAttack,
            payload: {
              id: 'a-gc-bad',
              goalId: 'b-goal-1',
              memberId: famA.owner.memberId,
              direction: 'deposit',
              amountMinor: 1000,
              currency: 'USD',
              rateToUzs: 12800,
              appliedParentAmountMinor: 1000,
              contributedOn: '2026-12-14',
              createdAt: tsAttack,
              updatedAt: tsAttack,
              deletedAt: null,
            },
          },
          {
            opId: 'atk-fk-member',
            entityType: 'transaction',
            entityId: 'a-tx-bad-mem',
            action: 'upsert',
            clientUpdatedAt: tsAttack,
            payload: {
              id: 'a-tx-bad-mem',
              memberId: famB.owner.memberId,
              type: 'expense',
              amountMinor: 1000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 1000,
              categoryId: catA.id,
              occurredOn: '2026-12-14',
              createdAt: tsAttack,
              updatedAt: tsAttack,
              deletedAt: null,
            },
          },
          {
            opId: 'a-valid-op',
            entityType: 'transaction',
            entityId: 'a-tx-valid',
            action: 'upsert',
            clientUpdatedAt: tsAttack,
            payload: {
              id: 'a-tx-valid',
              memberId: famA.owner.memberId,
              type: 'expense',
              amountMinor: 2500000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 2500000,
              categoryId: catA.id,
              occurredOn: '2026-12-14',
              createdAt: tsAttack,
              updatedAt: tsAttack,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      famA.owner.cookie,
    );

    expect(attackRes.status).toBe(200);
    const attackBody = (await attackRes.json()) as SyncPushResponse;
    expect(attackBody.results).toHaveLength(9);

    for (let i = 0; i < 8; i++) {
      expect(attackBody.results[i].status).toBe('rejected');
      expect((attackBody.results[i].reason ?? '').toLowerCase()).not.toContain('family b');
      expect((attackBody.results[i].reason ?? '').toLowerCase()).not.toContain('another family');
    }
    // Generic error must not distinguish existing cross-family delete from nonexistent delete
    expect(attackBody.results[2].reason).toBe(attackBody.results[3].reason);

    expect(attackBody.results[8]).toEqual({ opId: 'a-valid-op', status: 'applied' });

    // Family B's data is completely intact
    const db = createDb(d1);
    const famBTxs = await db
      .select()
      .from(transactions)
      .where(eq(transactions.familyId, famB.owner.familyId));
    expect(famBTxs).toHaveLength(1);
    expect(famBTxs[0].note).toBe('Secret B');
    expect(famBTxs[0].amountMinor).toBe(100000);
    expect(famBTxs[0].deletedAt).toBeNull();
  });

  it("member cannot edit another member's transaction or modify budgets/categories", async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const fam = await setupFamily(app, env, 'rbac-owner', 'RbacFam');
    const memberFamily = await inviteAndJoin(app, env, fam.owner.cookie, fam.owner.familyId, {
      displayName: 'Bobur',
      role: 'member',
      viewScope: 'family',
    });
    const memberOwn = await inviteAndJoin(app, env, fam.owner.cookie, fam.owner.familyId, {
      displayName: 'Dilshod',
      role: 'member',
      viewScope: 'own',
    });

    const expCat = fam.categories.find((c) => c.type === 'expense')!;
    const ts1 = '2026-12-14T09:00:00.000Z';

    // Owner seeds a transaction, budget, debt, recurring payment + pending instance, and savings goal
    const ownerSeed = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'o-tx',
            entityType: 'transaction',
            entityId: 'tx-owner-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'tx-owner-1',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 3000000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 3000000,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              note: 'Owner expense',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
          {
            opId: 'o-budget',
            entityType: 'budget',
            entityId: 'budget-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'budget-1',
              monthKey: '2026-12',
              categoryId: expCat.id,
              limitMinor: 50000000,
              currency: 'UZS',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
          {
            opId: 'o-debt',
            entityType: 'debt',
            entityId: 'debt-rbac-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'debt-rbac-1',
              kind: 'i_owe',
              debtType: 'personal',
              counterpartyName: 'Karim',
              title: 'Loan',
              totalAmountMinor: 10000,
              currency: 'USD',
              paidAmountMinor: 0,
              status: 'active',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
          {
            opId: 'o-rec',
            entityType: 'recurring_payment',
            entityId: 'rec-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'rec-1',
              title: 'Internet',
              categoryId: expCat.id,
              expectedAmountMinor: 15000000,
              currency: 'UZS',
              frequency: 'monthly',
              dayOfMonth: 10,
              isActive: true,
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
          {
            opId: 'o-goal',
            entityType: 'savings_goal',
            entityId: 'goal-rbac-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'goal-rbac-1',
              title: 'Vacation',
              targetAmountMinor: 50000,
              currentAmountMinor: 0,
              currency: 'USD',
              status: 'active',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(ownerSeed.status).toBe(200);

    // Family-scoped member attempts forbidden mutations + allowed own mutations
    const ts2 = '2026-12-14T10:00:00.000Z';
    const famMemberRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          // Forbidden: edit owner's tx
          {
            opId: 'm-edit-owner-tx',
            entityType: 'transaction',
            entityId: 'tx-owner-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'tx-owner-1',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 100,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 100,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: ts1,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          // Forbidden: delete owner's tx
          {
            opId: 'm-del-owner-tx',
            entityType: 'transaction',
            entityId: 'tx-owner-1',
            action: 'delete',
            clientUpdatedAt: ts2,
            payload: {},
          },
          // Forbidden: create tx under another memberId
          {
            opId: 'm-create-spoof-mem',
            entityType: 'transaction',
            entityId: 'tx-spoof-mem',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'tx-spoof-mem',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 500,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 500,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          // Forbidden: mutate category, budget, debt, recurring_payment, savings_goal
          {
            opId: 'm-cat',
            entityType: 'category',
            entityId: 'cat-custom-m',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'cat-custom-m',
              type: 'expense',
              name: 'Hack',
              icon: 'Tag',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          {
            opId: 'm-budget',
            entityType: 'budget',
            entityId: 'budget-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'budget-1',
              monthKey: '2026-12',
              categoryId: expCat.id,
              limitMinor: 999999,
              currency: 'UZS',
              createdAt: ts1,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          {
            opId: 'm-debt',
            entityType: 'debt',
            entityId: 'debt-rbac-2',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'debt-rbac-2',
              kind: 'i_owe',
              debtType: 'personal',
              counterpartyName: 'X',
              title: 'X',
              totalAmountMinor: 100,
              currency: 'UZS',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          {
            opId: 'm-rec',
            entityType: 'recurring_payment',
            entityId: 'rec-2',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'rec-2',
              title: 'Gas',
              categoryId: expCat.id,
              expectedAmountMinor: 50000,
              currency: 'UZS',
              frequency: 'monthly',
              dayOfMonth: 15,
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          {
            opId: 'm-goal',
            entityType: 'savings_goal',
            entityId: 'goal-rbac-2',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'goal-rbac-2',
              title: 'Car',
              targetAmountMinor: 100000,
              currency: 'USD',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          // Allowed: own transaction, own debt_payment, own goal_contribution, own recurring_instance confirmation
          {
            opId: 'm-own-tx',
            entityType: 'transaction',
            entityId: 'tx-member-fam-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'tx-member-fam-1',
              memberId: memberFamily.memberId,
              type: 'expense',
              amountMinor: 2000000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 2000000,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          {
            opId: 'm-own-dp',
            entityType: 'debt_payment',
            entityId: 'dp-member-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'dp-member-1',
              debtId: 'debt-rbac-1',
              memberId: memberFamily.memberId,
              amountMinor: 1000,
              currency: 'USD',
              rateToUzs: 12800,
              appliedParentAmountMinor: 1000,
              paidOn: '2026-12-14',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          {
            opId: 'm-own-gc',
            entityType: 'goal_contribution',
            entityId: 'gc-member-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'gc-member-1',
              goalId: 'goal-rbac-1',
              memberId: memberFamily.memberId,
              direction: 'deposit',
              amountMinor: 2000,
              currency: 'USD',
              rateToUzs: 12800,
              appliedParentAmountMinor: 2000,
              contributedOn: '2026-12-14',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          {
            opId: 'm-own-ri',
            entityType: 'recurring_instance',
            entityId: 'ri-member-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'ri-member-1',
              recurringId: 'rec-1',
              periodKey: '2026-12',
              status: 'paid',
              actualAmountMinor: 15000000,
              paidOn: '2026-12-14',
              paidByMemberId: memberFamily.memberId,
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      memberFamily.cookie,
    );
    expect(famMemberRes.status).toBe(200);
    const famMemberBody = (await famMemberRes.json()) as SyncPushResponse;
    for (let i = 0; i < 8; i++) {
      expect(famMemberBody.results[i].status).toBe('rejected');
    }
    for (let i = 8; i < 12; i++) {
      expect(famMemberBody.results[i].status).toBe('applied');
    }

    // Own-scoped member can ONLY push own transactions, rejects debt_payment / goal_contribution / recurring_instance / budget
    const ownMemberRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'own-tx-ok',
            entityType: 'transaction',
            entityId: 'tx-member-own-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'tx-member-own-1',
              memberId: memberOwn.memberId,
              type: 'expense',
              amountMinor: 1000000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 1000000,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          {
            opId: 'own-dp-rej',
            entityType: 'debt_payment',
            entityId: 'dp-own-bad',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'dp-own-bad',
              debtId: 'debt-rbac-1',
              memberId: memberOwn.memberId,
              amountMinor: 500,
              currency: 'USD',
              rateToUzs: 12800,
              appliedParentAmountMinor: 500,
              paidOn: '2026-12-14',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          {
            opId: 'own-gc-rej',
            entityType: 'goal_contribution',
            entityId: 'gc-own-bad',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'gc-own-bad',
              goalId: 'goal-rbac-1',
              memberId: memberOwn.memberId,
              direction: 'deposit',
              amountMinor: 500,
              currency: 'USD',
              rateToUzs: 12800,
              appliedParentAmountMinor: 500,
              contributedOn: '2026-12-14',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          {
            opId: 'own-ri-rej',
            entityType: 'recurring_instance',
            entityId: 'ri-own-bad',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'ri-own-bad',
              recurringId: 'rec-1',
              periodKey: '2026-12',
              status: 'paid',
              paidByMemberId: memberOwn.memberId,
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      memberOwn.cookie,
    );
    expect(ownMemberRes.status).toBe(200);
    const ownMemberBody = (await ownMemberRes.json()) as SyncPushResponse;
    expect(ownMemberBody.results.map((r) => r.status)).toEqual([
      'applied',
      'rejected',
      'rejected',
      'rejected',
    ]);

    // Verify Owner's budget and transaction were untouched
    const db = createDb(d1);
    const [budgetRow] = await db
      .select()
      .from(budgets)
      .where(eq(budgets.id, 'budget-1'));
    expect(budgetRow.limitMinor).toBe(50000000);
  });

  it("pull with view_scope='own' hides other members' transactions, budgets, debts, and goals", async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const fam = await setupFamily(app, env, 'scope-owner', 'ScopeFam');
    const memberFamily = await inviteAndJoin(app, env, fam.owner.cookie, fam.owner.familyId, {
      displayName: 'Kamola',
      role: 'member',
      viewScope: 'family',
    });
    const memberOwn = await inviteAndJoin(app, env, fam.owner.cookie, fam.owner.familyId, {
      displayName: 'Jasur',
      role: 'member',
      viewScope: 'own',
    });
    const expCat = fam.categories.find((c) => c.type === 'expense')!;
    const ts = '2026-12-14T10:00:00.000Z';

    await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'sc-tx-owner',
            entityType: 'transaction',
            entityId: 'sc-tx-1',
            action: 'upsert',
            clientUpdatedAt: ts,
            payload: {
              id: 'sc-tx-1',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 10000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 10000,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: ts,
              updatedAt: ts,
              deletedAt: null,
            },
          },
          {
            opId: 'sc-tx-own',
            entityType: 'transaction',
            entityId: 'sc-tx-2',
            action: 'upsert',
            clientUpdatedAt: ts,
            payload: {
              id: 'sc-tx-2',
              memberId: memberOwn.memberId,
              type: 'expense',
              amountMinor: 20000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 20000,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: ts,
              updatedAt: ts,
              deletedAt: null,
            },
          },
          {
            opId: 'sc-budget',
            entityType: 'budget',
            entityId: 'sc-budget-1',
            action: 'upsert',
            clientUpdatedAt: ts,
            payload: {
              id: 'sc-budget-1',
              monthKey: '2026-12',
              categoryId: expCat.id,
              limitMinor: 100000,
              currency: 'UZS',
              createdAt: ts,
              updatedAt: ts,
              deletedAt: null,
            },
          },
          {
            opId: 'sc-debt',
            entityType: 'debt',
            entityId: 'sc-debt-1',
            action: 'upsert',
            clientUpdatedAt: ts,
            payload: {
              id: 'sc-debt-1',
              kind: 'i_owe',
              debtType: 'personal',
              counterpartyName: 'A',
              title: 'D',
              totalAmountMinor: 5000,
              currency: 'USD',
              createdAt: ts,
              updatedAt: ts,
              deletedAt: null,
            },
          },
          {
            opId: 'sc-goal',
            entityType: 'savings_goal',
            entityId: 'sc-goal-1',
            action: 'upsert',
            clientUpdatedAt: ts,
            payload: {
              id: 'sc-goal-1',
              title: 'G',
              targetAmountMinor: 5000,
              currency: 'USD',
              createdAt: ts,
              updatedAt: ts,
              deletedAt: null,
            },
          },
          {
            opId: 'sc-rec',
            entityType: 'recurring_payment',
            entityId: 'sc-rec-1',
            action: 'upsert',
            clientUpdatedAt: ts,
            payload: {
              id: 'sc-rec-1',
              title: 'R',
              categoryId: expCat.id,
              expectedAmountMinor: 5000,
              currency: 'UZS',
              frequency: 'monthly',
              dayOfMonth: 5,
              createdAt: ts,
              updatedAt: ts,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );

    // Pull as own-scoped member
    const ownPullRes = await jsonRequest(app, 'GET', '/api/sync/pull', undefined, env, memberOwn.cookie);
    expect(ownPullRes.status).toBe(200);
    const ownPull = (await ownPullRes.json()) as SyncPullResponse;

    expect(ownPull.fullBootstrap).toBe(true);
    expect(ownPull.transactions.map((t) => t.id)).toEqual(['sc-tx-2']);
    expect(ownPull.members.map((m) => m.id)).toEqual([memberOwn.memberId]);
    expect(ownPull.categories).toHaveLength(18);
    expect(ownPull.rates).toHaveLength(4);
    expect(ownPull.budgets).toEqual([]);
    expect(ownPull.debts).toEqual([]);
    expect(ownPull.debtPayments).toEqual([]);
    expect(ownPull.recurringPayments).toEqual([]);
    expect(ownPull.recurringInstances).toEqual([]);
    expect(ownPull.savingsGoals).toEqual([]);
    expect(ownPull.goalContributions).toEqual([]);
    expect('passwordHash' in (ownPull.members[0] as unknown as Record<string, unknown>)).toBe(false);
    expect('pinHash' in (ownPull.members[0] as unknown as Record<string, unknown>)).toBe(false);

    // Pull as family-scoped member sees everything
    const famPullRes = await jsonRequest(app, 'GET', '/api/sync/pull', undefined, env, memberFamily.cookie);
    expect(famPullRes.status).toBe(200);
    const famPull = (await famPullRes.json()) as SyncPullResponse;
    expect(famPull.transactions).toHaveLength(2);
    expect(famPull.members).toHaveLength(3);
    expect(famPull.budgets).toHaveLength(1);
    expect(famPull.debts).toHaveLength(1);
    expect(famPull.savingsGoals).toHaveLength(1);
    expect(famPull.recurringPayments).toHaveLength(1);
  });

  it('concurrent offline debt payments by 2 members (USD + UZS) sum applied_parent_amount_minor, auto-settle debt, and stay settled after FX rate jump', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const db = createDb(d1);
    await db.insert(cbuExchangeRates).values([
      { currency: 'USD', rateToUzs: 12800, effectiveDate: '2026-12-14', updatedAt: '2026-12-14T04:00:00Z' },
      { currency: 'EUR', rateToUzs: 13900, effectiveDate: '2026-12-14', updatedAt: '2026-12-14T04:00:00Z' },
      { currency: 'RUB', rateToUzs: 130, effectiveDate: '2026-12-14', updatedAt: '2026-12-14T04:00:00Z' },
    ]);

    const fam = await setupFamily(app, env, 'debt-owner', 'DebtFam');
    const member2 = await inviteAndJoin(app, env, fam.owner.cookie, fam.owner.familyId, {
      displayName: 'Zarina',
      role: 'member',
      viewScope: 'family',
    });

    const ts1 = '2026-12-14T08:00:00.000Z';
    // Owner creates $100.00 USD debt (10000 minor)
    await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'create-usd-debt',
            entityType: 'debt',
            entityId: 'debt-usd-100',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'debt-usd-100',
              kind: 'i_owe',
              debtType: 'personal',
              counterpartyName: 'Anvar',
              title: 'Laptop Qarz',
              totalAmountMinor: 10000,
              currency: 'USD',
              paidAmountMinor: 0,
              status: 'active',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );

    const ts2 = '2026-12-14T09:00:00.000Z';
    // Member 1 (Owner) offline pays $40.00 USD -> appliedParentAmountMinor = 4000
    const push1 = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'pay-usd-40',
            entityType: 'debt_payment',
            entityId: 'dp-usd-40',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'dp-usd-40',
              debtId: 'debt-usd-100',
              memberId: fam.owner.memberId,
              amountMinor: 4000,
              currency: 'USD',
              rateToUzs: 12800,
              appliedParentAmountMinor: 4000,
              paidOn: '2026-12-14',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(push1.status).toBe(200);
    const push1Body = (await push1.json()) as SyncPushResponse;
    expect(push1Body.recomputedParents?.debts[0].paidAmountMinor).toBe(4000);
    expect(push1Body.recomputedParents?.debts[0].status).toBe('active');

    // Member 2 offline pays 768,000 UZS (76800000 minor) -> frozen appliedParentAmountMinor = 6000 ($60.00 at 12800)
    const ts3 = '2026-12-14T09:05:00.000Z';
    const push2 = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'pay-uzs-60usd',
            entityType: 'debt_payment',
            entityId: 'dp-uzs-60',
            action: 'upsert',
            clientUpdatedAt: ts3,
            payload: {
              id: 'dp-uzs-60',
              debtId: 'debt-usd-100',
              memberId: member2.memberId,
              amountMinor: 76800000,
              currency: 'UZS',
              rateToUzs: 1,
              appliedParentAmountMinor: 6000,
              paidOn: '2026-12-14',
              createdAt: ts3,
              updatedAt: ts3,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      member2.cookie,
    );
    expect(push2.status).toBe(200);
    const push2Body = (await push2.json()) as SyncPushResponse;
    expect(push2Body.recomputedParents?.debts[0].paidAmountMinor).toBe(10000);
    expect(push2Body.recomputedParents?.debts[0].status).toBe('settled');

    // Stale LWW debt edit carrying paidAmountMinor: 0 & status: 'active' must NOT clobber recomputed totals!
    const ts4 = '2026-12-14T09:10:00.000Z';
    await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'stale-debt-note',
            entityType: 'debt',
            entityId: 'debt-usd-100',
            action: 'upsert',
            clientUpdatedAt: ts4,
            payload: {
              id: 'debt-usd-100',
              kind: 'i_owe',
              debtType: 'personal',
              counterpartyName: 'Anvar',
              title: 'Laptop Qarz',
              totalAmountMinor: 10000,
              currency: 'USD',
              paidAmountMinor: 0,
              status: 'active',
              note: 'Edited note while offline',
              createdAt: ts1,
              updatedAt: ts4,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );

    // USD rate jumps 20% to 15,360 UZS/USD
    const rateRes = await jsonRequest(
      app,
      'PUT',
      '/api/family/rates/USD',
      { rateToUzs: 15360 },
      env,
      fam.owner.cookie,
    );
    expect(rateRes.status).toBe(200);

    // Pull verifies debt stays settled with paidAmountMinor = 10000
    const pullRes = await jsonRequest(app, 'GET', '/api/sync/pull', undefined, env, fam.owner.cookie);
    expect(pullRes.status).toBe(200);
    const pullBody = (await pullRes.json()) as SyncPullResponse;
    const pulledDebt = pullBody.debts.find((d) => d.id === 'debt-usd-100')!;
    expect(pulledDebt.paidAmountMinor).toBe(10000);
    expect(pulledDebt.status).toBe('settled');
    expect(pulledDebt.note).toBe('Edited note while offline');
    expect(pullBody.rates.find((r) => r.currency === 'USD')?.rateToUzs).toBe(15360);

    // Deleting one payment recomputes paidAmountMinor back down and sets status = 'active'
    const ts5 = '2026-12-14T10:00:00.000Z';
    const delPaymentRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'del-dp-uzs-60',
            entityType: 'debt_payment',
            entityId: 'dp-uzs-60',
            action: 'delete',
            clientUpdatedAt: ts5,
            payload: {},
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(delPaymentRes.status).toBe(200);
    const delBody = (await delPaymentRes.json()) as SyncPushResponse;
    expect(delBody.recomputedParents?.debts[0].paidAmountMinor).toBe(4000);
    expect(delBody.recomputedParents?.debts[0].status).toBe('active');
  });

  it('goal deposit and withdraw recompute current_amount_minor and link transactions cleanly', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const fam = await setupFamily(app, env, 'goal-owner', 'GoalFam');
    const member2 = await inviteAndJoin(app, env, fam.owner.cookie, fam.owner.familyId, {
      displayName: 'Madina',
      role: 'member',
      viewScope: 'family',
    });
    const depositCat = fam.categories.find((c) => c.i18nKey === 'cat_savings_deposit')!;
    const withdrawCat = fam.categories.find((c) => c.i18nKey === 'cat_savings_withdraw')!;

    const ts1 = '2026-12-14T08:00:00.000Z';
    // Owner creates $1,000 goal (100000 minor)
    await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'goal-create',
            entityType: 'savings_goal',
            entityId: 'goal-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'goal-1',
              title: 'Yangi avtomobil',
              targetAmountMinor: 100000,
              currentAmountMinor: 0,
              currency: 'USD',
              status: 'active',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );

    // Member deposits $600 + linked expense transaction in same batch
    const ts2 = '2026-12-14T09:00:00.000Z';
    const dep1Res = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'dep-tx-1',
            entityType: 'transaction',
            entityId: 'tx-goal-dep-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'tx-goal-dep-1',
              memberId: member2.memberId,
              type: 'expense',
              amountMinor: 60000,
              currency: 'USD',
              rateToUzs: 12800,
              uzsEquivalentMinor: 768000000,
              categoryId: depositCat.id,
              occurredOn: '2026-12-14',
              sourceType: 'goal',
              sourceId: 'gc-1',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          {
            opId: 'dep-gc-1',
            entityType: 'goal_contribution',
            entityId: 'gc-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'gc-1',
              goalId: 'goal-1',
              memberId: member2.memberId,
              direction: 'deposit',
              amountMinor: 60000,
              currency: 'USD',
              rateToUzs: 12800,
              appliedParentAmountMinor: 60000,
              contributedOn: '2026-12-14',
              linkedTransactionId: 'tx-goal-dep-1',
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      member2.cookie,
    );
    expect(dep1Res.status).toBe(200);
    const dep1Body = (await dep1Res.json()) as SyncPushResponse;
    expect(dep1Body.recomputedParents?.savingsGoals[0].currentAmountMinor).toBe(60000);
    expect(dep1Body.recomputedParents?.savingsGoals[0].status).toBe('active');

    // Owner deposits $500 -> reaches $1,100 -> completed!
    const ts3 = '2026-12-14T10:00:00.000Z';
    const dep2Res = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'dep-gc-2',
            entityType: 'goal_contribution',
            entityId: 'gc-2',
            action: 'upsert',
            clientUpdatedAt: ts3,
            payload: {
              id: 'gc-2',
              goalId: 'goal-1',
              memberId: fam.owner.memberId,
              direction: 'deposit',
              amountMinor: 50000,
              currency: 'USD',
              rateToUzs: 12800,
              appliedParentAmountMinor: 50000,
              contributedOn: '2026-12-14',
              createdAt: ts3,
              updatedAt: ts3,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(dep2Res.status).toBe(200);
    const dep2Body = (await dep2Res.json()) as SyncPushResponse;
    expect(dep2Body.recomputedParents?.savingsGoals[0].currentAmountMinor).toBe(110000);
    expect(dep2Body.recomputedParents?.savingsGoals[0].status).toBe('completed');

    // Owner withdraws $200 + linked income transaction -> $900 -> active again!
    const ts4 = '2026-12-14T11:00:00.000Z';
    const wdRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'wd-tx-1',
            entityType: 'transaction',
            entityId: 'tx-goal-wd-1',
            action: 'upsert',
            clientUpdatedAt: ts4,
            payload: {
              id: 'tx-goal-wd-1',
              memberId: fam.owner.memberId,
              type: 'income',
              amountMinor: 20000,
              currency: 'USD',
              rateToUzs: 12800,
              uzsEquivalentMinor: 256000000,
              categoryId: withdrawCat.id,
              occurredOn: '2026-12-14',
              sourceType: 'goal',
              sourceId: 'gc-3',
              createdAt: ts4,
              updatedAt: ts4,
              deletedAt: null,
            },
          },
          {
            opId: 'wd-gc-3',
            entityType: 'goal_contribution',
            entityId: 'gc-3',
            action: 'upsert',
            clientUpdatedAt: ts4,
            payload: {
              id: 'gc-3',
              goalId: 'goal-1',
              memberId: fam.owner.memberId,
              direction: 'withdraw',
              amountMinor: 20000,
              currency: 'USD',
              rateToUzs: 12800,
              appliedParentAmountMinor: 20000,
              contributedOn: '2026-12-14',
              linkedTransactionId: 'tx-goal-wd-1',
              createdAt: ts4,
              updatedAt: ts4,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(wdRes.status).toBe(200);
    const wdBody = (await wdRes.json()) as SyncPushResponse;
    expect(wdBody.recomputedParents?.savingsGoals[0].currentAmountMinor).toBe(90000);
    expect(wdBody.recomputedParents?.savingsGoals[0].status).toBe('active');

    const db = createDb(d1);
    const [goalRow] = await db
      .select()
      .from(savingsGoals)
      .where(eq(savingsGoals.id, 'goal-1'));
    expect(goalRow.currentAmountMinor).toBe(90000);
    const [txRow] = await db
      .select()
      .from(transactions)
      .where(eq(transactions.id, 'tx-goal-wd-1'));
    expect(txRow.sourceType).toBe('goal');
    expect(txRow.sourceId).toBe('gc-3');
  });

  it('soft-delete tombstone propagates via incremental pull?since=... with monotonic cursor', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    // Fixed wall-clock time to prove monotonic serverCursor prevents missing same-ms updates!
    const fixedNow = new Date('2026-12-14T12:00:00.000Z');
    const app = createApp({ now: () => fixedNow });

    const fam = await setupFamily(app, env, 'tomb-owner', 'TombFam');
    const expCat = fam.categories.find((c) => c.type === 'expense')!;

    // Device 1 does initial full bootstrap pull
    const pull0Res = await jsonRequest(app, 'GET', '/api/sync/pull', undefined, env, fam.owner.cookie);
    expect(pull0Res.status).toBe(200);
    const pull0 = (await pull0Res.json()) as SyncPullResponse;
    expect(pull0.fullBootstrap).toBe(true);
    const cursor0 = pull0.serverCursor;

    // Device 1 creates tx in the exact same millisecond
    const ts1 = '2026-12-14T12:00:00.000Z';
    const pushCreate = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'tomb-create',
            entityType: 'transaction',
            entityId: 'tx-tomb-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'tx-tomb-1',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 50000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 50000,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(pushCreate.status).toBe(200);
    const pushCreateBody = (await pushCreate.json()) as SyncPushResponse;
    expect(Date.parse(pushCreateBody.serverCursor)).toBeGreaterThan(Date.parse(cursor0));

    // Device 2 incremental pull?since=cursor0 catches the new tx
    const pull1Res = await jsonRequest(
      app,
      'GET',
      `/api/sync/pull?since=${encodeURIComponent(cursor0)}`,
      undefined,
      env,
      fam.owner.cookie,
    );
    expect(pull1Res.status).toBe(200);
    const pull1 = (await pull1Res.json()) as SyncPullResponse;
    expect(pull1.fullBootstrap).toBe(false);
    expect(pull1.transactions.map((t) => t.id)).toEqual(['tx-tomb-1']);
    const cursor1 = pull1.serverCursor;

    // Device 1 soft-deletes tx-tomb-1
    const ts2 = '2026-12-14T12:00:05.000Z';
    const pushDelete = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'tomb-delete',
            entityType: 'transaction',
            entityId: 'tx-tomb-1',
            action: 'delete',
            clientUpdatedAt: ts2,
            payload: {},
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(pushDelete.status).toBe(200);
    const pushDeleteBody = (await pushDelete.json()) as SyncPushResponse;
    expect(Date.parse(pushDeleteBody.serverCursor)).toBeGreaterThan(Date.parse(cursor1));

    // Device 2 incremental pull?since=cursor1 receives the tombstone!
    const pull2Res = await jsonRequest(
      app,
      'GET',
      `/api/sync/pull?since=${encodeURIComponent(cursor1)}`,
      undefined,
      env,
      fam.owner.cookie,
    );
    expect(pull2Res.status).toBe(200);
    const pull2 = (await pull2Res.json()) as SyncPullResponse;
    expect(pull2.fullBootstrap).toBe(false);
    expect(pull2.transactions).toHaveLength(1);
    expect(pull2.transactions[0].id).toBe('tx-tomb-1');
    expect(pull2.transactions[0].deletedAt).toBeTruthy();

    // Fresh Device 3 full bootstrap does NOT receive soft-deleted tombstones
    const pullFreshRes = await jsonRequest(app, 'GET', '/api/sync/pull', undefined, env, fam.owner.cookie);
    const pullFresh = (await pullFreshRes.json()) as SyncPullResponse;
    expect(pullFresh.fullBootstrap).toBe(true);
    expect(pullFresh.transactions).toEqual([]);
  });

  it('push rejects batch > 25 ops with 400 and allows exactly 25 ops', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();
    const fam = await setupFamily(app, env, 'batch-owner', 'BatchFam');
    const expCat = fam.categories.find((c) => c.type === 'expense')!;
    const ts = '2026-12-14T10:00:00.000Z';

    const makeOp = (idx: number): SyncOperation => ({
      opId: `batch-op-${idx}`,
      entityType: 'transaction',
      entityId: `batch-tx-${idx}`,
      action: 'upsert',
      clientUpdatedAt: ts,
      payload: {
        id: `batch-tx-${idx}`,
        memberId: fam.owner.memberId,
        type: 'expense',
        amountMinor: 1000 + idx,
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 1000 + idx,
        categoryId: expCat.id,
        occurredOn: '2026-12-14',
        createdAt: ts,
        updatedAt: ts,
        deletedAt: null,
      },
    });

    const overLimit = Array.from({ length: 26 }, (_, i) => makeOp(i));
    const res400 = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      { ops: overLimit },
      env,
      fam.owner.cookie,
    );
    expect(res400.status).toBe(400);

    // Exactly 25 ops (using { operations } alias too) must succeed cleanly
    const exact25 = Array.from({ length: 25 }, (_, i) => makeOp(i));
    const res200 = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      { operations: exact25 },
      env,
      fam.owner.cookie,
    );
    expect(res200.status).toBe(200);
    const body200 = (await res200.json()) as SyncPushResponse;
    expect(body200.results).toHaveLength(25);
    expect(body200.results.every((r) => r.status === 'applied')).toBe(true);
  });

  it('enforces LWW skipped_stale, numeric validation, auth, and pull since validation', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();
    const fam = await setupFamily(app, env, 'val-owner', 'ValFam');
    const expCat = fam.categories.find((c) => c.type === 'expense')!;

    // Unauthenticated endpoints return 401
    expect((await jsonRequest(app, 'POST', '/api/sync/push', { ops: [] }, env)).status).toBe(401);
    expect((await jsonRequest(app, 'GET', '/api/sync/pull', undefined, env)).status).toBe(401);

    // Invalid since cursor returns 400
    expect(
      (await jsonRequest(app, 'GET', '/api/sync/pull?since=not-a-date', undefined, env, fam.owner.cookie))
        .status,
    ).toBe(400);

    const tsNewer = '2026-12-14T12:00:00.000Z';
    const tsOlder = '2026-12-14T11:00:00.000Z';

    // Insert newer transaction
    await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'val-newer',
            entityType: 'transaction',
            entityId: 'tx-lww-1',
            action: 'upsert',
            clientUpdatedAt: tsNewer,
            payload: {
              id: 'tx-lww-1',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 50000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 50000,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              note: 'Newer server value',
              createdAt: tsOlder,
              updatedAt: tsNewer,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );

    // Push stale update + invalid negative amounts + non-positive rateToUzs
    const valRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'val-stale',
            entityType: 'transaction',
            entityId: 'tx-lww-1',
            action: 'upsert',
            clientUpdatedAt: tsOlder,
            payload: {
              id: 'tx-lww-1',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 10000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 10000,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              note: 'Stale client value',
              createdAt: tsOlder,
              updatedAt: tsOlder,
              deletedAt: null,
            },
          },
          {
            opId: 'val-neg-tx',
            entityType: 'transaction',
            entityId: 'tx-neg',
            action: 'upsert',
            clientUpdatedAt: tsNewer,
            payload: {
              id: 'tx-neg',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: -100,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 100,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: tsNewer,
              updatedAt: tsNewer,
              deletedAt: null,
            },
          },
          {
            opId: 'val-bad-rate',
            entityType: 'transaction',
            entityId: 'tx-bad-rate',
            action: 'upsert',
            clientUpdatedAt: tsNewer,
            payload: {
              id: 'tx-bad-rate',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 100,
              currency: 'USD',
              rateToUzs: 0,
              uzsEquivalentMinor: 0,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: tsNewer,
              updatedAt: tsNewer,
              deletedAt: null,
            },
          },
          {
            opId: 'val-neg-budget',
            entityType: 'budget',
            entityId: 'b-neg',
            action: 'upsert',
            clientUpdatedAt: tsNewer,
            payload: {
              id: 'b-neg',
              monthKey: '2026-12',
              categoryId: null,
              limitMinor: -50,
              currency: 'UZS',
              createdAt: tsNewer,
              updatedAt: tsNewer,
              deletedAt: null,
            },
          },
          {
            opId: 'val-neg-debt',
            entityType: 'debt',
            entityId: 'd-neg',
            action: 'upsert',
            clientUpdatedAt: tsNewer,
            payload: {
              id: 'd-neg',
              kind: 'i_owe',
              debtType: 'personal',
              counterpartyName: 'X',
              title: 'X',
              totalAmountMinor: -1,
              currency: 'UZS',
              createdAt: tsNewer,
              updatedAt: tsNewer,
              deletedAt: null,
            },
          },
          {
            opId: 'val-neg-goal',
            entityType: 'savings_goal',
            entityId: 'g-neg',
            action: 'upsert',
            clientUpdatedAt: tsNewer,
            payload: {
              id: 'g-neg',
              title: 'G',
              targetAmountMinor: -1,
              currency: 'USD',
              createdAt: tsNewer,
              updatedAt: tsNewer,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );

    expect(valRes.status).toBe(200);
    const valBody = (await valRes.json()) as SyncPushResponse;
    expect(valBody.results[0].status).toBe('skipped_stale');
    expect(valBody.results.slice(1).every((r) => r.status === 'rejected')).toBe(true);

    // Retrying the skipped_stale opId returns duplicate
    const retryStaleRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'val-stale',
            entityType: 'transaction',
            entityId: 'tx-lww-1',
            action: 'upsert',
            clientUpdatedAt: tsOlder,
            payload: {
              id: 'tx-lww-1',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 10000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 10000,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: tsOlder,
              updatedAt: tsOlder,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    const retryStaleBody = (await retryStaleRes.json()) as SyncPushResponse;
    expect(retryStaleBody.results[0].status).toBe('duplicate');

    const db = createDb(d1);
    const [txRow] = await db
      .select()
      .from(transactions)
      .where(eq(transactions.id, 'tx-lww-1'));
    expect(txRow.note).toBe('Newer server value');
    expect(txRow.amountMinor).toBe(50000);
  });

  it('preserves archived savings goal status, guards recurring_instance ownership, and isolates malformed ops', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const fam = await setupFamily(app, env, 'edge-sync-owner', 'EdgeSyncFam');
    const memberA = await inviteAndJoin(app, env, fam.owner.cookie, fam.owner.familyId, {
      displayName: 'MemberA',
      role: 'member',
      viewScope: 'family',
    });
    const memberB = await inviteAndJoin(app, env, fam.owner.cookie, fam.owner.familyId, {
      displayName: 'MemberB',
      role: 'member',
      viewScope: 'family',
    });
    const expCat = fam.categories.find((c) => c.type === 'expense')!;
    const ts1 = '2026-12-14T08:00:00.000Z';

    await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'e-goal-create',
            entityType: 'savings_goal',
            entityId: 'e-goal-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'e-goal-1',
              title: 'Phone',
              targetAmountMinor: 50000,
              currentAmountMinor: 0,
              currency: 'USD',
              status: 'active',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
          {
            opId: 'e-gc-1',
            entityType: 'goal_contribution',
            entityId: 'e-gc-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'e-gc-1',
              goalId: 'e-goal-1',
              memberId: fam.owner.memberId,
              direction: 'deposit',
              amountMinor: 50000,
              currency: 'USD',
              rateToUzs: 12800,
              appliedParentAmountMinor: 50000,
              contributedOn: '2026-12-14',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
          {
            opId: 'e-rec-create',
            entityType: 'recurring_payment',
            entityId: 'e-rec-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'e-rec-1',
              title: 'Water',
              categoryId: expCat.id,
              expectedAmountMinor: 50000,
              currency: 'UZS',
              frequency: 'monthly',
              dayOfMonth: 1,
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
          {
            opId: 'e-ri-pending',
            entityType: 'recurring_instance',
            entityId: 'e-ri-pending-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'e-ri-pending-1',
              recurringId: 'e-rec-1',
              periodKey: '2026-12',
              status: 'pending',
              paidByMemberId: null,
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );

    // Owner archives the completed goal -> stays archived!
    const ts2 = '2026-12-14T09:00:00.000Z';
    const archiveRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'e-goal-archive',
            entityType: 'savings_goal',
            entityId: 'e-goal-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'e-goal-1',
              title: 'Phone',
              targetAmountMinor: 50000,
              currentAmountMinor: 0,
              currency: 'USD',
              status: 'archived',
              createdAt: ts1,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(archiveRes.status).toBe(200);
    const archiveBody = (await archiveRes.json()) as SyncPushResponse;
    expect(archiveBody.recomputedParents?.savingsGoals[0].currentAmountMinor).toBe(50000);
    expect(archiveBody.recomputedParents?.savingsGoals[0].status).toBe('archived');

    // Member A marks e-ri-2 paid; Member B cannot delete Member A's confirmation OR owner's pending instance
    await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'e-ri-a-paid',
            entityType: 'recurring_instance',
            entityId: 'e-ri-2',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'e-ri-2',
              recurringId: 'e-rec-1',
              periodKey: '2026-11',
              status: 'paid',
              actualAmountMinor: 50000,
              paidOn: '2026-11-10',
              paidByMemberId: memberA.memberId,
              createdAt: ts2,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      memberA.cookie,
    );

    const ts3 = '2026-12-14T10:00:00.000Z';
    const memberBRbacRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'b-del-a-ri',
            entityType: 'recurring_instance',
            entityId: 'e-ri-2',
            action: 'delete',
            clientUpdatedAt: ts3,
            payload: {},
          },
          {
            opId: 'b-del-pending-ri',
            entityType: 'recurring_instance',
            entityId: 'e-ri-pending-1',
            action: 'delete',
            clientUpdatedAt: ts3,
            payload: {},
          },
          // Member B CAN confirm the pending instance (paidByMemberId: null -> memberB)
          {
            opId: 'b-confirm-pending',
            entityType: 'recurring_instance',
            entityId: 'e-ri-pending-1',
            action: 'upsert',
            clientUpdatedAt: ts3,
            payload: {
              id: 'e-ri-pending-1',
              recurringId: 'e-rec-1',
              periodKey: '2026-12',
              status: 'paid',
              actualAmountMinor: 55000,
              paidOn: '2026-12-14',
              paidByMemberId: memberB.memberId,
              createdAt: ts1,
              updatedAt: ts3,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      memberB.cookie,
    );
    expect(memberBRbacRes.status).toBe(200);
    const memberBRbacBody = (await memberBRbacRes.json()) as SyncPushResponse;
    expect(memberBRbacBody.results.map((r) => r.status)).toEqual([
      'rejected',
      'rejected',
      'applied',
    ]);

    // Mixed batch with null op & mismatched payload.id still applies valid sibling op
    const mixedRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          null,
          {
            opId: 'bad-id-mismatch',
            entityType: 'transaction',
            entityId: 'tx-mismatch-1',
            action: 'upsert',
            clientUpdatedAt: ts3,
            payload: { id: 'different-id' },
          },
          {
            opId: 'good-sibling-op',
            entityType: 'transaction',
            entityId: 'tx-good-sibling',
            action: 'upsert',
            clientUpdatedAt: ts3,
            payload: {
              id: 'tx-good-sibling',
              memberId: memberA.memberId,
              type: 'expense',
              amountMinor: 12000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 12000,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: ts3,
              updatedAt: ts3,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      memberA.cookie,
    );
    expect(mixedRes.status).toBe(200);
    const mixedBody = (await mixedRes.json()) as SyncPushResponse;
    expect(mixedBody.results.map((r) => r.status)).toEqual([
      'rejected',
      'rejected',
      'applied',
    ]);
  });

  it('keeps sync_processed_ops and parent totals strictly atomic on recompute failure and concurrent pushes', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const fam = await setupFamily(app, env, 'atomic-owner', 'AtomicFam');
    const member2 = await inviteAndJoin(app, env, fam.owner.cookie, fam.owner.familyId, {
      displayName: 'Sabina',
      role: 'member',
      viewScope: 'family',
    });
    const ts1 = '2026-12-14T08:00:00.000Z';

    await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'atomic-debt-create',
            entityType: 'debt',
            entityId: 'atomic-debt-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'atomic-debt-1',
              kind: 'i_owe',
              debtType: 'personal',
              counterpartyName: 'Olim',
              title: 'Atomic Debt',
              totalAmountMinor: 10000,
              currency: 'USD',
              paidAmountMinor: 0,
              status: 'active',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );

    // Install a SQLite trigger that aborts when parent recompute UPDATE runs
    await d1.exec(
      `CREATE TRIGGER fail_debt_recompute
       BEFORE UPDATE OF paid_amount_minor ON debts
       WHEN NEW.id = 'atomic-debt-1' AND NEW.paid_amount_minor = 3500
       BEGIN
         SELECT RAISE(ABORT, 'simulated parent recompute failure');
       END;`,
    );

    const ts2 = '2026-12-14T09:00:00.000Z';
    const failOp: SyncOperation = {
      opId: 'atomic-pay-fail-1',
      entityType: 'debt_payment',
      entityId: 'atomic-dp-fail',
      action: 'upsert',
      clientUpdatedAt: ts2,
      payload: {
        id: 'atomic-dp-fail',
        debtId: 'atomic-debt-1',
        memberId: fam.owner.memberId,
        amountMinor: 3500,
        currency: 'USD',
        rateToUzs: 12800,
        appliedParentAmountMinor: 3500,
        paidOn: '2026-12-14',
        createdAt: ts2,
        updatedAt: ts2,
        deletedAt: null,
      },
    };

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failedRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      { ops: [failOp] },
      env,
      fam.owner.cookie,
    );
    expect(failedRes.status).toBe(500);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();

    // Neither debt_payments nor sync_processed_ops may be committed after failed parent recompute!
    const db = createDb(d1);
    const paymentsAfterFail = await db
      .select()
      .from(debtPayments)
      .where(eq(debtPayments.debtId, 'atomic-debt-1'));
    expect(paymentsAfterFail).toHaveLength(0);

    const processedAfterFail = await db
      .select()
      .from(syncProcessedOps)
      .where(eq(syncProcessedOps.opId, 'atomic-pay-fail-1'));
    expect(processedAfterFail).toHaveLength(0);

    const [debtAfterFail] = await db
      .select()
      .from(debts)
      .where(eq(debts.id, 'atomic-debt-1'));
    expect(debtAfterFail.paidAmountMinor).toBe(0);
    expect(debtAfterFail.status).toBe('active');

    // Drop the trigger and retry the exact same opId -> succeeds as 'applied' (NOT 'duplicate')
    await d1.exec('DROP TRIGGER fail_debt_recompute;');
    const retryRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      { ops: [failOp] },
      env,
      fam.owner.cookie,
    );
    expect(retryRes.status).toBe(200);
    const retryBody = (await retryRes.json()) as SyncPushResponse;
    expect(retryBody.results).toEqual([{ opId: 'atomic-pay-fail-1', status: 'applied' }]);
    expect(retryBody.recomputedParents?.debts[0].paidAmountMinor).toBe(3500);

    // Concurrent pushes by 2 members both accumulate cleanly without clobbering
    const ts3 = '2026-12-14T10:00:00.000Z';
    const [conc1, conc2] = await Promise.all([
      jsonRequest(
        app,
        'POST',
        '/api/sync/push',
        {
          ops: [
            {
              opId: 'conc-pay-1',
              entityType: 'debt_payment',
              entityId: 'conc-dp-1',
              action: 'upsert',
              clientUpdatedAt: ts3,
              payload: {
                id: 'conc-dp-1',
                debtId: 'atomic-debt-1',
                memberId: fam.owner.memberId,
                amountMinor: 2500,
                currency: 'USD',
                rateToUzs: 12800,
                appliedParentAmountMinor: 2500,
                paidOn: '2026-12-14',
                createdAt: ts3,
                updatedAt: ts3,
                deletedAt: null,
              },
            },
          ],
        },
        env,
        fam.owner.cookie,
      ),
      jsonRequest(
        app,
        'POST',
        '/api/sync/push',
        {
          ops: [
            {
              opId: 'conc-pay-2',
              entityType: 'debt_payment',
              entityId: 'conc-dp-2',
              action: 'upsert',
              clientUpdatedAt: ts3,
              payload: {
                id: 'conc-dp-2',
                debtId: 'atomic-debt-1',
                memberId: member2.memberId,
                amountMinor: 4000,
                currency: 'USD',
                rateToUzs: 12800,
                appliedParentAmountMinor: 4000,
                paidOn: '2026-12-14',
                createdAt: ts3,
                updatedAt: ts3,
                deletedAt: null,
              },
            },
          ],
        },
        env,
        member2.cookie,
      ),
    ]);
    expect(conc1.status).toBe(200);
    expect(conc2.status).toBe(200);

    const [finalDebt] = await db
      .select()
      .from(debts)
      .where(eq(debts.id, 'atomic-debt-1'));
    expect(finalDebt.paidAmountMinor).toBe(10000);
    expect(finalDebt.status).toBe('settled');
  });

  it('derives pull serverCursor from returned rows rather than wall-clock now so same-timestamp pushes are never skipped', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    let currentTimeMs = Date.parse('2026-12-14T11:59:59.000Z');
    const app = createApp({ now: () => new Date(currentTimeMs) });

    // Setup family at T - 1000ms (11:59:59.000Z)
    const fam = await setupFamily(app, env, 'clock-owner', 'ClockFam');
    const device2 = await inviteAndJoin(app, env, fam.owner.cookie, fam.owner.familyId, {
      displayName: 'Device2',
      role: 'member',
      viewScope: 'family',
    });
    const expCat = fam.categories.find((c) => c.type === 'expense')!;

    // Advance wall clock to T (12:00:00.000Z) and Device 2 runs initial pull
    currentTimeMs = Date.parse('2026-12-14T12:00:00.000Z');
    const pull0Res = await jsonRequest(app, 'GET', '/api/sync/pull', undefined, env, device2.cookie);
    expect(pull0Res.status).toBe(200);
    const pull0 = (await pull0Res.json()) as SyncPullResponse;
    expect(pull0.serverCursor).toBe('2026-12-14T11:59:59.000Z');

    // Device 1 pushes a new transaction at exact same timestamp T (12:00:00.000Z)
    const pushRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'clock-tx-op',
            entityType: 'transaction',
            entityId: 'clock-tx-1',
            action: 'upsert',
            clientUpdatedAt: '2026-12-14T12:00:00.000Z',
            payload: {
              id: 'clock-tx-1',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 15000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 15000,
              categoryId: expCat.id,
              occurredOn: '2026-12-14',
              createdAt: '2026-12-14T12:00:00.000Z',
              updatedAt: '2026-12-14T12:00:00.000Z',
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(pushRes.status).toBe(200);

    // Device 2 incremental pull?since=pull0.serverCursor MUST receive Device 1's transaction
    const pull1Res = await jsonRequest(
      app,
      'GET',
      `/api/sync/pull?since=${encodeURIComponent(pull0.serverCursor)}`,
      undefined,
      env,
      device2.cookie,
    );
    expect(pull1Res.status).toBe(200);
    const pull1 = (await pull1Res.json()) as SyncPullResponse;
    expect(pull1.transactions.map((t) => t.id)).toEqual(['clock-tx-1']);
    expect(pull1.serverCursor).toBe('2026-12-14T12:00:00.000Z');
  });

  it('rejects changing debt currency while active debt_payment exists and unlocks after child payment is soft-deleted', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();
    const fam = await setupFamily(app, env, 'debt-cur-lock', 'CurLockFam');
    const ts1 = '2026-12-14T10:00:00.000Z';
    const ts2 = '2026-12-14T10:05:00.000Z';
    const ts3 = '2026-12-14T10:10:00.000Z';
    const ts4 = '2026-12-14T10:15:00.000Z';

    // Seed USD debt and active debt_payment
    const seedRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'lock-debt-create',
            entityType: 'debt',
            entityId: 'debt-cur-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'debt-cur-1',
              kind: 'i_owe',
              debtType: 'personal',
              counterpartyName: 'Rustam',
              title: 'Laptop loan',
              totalAmountMinor: 100000,
              currency: 'USD',
              paidAmountMinor: 0,
              status: 'active',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
          {
            opId: 'lock-debt-pay-1',
            entityType: 'debt_payment',
            entityId: 'dp-cur-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'dp-cur-1',
              debtId: 'debt-cur-1',
              memberId: fam.owner.memberId,
              amountMinor: 20000,
              currency: 'USD',
              rateToUzs: 12850,
              appliedParentAmountMinor: 20000,
              paidOn: '2026-12-14',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(seedRes.status).toBe(200);

    // Attempt to switch debt currency from USD to UZS while active payment exists
    const rejectRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'lock-debt-change-cur',
            entityType: 'debt',
            entityId: 'debt-cur-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'debt-cur-1',
              kind: 'i_owe',
              debtType: 'personal',
              counterpartyName: 'Rustam',
              title: 'Laptop loan',
              totalAmountMinor: 100000,
              currency: 'UZS',
              paidAmountMinor: 20000,
              status: 'active',
              createdAt: ts1,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(rejectRes.status).toBe(200);
    const rejectBody = (await rejectRes.json()) as SyncPushResponse;
    expect(rejectBody.results[0].status).toBe('rejected');
    expect(rejectBody.results[0].reason).toContain('Cannot change currency');

    const db = createDb(d1);
    const [stillUsd] = await db.select().from(debts).where(eq(debts.id, 'debt-cur-1'));
    expect(stillUsd.currency).toBe('USD');

    // Soft-delete the child payment -> changing currency should now succeed
    const delPayRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'lock-debt-pay-del',
            entityType: 'debt_payment',
            entityId: 'dp-cur-1',
            action: 'delete',
            clientUpdatedAt: ts3,
            payload: { deletedAt: ts3 },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(delPayRes.status).toBe(200);

    const allowRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'lock-debt-change-cur-ok',
            entityType: 'debt',
            entityId: 'debt-cur-1',
            action: 'upsert',
            clientUpdatedAt: ts4,
            payload: {
              id: 'debt-cur-1',
              kind: 'i_owe',
              debtType: 'personal',
              counterpartyName: 'Rustam',
              title: 'Laptop loan',
              totalAmountMinor: 100000,
              currency: 'UZS',
              paidAmountMinor: 0,
              status: 'active',
              createdAt: ts1,
              updatedAt: ts4,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(allowRes.status).toBe(200);
    const allowBody = (await allowRes.json()) as SyncPushResponse;
    expect(allowBody.results[0].status).toBe('applied');

    const [nowUzs] = await db.select().from(debts).where(eq(debts.id, 'debt-cur-1'));
    expect(nowUzs.currency).toBe('UZS');
  });

  it('rejects changing financial fields on linked transactions while child is active, and accepts negative currentAmountMinor on savings_goal with child contributions', async () => {
    const d1 = createMockD1();
    const env = makeTestEnv(d1);
    const app = createApp();

    const fam = await setupFamily(app, env, 'guard-owner', 'GuardFam');
    const savingsCat = fam.categories.find((c) => c.i18nKey === 'cat_savings_deposit')!;
    const ts1 = '2026-12-14T10:00:00.000Z';
    const ts2 = '2026-12-14T10:05:00.000Z';
    const ts3 = '2026-12-14T10:10:00.000Z';

    const seedRes = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'guard-goal-1',
            entityType: 'savings_goal',
            entityId: 'goal-guard-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'goal-guard-1',
              title: 'Emergency fund',
              targetAmountMinor: 500000,
              currentAmountMinor: 0,
              currency: 'UZS',
              status: 'active',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
          {
            opId: 'guard-contrib-1',
            entityType: 'goal_contribution',
            entityId: 'gc-guard-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'gc-guard-1',
              goalId: 'goal-guard-1',
              memberId: fam.owner.memberId,
              direction: 'deposit',
              amountMinor: 100000,
              currency: 'UZS',
              rateToUzs: 1,
              appliedParentAmountMinor: 100000,
              contributedOn: '2026-12-14',
              linkedTransactionId: 'tx-guard-linked-1',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
          {
            opId: 'guard-tx-1',
            entityType: 'transaction',
            entityId: 'tx-guard-linked-1',
            action: 'upsert',
            clientUpdatedAt: ts1,
            payload: {
              id: 'tx-guard-linked-1',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 100000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 100000,
              categoryId: savingsCat.id,
              occurredOn: '2026-12-14',
              note: 'Initial deposit',
              sourceType: 'goal',
              sourceId: 'gc-guard-1',
              createdAt: ts1,
              updatedAt: ts1,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(seedRes.status).toBe(200);

    // Changing amountMinor on the linked transaction while gc-guard-1 is active must be rejected
    const badTxEdit = await jsonRequest(
      app,
      'POST',
      '/api/sync/push',
      {
        ops: [
          {
            opId: 'guard-tx-bad-amt',
            entityType: 'transaction',
            entityId: 'tx-guard-linked-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'tx-guard-linked-1',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 250000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 250000,
              categoryId: savingsCat.id,
              occurredOn: '2026-12-14',
              note: 'Tampered amount',
              sourceType: 'goal',
              sourceId: 'gc-guard-1',
              createdAt: ts1,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          // Safe note-only edit succeeds
          {
            opId: 'guard-tx-good-note',
            entityType: 'transaction',
            entityId: 'tx-guard-linked-1',
            action: 'upsert',
            clientUpdatedAt: ts2,
            payload: {
              id: 'tx-guard-linked-1',
              memberId: fam.owner.memberId,
              type: 'expense',
              amountMinor: 100000,
              currency: 'UZS',
              rateToUzs: 1,
              uzsEquivalentMinor: 100000,
              categoryId: savingsCat.id,
              occurredOn: '2026-12-14',
              note: 'Updated note only',
              sourceType: 'goal',
              sourceId: 'gc-guard-1',
              createdAt: ts1,
              updatedAt: ts2,
              deletedAt: null,
            },
          },
          // Goal edit with negative currentAmountMinor from concurrent offline withdrawals succeeds & recomputes
          {
            opId: 'guard-goal-neg-cur',
            entityType: 'savings_goal',
            entityId: 'goal-guard-1',
            action: 'upsert',
            clientUpdatedAt: ts3,
            payload: {
              id: 'goal-guard-1',
              title: 'Renamed Emergency Fund',
              targetAmountMinor: 600000,
              currentAmountMinor: -20000,
              currency: 'UZS',
              status: 'active',
              createdAt: ts1,
              updatedAt: ts3,
              deletedAt: null,
            },
          },
        ],
      },
      env,
      fam.owner.cookie,
    );
    expect(badTxEdit.status).toBe(200);
    const body = (await badTxEdit.json()) as SyncPushResponse;
    expect(body.results[0].status).toBe('rejected');
    expect(body.results[1].status).toBe('applied');
    expect(body.results[2].status).toBe('applied');
    expect(body.recomputedParents?.savingsGoals[0].title).toBe('Renamed Emergency Fund');
    expect(body.recomputedParents?.savingsGoals[0].currentAmountMinor).toBe(100000);
  });
});