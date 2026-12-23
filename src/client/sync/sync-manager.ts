import type { Table } from 'dexie';
import type {
  Budget,
  Category,
  CurrencyCode,
  Debt,
  DebtPayment,
  GoalContribution,
  MemberPreferencesSync,
  MemberRoleSync,
  RateOverrideRow,
  RecurringInstance,
  RecurringPayment,
  SavingsGoal,
  SyncEntityType,
  SyncOperation,
  SyncPullResponse,
  SyncPushResponse,
  Transaction,
} from '../../shared/types';
import {
  localDb,
  recomputeEffectiveRates,
  type OilaviyLocalDb,
  type SyncOutboxItem,
} from '../db/local-db';
import { ApiError, syncPullApi, syncPushApi } from './api-client';

export const MAX_SYNC_PUSH_CHUNK = 25;
export const DEFAULT_DEBOUNCE_MS = 800;
/** Pauses between new tries after a failure: the network may be back without the browser noticing. */
export const RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000, 300_000] as const;
const MAX_PUSH_ROUNDS = 5;
const META_LAST_SYNCED_AT = 'last_synced_at';

export type SyncStatus =
  | 'synced'
  | 'syncing'
  | 'offline'
  | 'server_error'
  | 'pending'
  | 'needs_reauth';

export interface SyncSnapshot {
  status: SyncStatus;
  pendingCount: number;
  failedCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface SyncEntityMap {
  category: Category;
  transaction: Transaction;
  budget: Budget;
  debt: Debt;
  debt_payment: DebtPayment;
  recurring_payment: RecurringPayment;
  recurring_instance: RecurringInstance;
  savings_goal: SavingsGoal;
  goal_contribution: GoalContribution;
  member_preferences: MemberPreferencesSync;
  member_role: MemberRoleSync;
  rate_override: RateOverrideRow;
}

export type LocalUpsertMutation<K extends SyncEntityType = SyncEntityType> = {
  entityType: K;
  entityId: string;
  action: 'upsert';
  payload: SyncEntityMap[K];
  clientUpdatedAt?: string;
};

export type LocalDeleteMutation<K extends SyncEntityType = SyncEntityType> = {
  entityType: K;
  entityId: string;
  action: 'delete';
  payload?: Partial<SyncEntityMap[K]> & Record<string, unknown>;
  clientUpdatedAt?: string;
};

export type LocalMutation = LocalUpsertMutation | LocalDeleteMutation;

export interface SyncManagerOptions {
  fetcher?: typeof fetch;
  debounceMs?: number;
  isOnline?: () => boolean;
}

interface TimestampedEntity {
  id: string;
  updatedAt: string;
  deletedAt: string | null;
}

function getEntityTable<K extends SyncEntityType>(
  db: OilaviyLocalDb,
  entityType: K,
): Table<SyncEntityMap[K], string> {
  switch (entityType) {
    case 'category':
      return db.categories as unknown as Table<SyncEntityMap[K], string>;
    case 'transaction':
      return db.transactions as unknown as Table<SyncEntityMap[K], string>;
    case 'budget':
      return db.budgets as unknown as Table<SyncEntityMap[K], string>;
    case 'debt':
      return db.debts as unknown as Table<SyncEntityMap[K], string>;
    case 'debt_payment':
      return db.debtPayments as unknown as Table<SyncEntityMap[K], string>;
    case 'recurring_payment':
      return db.recurringPayments as unknown as Table<SyncEntityMap[K], string>;
    case 'recurring_instance':
      return db.recurringInstances as unknown as Table<SyncEntityMap[K], string>;
    case 'savings_goal':
      return db.savingsGoals as unknown as Table<SyncEntityMap[K], string>;
    case 'goal_contribution':
      return db.goalContributions as unknown as Table<SyncEntityMap[K], string>;
    case 'member_preferences':
    case 'member_role':
      return db.members as unknown as Table<SyncEntityMap[K], string>;
    case 'rate_override':
      return db.rateOverrides as unknown as Table<SyncEntityMap[K], string>;
  }
}

function toOutboxKey(entityType: SyncEntityType, entityId: string): string {
  return `${entityType}:${entityId}`;
}

function toSyncOperation(item: SyncOutboxItem): SyncOperation {
  return {
    opId: item.opId,
    entityType: item.entityType,
    entityId: item.entityId,
    action: item.action,
    payload: item.payload,
    clientUpdatedAt: item.clientUpdatedAt,
    baseVersion: item.baseVersion ?? null,
  };
}

function computeSignedContributionMinor(
  contrib: Pick<GoalContribution, 'direction' | 'appliedParentAmountMinor' | 'deletedAt'> | undefined,
): number {
  if (!contrib || contrib.deletedAt !== null) return 0;
  return contrib.direction === 'deposit'
    ? contrib.appliedParentAmountMinor
    : -contrib.appliedParentAmountMinor;
}

function computeDebtPaymentMinor(
  payment: Pick<DebtPayment, 'appliedParentAmountMinor' | 'deletedAt'> | undefined,
): number {
  if (!payment || payment.deletedAt !== null) return 0;
  return payment.appliedParentAmountMinor;
}

function isSnapshotEqual(a: SyncSnapshot, b: SyncSnapshot): boolean {
  return (
    a.status === b.status &&
    a.pendingCount === b.pendingCount &&
    a.failedCount === b.failedCount &&
    a.lastSyncedAt === b.lastSyncedAt &&
    a.lastError === b.lastError
  );
}

export class SyncManager {
  private readonly db: OilaviyLocalDb;
  private readonly fetcher?: typeof fetch;
  private readonly debounceMs: number;
  private readonly isOnlineFn: () => boolean;
  private readonly listeners = new Set<(snap: SyncSnapshot) => void>();

  private snapshot: SyncSnapshot;
  private inFlightSync: Promise<SyncSnapshot> | null = null;
  private inFlightBootstrap: Promise<SyncSnapshot> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private failedTries = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastQueuedAtMs = 0;
  private disposed = false;

  constructor(db: OilaviyLocalDb = localDb, options: SyncManagerOptions = {}) {
    this.db = db;
    this.fetcher = options.fetcher;
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.isOnlineFn =
      options.isOnline ??
      (() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

    this.snapshot = {
      status: this.isOnlineFn() ? 'synced' : 'offline',
      pendingCount: 0,
      failedCount: 0,
      lastSyncedAt: null,
      lastError: null,
    };
  }

  isOnline(): boolean {
    return this.isOnlineFn();
  }

  getSnapshot(): SyncSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snap: SyncSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async init(): Promise<SyncSnapshot> {
    return this.refreshSnapshot();
  }

  dispose(): void {
    this.disposed = true;
    this.clearDebounceTimer();
    this.listeners.clear();
  }

  async writeLocalAndQueue(mutation: LocalMutation): Promise<void> {
    return this.writeBatchAndQueue([mutation]);
  }

  async writeBatchAndQueue(mutations: LocalMutation[]): Promise<void> {
    if (mutations.length === 0) return;

    const affectedTables = new Set<Table<unknown, string>>([
      this.db.syncOutbox as unknown as Table<unknown, string>,
    ]);
    let touchesDebtPayment = false;
    let touchesGoalContrib = false;
    let touchesRateOverride = false;

    for (const m of mutations) {
      affectedTables.add(
        getEntityTable(this.db, m.entityType) as unknown as Table<unknown, string>,
      );
      if (m.entityType === 'debt_payment') touchesDebtPayment = true;
      if (m.entityType === 'goal_contribution') touchesGoalContrib = true;
      if (m.entityType === 'rate_override') touchesRateOverride = true;
    }

    if (touchesDebtPayment) {
      affectedTables.add(this.db.debts as unknown as Table<unknown, string>);
    }
    if (touchesGoalContrib) {
      affectedTables.add(this.db.savingsGoals as unknown as Table<unknown, string>);
    }

    await this.db.transaction('rw', Array.from(affectedTables), async () => {
      const explicitDebtIds = new Set<string>();
      const explicitGoalIds = new Set<string>();
      const debtDeltas = new Map<string, number>();
      const goalDeltas = new Map<string, number>();

      for (const m of mutations) {
        if (m.entityType === 'debt') explicitDebtIds.add(m.entityId);
        if (m.entityType === 'savings_goal') explicitGoalIds.add(m.entityId);

        const nowMs = Date.now();
        const payloadRecord = m.payload as unknown as Record<string, unknown> | undefined;
        const payloadUpdatedAt = payloadRecord?.updatedAt;
        const clientUpdatedAt =
          m.clientUpdatedAt ??
          (typeof payloadUpdatedAt === 'string' ? payloadUpdatedAt : undefined) ??
          new Date(nowMs).toISOString();

        const queueMs = Math.max(nowMs, this.lastQueuedAtMs + 1);
        this.lastQueuedAtMs = queueMs;
        const createdAt = new Date(queueMs).toISOString();

        const table = getEntityTable(this.db, m.entityType);
        const existingLocal = (await table.get(m.entityId)) as
          | Record<string, unknown>
          | undefined;

        const previousPendingItems = (await this.db.syncOutbox
          .where('[entityType+entityId]')
          .equals([m.entityType, m.entityId])
          .filter((item) => item.status === 'pending')
          .toArray())
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const previousPending = previousPendingItems[0];
        // What has been sent may be on the server already. It stays in the queue and the new operation follows it.
        const replaceableItems = previousPendingItems.filter((item) => !item.sentAt);
        const hasSentItems = replaceableItems.length < previousPendingItems.length;

        const cancelsUnsyncedCreate =
          m.action === 'delete' &&
          !hasSentItems &&
          previousPending?.action === 'upsert' &&
          (previousPending.baseVersion ?? null) === null;
        const baseVersion =
          previousPending?.baseVersion !== undefined
            ? previousPending.baseVersion
            : (existingLocal?.serverUpdatedAt as string | undefined) ?? null;

        if (m.entityType === 'debt_payment') {
          const prev = await this.db.debtPayments.get(m.entityId);
          const prevApplied = computeDebtPaymentMinor(prev);
          const nextApplied =
            m.action === 'upsert'
              ? computeDebtPaymentMinor(m.payload as DebtPayment)
              : 0;
          const debtId =
            m.action === 'upsert'
              ? (m.payload as DebtPayment).debtId
              : prev?.debtId;

          if (debtId) {
            const delta = nextApplied - prevApplied;
            debtDeltas.set(debtId, (debtDeltas.get(debtId) ?? 0) + delta);
          }
          if (
            prev &&
            m.action === 'upsert' &&
            prev.debtId !== (m.payload as DebtPayment).debtId
          ) {
            debtDeltas.set(
              prev.debtId,
              (debtDeltas.get(prev.debtId) ?? 0) - prevApplied,
            );
          }
        }

        if (m.entityType === 'goal_contribution') {
          const prev = await this.db.goalContributions.get(m.entityId);
          const prevSigned = computeSignedContributionMinor(prev);
          const nextSigned =
            m.action === 'upsert'
              ? computeSignedContributionMinor(m.payload as GoalContribution)
              : 0;
          const goalId =
            m.action === 'upsert'
              ? (m.payload as GoalContribution).goalId
              : prev?.goalId;

          if (goalId) {
            const delta = nextSigned - prevSigned;
            goalDeltas.set(goalId, (goalDeltas.get(goalId) ?? 0) + delta);
          }
          if (
            prev &&
            m.action === 'upsert' &&
            prev.goalId !== (m.payload as GoalContribution).goalId
          ) {
            goalDeltas.set(
              prev.goalId,
              (goalDeltas.get(prev.goalId) ?? 0) - prevSigned,
            );
          }
        }

        if (cancelsUnsyncedCreate) {
          if (previousPendingItems.length > 0) {
            await this.db.syncOutbox.bulkDelete(
              previousPendingItems.map((item) => item.opId),
            );
          }
          await table.delete(m.entityId);
          continue;
        }

        let outboxPayload: Record<string, unknown>;
        if (m.action === 'upsert') {
          if (m.entityType === 'member_preferences') {
            const p = m.payload as MemberPreferencesSync;
            const member = await this.db.members.get(m.entityId);
            const updatedAt = p.updatedAt ?? clientUpdatedAt;
            if (member) {
              await this.db.members.put({
                ...member,
                locale: p.language,
                theme: p.theme,
                updatedAt,
              });
            }
            outboxPayload = {
              memberId: m.entityId,
              language: p.language,
              theme: p.theme,
              updatedAt,
            };
          } else if (m.entityType === 'member_role') {
            const p = m.payload as MemberRoleSync;
            const member = await this.db.members.get(m.entityId);
            const updatedAt = p.updatedAt ?? clientUpdatedAt;
            if (member) {
              await this.db.members.put({
                ...member,
                role: p.role,
                viewScope: p.viewScope,
                updatedAt,
              });
            }
            outboxPayload = {
              memberId: m.entityId,
              role: p.role,
              viewScope: p.viewScope,
              updatedAt,
            };
          } else if (m.entityType === 'rate_override') {
            const p = m.payload as RateOverrideRow;
            const existingRow = await this.db.rateOverrides.get(m.entityId);
            const record: RateOverrideRow = {
              currency: p.currency,
              rateToUzs: p.rateToUzs,
              updatedAt: p.updatedAt ?? clientUpdatedAt,
              serverUpdatedAt: existingRow?.serverUpdatedAt,
              deletedAt: null,
            };
            await this.db.rateOverrides.put(record);
            outboxPayload = {
              currency: record.currency,
              rateToUzs: record.rateToUzs,
              updatedAt: record.updatedAt,
              deletedAt: null,
            };
          } else {
            const record = {
              ...(m.payload as unknown as Record<string, unknown>),
              id: m.entityId,
              updatedAt: payloadUpdatedAt ?? clientUpdatedAt,
            };
            await table.put(record as unknown as SyncEntityMap[typeof m.entityType]);
            outboxPayload = record;
          }
        } else {
          const deletedAt =
            typeof payloadRecord?.deletedAt === 'string'
              ? payloadRecord.deletedAt
              : clientUpdatedAt;
          if (m.entityType === 'rate_override') {
            const existingRow = await this.db.rateOverrides.get(m.entityId);
            if (existingRow) {
              await this.db.rateOverrides.put({
                ...existingRow,
                updatedAt: clientUpdatedAt,
                deletedAt,
              });
            }
            outboxPayload = {
              currency: m.entityId,
              updatedAt: clientUpdatedAt,
              deletedAt,
            };
          } else if (
            m.entityType === 'member_preferences' ||
            m.entityType === 'member_role'
          ) {
            throw new Error('Unsupported delete for member sync entity');
          } else {
            const existing = existingLocal as TimestampedEntity | undefined;
            if (existing) {
              await table.put({
                ...existing,
                ...(m.payload ?? {}),
                id: m.entityId,
                updatedAt: clientUpdatedAt,
                deletedAt,
              } as unknown as SyncEntityMap[typeof m.entityType]);
            }
            outboxPayload = {
              ...(m.payload ?? {}),
              id: m.entityId,
              updatedAt: clientUpdatedAt,
              deletedAt,
            };
          }
        }

        if (replaceableItems.length > 0) {
          await this.db.syncOutbox.bulkDelete(
            replaceableItems.map((item) => item.opId),
          );
        }
        const outboxItem: SyncOutboxItem = {
          opId: crypto.randomUUID(),
          entityType: m.entityType,
          entityId: m.entityId,
          action: m.action,
          payload: outboxPayload,
          clientUpdatedAt,
          baseVersion,
          createdAt,
          status: 'pending',
          errorMessage: null,
        };
        await this.db.syncOutbox.put(outboxItem);
      }

      // Apply optimistic parent balance updates inside the same Dexie transaction
      for (const [debtId, delta] of debtDeltas) {
        if (explicitDebtIds.has(debtId) || delta === 0) continue;
        const debt = await this.db.debts.get(debtId);
        if (!debt || debt.deletedAt !== null) continue;
        const paidAmountMinor = Math.max(0, debt.paidAmountMinor + delta);
        await this.db.debts.put({
          ...debt,
          paidAmountMinor,
          status: paidAmountMinor >= debt.totalAmountMinor ? 'settled' : 'active',
        });
      }

      for (const [goalId, delta] of goalDeltas) {
        if (explicitGoalIds.has(goalId) || delta === 0) continue;
        const goal = await this.db.savingsGoals.get(goalId);
        if (!goal || goal.deletedAt !== null) continue;
        const currentAmountMinor = Math.max(0, goal.currentAmountMinor + delta);
        const status =
          currentAmountMinor >= goal.targetAmountMinor
            ? 'completed'
            : goal.status === 'archived'
              ? 'archived'
              : 'active';
        await this.db.savingsGoals.put({
          ...goal,
          currentAmountMinor,
          status,
        });
      }
    });

    if (touchesRateOverride) {
      if ((await this.db.cbuRates.count()) === 0) {
        const currentRates = await this.db.rates.toArray();
        const seeded = currentRates
          .filter((row) => row.currency !== 'UZS' && row.source === 'cbu')
          .map((row) => ({
            currency: row.currency as Exclude<CurrencyCode, 'UZS'>,
            rateToUzs: row.rateToUzs,
            effectiveDate: row.effectiveDate,
            updatedAt: row.updatedAt,
          }));
        if (seeded.length > 0) {
          await this.db.cbuRates.bulkPut(seeded);
        }
      }
      await recomputeEffectiveRates(this.db);
    }

    await this.refreshSnapshot();

    if (this.isOnlineFn() && this.snapshot.status !== 'needs_reauth') {
      this.scheduleDebouncedSync();
    }
  }

  syncNow(): Promise<SyncSnapshot> {
    if (this.inFlightSync) {
      return this.inFlightSync;
    }

    let run!: Promise<SyncSnapshot>;
    const release = () => {
      if (this.inFlightSync === run) {
        this.inFlightSync = null;
      }
    };
    run = this.executeSyncNow(release).finally(release);
    this.inFlightSync = run;
    return run;
  }

  bootstrapPull(): Promise<SyncSnapshot> {
    if (this.inFlightBootstrap) {
      return this.inFlightBootstrap;
    }

    let bootstrapRun!: Promise<SyncSnapshot>;
    bootstrapRun = (async () => {
      while (this.inFlightSync) {
        await this.inFlightSync.catch(() => undefined);
      }

      let execRun!: Promise<SyncSnapshot>;
      const release = () => {
        if (this.inFlightSync === execRun) {
          this.inFlightSync = null;
        }
        if (this.inFlightBootstrap === bootstrapRun) {
          this.inFlightBootstrap = null;
        }
      };
      execRun = this.executeBootstrapPull(release).finally(release);
      this.inFlightSync = execRun;
      return execRun;
    })().finally(() => {
      if (this.inFlightBootstrap === bootstrapRun) {
        this.inFlightBootstrap = null;
      }
    });

    this.inFlightBootstrap = bootstrapRun;
    return bootstrapRun;
  }

  startAutoSync(): () => void {
    void this.refreshSnapshot();

    if (typeof window === 'undefined') {
      return () => {
        this.clearDebounceTimer();
      };
    }

    const handleOnline = () => {
      if (this.disposed) return;
      if (this.snapshot.status !== 'needs_reauth') {
        void this.syncNow();
      }
    };

    const handleOffline = () => {
      if (this.disposed) return;
      this.clearDebounceTimer();
      this.emitSnapshot({
        ...this.snapshot,
        status: 'offline',
      });
    };

    const handleVisibilityChange = () => {
      if (this.disposed) return;
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        this.isOnlineFn() &&
        this.snapshot.status !== 'needs_reauth'
      ) {
        void this.syncNow();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      this.clearDebounceTimer();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  /** Tries again by itself after a failure. A hidden page waits: coming back to it starts a sync anyway. */
  private scheduleRetry(minDelayMs = 0): void {
    if (this.disposed) return;
    const step = Math.min(this.failedTries, RETRY_DELAYS_MS.length - 1);
    const delay = Math.max(RETRY_DELAYS_MS[step]!, minDelayMs);
    this.failedTries += 1;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.disposed || !this.isOnlineFn()) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void this.syncNow();
    }, delay);
  }

  private scheduleDebouncedSync(): void {
    this.clearDebounceTimer();
    if (this.disposed) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (!this.disposed && this.isOnlineFn()) {
        void this.syncNow();
      }
    }, this.debounceMs);
  }

  private emitSnapshot(next: SyncSnapshot): SyncSnapshot {
    if (!isSnapshotEqual(this.snapshot, next)) {
      this.snapshot = next;
      for (const listener of this.listeners) {
        listener(next);
      }
    }
    return this.snapshot;
  }

  async clearFailedOutboxItems(): Promise<SyncSnapshot> {
    const failedKeys = await this.db.syncOutbox
      .where('status')
      .equals('failed')
      .primaryKeys();
    if (failedKeys.length > 0) {
      await this.db.syncOutbox.bulkDelete(failedKeys);
    }
    const current = await this.readQueueAndCursor();
    const status: SyncStatus = !this.isOnlineFn()
      ? 'offline'
      : this.snapshot.status === 'needs_reauth'
        ? 'needs_reauth'
        : current.pendingCount > 0
          ? 'pending'
          : 'synced';
    return this.emitSnapshot({
      status,
      pendingCount: current.pendingCount,
      failedCount: current.failedCount,
      lastSyncedAt: current.lastSyncedAt,
      lastError: current.failedCount > 0 ? current.firstFailedError : null,
    });
  }

  private async readQueueAndCursor(): Promise<{
    pendingCount: number;
    failedCount: number;
    firstFailedError: string | null;
    lastSyncedAt: string | null;
  }> {
    const [pendingCount, failedOps, cursorMeta] = await Promise.all([
      this.db.syncOutbox.where('status').equals('pending').count(),
      this.db.syncOutbox.where('status').equals('failed').sortBy('createdAt'),
      this.db.meta.get(META_LAST_SYNCED_AT),
    ]);
    return {
      pendingCount,
      failedCount: failedOps.length,
      firstFailedError:
        failedOps[0]?.errorMessage ??
        (failedOps.length > 0 ? 'Rejected by server' : null),
      lastSyncedAt: cursorMeta?.value ?? null,
    };
  }

  private async refreshSnapshot(): Promise<SyncSnapshot> {
    const { pendingCount, failedCount, firstFailedError, lastSyncedAt } =
      await this.readQueueAndCursor();
    let status: SyncStatus;

    if (!this.isOnlineFn()) {
      status = 'offline';
    } else if (this.snapshot.status === 'needs_reauth') {
      status = 'needs_reauth';
    } else if (pendingCount > 0) {
      status = 'pending';
    } else {
      status = 'synced';
    }

    return this.emitSnapshot({
      status,
      pendingCount,
      failedCount,
      lastSyncedAt,
      lastError: failedCount > 0 ? firstFailedError : this.snapshot.lastError,
    });
  }

  /** The oldest waiting operation of every record: a later one needs the version the server gives to the earlier one. */
  private async nextOperations(pushed: ReadonlySet<string>): Promise<SyncOutboxItem[]> {
    const pending = await this.db.syncOutbox
      .where('status')
      .equals('pending')
      .sortBy('createdAt');
    const seen = new Set<string>();
    return pending.filter((item) => {
      const key = toOutboxKey(item.entityType, item.entityId);
      if (seen.has(key)) return false;
      seen.add(key);
      return !pushed.has(item.opId);
    });
  }

  /** Marks the operations as sent and drops those the person has replaced or cancelled in the meantime. */
  private async markSent(items: SyncOutboxItem[]): Promise<SyncOutboxItem[]> {
    return this.db.transaction('rw', this.db.syncOutbox, async () => {
      const current = (await this.db.syncOutbox.bulkGet(items.map((item) => item.opId))).filter(
        (item): item is SyncOutboxItem => item !== undefined && item.status === 'pending',
      );
      const sentAt = new Date().toISOString();
      const marked = current.map((item) => ({ ...item, sentAt: item.sentAt ?? sentAt }));
      if (marked.length > 0) await this.db.syncOutbox.bulkPut(marked);
      return marked;
    });
  }

  /** Sends the rejected entries once more. The version of this device wins over the one that was in the way. */
  async retryFailedOutboxItems(): Promise<SyncSnapshot> {
    await this.db.transaction('rw', this.db.tables, async () => {
      const failed = await this.db.syncOutbox.where('status').equals('failed').sortBy('createdAt');
      for (const item of failed) {
        await this.db.syncOutbox.delete(item.opId);
        const newer = await this.db.syncOutbox
          .where('[entityType+entityId]')
          .equals([item.entityType, item.entityId])
          .count();
        // A later entry about the same record holds everything this one had
        if (newer > 0) continue;
        const isMember =
          item.entityType === 'member_preferences' || item.entityType === 'member_role';
        const table = getEntityTable(this.db, item.entityType);
        const local = (await table.get(item.entityId)) as Record<string, unknown> | undefined;
        const baseVersion = (local?.serverUpdatedAt as string | undefined) ?? null;
        if (!isMember && item.action === 'upsert') {
          await table.put({
            ...item.payload,
            serverUpdatedAt: baseVersion ?? undefined,
          } as unknown as SyncEntityMap[typeof item.entityType]);
        }
        await this.db.syncOutbox.put({
          ...item,
          opId: crypto.randomUUID(),
          baseVersion,
          status: 'pending',
          errorMessage: null,
          sentAt: undefined,
        });
      }
    });
    await this.refreshSnapshot();
    return this.syncNow();
  }

  private async executeSyncNow(releaseLock: () => void): Promise<SyncSnapshot> {
    this.clearDebounceTimer();
    const initial = await this.readQueueAndCursor();

    if (!this.isOnlineFn()) {
      releaseLock();
      return this.emitSnapshot({
        status: 'offline',
        pendingCount: initial.pendingCount,
        failedCount: initial.failedCount,
        lastSyncedAt: initial.lastSyncedAt,
        lastError: initial.failedCount > 0 ? initial.firstFailedError : null,
      });
    }

    this.emitSnapshot({
      status: 'syncing',
      pendingCount: initial.pendingCount,
      failedCount: initial.failedCount,
      lastSyncedAt: initial.lastSyncedAt,
      lastError: initial.failedCount > 0 ? initial.firstFailedError : null,
    });

    try {
      let shouldFullPull = false;
      const pushed = new Set<string>();
      for (let round = 0; round < MAX_PUSH_ROUNDS; round += 1) {
        const batch = await this.nextOperations(pushed);
        if (batch.length === 0) break;
        for (let i = 0; i < batch.length; i += MAX_SYNC_PUSH_CHUNK) {
          const chunk = await this.markSent(batch.slice(i, i + MAX_SYNC_PUSH_CHUNK));
          chunk.forEach((item) => pushed.add(item.opId));
          if (chunk.length === 0) continue;
          const pushRes = await syncPushApi(chunk.map(toSyncOperation), this.fetcher);
          if (await this.applyPushResponse(chunk, pushRes)) {
            shouldFullPull = true;
          }
        }
      }

      // On skipped_stale, omit ?since= so stale local IndexedDB rows are overwritten
      // by authoritative server records even if serverUpdatedAt <= lastSyncedAt.
      const cursorAfterPush = shouldFullPull
        ? undefined
        : ((await this.db.meta.get(META_LAST_SYNCED_AT))?.value ?? null);
      const pullRes = await syncPullApi(cursorAfterPush, this.fetcher);
      await this.applyPullResponse(pullRes);

      this.failedTries = 0;
      const finalState = await this.readQueueAndCursor();
      const nextStatus: SyncStatus =
        finalState.pendingCount > 0 ? 'pending' : 'synced';

      releaseLock();
      const snap = this.emitSnapshot({
        status: nextStatus,
        pendingCount: finalState.pendingCount,
        failedCount: finalState.failedCount,
        lastSyncedAt: finalState.lastSyncedAt,
        lastError:
          finalState.failedCount > 0 ? finalState.firstFailedError : null,
      });

      if (finalState.pendingCount > 0 && this.isOnlineFn()) {
        this.scheduleDebouncedSync();
      }
      return snap;
    } catch (error) {
      return this.handleSyncError(error, releaseLock);
    }
  }

  private async executeBootstrapPull(
    releaseLock: () => void,
  ): Promise<SyncSnapshot> {
    this.clearDebounceTimer();
    const initial = await this.readQueueAndCursor();

    if (!this.isOnlineFn()) {
      releaseLock();
      return this.emitSnapshot({
        status: 'offline',
        pendingCount: initial.pendingCount,
        failedCount: initial.failedCount,
        lastSyncedAt: initial.lastSyncedAt,
        lastError: initial.failedCount > 0 ? initial.firstFailedError : null,
      });
    }

    this.emitSnapshot({
      status: 'syncing',
      pendingCount: initial.pendingCount,
      failedCount: initial.failedCount,
      lastSyncedAt: initial.lastSyncedAt,
      lastError: initial.failedCount > 0 ? initial.firstFailedError : null,
    });

    try {
      // Request full bootstrap without ?since= while preserving any pending outbox items
      const pullRes = await syncPullApi(undefined, this.fetcher);
      await this.applyPullResponse(pullRes);

      this.failedTries = 0;
      const finalState = await this.readQueueAndCursor();
      releaseLock();
      return this.emitSnapshot({
        status: finalState.pendingCount > 0 ? 'pending' : 'synced',
        pendingCount: finalState.pendingCount,
        failedCount: finalState.failedCount,
        lastSyncedAt: finalState.lastSyncedAt,
        lastError:
          finalState.failedCount > 0 ? finalState.firstFailedError : null,
      });
    } catch (error) {
      return this.handleSyncError(error, releaseLock);
    }
  }

  private async handleSyncError(
    error: unknown,
    releaseLock: () => void,
  ): Promise<SyncSnapshot> {
    const current = await this.readQueueAndCursor();
    const message =
      error instanceof Error ? error.message : 'Sync request failed';

    releaseLock();

    if (error instanceof ApiError) {
      if (error.status === 401) {
        this.clearDebounceTimer();
        return this.emitSnapshot({
          status: 'needs_reauth',
          pendingCount: current.pendingCount,
          failedCount: current.failedCount,
          lastSyncedAt: current.lastSyncedAt,
          lastError: message,
        });
      }

      this.scheduleRetry((error.retryAfter ?? 0) * 1000);
      return this.emitSnapshot({
        status: 'server_error',
        pendingCount: current.pendingCount,
        failedCount: current.failedCount,
        lastSyncedAt: current.lastSyncedAt,
        lastError: message,
      });
    }

    if (this.isOnlineFn()) this.scheduleRetry();
    return this.emitSnapshot({
      status: 'offline',
      pendingCount: current.pendingCount,
      failedCount: current.failedCount,
      lastSyncedAt: current.lastSyncedAt,
      lastError: message,
    });
  }

  private async applyPushResponse(
    chunk: SyncOutboxItem[],
    pushRes: SyncPushResponse,
  ): Promise<boolean> {
    const resultsByOpId = new Map(pushRes.results.map((r) => [r.opId, r]));
    let shouldFullPull = false;

    await this.db.transaction('rw', this.db.tables, async () => {
      const toDelete: string[] = [];
      const ackedItems: Array<{ item: SyncOutboxItem; result: SyncPushResponse['results'][number] }> = [];

      for (const item of chunk) {
        const result = resultsByOpId.get(item.opId);
        if (!result) continue;

        if (result.status === 'skipped_stale' || result.status === 'conflict') {
          shouldFullPull = true;
          if (result.status === 'conflict') {
            await this.db.syncOutbox.put({
              ...item,
              status: 'failed',
              errorMessage: result.reason ?? 'Conflict',
            });
          } else {
            toDelete.push(item.opId);
          }
        } else if (
          result.status === 'applied' ||
          result.status === 'duplicate'
        ) {
          toDelete.push(item.opId);
          ackedItems.push({ item, result });
        } else if (result.status === 'rejected') {
          await this.db.syncOutbox.put({
            ...item,
            status: 'failed',
            errorMessage: result.reason ?? 'Rejected by server',
          });
        }
      }

      if (toDelete.length > 0) {
        await this.db.syncOutbox.bulkDelete(toDelete);
      }

      for (const { item, result } of ackedItems) {
        const serverUpdatedAt = result.serverUpdatedAt ?? pushRes.serverCursor;
        if (!serverUpdatedAt) continue;
        await this.updateLocalServerVersion(item.entityType, item.entityId, serverUpdatedAt);
        const newerPending = await this.db.syncOutbox
          .where('[entityType+entityId]')
          .equals([item.entityType, item.entityId])
          .filter((pending) => pending.status === 'pending')
          .toArray();
        for (const pending of newerPending) {
          if (pending.opId === item.opId) continue;
          if (
            pending.baseVersion === undefined ||
            pending.baseVersion === null ||
            pending.baseVersion === (item.baseVersion ?? null)
          ) {
            await this.db.syncOutbox.put({
              ...pending,
              baseVersion: serverUpdatedAt,
            });
          }
        }
      }

      if (pushRes.recomputedParents) {
        const protectedKeys = await this.collectProtectedEntityKeys();

        const safeDebts = pushRes.recomputedParents.debts.filter(
          (debt) => !protectedKeys.has(toOutboxKey('debt', debt.id)),
        );
        if (safeDebts.length > 0) {
          await this.db.debts.bulkPut(safeDebts);
        }

        const safeGoals = pushRes.recomputedParents.savingsGoals.filter(
          (goal) => !protectedKeys.has(toOutboxKey('savings_goal', goal.id)),
        );
        if (safeGoals.length > 0) {
          await this.db.savingsGoals.bulkPut(safeGoals);
        }
      }
    });

    return shouldFullPull;
  }

  private async updateLocalServerVersion(
    entityType: SyncEntityType,
    entityId: string,
    serverUpdatedAt: string,
  ): Promise<void> {
    if (entityType === 'member_preferences' || entityType === 'member_role') {
      const member = await this.db.members.get(entityId);
      if (member) {
        await this.db.members.put({ ...member, serverUpdatedAt });
      }
      return;
    }
    const table = getEntityTable(this.db, entityType);
    const row = (await table.get(entityId)) as Record<string, unknown> | undefined;
    if (row) {
      await table.put({ ...row, serverUpdatedAt } as unknown as SyncEntityMap[typeof entityType]);
    }
  }

  private async collectProtectedEntityKeys(): Promise<Set<string>> {
    const pendingItems = await this.db.syncOutbox
      .where('status')
      .equals('pending')
      .toArray();
    const protectedKeys = new Set<string>();

    for (const item of pendingItems) {
      protectedKeys.add(toOutboxKey(item.entityType, item.entityId));

      if (item.entityType === 'debt_payment') {
        const debtId =
          typeof item.payload.debtId === 'string'
            ? item.payload.debtId
            : (await this.db.debtPayments.get(item.entityId))?.debtId;
        if (debtId) {
          protectedKeys.add(toOutboxKey('debt', debtId));
        }
      }

      if (item.entityType === 'goal_contribution') {
        const goalId =
          typeof item.payload.goalId === 'string'
            ? item.payload.goalId
            : (await this.db.goalContributions.get(item.entityId))?.goalId;
        if (goalId) {
          protectedKeys.add(toOutboxKey('savings_goal', goalId));
        }
      }
    }

    return protectedKeys;
  }

  private async applyPullResponse(pullRes: SyncPullResponse): Promise<void> {
    let needsRateRecompute = false;
    await this.db.transaction('rw', this.db.tables, async () => {
      const protectedKeys = await this.collectProtectedEntityKeys();
      const isMemberProtected = (id: string) =>
        protectedKeys.has(toOutboxKey('member_preferences', id)) ||
        protectedKeys.has(toOutboxKey('member_role', id));

      if (pullRes.fullBootstrap) {
        const remoteMemberIds = new Set(pullRes.members.map((m) => m.id));
        const localMemberIds = await this.db.members.toCollection().primaryKeys();
        const staleMemberIds = localMemberIds.filter(
          (id) => !remoteMemberIds.has(id) && !isMemberProtected(id),
        );
        if (staleMemberIds.length > 0) {
          await this.db.members.bulkDelete(staleMemberIds);
        }
      }
      const safeMembers = pullRes.members.filter((member) => !isMemberProtected(member.id));
      if (safeMembers.length > 0) {
        await this.db.members.bulkPut(safeMembers);
      }

      const entitySets: Array<{
        entityType: SyncEntityType;
        rows: Array<{ id: string }>;
      }> = [
        { entityType: 'category', rows: pullRes.categories },
        { entityType: 'transaction', rows: pullRes.transactions },
        { entityType: 'budget', rows: pullRes.budgets },
        { entityType: 'debt', rows: pullRes.debts },
        { entityType: 'debt_payment', rows: pullRes.debtPayments },
        { entityType: 'recurring_payment', rows: pullRes.recurringPayments },
        { entityType: 'recurring_instance', rows: pullRes.recurringInstances },
        { entityType: 'savings_goal', rows: pullRes.savingsGoals },
        { entityType: 'goal_contribution', rows: pullRes.goalContributions },
      ];

      for (const { entityType, rows } of entitySets) {
        const table = getEntityTable(this.db, entityType);

        if (pullRes.fullBootstrap) {
          const remoteIds = new Set(rows.map((r) => r.id));
          const localIds = await table.toCollection().primaryKeys();
          const staleIds = localIds.filter(
            (id) =>
              !remoteIds.has(id) &&
              !protectedKeys.has(toOutboxKey(entityType, id)),
          );
          if (staleIds.length > 0) {
            await table.bulkDelete(staleIds);
          }
        }

        const safeRows = rows.filter(
          (row) => !protectedKeys.has(toOutboxKey(entityType, row.id)),
        );
        if (safeRows.length > 0) {
          await table.bulkPut(
            safeRows as Array<SyncEntityMap[typeof entityType]>,
          );
        }
      }

      if (pullRes.cbuRates !== undefined) {
        await this.db.cbuRates.clear();
        if (pullRes.cbuRates.length > 0) {
          await this.db.cbuRates.bulkPut(pullRes.cbuRates);
        }
        needsRateRecompute = true;
      }
      if (pullRes.rateOverrides !== undefined) {
        const localProtected = (await this.db.rateOverrides.toArray()).filter((row) =>
          protectedKeys.has(toOutboxKey('rate_override', row.currency)),
        );
        await this.db.rateOverrides.clear();
        const safeRemote = pullRes.rateOverrides.filter(
          (row) => !protectedKeys.has(toOutboxKey('rate_override', row.currency)),
        );
        if (safeRemote.length > 0) {
          await this.db.rateOverrides.bulkPut(safeRemote);
        }
        if (localProtected.length > 0) {
          await this.db.rateOverrides.bulkPut(localProtected);
        }
        needsRateRecompute = true;
      }

      if (needsRateRecompute) {
        // Effective rates are recomputed immediately after this transaction.
      } else if (pullRes.fullBootstrap || pullRes.rates.length > 0) {
        await this.db.rates.clear();
        if (pullRes.rates.length > 0) {
          await this.db.rates.bulkPut(pullRes.rates);
        }
      }

      await this.db.meta.put({
        key: META_LAST_SYNCED_AT,
        value: pullRes.serverCursor,
      });
    });

    if (needsRateRecompute) {
      await recomputeEffectiveRates(this.db);
    }
  }
}

export const syncManager = new SyncManager(localDb);