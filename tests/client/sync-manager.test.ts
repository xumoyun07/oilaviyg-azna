// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, act, cleanup } from '@testing-library/react';
import type {
  Category,
  Debt,
  DebtPayment,
  GoalContribution,
  SavingsGoal,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
  Transaction,
} from '../../src/shared/types';
import {
  clearFamilyDataOnLogout,
  createLocalDb,
  type OilaviyLocalDb,
} from '../../src/client/db/local-db';
import { ApiError, createAuthApi, createFamilyApi } from '../../src/client/sync/api-client';
import { SyncManager } from '../../src/client/sync/sync-manager';
import { type TranslationKey, translations } from '../../src/client/i18n/translations';
import { I18nProvider, useI18n } from '../../src/client/i18n/use-i18n';

const FAMILY_ID = 'fam-test-1';
const MEMBER_ID = 'mem-test-1';
const CAT_GROCERIES_ID = 'cat-groceries-1';
const CAT_SAVINGS_ID = 'cat-savings-1';

function makeTx(id: string, overrides: Partial<Transaction> = {}): Transaction {
  const ts = '2026-12-14T10:00:00.000Z';
  return {
    id,
    familyId: FAMILY_ID,
    memberId: MEMBER_ID,
    type: 'expense',
    amountMinor: 2500000,
    currency: 'UZS',
    rateToUzs: 1,
    uzsEquivalentMinor: 2500000,
    categoryId: CAT_GROCERIES_ID,
    occurredOn: '2026-12-14',
    note: `Expense ${id}`,
    paymentMethod: 'cash',
    sourceType: 'manual',
    sourceId: null,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
    ...overrides,
  };
}

function makeGoal(id: string, overrides: Partial<SavingsGoal> = {}): SavingsGoal {
  const ts = '2026-12-14T09:00:00.000Z';
  return {
    id,
    familyId: FAMILY_ID,
    title: 'Family Laptop',
    targetAmountMinor: 100000000,
    currentAmountMinor: 20000000,
    currency: 'UZS',
    targetDate: '2027-06-01',
    status: 'active',
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
    ...overrides,
  };
}

function makeEmptyPullResponse(
  overrides: Partial<SyncPullResponse> = {},
): SyncPullResponse {
  return {
    serverCursor: '2026-12-14T12:00:00.000Z',
    fullBootstrap: false,
    members: [],
    categories: [],
    transactions: [],
    budgets: [],
    debts: [],
    debtPayments: [],
    recurringPayments: [],
    recurringInstances: [],
    savingsGoals: [],
    goalContributions: [],
    rates: [
      {
        currency: 'UZS',
        rateToUzs: 1,
        source: 'cbu',
        effectiveDate: '2026-12-14',
      },
      {
        currency: 'USD',
        rateToUzs: 12850,
        source: 'cbu',
        effectiveDate: '2026-12-14',
      },
    ],
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Client Offline-First Storage, SyncManager & i18n', () => {
  const createdDbs: OilaviyLocalDb[] = [];
  const managers: SyncManager[] = [];

  function createTestDb(suffix: string): OilaviyLocalDb {
    const db = createLocalDb(`test-oilaviy-${suffix}-${crypto.randomUUID()}`);
    createdDbs.push(db);
    return db;
  }

  function createManager(
    db: OilaviyLocalDb,
    opts: ConstructorParameters<typeof SyncManager>[1] = {},
  ): SyncManager {
    const manager = new SyncManager(db, {
      debounceMs: 800,
      ...opts,
    });
    managers.push(manager);
    return manager;
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(async () => {
    cleanup();
    vi.useRealTimers();
    for (const m of managers) {
      m.dispose();
    }
    managers.length = 0;
    for (const db of createdDbs) {
      await db.delete();
    }
    createdDbs.length = 0;
  });

  it('offline write persists to IndexedDB and enqueues outbox item atomically', async () => {
    const db = createTestDb('offline-write');
    let online = false;
    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, {
      fetcher,
      isOnline: () => online,
    });

    const tx = makeTx('tx-offline-1');
    await manager.writeLocalAndQueue({
      entityType: 'transaction',
      entityId: tx.id,
      action: 'upsert',
      payload: tx,
    });

    const storedTx = await db.transactions.get(tx.id);
    const outbox = await db.syncOutbox.orderBy('createdAt').toArray();

    expect(storedTx).toEqual(tx);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      entityType: 'transaction',
      entityId: tx.id,
      action: 'upsert',
      status: 'pending',
      errorMessage: null,
      clientUpdatedAt: tx.updatedAt,
    });
    expect(outbox[0].opId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(outbox[0].payload).toMatchObject({ id: tx.id, amountMinor: 2500000 });

    const snap = manager.getSnapshot();
    expect(snap.status).toBe('offline');
    expect(snap.pendingCount).toBe(1);
    expect(fetcher).not.toHaveBeenCalled();

    // Soft-delete offline also updates local record with deletedAt and enqueues delete op
    const deleteAt = '2026-12-14T10:05:00.000Z';
    await manager.writeLocalAndQueue({
      entityType: 'transaction',
      entityId: tx.id,
      action: 'delete',
      clientUpdatedAt: deleteAt,
    });

    const softDeleted = await db.transactions.get(tx.id);
    const outboxAfterDelete = await db.syncOutbox.orderBy('createdAt').toArray();
    expect(softDeleted?.deletedAt).toBe(deleteAt);
    expect(outboxAfterDelete).toHaveLength(2);
    expect(outboxAfterDelete[1].action).toBe('delete');
    expect(manager.getSnapshot().pendingCount).toBe(2);
  });

  it('reconnect pushes 30 queued ops in chunks of <=25 (25 + 5), applies recomputedParents, and clears acked outbox items', async () => {
    const db = createTestDb('chunked-push');
    let online = false;

    const recomputedDebt: Debt = {
      id: 'debt-1',
      familyId: FAMILY_ID,
      kind: 'i_owe',
      debtType: 'installment',
      counterpartyName: 'Texnomart',
      title: 'Fridge',
      totalAmountMinor: 50000000,
      currency: 'UZS',
      paidAmountMinor: 50000000,
      installmentMonths: 5,
      monthlyPaymentMinor: 10000000,
      dueDate: '2027-01-15',
      nextPaymentDate: null,
      status: 'settled',
      note: null,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-14T11:00:00.000Z',
      serverUpdatedAt: '2026-12-14T12:00:00.000Z',
      deletedAt: null,
    };

    const recomputedGoal = makeGoal('goal-1', {
      currentAmountMinor: 45000000,
      serverUpdatedAt: '2026-12-14T12:00:00.000Z',
    });

    await db.debts.put({
      ...recomputedDebt,
      paidAmountMinor: 10000000,
      status: 'active',
    });
    await db.savingsGoals.put(recomputedGoal);
    await db.meta.put({
      key: 'last_synced_at',
      value: '2026-12-14T09:00:00.000Z',
    });

    const pushBatches: SyncPushRequest[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/sync/push')) {
        expect(init?.credentials).toBe('include');
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        pushBatches.push(body);
        const isFirst = pushBatches.length === 1;
        const resp: SyncPushResponse = {
          results: body.operations.map((op) => ({
            opId: op.opId,
            status: 'applied',
          })),
          serverCursor: isFirst
            ? '2026-12-14T12:00:00.000Z'
            : '2026-12-14T12:00:01.000Z',
          ...(isFirst
            ? {
                recomputedParents: {
                  debts: [recomputedDebt],
                  savingsGoals: [recomputedGoal],
                },
              }
            : {}),
        };
        return jsonResponse(resp);
      }
      if (url.startsWith('/api/sync/pull')) {
        expect(init?.credentials).toBe('include');
        return jsonResponse(
          makeEmptyPullResponse({
            serverCursor: '2026-12-14T12:00:02.000Z',
            fullBootstrap: false,
          }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => online,
    });

    for (let i = 0; i < 30; i++) {
      const tx = makeTx(`tx-batch-${i}`, {
        updatedAt: `2026-12-14T10:00:${String(i).padStart(2, '0')}.000Z`,
      });
      await manager.writeLocalAndQueue({
        entityType: 'transaction',
        entityId: tx.id,
        action: 'upsert',
        payload: tx,
      });
    }

    expect(await db.syncOutbox.count()).toBe(30);

    online = true;
    const snap = await manager.syncNow();

    expect(pushBatches).toHaveLength(2);
    expect(pushBatches[0].operations).toHaveLength(25);
    expect(pushBatches[1].operations).toHaveLength(5);
    expect(pushBatches[0].operations[0].entityId).toBe('tx-batch-0');
    expect(pushBatches[1].operations[4].entityId).toBe('tx-batch-29');

    expect(await db.syncOutbox.count()).toBe(0);
    const localDebt = await db.debts.get('debt-1');
    const localGoal = await db.savingsGoals.get('goal-1');
    expect(localDebt?.paidAmountMinor).toBe(50000000);
    expect(localDebt?.status).toBe('settled');
    expect(localGoal?.currentAmountMinor).toBe(45000000);

    expect(snap.status).toBe('synced');
    expect(snap.pendingCount).toBe(0);
    expect(snap.lastSyncedAt).toBe('2026-12-14T12:00:02.000Z');
  });

  it('HTTP 401 during sync preserves all 5 unsynced outbox items, sets status=needs_reauth, and flushes all 5 intact after re-auth', async () => {
    const db = createTestDb('reauth-401');
    let authenticated = false;
    const flushedOpIds: string[] = [];

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!authenticated) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      if (url.startsWith('/api/sync/push')) {
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        flushedOpIds.push(...body.operations.map((o) => o.opId));
        const resp: SyncPushResponse = {
          results: body.operations.map((op) => ({
            opId: op.opId,
            status: 'applied',
          })),
          serverCursor: '2026-12-14T13:00:00.000Z',
        };
        return jsonResponse(resp);
      }
      if (url.startsWith('/api/sync/pull')) {
        return jsonResponse(
          makeEmptyPullResponse({
            serverCursor: '2026-12-14T13:00:01.000Z',
            fullBootstrap: true,
          }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => true,
    });

    for (let i = 0; i < 5; i++) {
      const tx = makeTx(`tx-401-${i}`);
      await manager.writeLocalAndQueue({
        entityType: 'transaction',
        entityId: tx.id,
        action: 'upsert',
        payload: tx,
      });
    }

    const originalOutbox = await db.syncOutbox.orderBy('createdAt').toArray();
    expect(originalOutbox).toHaveLength(5);

    const pausedSnap = await manager.syncNow();
    expect(pausedSnap.status).toBe('needs_reauth');
    expect(pausedSnap.pendingCount).toBe(5);

    // Outbox & local family data MUST remain 100% intact after 401
    const preservedOutbox = await db.syncOutbox.orderBy('createdAt').toArray();
    expect(preservedOutbox).toHaveLength(5);
    expect(preservedOutbox.map((o) => o.opId)).toEqual(
      originalOutbox.map((o) => o.opId),
    );
    expect(await db.transactions.count()).toBe(5);

    // Re-authenticate and call syncNow()
    authenticated = true;
    const syncedSnap = await manager.syncNow();

    expect(syncedSnap.status).toBe('synced');
    expect(syncedSnap.pendingCount).toBe(0);
    expect(syncedSnap.lastError).toBeNull();
    expect(flushedOpIds).toEqual(originalOutbox.map((o) => o.opId));
    expect(await db.syncOutbox.count()).toBe(0);
  });

  it('writeBatchAndQueue writes goal_contribution + linked expense transaction atomically in one Dexie tx and enqueues both ops', async () => {
    const db = createTestDb('atomic-batch');
    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, {
      fetcher,
      isOnline: () => false,
    });

    const goal = makeGoal('goal-atomic-1', {
      targetAmountMinor: 50000000,
      currentAmountMinor: 10000000,
    });
    await db.savingsGoals.put(goal);

    const ts = '2026-12-14T11:30:00.000Z';
    const contribId = 'contrib-atomic-1';
    const txId = 'tx-linked-goal-1';

    const contrib: GoalContribution = {
      id: contribId,
      familyId: FAMILY_ID,
      goalId: goal.id,
      memberId: MEMBER_ID,
      direction: 'deposit',
      amountMinor: 40000000,
      currency: 'UZS',
      rateToUzs: 1,
      appliedParentAmountMinor: 40000000,
      contributedOn: '2026-12-14',
      linkedTransactionId: txId,
      note: 'Goal deposit',
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
    };

    const linkedTx = makeTx(txId, {
      type: 'expense',
      amountMinor: 40000000,
      uzsEquivalentMinor: 40000000,
      categoryId: CAT_SAVINGS_ID,
      sourceType: 'goal',
      sourceId: contribId,
      createdAt: ts,
      updatedAt: ts,
    });

    await manager.writeBatchAndQueue([
      {
        entityType: 'goal_contribution',
        entityId: contrib.id,
        action: 'upsert',
        payload: contrib,
      },
      {
        entityType: 'transaction',
        entityId: linkedTx.id,
        action: 'upsert',
        payload: linkedTx,
      },
    ]);

    expect(await db.goalContributions.get(contrib.id)).toEqual(contrib);
    expect(await db.transactions.get(linkedTx.id)).toEqual(linkedTx);

    // Optimistic parent update should reflect new currentAmountMinor and completed status
    const updatedGoal = await db.savingsGoals.get(goal.id);
    expect(updatedGoal?.currentAmountMinor).toBe(50000000);
    expect(updatedGoal?.status).toBe('completed');

    const outbox = await db.syncOutbox.orderBy('createdAt').toArray();
    expect(outbox).toHaveLength(2);
    expect(outbox.map((o) => o.entityType)).toEqual([
      'goal_contribution',
      'transaction',
    ]);
    expect(outbox[0].entityId).toBe(contribId);
    expect(outbox[1].entityId).toBe(txId);
    expect(manager.getSnapshot().pendingCount).toBe(2);
  });

  it('pull merges remote upserts, removes/marks soft-delete tombstones (deletedAt != null), and advances last_synced_at cursor', async () => {
    const db = createTestDb('pull-merge');

    const existingTx = makeTx('tx-to-delete', {
      note: 'Will be soft-deleted remotely',
      updatedAt: '2026-12-14T08:00:00.000Z',
    });
    await db.transactions.put(existingTx);
    await db.meta.put({
      key: 'last_synced_at',
      value: '2026-12-14T09:00:00.000Z',
    });

    const remoteAddedTx = makeTx('tx-remote-new', {
      note: 'Added from spouse phone',
      updatedAt: '2026-12-14T11:00:00.000Z',
      serverUpdatedAt: '2026-12-14T11:00:05.000Z',
    });
    const remoteDeletedTx = makeTx('tx-to-delete', {
      note: 'Will be soft-deleted remotely',
      updatedAt: '2026-12-14T11:15:00.000Z',
      serverUpdatedAt: '2026-12-14T11:15:02.000Z',
      deletedAt: '2026-12-14T11:15:00.000Z',
    });

    const pullUrls: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      pullUrls.push(url);
      if (url.startsWith('/api/sync/pull')) {
        return jsonResponse(
          makeEmptyPullResponse({
            serverCursor: '2026-12-14T11:15:02.000Z',
            fullBootstrap: false,
            transactions: [remoteAddedTx, remoteDeletedTx],
          }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => true,
    });

    const snap = await manager.syncNow();

    expect(pullUrls).toEqual([
      '/api/sync/pull?since=2026-12-14T09%3A00%3A00.000Z',
    ]);
    expect(await db.transactions.get('tx-remote-new')).toEqual(remoteAddedTx);

    const tombstone = await db.transactions.get('tx-to-delete');
    expect(tombstone?.deletedAt).toBe('2026-12-14T11:15:00.000Z');

    const activeTxs = await db.transactions
      .filter((t) => t.deletedAt === null)
      .toArray();
    expect(activeTxs.map((t) => t.id)).toEqual(['tx-remote-new']);

    const cursorMeta = await db.meta.get('last_synced_at');
    expect(cursorMeta?.value).toBe('2026-12-14T11:15:02.000Z');
    expect(snap.lastSyncedAt).toBe('2026-12-14T11:15:02.000Z');
    expect(snap.status).toBe('synced');
  });

  it('bootstrapPull preserves pending outbox items and does not overwrite local pending edits', async () => {
    const db = createTestDb('bootstrap-protect-pending');

    const localEditedTx = makeTx('tx-pending-edit', {
      amountMinor: 9900000,
      note: 'Local offline edit',
      updatedAt: '2026-12-14T14:00:00.000Z',
    });
    const staleSyncedTx = makeTx('tx-deleted-on-server', {
      note: 'Deleted on server while offline',
      updatedAt: '2026-12-14T07:00:00.000Z',
    });
    await db.transactions.bulkPut([localEditedTx, staleSyncedTx]);
    await db.meta.put({
      key: 'last_synced_at',
      value: '2026-12-14T08:00:00.000Z',
    });

    const manager = createManager(db, {
      isOnline: () => false,
    });
    await manager.writeLocalAndQueue({
      entityType: 'transaction',
      entityId: localEditedTx.id,
      action: 'upsert',
      payload: localEditedTx,
    });

    const serverOlderTx = makeTx('tx-pending-edit', {
      amountMinor: 1000000,
      note: 'Older server version',
      updatedAt: '2026-12-14T08:00:00.000Z',
      serverUpdatedAt: '2026-12-14T08:00:00.000Z',
    });
    const serverOtherTx = makeTx('tx-server-only', {
      note: 'From server bootstrap',
      updatedAt: '2026-12-14T13:00:00.000Z',
      serverUpdatedAt: '2026-12-14T13:00:00.000Z',
    });

    const pullUrls: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      pullUrls.push(url);
      if (url.startsWith('/api/sync/pull')) {
        return jsonResponse(
          makeEmptyPullResponse({
            serverCursor: '2026-12-14T13:00:00.000Z',
            fullBootstrap: true,
            transactions: [serverOlderTx, serverOtherTx],
          }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const onlineManager = createManager(db, {
      fetcher,
      isOnline: () => true,
    });

    const snap = await onlineManager.bootstrapPull();

    // Must request full pull without ?since=
    expect(pullUrls).toEqual(['/api/sync/pull']);

    // Local pending edit MUST NOT be overwritten by older server copy
    const keptPending = await db.transactions.get('tx-pending-edit');
    expect(keptPending?.amountMinor).toBe(9900000);
    expect(keptPending?.note).toBe('Local offline edit');

    // Outbox MUST NOT be wiped
    expect(await db.syncOutbox.count()).toBe(1);
    expect(snap.status).toBe('pending');
    expect(snap.pendingCount).toBe(1);

    // Server-only record added, and non-pending deleted-on-server record cleaned up
    expect(await db.transactions.get('tx-server-only')).toEqual(serverOtherTx);
    expect(await db.transactions.get('tx-deleted-on-server')).toBeUndefined();
    expect(snap.lastSyncedAt).toBe('2026-12-14T13:00:00.000Z');
  });

  it('syncNow guards overlapping calls, marks rejected ops as failed, and preserves outbox on network failure', async () => {
    const db = createTestDb('concurrency-and-errors');

    let resolvePush!: (value: Response) => void;
    let pushCallCount = 0;

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/sync/push')) {
        pushCallCount++;
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        if (pushCallCount === 1) {
          return await new Promise<Response>((resolve) => {
            resolvePush = resolve;
          });
        }
        return jsonResponse({
          results: body.operations.map((op) => ({
            opId: op.opId,
            status: 'rejected',
            reason: 'Forbidden for member role',
          })),
          serverCursor: '2026-12-14T15:00:00.000Z',
        } satisfies SyncPushResponse);
      }
      if (url.startsWith('/api/sync/pull')) {
        return jsonResponse(makeEmptyPullResponse());
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => true,
    });

    const tx = makeTx('tx-concurrent-1');
    await manager.writeLocalAndQueue({
      entityType: 'transaction',
      entityId: tx.id,
      action: 'upsert',
      payload: tx,
    });

    // Trigger two concurrent syncNow calls
    const p1 = manager.syncNow();
    const p2 = manager.syncNow();

    // Wait a tick for push to be called
    await vi.waitFor(() => expect(pushCallCount).toBe(1));

    const queued = await db.syncOutbox.toArray();
    resolvePush(
      jsonResponse({
        results: [{ opId: queued[0].opId, status: 'applied' }],
        serverCursor: '2026-12-14T14:59:00.000Z',
      } satisfies SyncPushResponse),
    );

    const [s1, s2] = await Promise.all([p1, p2]);
    expect(pushCallCount).toBe(1);
    expect(s1.status).toBe('synced');
    expect(s2.status).toBe('synced');

    // Now test rejected op handling
    const txRejected = makeTx('tx-rejected-1');
    await manager.writeLocalAndQueue({
      entityType: 'transaction',
      entityId: txRejected.id,
      action: 'upsert',
      payload: txRejected,
    });

    const rejectedSnap = await manager.syncNow();
    expect(rejectedSnap.failedCount).toBe(1);
    expect(rejectedSnap.lastError).toBe('Forbidden for member role');
    expect(manager.getSnapshot().failedCount).toBe(1);
    expect(manager.getSnapshot().lastError).toBe('Forbidden for member role');
    const failedOps = await db.syncOutbox.toArray();
    expect(failedOps).toHaveLength(1);
    expect(failedOps[0].status).toBe('failed');
    expect(failedOps[0].errorMessage).toBe('Forbidden for member role');

    const clearedSnap = await manager.clearFailedOutboxItems();
    expect(clearedSnap.failedCount).toBe(0);
    expect(clearedSnap.lastError).toBeNull();
    expect(await db.syncOutbox.where('status').equals('failed').count()).toBe(0);

    // Now test network error keeps pending outbox intact & transitions to offline
    const txNet = makeTx('tx-network-fail');
    await manager.writeLocalAndQueue({
      entityType: 'transaction',
      entityId: txNet.id,
      action: 'upsert',
      payload: txNet,
    });

    const failingManager = createManager(db, {
      fetcher: vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')),
      isOnline: () => true,
    });

    const offlineSnap = await failingManager.syncNow();
    expect(offlineSnap.status).toBe('offline');
    expect(offlineSnap.pendingCount).toBe(1);
    expect(await db.syncOutbox.where('status').equals('pending').count()).toBe(1);

    // clearFamilyDataOnLogout wipes local family tables cleanly
    await clearFamilyDataOnLogout(db);
    expect(await db.transactions.count()).toBe(0);
    expect(await db.syncOutbox.count()).toBe(0);
    expect(await db.meta.count()).toBe(0);
  });

  it('startAutoSync binds online/offline/visibilitychange listeners and debounces writes', async () => {
    const db = createTestDb('autosync-listeners');
    let online = true;
    let pullCount = 0;

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/sync/push')) {
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        return jsonResponse({
          results: body.operations.map((op) => ({ opId: op.opId, status: 'applied' })),
          serverCursor: '2026-12-14T16:00:00.000Z',
        } satisfies SyncPushResponse);
      }
      if (url.startsWith('/api/sync/pull')) {
        pullCount++;
        return jsonResponse(makeEmptyPullResponse());
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => online,
      debounceMs: 60,
    });

    const waitForNextSynced = (label: string) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              `Timed out waiting for ${label}; snap=${JSON.stringify(manager.getSnapshot())}; snapshots=${snapshots.join(',')}; pullCount=${pullCount}; fetchCalls=${fetcher.mock.calls.length}`,
            ),
          );
        }, 1000);
        const unsub = manager.subscribe((s) => {
          if (s.status === 'synced') {
            clearTimeout(timer);
            unsub();
            resolve();
          }
        });
      });

    const snapshots: string[] = [];
    const unsubscribe = manager.subscribe((s) => snapshots.push(s.status));
    const stopAutoSync = manager.startAutoSync();

    // Verify default debounceMs is 800ms when omitted
    const defaultDelayManager = createManager(db, { fetcher, isOnline: () => false });
    expect((defaultDelayManager as unknown as { debounceMs: number }).debounceMs).toBe(
      800,
    );

    const firstSynced = waitForNextSynced('firstSynced');
    await manager.writeLocalAndQueue({
      entityType: 'transaction',
      entityId: 'tx-debounce-1',
      action: 'upsert',
      payload: makeTx('tx-debounce-1'),
    });

    // Not flushed immediately on write
    expect(fetcher).not.toHaveBeenCalled();

    await firstSynced;
    expect(fetcher).toHaveBeenCalledTimes(2); // push + pull
    expect(pullCount).toBe(1);
    expect(manager.getSnapshot().status).toBe('synced');

    // Offline event updates snapshot
    online = false;
    window.dispatchEvent(new Event('offline'));
    expect(manager.getSnapshot().status).toBe('offline');

    // Online event triggers sync
    online = true;
    const secondSynced = waitForNextSynced('secondSynced');
    window.dispatchEvent(new Event('online'));
    await secondSynced;
    expect(fetcher).toHaveBeenCalledTimes(3); // pull only (no outbox)
    expect(pullCount).toBe(2);

    // Visibility change to visible triggers sync
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    const thirdSynced = waitForNextSynced('thirdSynced');
    document.dispatchEvent(new Event('visibilitychange'));
    await thirdSynced;
    expect(pullCount).toBe(3);

    // Cleanup removes listeners
    stopAutoSync();
    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 30));
    expect(pullCount).toBe(3);

    unsubscribe();
    expect(snapshots.length).toBeGreaterThan(0);
    expect(new ApiError(401, 'Unauthorized').status).toBe(401);
  });

  it('i18n translates core keys and built-in category i18nKeys cleanly across uz, ru, en', () => {
    const builtInCat: Category = {
      id: 'cat-1',
      familyId: FAMILY_ID,
      type: 'expense',
      name: 'Oziq-ovqat va bozor',
      i18nKey: 'cat_groceries',
      icon: 'ShoppingBag',
      isArchived: false,
      sortOrder: 1,
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
      deletedAt: null,
    };

    const customCat: Category = {
      ...builtInCat,
      id: 'cat-custom',
      name: 'Choyxona',
      i18nKey: null,
    };

    function Probe() {
      const { locale, setLocale, t, formatDate, formatMonth, getCategoryLabel } =
        useI18n();
      return React.createElement(
        'div',
        null,
        React.createElement('span', { 'data-testid': 'locale' }, locale),
        React.createElement('span', { 'data-testid': 'nav-debts' }, t('nav.debts')),
        React.createElement(
          'span',
          { 'data-testid': 'sync-reauth' },
          t('sync.needsReauth'),
        ),
        React.createElement(
          'span',
          { 'data-testid': 'sync-pending-param' },
          t('sync.pending', { count: 3 }),
        ),
        React.createElement(
          'span',
          { 'data-testid': 'cat-built' },
          getCategoryLabel(builtInCat),
        ),
        React.createElement(
          'span',
          { 'data-testid': 'cat-custom' },
          getCategoryLabel(customCat),
        ),
        React.createElement(
          'span',
          { 'data-testid': 'fmt-date' },
          formatDate('2026-12-14'),
        ),
        React.createElement(
          'span',
          { 'data-testid': 'fmt-month' },
          formatMonth('2026-12'),
        ),
        React.createElement(
          'button',
          { 'data-testid': 'to-ru', onClick: () => setLocale('ru') },
          'RU',
        ),
        React.createElement(
          'button',
          { 'data-testid': 'to-en', onClick: () => setLocale('en') },
          'EN',
        ),
      );
    }

    render(
      React.createElement(I18nProvider, null, React.createElement(Probe)),
    );

    // Default locale is 'uz'
    expect(screen.getByTestId('locale').textContent).toBe('uz');
    expect(screen.getByTestId('cat-built').textContent).toBe('Oziq-ovqat va bozor');
    expect(screen.getByTestId('cat-custom').textContent).toBe('Choyxona');
    expect(screen.getByTestId('fmt-month').textContent).toBe('Dekabr 2026');
    expect(screen.getByTestId('fmt-date').textContent).toContain('14');
    expect(screen.getByTestId('fmt-date').textContent).toContain('2026');
    expect(screen.getByTestId('nav-debts').textContent).toBeTruthy();
    expect(screen.getByTestId('sync-reauth').textContent).toBeTruthy();
    expect(screen.getByTestId('sync-pending-param').textContent).toBe('Navbatda: 3');

    // Switch to Russian
    act(() => {
      screen.getByTestId('to-ru').click();
    });
    expect(screen.getByTestId('locale').textContent).toBe('ru');
    expect(screen.getByTestId('cat-built').textContent).toBe('Продукты и базар');
    expect(screen.getByTestId('cat-custom').textContent).toBe('Choyxona');
    expect(screen.getByTestId('fmt-month').textContent).toBe('Декабрь 2026');
    expect(screen.getByTestId('nav-debts').textContent).not.toBe('nav.debts');
    expect(screen.getByTestId('sync-pending-param').textContent).toBe('В очереди: 3');

    // Switch to English
    act(() => {
      screen.getByTestId('to-en').click();
    });
    expect(screen.getByTestId('locale').textContent).toBe('en');
    expect(screen.getByTestId('cat-built').textContent).toBe('Groceries & Bazaar');
    expect(screen.getByTestId('cat-custom').textContent).toBe('Choyxona');
    expect(screen.getByTestId('fmt-month').textContent).toBe('December 2026');
    expect(screen.getByTestId('fmt-date').textContent).toBe('Dec 14, 2026');
    expect(screen.getByTestId('sync-pending-param').textContent).toBe('Pending: 3');
  });

  it('api-client attaches credentials=include, parses ApiError retryAfter, and routes auth/family calls', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      expect(init?.credentials).toBe('include');

      if (url === '/api/auth/login') {
        return new Response(
          JSON.stringify({ error: 'Too many failed login attempts', retryAfter: 900 }),
          {
            status: 429,
            headers: {
              'Content-Type': 'application/json',
              'Retry-After': '900',
            },
          },
        );
      }

      if (url === '/api/family/rates/USD' && init?.method === 'PUT') {
        return jsonResponse({
          rates: [
            {
              currency: 'USD',
              rateToUzs: 13000,
              source: 'manual',
              effectiveDate: '2026-12-14',
            },
          ],
        });
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const auth = createAuthApi(fetcher);
    const family = createFamilyApi(fetcher);

    await expect(
      auth.login({ login: 'owner1', password: 'wrong-password' }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 429,
      retryAfter: 900,
      message: 'Too many failed login attempts',
    });

    const ratesRes = await family.setRateOverride('USD', 13000);
    expect(ratesRes.rates[0].rateToUzs).toBe(13000);
    expect(ratesRes.rates[0].source).toBe('manual');
  });

  it('applyPushResponse preserves optimistic parent total when later chunk still has pending payment for same debt', async () => {
    const db = createTestDb('chunked-parent-protect');
    let online = false;
    let failSecondChunk = true;

    const baseDebt: Debt = {
      id: 'debt-partial-1',
      familyId: FAMILY_ID,
      kind: 'i_owe',
      debtType: 'installment',
      counterpartyName: 'Mediapark',
      title: 'Washer',
      totalAmountMinor: 50000000,
      currency: 'UZS',
      paidAmountMinor: 0,
      installmentMonths: 5,
      monthlyPaymentMinor: 10000000,
      dueDate: '2027-02-01',
      nextPaymentDate: '2026-12-20',
      status: 'active',
      note: null,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
      deletedAt: null,
    };
    await db.debts.put(baseDebt);
    await db.meta.put({
      key: 'last_synced_at',
      value: '2026-12-14T08:00:00.000Z',
    });

    const pushChunks: SyncPushRequest[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/sync/push')) {
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        pushChunks.push(body);
        if (pushChunks.length === 1) {
          return jsonResponse({
            results: body.operations.map((op) => ({
              opId: op.opId,
              status: 'applied',
            })),
            serverCursor: '2026-12-14T12:00:00.000Z',
            recomputedParents: {
              debts: [
                {
                  ...baseDebt,
                  paidAmountMinor: 10000000,
                  status: 'active',
                  serverUpdatedAt: '2026-12-14T12:00:00.000Z',
                },
              ],
              savingsGoals: [],
            },
          } satisfies SyncPushResponse);
        }
        if (failSecondChunk) {
          return jsonResponse({ error: 'Unauthorized' }, 401);
        }
        return jsonResponse({
          results: body.operations.map((op) => ({
            opId: op.opId,
            status: 'applied',
          })),
          serverCursor: '2026-12-14T12:05:00.000Z',
          recomputedParents: {
            debts: [
              {
                ...baseDebt,
                paidAmountMinor: 30000000,
                status: 'active',
                serverUpdatedAt: '2026-12-14T12:05:00.000Z',
              },
            ],
            savingsGoals: [],
          },
        } satisfies SyncPushResponse);
      }
      if (url.startsWith('/api/sync/pull')) {
        return jsonResponse(
          makeEmptyPullResponse({
            serverCursor: '2026-12-14T12:05:01.000Z',
            fullBootstrap: false,
          }),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => online,
    });

    const ts = '2026-12-14T10:00:00.000Z';
    const payment1: DebtPayment = {
      id: 'pay-chunk-1',
      familyId: FAMILY_ID,
      debtId: baseDebt.id,
      memberId: MEMBER_ID,
      amountMinor: 10000000,
      currency: 'UZS',
      rateToUzs: 1,
      appliedParentAmountMinor: 10000000,
      paidOn: '2026-12-14',
      linkedTransactionId: null,
      note: 'First installment',
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
    };
    await manager.writeLocalAndQueue({
      entityType: 'debt_payment',
      entityId: payment1.id,
      action: 'upsert',
      payload: payment1,
    });

    for (let i = 0; i < 24; i++) {
      await manager.writeLocalAndQueue({
        entityType: 'transaction',
        entityId: `tx-pad-${i}`,
        action: 'upsert',
        payload: makeTx(`tx-pad-${i}`),
      });
    }

    const payment2: DebtPayment = {
      ...payment1,
      id: 'pay-chunk-2',
      amountMinor: 20000000,
      appliedParentAmountMinor: 20000000,
      note: 'Second installment',
    };
    await manager.writeLocalAndQueue({
      entityType: 'debt_payment',
      entityId: payment2.id,
      action: 'upsert',
      payload: payment2,
    });

    expect((await db.debts.get(baseDebt.id))?.paidAmountMinor).toBe(30000000);
    expect(await db.syncOutbox.count()).toBe(26);

    online = true;
    const pausedSnap = await manager.syncNow();
    expect(pausedSnap.status).toBe('needs_reauth');
    expect(pausedSnap.pendingCount).toBe(1);

    // Chunk 1's 10M recomputedParents MUST NOT clobber local 30M while pay-chunk-2 is still pending
    const debtWhileChunk2Pending = await db.debts.get(baseDebt.id);
    expect(debtWhileChunk2Pending?.paidAmountMinor).toBe(30000000);

    // Re-auth and finish chunk 2
    failSecondChunk = false;
    const finalSnap = await manager.syncNow();
    expect(finalSnap.status).toBe('synced');
    expect(finalSnap.pendingCount).toBe(0);
    expect((await db.debts.get(baseDebt.id))?.paidAmountMinor).toBe(30000000);
  });

  it('bootstrapPull coalesces concurrent callers waking after an active syncNow', async () => {
    const db = createTestDb('bootstrap-concurrent');
    let pullCalls = 0;
    let resolveFirstPull!: (res: Response) => void;

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/sync/pull')) {
        pullCalls++;
        if (pullCalls === 1) {
          return await new Promise<Response>((resolve) => {
            resolveFirstPull = resolve;
          });
        }
        return jsonResponse(
          makeEmptyPullResponse({
            fullBootstrap: true,
            serverCursor: '2026-12-14T18:00:00.000Z',
          }),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => true,
    });

    const activeSync = manager.syncNow();
    await vi.waitFor(() => expect(pullCalls).toBe(1));

    // Launch two concurrent bootstrapPull calls while syncNow is active
    const b1 = manager.bootstrapPull();
    const b2 = manager.bootstrapPull();

    // Neither bootstrapPull should start until activeSync completes
    await Promise.resolve();
    expect(pullCalls).toBe(1);

    resolveFirstPull(
      jsonResponse(
        makeEmptyPullResponse({
          fullBootstrap: false,
          serverCursor: '2026-12-14T17:00:00.000Z',
        }),
      ),
    );

    const [syncSnap, bootSnap1, bootSnap2] = await Promise.all([
      activeSync,
      b1,
      b2,
    ]);
    expect(syncSnap.status).toBe('synced');
    expect(bootSnap1.status).toBe('synced');
    expect(bootSnap2.status).toBe('synced');
    expect(bootSnap1.lastSyncedAt).toBe('2026-12-14T18:00:00.000Z');
    // Exactly 1 pull for activeSync + 1 shared pull for both coalesced bootstrapPull calls
    expect(pullCalls).toBe(2);
  });

  it('TranslationKey stays strictly narrowed (not widened to string) with full uz/ru/en key parity', () => {
    type IsStrictUnion = string extends TranslationKey ? false : true;
    const isStrict: IsStrictUnion = true;
    expect(isStrict).toBe(true);

    const uzKeys = Object.keys(translations.uz).sort();
    expect(Object.keys(translations.ru).sort()).toEqual(uzKeys);
    expect(Object.keys(translations.en).sort()).toEqual(uzKeys);
  });

  it('performs full pull omitting ?since= when push returns skipped_stale and reconciles local Dexie', async () => {
    const db = createTestDb('skipped-stale-heal');
    const staleLocal = makeTx('tx-stale-1', {
      note: 'Stale local edit',
      amountMinor: 11100,
      updatedAt: '2026-12-14T10:00:00.000Z',
    });
    const serverAuthoritative = makeTx('tx-stale-1', {
      note: 'Authoritative server note',
      amountMinor: 99900,
      updatedAt: '2026-12-14T11:00:00.000Z',
      serverUpdatedAt: '2026-12-14T11:30:00.000Z',
    });

    await db.meta.put({
      key: 'last_synced_at',
      value: '2026-12-14T12:00:00.000Z',
    });

    const pullUrls: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/sync/push')) {
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        return jsonResponse({
          results: body.operations.map((op) => ({
            opId: op.opId,
            status: 'skipped_stale',
          })),
          serverCursor: '2026-12-14T12:00:00.000Z',
        } satisfies SyncPushResponse);
      }
      if (url.startsWith('/api/sync/pull')) {
        pullUrls.push(url);
        return jsonResponse(
          makeEmptyPullResponse({
            fullBootstrap: true,
            serverCursor: '2026-12-14T12:05:00.000Z',
            transactions: [serverAuthoritative],
          }),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => true,
    });

    await manager.writeLocalAndQueue({
      entityType: 'transaction',
      entityId: staleLocal.id,
      action: 'upsert',
      payload: staleLocal,
    });

    const snap = await manager.syncNow();
    expect(snap.status).toBe('synced');
    expect(pullUrls).toEqual(['/api/sync/pull']);

    const reconciled = await db.transactions.get('tx-stale-1');
    expect(reconciled?.note).toBe('Authoritative server note');
    expect(reconciled?.amountMinor).toBe(99900);
  });
});
