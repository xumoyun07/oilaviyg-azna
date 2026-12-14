import Dexie, { type Table } from 'dexie';
import type {
  Budget,
  Category,
  CurrencyCode,
  Debt,
  DebtPayment,
  EffectiveRateRow,
  GoalContribution,
  Member,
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
  createdAt: string;
  status: 'pending' | 'failed';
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
  syncOutbox!: Table<SyncOutboxItem, string>;
  meta!: Table<LocalMetaItem, string>;

  constructor(name = 'oilaviy-gazna') {
    super(name);
    this.version(1).stores({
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
