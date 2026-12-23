// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SyncOperation, SyncOpResult, Transaction } from '../../src/shared/types';
import { createLocalDb, type OilaviyLocalDb } from '../../src/client/db/local-db';
import { apiFetch } from '../../src/client/sync/api-client';
import { RETRY_DELAYS_MS, SyncManager } from '../../src/client/sync/sync-manager';

const TS = '2026-12-24T10:00:00.000Z';

function makeTx(id: string, note: string): Transaction {
  return {
    id,
    familyId: 'fam',
    memberId: 'mem',
    type: 'expense',
    amountMinor: 100000,
    currency: 'UZS',
    rateToUzs: 1,
    uzsEquivalentMinor: 100000,
    categoryId: 'cat',
    occurredOn: '2026-12-24',
    note,
    paymentMethod: null,
    sourceType: 'manual',
    sourceId: null,
    createdAt: TS,
    updatedAt: TS,
    deletedAt: null,
  };
}

/** Checks versions the way the worker does: src/worker/services/sync-engine.ts. */
class FakeServer {
  rows = new Map<string, Record<string, unknown>>();
  done = new Map<string, string>();
  pushes = 0;
  tick = Date.parse('2026-12-24T11:00:00.000Z');
  mode: 'ok' | 'lose-answer' | '500' = 'ok';
  onPush: (() => Promise<void>) | null = null;

  fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (this.mode === '500') return json({ error: 'boom' }, 500);
    const cursor = new Date((this.tick += 1000)).toISOString();
    if (String(input).includes('/api/sync/push')) {
      this.pushes += 1;
      const { operations } = JSON.parse(String(init?.body)) as { operations: SyncOperation[] };
      const results = operations.map((op): SyncOpResult => {
        const before = this.done.get(op.opId);
        if (before) return { opId: op.opId, status: 'duplicate', serverUpdatedAt: before };
        const existing = this.rows.get(op.entityId);
        if ((existing?.serverUpdatedAt ?? null) !== (op.baseVersion ?? null)) {
          return { opId: op.opId, status: 'conflict', reason: 'Record changed on server; pull and retry' };
        }
        this.rows.set(op.entityId, { ...existing, ...op.payload, serverUpdatedAt: cursor });
        this.done.set(op.opId, cursor);
        return { opId: op.opId, status: 'applied', serverUpdatedAt: cursor };
      });
      await this.onPush?.();
      if (this.mode === 'lose-answer') {
        this.mode = 'ok';
        throw new TypeError('Failed to fetch');
      }
      return json({ results, serverCursor: cursor });
    }
    const since = new URL(String(input), 'http://x').searchParams.get('since');
    return json({
      serverCursor: cursor,
      fullBootstrap: !since,
      members: [], categories: [], budgets: [], debts: [], debtPayments: [], recurringPayments: [],
      recurringInstances: [], savingsGoals: [], goalContributions: [], rates: [],
      transactions: [...this.rows.values()].filter((r) => !since || String(r.serverUpdatedAt) > since),
    });
  });

  live = () => [...this.rows.values()].filter((r) => !r.deletedAt).map((r) => r.note);
}

describe('entries on a bad network', () => {
  const open: Array<{ db: OilaviyLocalDb; manager: SyncManager }> = [];

  function setup() {
    const server = new FakeServer();
    const db = createLocalDb(`queue-${crypto.randomUUID()}`);
    const manager = new SyncManager(db, { fetcher: server.fetcher, isOnline: () => true, debounceMs: 1e6 });
    open.push({ db, manager });
    const put = (tx: Transaction) =>
      manager.writeLocalAndQueue({ entityType: 'transaction', entityId: tx.id, action: 'upsert', payload: tx });
    const remove = (id: string) =>
      manager.writeLocalAndQueue({
        entityType: 'transaction', entityId: id, action: 'delete', payload: { deletedAt: TS },
      });
    const local = async () => (await db.transactions.toArray()).filter((t) => !t.deletedAt).map((t) => t.note);
    return { server, db, manager, put, remove, local };
  }

  afterEach(async () => {
    vi.useRealTimers();
    for (const { db, manager } of open.splice(0)) {
      manager.dispose();
      await db.delete();
    }
  });

  it('keeps an entry cancelled when it was already on its way', async () => {
    const { server, manager, put, remove, local, db } = setup();
    await put(makeTx('t1', 'Bekor'));
    server.onPush = async () => {
      server.onPush = null;
      await remove('t1');
    };
    await manager.syncNow();
    await manager.syncNow();
    expect(server.live()).toEqual([]);
    expect(await local()).toEqual([]);
    expect(await db.syncOutbox.count()).toBe(0);
  });

  it('sends a correction after the answer to the first try was lost', async () => {
    const { server, manager, put, local, db } = setup();
    await put(makeTx('t1', 'Xato'));
    server.mode = 'lose-answer';
    await manager.syncNow();
    expect(server.live()).toEqual(['Xato']);
    await put(makeTx('t1', 'Tuzatildi'));
    const snap = await manager.syncNow();
    expect(snap.failedCount).toBe(0);
    expect(server.live()).toEqual(['Tuzatildi']);
    expect(await local()).toEqual(['Tuzatildi']);
    expect(await db.syncOutbox.count()).toBe(0);
  });

  it('still cancels an entry that was never sent without calling the server', async () => {
    const { server, manager, put, remove, db } = setup();
    await put(makeTx('t1', 'Bekor'));
    await remove('t1');
    await manager.syncNow();
    expect(server.pushes).toBe(0);
    expect(await db.syncOutbox.count()).toBe(0);
  });

  it('names a broken server and tries again by itself', async () => {
    const { server, manager, put } = setup();
    await put(makeTx('t1', 'Bozor'));
    server.mode = '500';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const snap = await manager.syncNow();
    expect(snap.status).toBe('server_error');
    expect(snap.pendingCount).toBe(1);
    server.mode = 'ok';
    vi.advanceTimersByTime(RETRY_DELAYS_MS[0]);
    vi.useRealTimers();
    await vi.waitFor(() => expect(server.live()).toEqual(['Bozor']));
    await vi.waitFor(() => expect(manager.getSnapshot().status).toBe('synced'));
  });

  it('sends a rejected entry again with the version of this device', async () => {
    const { server, manager, put, db, local } = setup();
    await put(makeTx('t1', 'Bozor'));
    await manager.syncNow();
    // Somebody else changes the same record
    server.rows.set('t1', { ...server.rows.get('t1'), note: 'Boshqa', serverUpdatedAt: '2026-12-24T11:30:00.000Z' });
    server.tick = Date.parse('2026-12-24T11:31:00.000Z');
    await put({ ...makeTx('t1', 'Meniki'), serverUpdatedAt: (await db.transactions.get('t1'))?.serverUpdatedAt } as Transaction);
    expect((await manager.syncNow()).failedCount).toBe(1);
    expect(await local()).toEqual(['Boshqa']);
    const snap = await manager.retryFailedOutboxItems();
    expect(snap.failedCount).toBe(0);
    expect(server.live()).toEqual(['Meniki']);
    expect(await local()).toEqual(['Meniki']);
  });

  it('gives up on a request that never gets an answer', async () => {
    const hanging: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    await expect(apiFetch('/api/x', { fetcher: hanging, timeoutMs: 20 })).rejects.toThrow('Aborted');
  });
});
