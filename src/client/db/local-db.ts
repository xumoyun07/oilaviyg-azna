import Dexie, { type Table } from 'dexie';
import type {
  Budget,
  Category,
  CurrencyCode,
  Debt,
  DebtPayment,
  EffectiveRateRow,
  GlobalRateRow,
  GoalContribution,
  Member,
  RateOverrideRow,
  RecurringInstance,
  RecurringPayment,
  SavingsGoal,
  SyncEntityType,
  Transaction,
} from '../../shared/types';

export interface SyncOutboxItem {
  opId: string;
  entityType: SyncEntityType;
  entityId: string;
  action: 'upsert' | 'delete';
  payload: Record<string, unknown>;
  clientUpdatedAt: string;
  baseVersion?: string | null;
  createdAt: string;
  status: 'pending' | 'failed';
  /** Set right before the first send. From then on the server may already have it, even without an answer. */
  sentAt?: string;
  errorMessage: string | null;
}

export interface LocalMetaItem {
  key: string;
  value: string | null;
}

export class OilaviyLocalDb extends Dexie {
  members!: Table<Member, string>;
  categories!: Table<Category, string>;
  transactions!: Table<Transaction, string>;
  budgets!: Table<Budget, string>;
  debts!: Table<Debt, string>;
  debtPayments!: Table<DebtPayment, string>;
  recurringPayments!: Table<RecurringPayment, string>;
  recurringInstances!: Table<RecurringInstance, string>;
  savingsGoals!: Table<SavingsGoal, string>;
  goalContributions!: Table<GoalContribution, string>;
  rates!: Table<EffectiveRateRow, CurrencyCode>;
  cbuRates!: Table<GlobalRateRow, string>;
  rateOverrides!: Table<RateOverrideRow, string>;
  syncOutbox!: Table<SyncOutboxItem, string>;
  meta!: Table<LocalMetaItem, string>;

  constructor(name = 'oilaviy-gazna') {
    super(name);
    const schemaV1 = {
      members: 'id, familyId, role, deletedAt',
      categories: 'id, familyId, type, sortOrder, deletedAt',
      transactions:
        'id, familyId, memberId, type, categoryId, occurredOn, sourceType, sourceId, deletedAt',
      budgets: 'id, familyId, monthKey, categoryId, deletedAt',
      debts: 'id, familyId, kind, status, dueDate, nextPaymentDate, deletedAt',
      debtPayments: 'id, familyId, debtId, memberId, paidOn, deletedAt',
      recurringPayments: 'id, familyId, categoryId, deletedAt',
      recurringInstances: 'id, familyId, recurringId, periodKey, status, deletedAt',
      savingsGoals: 'id, familyId, status, deletedAt',
      goalContributions: 'id, familyId, goalId, memberId, contributedOn, deletedAt',
      rates: 'currency',
      syncOutbox: 'opId, createdAt, status, entityType, entityId',
      meta: 'key',
    } as const;
    this.version(1).stores(schemaV1);
    this.version(2)
      .stores({
        ...schemaV1,
        syncOutbox: 'opId, createdAt, status, entityType, entityId, [entityType+entityId]',
        cbuRates: 'currency',
        rateOverrides: 'currency',
      })
      .upgrade(async (tx) => {
        await tx.table('members').toCollection().modify((member: Member) => {
          if (!member.theme) member.theme = 'system';
          if (member.hasLogin === undefined) member.hasLogin = Boolean(member.login);
          if (member.hasPassword === undefined) member.hasPassword = false;
        });
        await tx.table('recurringPayments').toCollection().modify((payment: Record<string, unknown>) => {
          if (!payment.startDate) payment.startDate = '1970-01-01';
          if (payment.dayOfWeek === undefined) payment.dayOfWeek = null;
          if (payment.monthOfYear === undefined) payment.monthOfYear = null;
          if (payment.frequency === 'weekly' || payment.frequency === 'yearly') {
            payment.frequency = 'monthly';
            payment.dayOfWeek = null;
            payment.monthOfYear = null;
          }
        });
        const tableByType: Record<string, string> = {
          category: 'categories',
          transaction: 'transactions',
          budget: 'budgets',
          debt: 'debts',
          debt_payment: 'debtPayments',
          recurring_payment: 'recurringPayments',
          recurring_instance: 'recurringInstances',
          savings_goal: 'savingsGoals',
          goal_contribution: 'goalContributions',
          member_preferences: 'members',
          member_role: 'members',
          rate_override: 'rateOverrides',
        };
        const outboxItems = await tx.table('syncOutbox').toArray();
        for (const item of outboxItems as Array<SyncOutboxItem & { baseVersion?: string | null }>) {
          if (item.baseVersion !== undefined) continue;
          const tableName = tableByType[item.entityType];
          const local = tableName ? await tx.table(tableName).get(item.entityId) : undefined;
          item.baseVersion = (local as { serverUpdatedAt?: string } | undefined)?.serverUpdatedAt ?? null;
          await tx.table('syncOutbox').put(item);
        }
        const rateRows = (await tx.table('rates').toArray()) as EffectiveRateRow[];
        const nowIso = new Date().toISOString();
        for (const row of rateRows) {
          if (row.currency === 'UZS') continue;
          if (row.source === 'cbu') {
            await tx.table('cbuRates').put({
              currency: row.currency,
              rateToUzs: row.rateToUzs,
              effectiveDate: row.effectiveDate,
              updatedAt: row.updatedAt,
            });
          } else {
            await tx.table('rateOverrides').put({
              currency: row.currency,
              rateToUzs: row.rateToUzs,
              updatedAt: row.updatedAt ?? nowIso,
              serverUpdatedAt: undefined,
              deletedAt: null,
            });
          }
        }
      });
  }
}

export const localDb = new OilaviyLocalDb('oilaviy-gazna');

export function createLocalDb(name?: string): OilaviyLocalDb {
  return new OilaviyLocalDb(name ?? `oilaviy-gazna-${crypto.randomUUID()}`);
}

/**
 * Clear all locally cached family data, outbox entries, and sync metadata.
 * ONLY call on explicit user logout when switching accounts/families — NEVER on HTTP 401!
 */
export async function clearFamilyDataOnLogout(
  db: OilaviyLocalDb = localDb,
): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()));
  });
}
/** Recompute the effective rates table from cached CBU base rates and family overrides. */
export async function recomputeEffectiveRates(
  db: OilaviyLocalDb = localDb,
): Promise<void> {
  const [cbuRows, overrideRows, existingRows] = await Promise.all([
    db.cbuRates.toArray(),
    db.rateOverrides.toArray(),
    db.rates.toArray(),
  ]);
  const cbuByCurrency = new Map<string, GlobalRateRow>();
  for (const row of cbuRows) cbuByCurrency.set(row.currency, row);
  const overrideByCurrency = new Map<string, RateOverrideRow>();
  for (const row of overrideRows) {
    if (row.deletedAt === null) overrideByCurrency.set(row.currency, row);
  }
  const existingByCurrency = new Map<string, EffectiveRateRow>();
  for (const row of existingRows) existingByCurrency.set(row.currency, row);
  const today = new Date().toISOString().slice(0, 10);
  const latestCbuDate =
    cbuByCurrency.get('USD')?.effectiveDate ??
    cbuByCurrency.get('EUR')?.effectiveDate ??
    cbuByCurrency.get('RUB')?.effectiveDate ??
    today;
  const next: EffectiveRateRow[] = [
    {
      currency: 'UZS',
      rateToUzs: 1,
      source: 'cbu',
      effectiveDate: latestCbuDate,
    },
  ];
  for (const currency of ['USD', 'RUB', 'EUR'] as const) {
    const override = overrideByCurrency.get(currency);
    const cbu = cbuByCurrency.get(currency);
    if (override && Number.isFinite(override.rateToUzs) && override.rateToUzs > 0) {
      next.push({
        currency,
        rateToUzs: override.rateToUzs,
        source: 'manual',
        effectiveDate: cbu?.effectiveDate ?? today,
        updatedAt: override.updatedAt,
      });
    } else if (cbu && Number.isFinite(cbu.rateToUzs) && cbu.rateToUzs > 0) {
      next.push({
        currency,
        rateToUzs: cbu.rateToUzs,
        source: 'cbu',
        effectiveDate: cbu.effectiveDate,
        updatedAt: cbu.updatedAt,
      });
    } else if (existingByCurrency.has(currency)) {
      // Keep the last known effective row only when no raw source is available yet
      // (e.g. immediately after local upgrade before the first pull supplies CBU rates).
      next.push(existingByCurrency.get(currency)!);
    }
  }
  await db.transaction('rw', db.rates, async () => {
    await db.rates.clear();
    await db.rates.bulkPut(next);
  });
}
