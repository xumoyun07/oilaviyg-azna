import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import type {
  Budget,
  Category,
  CurrencyCode,
  Debt,
  DebtKind,
  DebtPayment,
  DebtStatus,
  DebtType,
  GoalContribution,
  GoalContributionDirection,
  PaymentMethod,
  RecurringFrequency,
  RecurringInstance,
  RecurringInstanceStatus,
  RecurringPayment,
  SavingsGoal,
  SavingsGoalStatus,
  SyncEntityType,
  SyncOpResult,
  SyncOperation,
  SyncPullResponse,
  SyncPushResponse,
  Transaction,
  TransactionSourceType,
  TransactionType,
} from '../../shared/types';
import { convertMinorToUzs } from '../../shared/money';
import {
  getRecurringDayOfWeek,
  getRecurringMonthOfYear,
  isValidIsoDateString,
  isValidRecurringPeriodKey,
} from '../../shared/recurrence';
import type { DrizzleD1 } from '../db/client';
import {
  budgets,
  cbuExchangeRates,
  categories,
  debtPayments,
  debts,
  familyExchangeRateOverrides,
  type ForeignCurrencyCode,
  goalContributions,
  members,
  recurringInstances,
  recurringPayments,
  savingsGoals,
  syncProcessedOps,
  transactions,
} from '../db/schema';
import type { SessionContextData } from '../env';
import { serializeMember } from '../middleware/auth';
import { isValidLocale, isValidTheme, isValidViewScope } from '../lib/validation';
import { getEffectiveFamilyRates } from './rates';

export const MAX_SYNC_PUSH_OPS = 25;

export class SyncBatchLimitError extends Error {
  constructor(
    message = `Maximum ${MAX_SYNC_PUSH_OPS} sync operations allowed per push request`,
  ) {
    super(message);
    this.name = 'SyncBatchLimitError';
  }
}

export class InvalidSyncCursorError extends Error {
  constructor(message = 'Invalid since cursor timestamp') {
    super(message);
    this.name = 'InvalidSyncCursorError';
  }
}

type BatchStatement = Parameters<DrizzleD1['batch']>[0][number];

type CategoryRow = typeof categories.$inferSelect;
type TransactionRow = typeof transactions.$inferSelect;
type BudgetRow = typeof budgets.$inferSelect;
type DebtRow = typeof debts.$inferSelect;
type DebtPaymentRow = typeof debtPayments.$inferSelect;
type RecurringPaymentRow = typeof recurringPayments.$inferSelect;
type RecurringInstanceRow = typeof recurringInstances.$inferSelect;
type SavingsGoalRow = typeof savingsGoals.$inferSelect;
type GoalContributionRow = typeof goalContributions.$inferSelect;
type RateOverrideRow = typeof familyExchangeRateOverrides.$inferSelect;

const VALID_ENTITY_TYPES = new Set<SyncEntityType>([
  'category',
  'transaction',
  'budget',
  'debt',
  'debt_payment',
  'recurring_payment',
  'recurring_instance',
  'savings_goal',
  'goal_contribution',
  'member_preferences',
  'member_role',
  'rate_override',
]);

const VALID_CURRENCIES = new Set<CurrencyCode>(['UZS', 'USD', 'RUB', 'EUR']);
const VALID_FOREIGN_CURRENCIES = new Set<ForeignCurrencyCode>(['USD', 'RUB', 'EUR']);
const VALID_TX_TYPES = new Set<TransactionType>(['expense', 'income']);
const VALID_PAYMENT_METHODS = new Set<PaymentMethod>(['cash', 'card']);
const VALID_SOURCE_TYPES = new Set<TransactionSourceType>([
  'manual',
  'recurring',
  'debt',
  'goal',
]);
const VALID_DEBT_KINDS = new Set<DebtKind>(['i_owe', 'owed_to_me']);
const VALID_DEBT_TYPES = new Set<DebtType>(['personal', 'installment', 'loan']);
const VALID_DEBT_STATUSES = new Set<DebtStatus>(['active', 'settled']);
const VALID_FREQUENCIES = new Set<RecurringFrequency>(['monthly', 'weekly', 'yearly']);
const VALID_INSTANCE_STATUSES = new Set<RecurringInstanceStatus>([
  'pending',
  'paid',
  'skipped',
]);
const VALID_GOAL_STATUSES = new Set<SavingsGoalStatus>([
  'active',
  'completed',
  'archived',
]);
const VALID_GOAL_DIRECTIONS = new Set<GoalContributionDirection>([
  'deposit',
  'withdraw',
]);

const GENERIC_CONFLICT_REASON = 'Operation conflict or forbidden';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidIsoTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    Number.isFinite(Date.parse(value))
  );
}

function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidMonthKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}$/.test(value)) {
    return false;
  }
  const month = Number(value.slice(5, 7));
  return month >= 1 && month <= 12;
}

function isValidPeriodKey(value: unknown): value is string {
  return (
    isValidRecurringPeriodKey(value) ||
    (typeof value === 'string' && isValidDateString(value))
  );
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isRequiredString(value: unknown, maxLength = 500): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= maxLength
  );
}

function isValidCurrency(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && VALID_CURRENCIES.has(value as CurrencyCode);
}

function parseOptionalNullableString(
  value: unknown,
  maxLength = 2000,
): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string' || value.length > maxLength) return { ok: false };
  return { ok: true, value };
}

function parseOptionalNullableDate(
  value: unknown,
): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (!isValidDateString(value)) return { ok: false };
  return { ok: true, value };
}

function parseOptionalTimestamp(
  value: unknown,
  fallback: string,
): { ok: true; value: string } | { ok: false } {
  if (value === undefined) return { ok: true, value: fallback };
  if (!isValidIsoTimestamp(value)) return { ok: false };
  return { ok: true, value };
}

function parseOptionalNullableTimestamp(
  value: unknown,
): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (!isValidIsoTimestamp(value)) return { ok: false };
  return { ok: true, value };
}

function parseCommonTimestamps(
  payload: Record<string, unknown>,
  existingCreatedAt: string | undefined,
  incomingUpdatedAt: string,
): { ok: true; createdAt: string; deletedAt: string | null } | { ok: false; reason: string } {
  const createdAtRes = parseOptionalTimestamp(
    payload.createdAt,
    existingCreatedAt ?? incomingUpdatedAt,
  );
  if (!createdAtRes.ok) {
    return { ok: false, reason: 'Invalid createdAt timestamp' };
  }
  const deletedAtRes = parseOptionalNullableTimestamp(payload.deletedAt);
  if (!deletedAtRes.ok) {
    return { ok: false, reason: 'Invalid deletedAt timestamp' };
  }
  return {
    ok: true,
    createdAt: createdAtRes.value,
    deletedAt: deletedAtRes.value,
  };
}

async function executeBatch(
  db: DrizzleD1,
  statements: BatchStatement[],
): Promise<void> {
  if (statements.length === 0) return;
  const [first, ...rest] = statements;
  await db.batch([first, ...rest]);
}

function maxTimestampMs(currentMax: number, iso: string | null | undefined): number {
  if (!iso) return currentMax;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) && parsed > currentMax ? parsed : currentMax;
}

function rejectResult(opId: string, reason: string): SyncOpResult {
  return { opId, status: 'rejected', reason };
}

function canMemberAccessRecord(
  session: SessionContextData,
  entityType: SyncEntityType,
  action: 'upsert' | 'delete',
  entityId: string,
  existingMemberId: string | null,
  payload: Record<string, unknown>,
): { allowed: true } | { allowed: false; reason: string } {
  if (entityType === 'member_preferences') {
    if (action !== 'upsert') {
      return { allowed: false, reason: 'Forbidden for current role and view scope' };
    }
    if (entityId !== session.memberId) {
      return { allowed: false, reason: 'Cannot modify another member preferences' };
    }
    if (existingMemberId !== null && existingMemberId !== session.memberId) {
      return { allowed: false, reason: 'Cannot modify another member preferences' };
    }
    if (payload.memberId !== undefined && payload.memberId !== session.memberId) {
      return { allowed: false, reason: 'Cannot assign preferences to another member' };
    }
    return { allowed: true };
  }

  if (
    (entityType === 'member_role' || entityType === 'rate_override') &&
    session.role !== 'owner' &&
    session.role !== 'admin'
  ) {
    return { allowed: false, reason: 'Forbidden for member role' };
  }

  if (session.role === 'owner' || session.role === 'admin') {
    return { allowed: true };
  }

  if (session.viewScope === 'own') {
    if (entityType !== 'transaction') {
      return {
        allowed: false,
        reason: 'Forbidden for current role and view scope',
      };
    }
    if (existingMemberId !== null && existingMemberId !== session.memberId) {
      return { allowed: false, reason: 'Cannot modify another member record' };
    }
    if (action === 'upsert' && payload.memberId !== session.memberId) {
      return {
        allowed: false,
        reason: 'Cannot create or assign record to another member',
      };
    }
    return { allowed: true };
  }

  // member with viewScope === 'family'
  if (
    entityType === 'category' ||
    entityType === 'budget' ||
    entityType === 'debt' ||
    entityType === 'recurring_payment' ||
    entityType === 'savings_goal'
  ) {
    return { allowed: false, reason: 'Forbidden for member role' };
  }

  if (entityType === 'recurring_instance') {
    if (action === 'delete') {
      if (existingMemberId !== session.memberId) {
        return {
          allowed: false,
          reason: 'Cannot delete another member confirmation',
        };
      }
      return { allowed: true };
    }
    if (existingMemberId !== null && existingMemberId !== session.memberId) {
      return {
        allowed: false,
        reason: 'Cannot modify another member confirmation',
      };
    }
    if (payload.paidByMemberId !== session.memberId) {
      return {
        allowed: false,
        reason: 'Member recurring confirmation must use own memberId',
      };
    }
    if (payload.status !== 'paid' && payload.status !== 'skipped') {
      return {
        allowed: false,
        reason: 'Members can only mark recurring instances as paid or skipped',
      };
    }
    return { allowed: true };
  }

  // transaction, debt_payment, goal_contribution
  if (existingMemberId !== null && existingMemberId !== session.memberId) {
    return { allowed: false, reason: 'Cannot modify another member record' };
  }
  if (action === 'upsert' && payload.memberId !== session.memberId) {
    return { allowed: false, reason: 'Cannot assign record to another member' };
  }
  return { allowed: true };
}

interface PrefetchCaches {
  processedOpsById: Map<string, typeof syncProcessedOps.$inferSelect>;
  membersById: Map<string, typeof members.$inferSelect>;
  categoriesById: Map<string, CategoryRow>;
  transactionsById: Map<string, TransactionRow>;
  budgetsById: Map<string, BudgetRow>;
  debtsById: Map<string, DebtRow>;
  debtPaymentsById: Map<string, DebtPaymentRow>;
  recurringPaymentsById: Map<string, RecurringPaymentRow>;
  recurringInstancesById: Map<string, RecurringInstanceRow>;
  savingsGoalsById: Map<string, SavingsGoalRow>;
  goalContributionsById: Map<string, GoalContributionRow>;
  rateOverridesByCurrency: Map<string, RateOverrideRow>;
  debtPaidTotals: Map<string, number>;
  goalBalances: Map<string, number>;
  debtsWithChildPayments: Set<string>;
  goalsWithChildContribs: Set<string>;
  maxFamilyCursorMs: number;
}

async function prefetchBatchState(
  db: DrizzleD1,
  familyId: string,
  ops: SyncOperation[],
): Promise<PrefetchCaches> {
  const opIds = new Set<string>();
  const entityIdsByType: Record<SyncEntityType, Set<string>> = {
    category: new Set(),
    transaction: new Set(),
    budget: new Set(),
    debt: new Set(),
    debt_payment: new Set(),
    recurring_payment: new Set(),
    recurring_instance: new Set(),
    savings_goal: new Set(),
    goal_contribution: new Set(),
    member_preferences: new Set(),
    member_role: new Set(),
    rate_override: new Set(),
  };

  const referencedMemberIds = new Set<string>();
  const referencedCategoryIds = new Set<string>();
  const referencedDebtIds = new Set<string>();
  const referencedRecurringIds = new Set<string>();
  const referencedGoalIds = new Set<string>();

  for (const op of ops) {
    if (!isPlainObject(op)) continue;
    if (isRequiredString(op.opId, 128)) opIds.add(op.opId);
    if (
      typeof op.entityType === 'string' &&
      VALID_ENTITY_TYPES.has(op.entityType as SyncEntityType) &&
      isRequiredString(op.entityId, 128)
    ) {
      entityIdsByType[op.entityType as SyncEntityType].add(op.entityId);
    }

    if (isPlainObject(op.payload)) {
      const p = op.payload;
      if (isRequiredString(p.memberId, 128)) referencedMemberIds.add(p.memberId);
      if (isRequiredString(p.paidByMemberId, 128)) {
        referencedMemberIds.add(p.paidByMemberId);
      }
      if (isRequiredString(p.categoryId, 128)) referencedCategoryIds.add(p.categoryId);
      if (isRequiredString(p.debtId, 128)) referencedDebtIds.add(p.debtId);
      if (isRequiredString(p.recurringId, 128)) {
        referencedRecurringIds.add(p.recurringId);
      }
      if (isRequiredString(p.goalId, 128)) referencedGoalIds.add(p.goalId);
    }
  }

  const allCategoryIds = new Set([...entityIdsByType.category, ...referencedCategoryIds]);
  const allDebtIds = new Set([...entityIdsByType.debt, ...referencedDebtIds]);
  const allRecurringIds = new Set([
    ...entityIdsByType.recurring_payment,
    ...referencedRecurringIds,
  ]);
  const allGoalIds = new Set([...entityIdsByType.savings_goal, ...referencedGoalIds]);
  for (const id of entityIdsByType.member_preferences) referencedMemberIds.add(id);
  for (const id of entityIdsByType.member_role) referencedMemberIds.add(id);

  const [
    latestProcessedRows,
    latestMemberRows,
    processedRows,
    memberRows,
    categoryRows,
    transactionRows,
    budgetRows,
    debtRows,
    debtPaymentRows,
    recurringPaymentRows,
    recurringInstanceRows,
    savingsGoalRows,
    goalContributionRows,
    childPaymentDebtRows,
    childContribGoalRows,
    rateOverrideRows,
    debtTotalsRows,
    goalBalanceRows,
  ] = await Promise.all([
    db
      .select({ processedAt: syncProcessedOps.processedAt })
      .from(syncProcessedOps)
      .where(eq(syncProcessedOps.familyId, familyId))
      .orderBy(desc(syncProcessedOps.processedAt))
      .limit(1),
    db
      .select({ serverUpdatedAt: members.serverUpdatedAt })
      .from(members)
      .where(eq(members.familyId, familyId))
      .orderBy(desc(members.serverUpdatedAt))
      .limit(1),
    opIds.size > 0
      ? db
          .select()
          .from(syncProcessedOps)
          .where(inArray(syncProcessedOps.opId, [...opIds]))
      : Promise.resolve([]),
    referencedMemberIds.size > 0
      ? db
          .select()
          .from(members)
          .where(
            and(
              eq(members.familyId, familyId),
              inArray(members.id, [...referencedMemberIds]),
            ),
          )
      : Promise.resolve([]),
    allCategoryIds.size > 0
      ? db
          .select()
          .from(categories)
          .where(inArray(categories.id, [...allCategoryIds]))
      : Promise.resolve([]),
    entityIdsByType.transaction.size > 0
      ? db
          .select()
          .from(transactions)
          .where(inArray(transactions.id, [...entityIdsByType.transaction]))
      : Promise.resolve([]),
    entityIdsByType.budget.size > 0
      ? db
          .select()
          .from(budgets)
          .where(inArray(budgets.id, [...entityIdsByType.budget]))
      : Promise.resolve([]),
    allDebtIds.size > 0
      ? db.select().from(debts).where(inArray(debts.id, [...allDebtIds]))
      : Promise.resolve([]),
    entityIdsByType.debt_payment.size > 0
      ? db
          .select()
          .from(debtPayments)
          .where(inArray(debtPayments.id, [...entityIdsByType.debt_payment]))
      : Promise.resolve([]),
    allRecurringIds.size > 0
      ? db
          .select()
          .from(recurringPayments)
          .where(inArray(recurringPayments.id, [...allRecurringIds]))
      : Promise.resolve([]),
    entityIdsByType.recurring_instance.size > 0
      ? db
          .select()
          .from(recurringInstances)
          .where(inArray(recurringInstances.id, [...entityIdsByType.recurring_instance]))
      : Promise.resolve([]),
    allGoalIds.size > 0
      ? db
          .select()
          .from(savingsGoals)
          .where(inArray(savingsGoals.id, [...allGoalIds]))
      : Promise.resolve([]),
    entityIdsByType.goal_contribution.size > 0
      ? db
          .select()
          .from(goalContributions)
          .where(inArray(goalContributions.id, [...entityIdsByType.goal_contribution]))
      : Promise.resolve([]),
    entityIdsByType.debt.size > 0
      ? db
          .selectDistinct({ debtId: debtPayments.debtId })
          .from(debtPayments)
          .where(
            and(
              eq(debtPayments.familyId, familyId),
              inArray(debtPayments.debtId, [...entityIdsByType.debt]),
              isNull(debtPayments.deletedAt),
            ),
          )
      : Promise.resolve([]),
    entityIdsByType.savings_goal.size > 0
      ? db
          .selectDistinct({ goalId: goalContributions.goalId })
          .from(goalContributions)
          .where(
            and(
              eq(goalContributions.familyId, familyId),
              inArray(goalContributions.goalId, [...entityIdsByType.savings_goal]),
              isNull(goalContributions.deletedAt),
            ),
          )
      : Promise.resolve([]),
    entityIdsByType.rate_override.size > 0
      ? db
          .select()
          .from(familyExchangeRateOverrides)
          .where(
            and(
              eq(familyExchangeRateOverrides.familyId, familyId),
              inArray(
                familyExchangeRateOverrides.currency,
                [...entityIdsByType.rate_override] as ForeignCurrencyCode[],
              ),
            ),
          )
      : Promise.resolve([]),
    allDebtIds.size > 0
      ? db
          .select({
            debtId: debtPayments.debtId,
            total: sql<number>`COALESCE(SUM(${debtPayments.appliedParentAmountMinor}), 0)`,
          })
          .from(debtPayments)
          .where(
            and(
              eq(debtPayments.familyId, familyId),
              inArray(debtPayments.debtId, [...allDebtIds]),
              isNull(debtPayments.deletedAt),
            ),
          )
          .groupBy(debtPayments.debtId)
      : Promise.resolve([]),
    allGoalIds.size > 0
      ? db
          .select({
            goalId: goalContributions.goalId,
            balance: sql<number>`COALESCE(SUM(CASE WHEN ${goalContributions.direction} = 'deposit' THEN ${goalContributions.appliedParentAmountMinor} ELSE -${goalContributions.appliedParentAmountMinor} END), 0)`,
          })
          .from(goalContributions)
          .where(
            and(
              eq(goalContributions.familyId, familyId),
              inArray(goalContributions.goalId, [...allGoalIds]),
              isNull(goalContributions.deletedAt),
            ),
          )
          .groupBy(goalContributions.goalId)
      : Promise.resolve([]),
  ]);

  let maxFamilyCursorMs = 0;
  maxFamilyCursorMs = maxTimestampMs(maxFamilyCursorMs, latestProcessedRows[0]?.processedAt);
  maxFamilyCursorMs = maxTimestampMs(maxFamilyCursorMs, latestMemberRows[0]?.serverUpdatedAt);

  const indexById = <T extends { id: string; familyId: string; serverUpdatedAt: string }>(
    rows: T[],
  ): Map<string, T> => {
    const map = new Map<string, T>();
    for (const row of rows) {
      map.set(row.id, row);
      if (row.familyId === familyId) {
        maxFamilyCursorMs = maxTimestampMs(maxFamilyCursorMs, row.serverUpdatedAt);
      }
    }
    return map;
  };

  const processedOpsById = new Map<string, typeof syncProcessedOps.$inferSelect>();
  for (const row of processedRows) {
    processedOpsById.set(row.opId, row);
  }

  const membersById = new Map<string, typeof members.$inferSelect>();
  for (const row of memberRows) {
    membersById.set(row.id, row);
  }

  const debtPaymentsById = indexById(debtPaymentRows);
  const recurringInstancesById = indexById(recurringInstanceRows);
  const goalContributionsById = indexById(goalContributionRows);

  // Prefetch linked parent child records referenced by existing transactions so
  // defense-in-depth checks can tell whether the linked child is still active.
  const linkedDebtPaymentIds: string[] = [];
  const linkedRecurringInstanceIds: string[] = [];
  const linkedGoalContribIds: string[] = [];
  for (const txRow of transactionRows) {
    if (txRow.familyId !== familyId || txRow.deletedAt !== null || !txRow.sourceId) continue;
    if (txRow.sourceType === 'debt' && !debtPaymentsById.has(txRow.sourceId)) {
      linkedDebtPaymentIds.push(txRow.sourceId);
    } else if (
      txRow.sourceType === 'recurring' &&
      !recurringInstancesById.has(txRow.sourceId)
    ) {
      linkedRecurringInstanceIds.push(txRow.sourceId);
    } else if (txRow.sourceType === 'goal' && !goalContributionsById.has(txRow.sourceId)) {
      linkedGoalContribIds.push(txRow.sourceId);
    }
  }

  if (
    linkedDebtPaymentIds.length > 0 ||
    linkedRecurringInstanceIds.length > 0 ||
    linkedGoalContribIds.length > 0
  ) {
    const [extraDebtPayments, extraRecurringInstances, extraGoalContribs] =
      await Promise.all([
        linkedDebtPaymentIds.length > 0
          ? db
              .select()
              .from(debtPayments)
              .where(
                and(
                  eq(debtPayments.familyId, familyId),
                  inArray(debtPayments.id, linkedDebtPaymentIds),
                ),
              )
          : Promise.resolve([]),
        linkedRecurringInstanceIds.length > 0
          ? db
              .select()
              .from(recurringInstances)
              .where(
                and(
                  eq(recurringInstances.familyId, familyId),
                  inArray(recurringInstances.id, linkedRecurringInstanceIds),
                ),
              )
          : Promise.resolve([]),
        linkedGoalContribIds.length > 0
          ? db
              .select()
              .from(goalContributions)
              .where(
                and(
                  eq(goalContributions.familyId, familyId),
                  inArray(goalContributions.id, linkedGoalContribIds),
                ),
              )
          : Promise.resolve([]),
      ]);

    for (const row of extraDebtPayments) debtPaymentsById.set(row.id, row);
    for (const row of extraRecurringInstances) recurringInstancesById.set(row.id, row);
    for (const row of extraGoalContribs) goalContributionsById.set(row.id, row);
  }

  const rateOverridesByCurrency = new Map<string, RateOverrideRow>();
  for (const row of rateOverrideRows) {
    rateOverridesByCurrency.set(row.currency, row);
    if (row.familyId === familyId) {
      maxFamilyCursorMs = maxTimestampMs(maxFamilyCursorMs, row.serverUpdatedAt);
    }
  }
  const debtPaidTotals = new Map<string, number>();
  for (const row of debtTotalsRows) {
    const total = Number(row.total);
    debtPaidTotals.set(row.debtId, Number.isFinite(total) ? total : 0);
  }
  const goalBalances = new Map<string, number>();
  for (const row of goalBalanceRows) {
    const balance = Number(row.balance);
    goalBalances.set(row.goalId, Number.isFinite(balance) ? balance : 0);
  }

  return {
    processedOpsById,
    membersById,
    categoriesById: indexById(categoryRows),
    transactionsById: indexById(transactionRows),
    budgetsById: indexById(budgetRows),
    debtsById: indexById(debtRows),
    debtPaymentsById,
    recurringPaymentsById: indexById(recurringPaymentRows),
    recurringInstancesById,
    savingsGoalsById: indexById(savingsGoalRows),
    goalContributionsById,
    rateOverridesByCurrency,
    debtPaidTotals,
    goalBalances,
    debtsWithChildPayments: new Set(childPaymentDebtRows.map((r) => r.debtId)),
    goalsWithChildContribs: new Set(childContribGoalRows.map((r) => r.goalId)),
    maxFamilyCursorMs,
  };
}

function hasActiveLinkedChild(caches: PrefetchCaches, tx: TransactionRow): boolean {
  if (tx.sourceType === 'manual' || !tx.sourceId) return false;
  if (tx.sourceType === 'debt') {
    const child = caches.debtPaymentsById.get(tx.sourceId);
    if (!child || child.familyId !== tx.familyId || child.deletedAt !== null) return false;
    const parent = caches.debtsById.get(child.debtId);
    return !parent || parent.deletedAt === null;
  }
  if (tx.sourceType === 'goal') {
    const child = caches.goalContributionsById.get(tx.sourceId);
    if (!child || child.familyId !== tx.familyId || child.deletedAt !== null) return false;
    const parent = caches.savingsGoalsById.get(child.goalId);
    return !parent || parent.deletedAt === null;
  }
  if (tx.sourceType === 'recurring') {
    const child = caches.recurringInstancesById.get(tx.sourceId);
    if (!child || child.familyId !== tx.familyId || child.deletedAt !== null) return false;
    const parent = caches.recurringPaymentsById.get(child.recurringId);
    return !parent || parent.deletedAt === null;
  }
  return false;
}

function getExistingFromCache(
  caches: PrefetchCaches,
  entityType: SyncEntityType,
  entityId: string,
): {
  familyId: string;
  updatedAt: string;
  serverUpdatedAt: string;
  ownerMemberId: string | null;
} | null {
  switch (entityType) {
    case 'category': {
      const r = caches.categoriesById.get(entityId);
      return r ? { familyId: r.familyId, updatedAt: r.updatedAt, serverUpdatedAt: r.serverUpdatedAt, ownerMemberId: null } : null;
    }
    case 'transaction': {
      const r = caches.transactionsById.get(entityId);
      return r
        ? { familyId: r.familyId, updatedAt: r.updatedAt, serverUpdatedAt: r.serverUpdatedAt, ownerMemberId: r.memberId }
        : null;
    }
    case 'budget': {
      const r = caches.budgetsById.get(entityId);
      return r ? { familyId: r.familyId, updatedAt: r.updatedAt, serverUpdatedAt: r.serverUpdatedAt, ownerMemberId: null } : null;
    }
    case 'debt': {
      const r = caches.debtsById.get(entityId);
      return r ? { familyId: r.familyId, updatedAt: r.updatedAt, serverUpdatedAt: r.serverUpdatedAt, ownerMemberId: null } : null;
    }
    case 'debt_payment': {
      const r = caches.debtPaymentsById.get(entityId);
      return r
        ? { familyId: r.familyId, updatedAt: r.updatedAt, serverUpdatedAt: r.serverUpdatedAt, ownerMemberId: r.memberId }
        : null;
    }
    case 'recurring_payment': {
      const r = caches.recurringPaymentsById.get(entityId);
      return r ? { familyId: r.familyId, updatedAt: r.updatedAt, serverUpdatedAt: r.serverUpdatedAt, ownerMemberId: null } : null;
    }
    case 'recurring_instance': {
      const r = caches.recurringInstancesById.get(entityId);
      return r
        ? {
            familyId: r.familyId,
            updatedAt: r.updatedAt,
            serverUpdatedAt: r.serverUpdatedAt,
            ownerMemberId: r.paidByMemberId,
          }
        : null;
    }
    case 'savings_goal': {
      const r = caches.savingsGoalsById.get(entityId);
      return r ? { familyId: r.familyId, updatedAt: r.updatedAt, serverUpdatedAt: r.serverUpdatedAt, ownerMemberId: null } : null;
    }
    case 'goal_contribution': {
      const r = caches.goalContributionsById.get(entityId);
      return r
        ? { familyId: r.familyId, updatedAt: r.updatedAt, serverUpdatedAt: r.serverUpdatedAt, ownerMemberId: r.memberId }
        : null;
    }
    case 'member_preferences':
    case 'member_role': {
      const r = caches.membersById.get(entityId);
      return r
        ? {
            familyId: r.familyId,
            updatedAt: r.updatedAt,
            serverUpdatedAt: r.serverUpdatedAt,
            ownerMemberId: r.id,
          }
        : null;
    }
    case 'rate_override': {
      const r = caches.rateOverridesByCurrency.get(entityId);
      return r
        ? {
            familyId: r.familyId,
            updatedAt: r.updatedAt,
            serverUpdatedAt: r.serverUpdatedAt,
            ownerMemberId: null,
          }
        : null;
    }
  }
}

interface MutationContext {
  db: DrizzleD1;
  caches: PrefetchCaches;
  session: SessionContextData;
  familyId: string;
  entityId: string;
  payload: Record<string, unknown>;
  incomingUpdatedAt: string;
  serverUpdatedAt: string;
  affectedDebtIds: Set<string>;
  affectedGoalIds: Set<string>;
  goalIdsTouchedByContrib: Set<string>;
}

type UpsertBuildResult =
  | { ok: true; statement: BatchStatement }
  | { ok: false; reason: string };

function buildSoftDeleteStatement(
  db: DrizzleD1,
  caches: PrefetchCaches,
  entityType: SyncEntityType,
  entityId: string,
  familyId: string,
  deletedAt: string,
  updatedAt: string,
  serverUpdatedAt: string,
  affectedDebtIds: Set<string>,
  affectedGoalIds: Set<string>,
  goalIdsTouchedByContrib: Set<string>,
): BatchStatement {
  const patch = { deletedAt, updatedAt, serverUpdatedAt };
  switch (entityType) {
    case 'category': {
      const existing = caches.categoriesById.get(entityId)!;
      caches.categoriesById.set(entityId, { ...existing, ...patch });
      return db
        .update(categories)
        .set(patch)
        .where(and(eq(categories.id, entityId), eq(categories.familyId, familyId)));
    }
    case 'transaction': {
      const existing = caches.transactionsById.get(entityId)!;
      caches.transactionsById.set(entityId, { ...existing, ...patch });
      return db
        .update(transactions)
        .set(patch)
        .where(and(eq(transactions.id, entityId), eq(transactions.familyId, familyId)));
    }
    case 'budget': {
      const existing = caches.budgetsById.get(entityId)!;
      caches.budgetsById.set(entityId, { ...existing, ...patch });
      return db
        .update(budgets)
        .set(patch)
        .where(and(eq(budgets.id, entityId), eq(budgets.familyId, familyId)));
    }
    case 'debt': {
      const existing = caches.debtsById.get(entityId)!;
      caches.debtsById.set(entityId, { ...existing, ...patch });
      return db
        .update(debts)
        .set(patch)
        .where(and(eq(debts.id, entityId), eq(debts.familyId, familyId)));
    }
    case 'debt_payment': {
      const existing = caches.debtPaymentsById.get(entityId)!;
      caches.debtPaymentsById.set(entityId, { ...existing, ...patch });
      if (existing.deletedAt === null) {
        const current = caches.debtPaidTotals.get(existing.debtId) ?? 0;
        caches.debtPaidTotals.set(
          existing.debtId,
          Math.max(0, current - existing.appliedParentAmountMinor),
        );
      }
      affectedDebtIds.add(existing.debtId);
      return db
        .update(debtPayments)
        .set(patch)
        .where(and(eq(debtPayments.id, entityId), eq(debtPayments.familyId, familyId)));
    }
    case 'recurring_payment': {
      const existing = caches.recurringPaymentsById.get(entityId)!;
      caches.recurringPaymentsById.set(entityId, { ...existing, ...patch });
      return db
        .update(recurringPayments)
        .set(patch)
        .where(
          and(
            eq(recurringPayments.id, entityId),
            eq(recurringPayments.familyId, familyId),
          ),
        );
    }
    case 'recurring_instance': {
      const existing = caches.recurringInstancesById.get(entityId)!;
      caches.recurringInstancesById.set(entityId, { ...existing, ...patch });
      return db
        .update(recurringInstances)
        .set(patch)
        .where(
          and(
            eq(recurringInstances.id, entityId),
            eq(recurringInstances.familyId, familyId),
          ),
        );
    }
    case 'savings_goal': {
      const existing = caches.savingsGoalsById.get(entityId)!;
      caches.savingsGoalsById.set(entityId, { ...existing, ...patch });
      return db
        .update(savingsGoals)
        .set(patch)
        .where(and(eq(savingsGoals.id, entityId), eq(savingsGoals.familyId, familyId)));
    }
    case 'goal_contribution': {
      const existing = caches.goalContributionsById.get(entityId)!;
      caches.goalContributionsById.set(entityId, { ...existing, ...patch });
      if (existing.deletedAt === null) {
        const signed =
          existing.direction === 'deposit'
            ? existing.appliedParentAmountMinor
            : -existing.appliedParentAmountMinor;
        const current = caches.goalBalances.get(existing.goalId) ?? 0;
        caches.goalBalances.set(existing.goalId, Math.max(0, current - signed));
      }
      affectedGoalIds.add(existing.goalId);
      goalIdsTouchedByContrib.add(existing.goalId);
      return db
        .update(goalContributions)
        .set(patch)
        .where(
          and(
            eq(goalContributions.id, entityId),
            eq(goalContributions.familyId, familyId),
          ),
        );
    }
    case 'rate_override': {
      const existing = caches.rateOverridesByCurrency.get(entityId)!;
      caches.rateOverridesByCurrency.set(entityId, { ...existing, ...patch });
      return db
        .update(familyExchangeRateOverrides)
        .set(patch)
        .where(
          and(
            eq(familyExchangeRateOverrides.familyId, familyId),
            eq(familyExchangeRateOverrides.currency, existing.currency),
          ),
        );
    }
    case 'member_preferences':
    case 'member_role':
      throw new Error('Unsupported soft delete for member sync entity');
  }
}

function upsertCategory(ctx: MutationContext): UpsertBuildResult {
  const { db, caches, familyId, entityId, payload, incomingUpdatedAt, serverUpdatedAt } = ctx;
  const existing = caches.categoriesById.get(entityId);
  const ts = parseCommonTimestamps(payload, existing?.createdAt, incomingUpdatedAt);
  if (!ts.ok) return ts;

  if (typeof payload.type !== 'string' || !VALID_TX_TYPES.has(payload.type as TransactionType)) {
    return { ok: false, reason: 'Invalid category type' };
  }
  if (!isRequiredString(payload.name, 120)) return { ok: false, reason: 'Invalid category name' };
  if (!isRequiredString(payload.icon, 64)) return { ok: false, reason: 'Invalid category icon' };

  const i18nKeyRes = parseOptionalNullableString(payload.i18nKey, 80);
  if (!i18nKeyRes.ok) return { ok: false, reason: 'Invalid i18nKey' };

  const isArchived = payload.isArchived === undefined ? false : payload.isArchived;
  if (typeof isArchived !== 'boolean') return { ok: false, reason: 'Invalid isArchived flag' };

  const sortOrder = payload.sortOrder === undefined ? 0 : payload.sortOrder;
  if (typeof sortOrder !== 'number' || !Number.isSafeInteger(sortOrder)) {
    return { ok: false, reason: 'Invalid sortOrder' };
  }

  const row: CategoryRow = {
    id: entityId,
    familyId,
    type: payload.type as TransactionType,
    name: payload.name.trim(),
    i18nKey: i18nKeyRes.value,
    icon: payload.icon.trim(),
    isArchived,
    sortOrder,
    createdAt: ts.createdAt,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
    deletedAt: ts.deletedAt,
  };
  caches.categoriesById.set(entityId, row);

  const statement = existing
    ? db
        .update(categories)
        .set({
          type: row.type,
          name: row.name,
          i18nKey: row.i18nKey,
          icon: row.icon,
          isArchived: row.isArchived,
          sortOrder: row.sortOrder,
          updatedAt: row.updatedAt,
          serverUpdatedAt: row.serverUpdatedAt,
          deletedAt: row.deletedAt,
        })
        .where(and(eq(categories.id, entityId), eq(categories.familyId, familyId)))
    : db.insert(categories).values(row);
  return { ok: true, statement };
}

function upsertTransaction(ctx: MutationContext): UpsertBuildResult {
  const { db, caches, familyId, entityId, payload, incomingUpdatedAt, serverUpdatedAt } = ctx;
  const existing = caches.transactionsById.get(entityId);
  const ts = parseCommonTimestamps(payload, existing?.createdAt, incomingUpdatedAt);
  if (!ts.ok) return ts;

  if (
    !isRequiredString(payload.memberId, 128) ||
    caches.membersById.get(payload.memberId)?.familyId !== familyId
  ) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (
    !isRequiredString(payload.categoryId, 128) ||
    caches.categoriesById.get(payload.categoryId)?.familyId !== familyId
  ) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (typeof payload.type !== 'string' || !VALID_TX_TYPES.has(payload.type as TransactionType)) {
    return { ok: false, reason: 'Invalid transaction type' };
  }
  if (!isNonNegativeInt(payload.amountMinor)) {
    return { ok: false, reason: 'amountMinor must be a non-negative integer' };
  }
  if (!isValidCurrency(payload.currency)) return { ok: false, reason: 'Invalid currency' };
  if (!isPositiveNumber(payload.rateToUzs)) {
    return { ok: false, reason: 'rateToUzs must be a positive number' };
  }

  const uzsEquivalentMinor =
    payload.uzsEquivalentMinor === undefined
      ? convertMinorToUzs(payload.amountMinor, payload.rateToUzs)
      : payload.uzsEquivalentMinor;
  if (!isNonNegativeInt(uzsEquivalentMinor)) {
    return { ok: false, reason: 'uzsEquivalentMinor must be a non-negative integer' };
  }
  if (!isValidDateString(payload.occurredOn)) {
    return { ok: false, reason: 'Invalid occurredOn date' };
  }

  const noteRes = parseOptionalNullableString(payload.note, 2000);
  if (!noteRes.ok) return { ok: false, reason: 'Invalid note' };

  let paymentMethod: PaymentMethod | null = null;
  if (payload.paymentMethod !== undefined && payload.paymentMethod !== null) {
    if (
      typeof payload.paymentMethod !== 'string' ||
      !VALID_PAYMENT_METHODS.has(payload.paymentMethod as PaymentMethod)
    ) {
      return { ok: false, reason: 'Invalid paymentMethod' };
    }
    paymentMethod = payload.paymentMethod as PaymentMethod;
  }

  const sourceTypeRaw = payload.sourceType === undefined ? 'manual' : payload.sourceType;
  if (
    typeof sourceTypeRaw !== 'string' ||
    !VALID_SOURCE_TYPES.has(sourceTypeRaw as TransactionSourceType)
  ) {
    return { ok: false, reason: 'Invalid sourceType' };
  }
  const sourceIdRes = parseOptionalNullableString(payload.sourceId, 128);
  if (!sourceIdRes.ok) return { ok: false, reason: 'Invalid sourceId' };

  if (
    existing &&
    existing.sourceType !== 'manual' &&
    ts.deletedAt === null &&
    hasActiveLinkedChild(caches, existing) &&
    (payload.type !== existing.type ||
      payload.amountMinor !== existing.amountMinor ||
      payload.currency !== existing.currency ||
      payload.rateToUzs !== existing.rateToUzs)
  ) {
    return {
      ok: false,
      reason:
        'Cannot modify type, amount, currency, or rate of a transaction linked to an active planning record',
    };
  }

  const row: TransactionRow = {
    id: entityId,
    familyId,
    memberId: payload.memberId,
    type: payload.type as TransactionType,
    amountMinor: payload.amountMinor,
    currency: payload.currency,
    rateToUzs: payload.rateToUzs,
    uzsEquivalentMinor,
    categoryId: payload.categoryId,
    occurredOn: payload.occurredOn,
    note: noteRes.value,
    paymentMethod,
    sourceType: sourceTypeRaw as TransactionSourceType,
    sourceId: sourceIdRes.value,
    createdAt: ts.createdAt,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
    deletedAt: ts.deletedAt,
  };
  caches.transactionsById.set(entityId, row);

  const statement = existing
    ? db
        .update(transactions)
        .set({
          memberId: row.memberId,
          type: row.type,
          amountMinor: row.amountMinor,
          currency: row.currency,
          rateToUzs: row.rateToUzs,
          uzsEquivalentMinor: row.uzsEquivalentMinor,
          categoryId: row.categoryId,
          occurredOn: row.occurredOn,
          note: row.note,
          paymentMethod: row.paymentMethod,
          sourceType: row.sourceType,
          sourceId: row.sourceId,
          updatedAt: row.updatedAt,
          serverUpdatedAt: row.serverUpdatedAt,
          deletedAt: row.deletedAt,
        })
        .where(and(eq(transactions.id, entityId), eq(transactions.familyId, familyId)))
    : db.insert(transactions).values(row);
  return { ok: true, statement };
}

function upsertBudget(ctx: MutationContext): UpsertBuildResult {
  const { db, caches, familyId, entityId, payload, incomingUpdatedAt, serverUpdatedAt } = ctx;
  const existing = caches.budgetsById.get(entityId);
  const ts = parseCommonTimestamps(payload, existing?.createdAt, incomingUpdatedAt);
  if (!ts.ok) return ts;

  const categoryIdRes = parseOptionalNullableString(payload.categoryId, 128);
  if (!categoryIdRes.ok) return { ok: false, reason: 'Invalid categoryId' };
  if (
    categoryIdRes.value !== null &&
    caches.categoriesById.get(categoryIdRes.value)?.familyId !== familyId
  ) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (!isValidMonthKey(payload.monthKey)) return { ok: false, reason: 'Invalid monthKey' };
  if (!isNonNegativeInt(payload.limitMinor)) {
    return { ok: false, reason: 'limitMinor must be a non-negative integer' };
  }
  if (!isValidCurrency(payload.currency)) return { ok: false, reason: 'Invalid currency' };

  const row: BudgetRow = {
    id: entityId,
    familyId,
    categoryId: categoryIdRes.value,
    monthKey: payload.monthKey,
    limitMinor: payload.limitMinor,
    currency: payload.currency,
    createdAt: ts.createdAt,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
    deletedAt: ts.deletedAt,
  };
  caches.budgetsById.set(entityId, row);

  const statement = existing
    ? db
        .update(budgets)
        .set({
          categoryId: row.categoryId,
          monthKey: row.monthKey,
          limitMinor: row.limitMinor,
          currency: row.currency,
          updatedAt: row.updatedAt,
          serverUpdatedAt: row.serverUpdatedAt,
          deletedAt: row.deletedAt,
        })
        .where(and(eq(budgets.id, entityId), eq(budgets.familyId, familyId)))
    : db.insert(budgets).values(row);
  return { ok: true, statement };
}

function upsertDebt(ctx: MutationContext): UpsertBuildResult {
  const {
    db,
    caches,
    familyId,
    entityId,
    payload,
    incomingUpdatedAt,
    serverUpdatedAt,
    affectedDebtIds,
  } = ctx;
  const existing = caches.debtsById.get(entityId);
  const ts = parseCommonTimestamps(payload, existing?.createdAt, incomingUpdatedAt);
  if (!ts.ok) return ts;

  if (typeof payload.kind !== 'string' || !VALID_DEBT_KINDS.has(payload.kind as DebtKind)) {
    return { ok: false, reason: 'Invalid debt kind' };
  }
  if (
    typeof payload.debtType !== 'string' ||
    !VALID_DEBT_TYPES.has(payload.debtType as DebtType)
  ) {
    return { ok: false, reason: 'Invalid debtType' };
  }
  if (!isRequiredString(payload.counterpartyName, 120)) {
    return { ok: false, reason: 'Invalid counterpartyName' };
  }
  if (!isRequiredString(payload.title, 160)) return { ok: false, reason: 'Invalid debt title' };
  if (!isNonNegativeInt(payload.totalAmountMinor)) {
    return { ok: false, reason: 'totalAmountMinor must be a non-negative integer' };
  }
  if (!isValidCurrency(payload.currency)) return { ok: false, reason: 'Invalid currency' };
  if (payload.paidAmountMinor !== undefined && !isNonNegativeInt(payload.paidAmountMinor)) {
    return { ok: false, reason: 'paidAmountMinor must be a non-negative integer' };
  }

  let installmentMonths: number | null = null;
  if (payload.installmentMonths !== undefined && payload.installmentMonths !== null) {
    if (!isPositiveInt(payload.installmentMonths)) {
      return { ok: false, reason: 'installmentMonths must be a positive integer' };
    }
    installmentMonths = payload.installmentMonths;
  }

  let monthlyPaymentMinor: number | null = null;
  if (payload.monthlyPaymentMinor !== undefined && payload.monthlyPaymentMinor !== null) {
    if (!isNonNegativeInt(payload.monthlyPaymentMinor)) {
      return { ok: false, reason: 'monthlyPaymentMinor must be a non-negative integer' };
    }
    monthlyPaymentMinor = payload.monthlyPaymentMinor;
  }

  const dueDateRes = parseOptionalNullableDate(payload.dueDate);
  if (!dueDateRes.ok) return { ok: false, reason: 'Invalid dueDate' };
  const nextDateRes = parseOptionalNullableDate(payload.nextPaymentDate);
  if (!nextDateRes.ok) return { ok: false, reason: 'Invalid nextPaymentDate' };

  if (
    payload.status !== undefined &&
    (typeof payload.status !== 'string' || !VALID_DEBT_STATUSES.has(payload.status as DebtStatus))
  ) {
    return { ok: false, reason: 'Invalid debt status' };
  }
  const noteRes = parseOptionalNullableString(payload.note, 2000);
  if (!noteRes.ok) return { ok: false, reason: 'Invalid note' };

  // Preserve child-driven paidAmountMinor & status when child debt_payments exist
  const hasChildPayments = caches.debtsWithChildPayments.has(entityId);
  if (existing && hasChildPayments && payload.currency !== existing.currency) {
    return {
      ok: false,
      reason: 'Cannot change currency after payments or contributions exist',
    };
  }
  const paidTotal = caches.debtPaidTotals.get(entityId) ?? existing?.paidAmountMinor ?? 0;
  if (payload.totalAmountMinor < paidTotal) {
    return {
      ok: false,
      reason: 'totalAmountMinor cannot be less than already paid amount',
    };
  }
  const paidAmountMinor = hasChildPayments
    ? paidTotal
    : (payload.paidAmountMinor ?? existing?.paidAmountMinor ?? 0);
  const status: DebtStatus =
    paidAmountMinor >= payload.totalAmountMinor
      ? 'settled'
      : hasChildPayments
        ? 'active'
        : payload.status === 'settled'
          ? 'settled'
          : 'active';

  if (hasChildPayments) {
    affectedDebtIds.add(entityId);
  }

  const row: DebtRow = {
    id: entityId,
    familyId,
    kind: payload.kind as DebtKind,
    debtType: payload.debtType as DebtType,
    counterpartyName: payload.counterpartyName.trim(),
    title: payload.title.trim(),
    totalAmountMinor: payload.totalAmountMinor,
    currency: payload.currency,
    paidAmountMinor,
    installmentMonths,
    monthlyPaymentMinor,
    dueDate: dueDateRes.value,
    nextPaymentDate: nextDateRes.value,
    status,
    note: noteRes.value,
    createdAt: ts.createdAt,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
    deletedAt: ts.deletedAt,
  };
  caches.debtsById.set(entityId, row);

  const statement = existing
    ? db
        .update(debts)
        .set({
          kind: row.kind,
          debtType: row.debtType,
          counterpartyName: row.counterpartyName,
          title: row.title,
          totalAmountMinor: row.totalAmountMinor,
          currency: row.currency,
          paidAmountMinor: row.paidAmountMinor,
          installmentMonths: row.installmentMonths,
          monthlyPaymentMinor: row.monthlyPaymentMinor,
          dueDate: row.dueDate,
          nextPaymentDate: row.nextPaymentDate,
          status: row.status,
          note: row.note,
          updatedAt: row.updatedAt,
          serverUpdatedAt: row.serverUpdatedAt,
          deletedAt: row.deletedAt,
        })
        .where(and(eq(debts.id, entityId), eq(debts.familyId, familyId)))
    : db.insert(debts).values(row);
  return { ok: true, statement };
}

function upsertDebtPayment(ctx: MutationContext): UpsertBuildResult {
  const {
    db,
    caches,
    familyId,
    entityId,
    payload,
    incomingUpdatedAt,
    serverUpdatedAt,
    affectedDebtIds,
  } = ctx;
  const existing = caches.debtPaymentsById.get(entityId);
  const ts = parseCommonTimestamps(payload, existing?.createdAt, incomingUpdatedAt);
  if (!ts.ok) return ts;

  if (
    !isRequiredString(payload.debtId, 128) ||
    caches.debtsById.get(payload.debtId)?.familyId !== familyId
  ) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (
    !isRequiredString(payload.memberId, 128) ||
    caches.membersById.get(payload.memberId)?.familyId !== familyId
  ) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (!isNonNegativeInt(payload.amountMinor)) {
    return { ok: false, reason: 'amountMinor must be a non-negative integer' };
  }
  if (!isValidCurrency(payload.currency)) return { ok: false, reason: 'Invalid currency' };
  if (!isPositiveNumber(payload.rateToUzs)) {
    return { ok: false, reason: 'rateToUzs must be a positive number' };
  }
  if (!isNonNegativeInt(payload.appliedParentAmountMinor)) {
    return { ok: false, reason: 'appliedParentAmountMinor must be a non-negative integer' };
  }
  if (!isValidDateString(payload.paidOn)) return { ok: false, reason: 'Invalid paidOn date' };

  const linkedTxRes = parseOptionalNullableString(payload.linkedTransactionId, 128);
  if (!linkedTxRes.ok) return { ok: false, reason: 'Invalid linkedTransactionId' };
  const noteRes = parseOptionalNullableString(payload.note, 2000);
  if (!noteRes.ok) return { ok: false, reason: 'Invalid note' };

  const debt = caches.debtsById.get(payload.debtId);
  if (!debt || debt.familyId !== familyId || debt.deletedAt !== null) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (existing && existing.debtId !== payload.debtId) {
    return { ok: false, reason: 'Cannot move a payment to another debt' };
  }
  const currentPaidTotal = caches.debtPaidTotals.get(payload.debtId) ?? 0;
  const previousApplied =
    existing && existing.deletedAt === null ? existing.appliedParentAmountMinor : 0;
  const nextApplied = ts.deletedAt === null ? payload.appliedParentAmountMinor : 0;
  if (currentPaidTotal - previousApplied + nextApplied > debt.totalAmountMinor) {
    return { ok: false, reason: 'Payment exceeds remaining debt amount' };
  }

  const row: DebtPaymentRow = {
    id: entityId,
    familyId,
    debtId: payload.debtId,
    memberId: payload.memberId,
    amountMinor: payload.amountMinor,
    currency: payload.currency,
    rateToUzs: payload.rateToUzs,
    appliedParentAmountMinor: payload.appliedParentAmountMinor,
    paidOn: payload.paidOn,
    linkedTransactionId: linkedTxRes.value,
    note: noteRes.value,
    createdAt: ts.createdAt,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
    deletedAt: ts.deletedAt,
  };
  caches.debtPaymentsById.set(entityId, row);
  caches.debtsWithChildPayments.add(row.debtId);
  caches.debtPaidTotals.set(
    row.debtId,
    currentPaidTotal - previousApplied + nextApplied,
  );
  affectedDebtIds.add(row.debtId);
  if (existing && existing.debtId !== row.debtId) {
    affectedDebtIds.add(existing.debtId);
  }

  const statement = existing
    ? db
        .update(debtPayments)
        .set({
          debtId: row.debtId,
          memberId: row.memberId,
          amountMinor: row.amountMinor,
          currency: row.currency,
          rateToUzs: row.rateToUzs,
          appliedParentAmountMinor: row.appliedParentAmountMinor,
          paidOn: row.paidOn,
          linkedTransactionId: row.linkedTransactionId,
          note: row.note,
          updatedAt: row.updatedAt,
          serverUpdatedAt: row.serverUpdatedAt,
          deletedAt: row.deletedAt,
        })
        .where(and(eq(debtPayments.id, entityId), eq(debtPayments.familyId, familyId)))
    : db.insert(debtPayments).values(row);
  return { ok: true, statement };
}

function upsertRecurringPayment(ctx: MutationContext): UpsertBuildResult {
  const { db, caches, familyId, entityId, payload, incomingUpdatedAt, serverUpdatedAt } = ctx;
  const existing = caches.recurringPaymentsById.get(entityId);
  const ts = parseCommonTimestamps(payload, existing?.createdAt, incomingUpdatedAt);
  if (!ts.ok) return ts;

  if (!isRequiredString(payload.title, 160)) return { ok: false, reason: 'Invalid title' };
  if (
    !isRequiredString(payload.categoryId, 128) ||
    caches.categoriesById.get(payload.categoryId)?.familyId !== familyId
  ) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (!isNonNegativeInt(payload.expectedAmountMinor)) {
    return { ok: false, reason: 'expectedAmountMinor must be a non-negative integer' };
  }
  if (!isValidCurrency(payload.currency)) return { ok: false, reason: 'Invalid currency' };
  if (
    typeof payload.frequency !== 'string' ||
    !VALID_FREQUENCIES.has(payload.frequency as RecurringFrequency)
  ) {
    return { ok: false, reason: 'Invalid frequency' };
  }
  if (
    typeof payload.dayOfMonth !== 'number' ||
    !Number.isSafeInteger(payload.dayOfMonth) ||
    payload.dayOfMonth < 1 ||
    payload.dayOfMonth > 31
  ) {
    return { ok: false, reason: 'dayOfMonth must be between 1 and 31' };
  }
  const isActive = payload.isActive === undefined ? true : payload.isActive;
  if (typeof isActive !== 'boolean') return { ok: false, reason: 'Invalid isActive flag' };

  let startDate: string;
  if (payload.startDate === undefined) {
    startDate = existing?.startDate ?? '1970-01-01';
  } else {
    if (typeof payload.startDate !== 'string' || !isValidIsoDateString(payload.startDate)) {
      return { ok: false, reason: 'Invalid startDate' };
    }
    startDate = payload.startDate;
  }

  let dayOfWeek: number | null = existing?.dayOfWeek ?? null;
  if (payload.dayOfWeek !== undefined) {
    if (payload.dayOfWeek === null) {
      dayOfWeek = null;
    } else if (
      typeof payload.dayOfWeek !== 'number' ||
      !Number.isInteger(payload.dayOfWeek) ||
      payload.dayOfWeek < 1 ||
      payload.dayOfWeek > 7
    ) {
      return { ok: false, reason: 'dayOfWeek must be between 1 and 7' };
    } else {
      dayOfWeek = payload.dayOfWeek;
    }
  }

  let monthOfYear: number | null = existing?.monthOfYear ?? null;
  if (payload.monthOfYear !== undefined) {
    if (payload.monthOfYear === null) {
      monthOfYear = null;
    } else if (
      typeof payload.monthOfYear !== 'number' ||
      !Number.isInteger(payload.monthOfYear) ||
      payload.monthOfYear < 1 ||
      payload.monthOfYear > 12
    ) {
      return { ok: false, reason: 'monthOfYear must be between 1 and 12' };
    } else {
      monthOfYear = payload.monthOfYear;
    }
  }

  const frequency = payload.frequency as RecurringFrequency;
  if (frequency === 'weekly' && dayOfWeek === null) {
    dayOfWeek = getRecurringDayOfWeek({ startDate, dayOfWeek: null });
  }
  if (frequency === 'yearly' && monthOfYear === null) {
    monthOfYear = getRecurringMonthOfYear({ startDate, monthOfYear: null });
  }

  const row: RecurringPaymentRow = {
    id: entityId,
    familyId,
    title: payload.title.trim(),
    categoryId: payload.categoryId,
    expectedAmountMinor: payload.expectedAmountMinor,
    currency: payload.currency,
    frequency,
    dayOfMonth: payload.dayOfMonth,
    startDate,
    dayOfWeek,
    monthOfYear,
    isActive,
    createdAt: ts.createdAt,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
    deletedAt: ts.deletedAt,
  };
  caches.recurringPaymentsById.set(entityId, row);

  const statement = existing
    ? db
        .update(recurringPayments)
        .set({
          title: row.title,
          categoryId: row.categoryId,
          expectedAmountMinor: row.expectedAmountMinor,
          currency: row.currency,
          frequency: row.frequency,
          dayOfMonth: row.dayOfMonth,
          startDate: row.startDate,
          dayOfWeek: row.dayOfWeek,
          monthOfYear: row.monthOfYear,
          isActive: row.isActive,
          updatedAt: row.updatedAt,
          serverUpdatedAt: row.serverUpdatedAt,
          deletedAt: row.deletedAt,
        })
        .where(
          and(
            eq(recurringPayments.id, entityId),
            eq(recurringPayments.familyId, familyId),
          ),
        )
    : db.insert(recurringPayments).values(row);
  return { ok: true, statement };
}

function upsertRecurringInstance(ctx: MutationContext): UpsertBuildResult {
  const { db, caches, familyId, entityId, payload, incomingUpdatedAt, serverUpdatedAt } = ctx;
  const existing = caches.recurringInstancesById.get(entityId);
  const ts = parseCommonTimestamps(payload, existing?.createdAt, incomingUpdatedAt);
  if (!ts.ok) return ts;

  if (
    !isRequiredString(payload.recurringId, 128) ||
    caches.recurringPaymentsById.get(payload.recurringId)?.familyId !== familyId
  ) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (!isValidPeriodKey(payload.periodKey)) return { ok: false, reason: 'Invalid periodKey' };
  if (
    typeof payload.status !== 'string' ||
    !VALID_INSTANCE_STATUSES.has(payload.status as RecurringInstanceStatus)
  ) {
    return { ok: false, reason: 'Invalid status' };
  }

  let actualAmountMinor: number | null = null;
  if (payload.actualAmountMinor !== undefined && payload.actualAmountMinor !== null) {
    if (!isNonNegativeInt(payload.actualAmountMinor)) {
      return { ok: false, reason: 'actualAmountMinor must be a non-negative integer' };
    }
    actualAmountMinor = payload.actualAmountMinor;
  }

  const paidOnRes = parseOptionalNullableDate(payload.paidOn);
  if (!paidOnRes.ok) return { ok: false, reason: 'Invalid paidOn date' };

  const paidByRes = parseOptionalNullableString(payload.paidByMemberId, 128);
  if (!paidByRes.ok) return { ok: false, reason: 'Invalid paidByMemberId' };
  if (
    paidByRes.value !== null &&
    caches.membersById.get(paidByRes.value)?.familyId !== familyId
  ) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }

  const linkedTxRes = parseOptionalNullableString(payload.linkedTransactionId, 128);
  if (!linkedTxRes.ok) return { ok: false, reason: 'Invalid linkedTransactionId' };

  const row: RecurringInstanceRow = {
    id: entityId,
    familyId,
    recurringId: payload.recurringId,
    periodKey: payload.periodKey,
    status: payload.status as RecurringInstanceStatus,
    actualAmountMinor,
    paidOn: paidOnRes.value,
    paidByMemberId: paidByRes.value,
    linkedTransactionId: linkedTxRes.value,
    createdAt: ts.createdAt,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
    deletedAt: ts.deletedAt,
  };
  caches.recurringInstancesById.set(entityId, row);

  const statement = existing
    ? db
        .update(recurringInstances)
        .set({
          recurringId: row.recurringId,
          periodKey: row.periodKey,
          status: row.status,
          actualAmountMinor: row.actualAmountMinor,
          paidOn: row.paidOn,
          paidByMemberId: row.paidByMemberId,
          linkedTransactionId: row.linkedTransactionId,
          updatedAt: row.updatedAt,
          serverUpdatedAt: row.serverUpdatedAt,
          deletedAt: row.deletedAt,
        })
        .where(
          and(
            eq(recurringInstances.id, entityId),
            eq(recurringInstances.familyId, familyId),
          ),
        )
    : db.insert(recurringInstances).values(row);
  return { ok: true, statement };
}

function upsertSavingsGoal(ctx: MutationContext): UpsertBuildResult {
  const {
    db,
    caches,
    familyId,
    entityId,
    payload,
    incomingUpdatedAt,
    serverUpdatedAt,
    affectedGoalIds,
  } = ctx;
  const existing = caches.savingsGoalsById.get(entityId);
  const ts = parseCommonTimestamps(payload, existing?.createdAt, incomingUpdatedAt);
  if (!ts.ok) return ts;

  if (!isRequiredString(payload.title, 160)) return { ok: false, reason: 'Invalid goal title' };
  if (!isNonNegativeInt(payload.targetAmountMinor)) {
    return { ok: false, reason: 'targetAmountMinor must be a non-negative integer' };
  }
  if (!isValidCurrency(payload.currency)) return { ok: false, reason: 'Invalid currency' };
  const hasChildContribs = caches.goalsWithChildContribs.has(entityId);
  let parsedCurrentAmountMinor: number | undefined;
  if (payload.currentAmountMinor !== undefined) {
    const isValidCurrent = hasChildContribs
      ? typeof payload.currentAmountMinor === 'number' &&
        Number.isSafeInteger(payload.currentAmountMinor)
      : isNonNegativeInt(payload.currentAmountMinor);
    if (!isValidCurrent) {
      return {
        ok: false,
        reason: hasChildContribs
          ? 'currentAmountMinor must be a finite integer'
          : 'currentAmountMinor must be a non-negative integer',
      };
    }
    parsedCurrentAmountMinor = payload.currentAmountMinor as number;
  }

  const targetDateRes = parseOptionalNullableDate(payload.targetDate);
  if (!targetDateRes.ok) return { ok: false, reason: 'Invalid targetDate' };

  if (
    payload.status !== undefined &&
    (typeof payload.status !== 'string' ||
      !VALID_GOAL_STATUSES.has(payload.status as SavingsGoalStatus))
  ) {
    return { ok: false, reason: 'Invalid goal status' };
  }

  if (existing && hasChildContribs && payload.currency !== existing.currency) {
    return {
      ok: false,
      reason: 'Cannot change currency after payments or contributions exist',
    };
  }
  const currentAmountMinor = hasChildContribs
    ? (existing?.currentAmountMinor ?? 0)
    : (parsedCurrentAmountMinor ?? existing?.currentAmountMinor ?? 0);

  const requestedStatus = payload.status as SavingsGoalStatus | undefined;
  const status: SavingsGoalStatus =
    requestedStatus === 'archived'
      ? 'archived'
      : currentAmountMinor >= payload.targetAmountMinor
        ? 'completed'
        : existing?.status === 'archived' && requestedStatus === undefined
          ? 'archived'
          : 'active';

  if (hasChildContribs) {
    affectedGoalIds.add(entityId);
  }

  const row: SavingsGoalRow = {
    id: entityId,
    familyId,
    title: payload.title.trim(),
    targetAmountMinor: payload.targetAmountMinor,
    currentAmountMinor,
    currency: payload.currency,
    targetDate: targetDateRes.value,
    status,
    createdAt: ts.createdAt,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
    deletedAt: ts.deletedAt,
  };
  caches.savingsGoalsById.set(entityId, row);

  const statement = existing
    ? db
        .update(savingsGoals)
        .set({
          title: row.title,
          targetAmountMinor: row.targetAmountMinor,
          currentAmountMinor: row.currentAmountMinor,
          currency: row.currency,
          targetDate: row.targetDate,
          status: row.status,
          updatedAt: row.updatedAt,
          serverUpdatedAt: row.serverUpdatedAt,
          deletedAt: row.deletedAt,
        })
        .where(and(eq(savingsGoals.id, entityId), eq(savingsGoals.familyId, familyId)))
    : db.insert(savingsGoals).values(row);
  return { ok: true, statement };
}

function upsertGoalContribution(ctx: MutationContext): UpsertBuildResult {
  const {
    db,
    caches,
    familyId,
    entityId,
    payload,
    incomingUpdatedAt,
    serverUpdatedAt,
    affectedGoalIds,
    goalIdsTouchedByContrib,
  } = ctx;
  const existing = caches.goalContributionsById.get(entityId);
  const ts = parseCommonTimestamps(payload, existing?.createdAt, incomingUpdatedAt);
  if (!ts.ok) return ts;

  if (
    !isRequiredString(payload.goalId, 128) ||
    caches.savingsGoalsById.get(payload.goalId)?.familyId !== familyId
  ) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (
    !isRequiredString(payload.memberId, 128) ||
    caches.membersById.get(payload.memberId)?.familyId !== familyId
  ) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (
    typeof payload.direction !== 'string' ||
    !VALID_GOAL_DIRECTIONS.has(payload.direction as GoalContributionDirection)
  ) {
    return { ok: false, reason: 'Invalid contribution direction' };
  }
  if (!isNonNegativeInt(payload.amountMinor)) {
    return { ok: false, reason: 'amountMinor must be a non-negative integer' };
  }
  if (!isValidCurrency(payload.currency)) return { ok: false, reason: 'Invalid currency' };
  if (!isPositiveNumber(payload.rateToUzs)) {
    return { ok: false, reason: 'rateToUzs must be a positive number' };
  }
  if (!isNonNegativeInt(payload.appliedParentAmountMinor)) {
    return { ok: false, reason: 'appliedParentAmountMinor must be a non-negative integer' };
  }
  if (!isValidDateString(payload.contributedOn)) {
    return { ok: false, reason: 'Invalid contributedOn date' };
  }

  const linkedTxRes = parseOptionalNullableString(payload.linkedTransactionId, 128);
  if (!linkedTxRes.ok) return { ok: false, reason: 'Invalid linkedTransactionId' };
  const noteRes = parseOptionalNullableString(payload.note, 2000);
  if (!noteRes.ok) return { ok: false, reason: 'Invalid note' };

  const goal = caches.savingsGoalsById.get(payload.goalId);
  if (!goal || goal.familyId !== familyId || goal.deletedAt !== null) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (existing && existing.goalId !== payload.goalId) {
    return { ok: false, reason: 'Cannot move a contribution to another goal' };
  }
  const currentBalance = caches.goalBalances.get(payload.goalId) ?? 0;
  const previousSigned =
    existing && existing.deletedAt === null
      ? existing.direction === 'deposit'
        ? existing.appliedParentAmountMinor
        : -existing.appliedParentAmountMinor
      : 0;
  const nextDirection = payload.direction as GoalContributionDirection;
  const nextSigned =
    ts.deletedAt === null
      ? nextDirection === 'deposit'
        ? payload.appliedParentAmountMinor
        : -payload.appliedParentAmountMinor
      : 0;
  const nextBalance = currentBalance - previousSigned + nextSigned;
  if (nextBalance < 0) {
    return { ok: false, reason: 'Withdrawal exceeds goal balance' };
  }

  const row: GoalContributionRow = {
    id: entityId,
    familyId,
    goalId: payload.goalId,
    memberId: payload.memberId,
    direction: payload.direction as GoalContributionDirection,
    amountMinor: payload.amountMinor,
    currency: payload.currency,
    rateToUzs: payload.rateToUzs,
    appliedParentAmountMinor: payload.appliedParentAmountMinor,
    contributedOn: payload.contributedOn,
    linkedTransactionId: linkedTxRes.value,
    note: noteRes.value,
    createdAt: ts.createdAt,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
    deletedAt: ts.deletedAt,
  };
  caches.goalContributionsById.set(entityId, row);
  caches.goalsWithChildContribs.add(row.goalId);
  caches.goalBalances.set(row.goalId, nextBalance);
  affectedGoalIds.add(row.goalId);
  goalIdsTouchedByContrib.add(row.goalId);
  if (existing && existing.goalId !== row.goalId) {
    affectedGoalIds.add(existing.goalId);
    goalIdsTouchedByContrib.add(existing.goalId);
  }

  const statement = existing
    ? db
        .update(goalContributions)
        .set({
          goalId: row.goalId,
          memberId: row.memberId,
          direction: row.direction,
          amountMinor: row.amountMinor,
          currency: row.currency,
          rateToUzs: row.rateToUzs,
          appliedParentAmountMinor: row.appliedParentAmountMinor,
          contributedOn: row.contributedOn,
          linkedTransactionId: row.linkedTransactionId,
          note: row.note,
          updatedAt: row.updatedAt,
          serverUpdatedAt: row.serverUpdatedAt,
          deletedAt: row.deletedAt,
        })
        .where(
          and(
            eq(goalContributions.id, entityId),
            eq(goalContributions.familyId, familyId),
          ),
        )
    : db.insert(goalContributions).values(row);
  return { ok: true, statement };
}


function upsertMemberPreferences(ctx: MutationContext): UpsertBuildResult {
  const { db, caches, session, familyId, entityId, payload, incomingUpdatedAt, serverUpdatedAt } = ctx;
  const existing = caches.membersById.get(entityId);
  if (!existing || existing.familyId !== familyId || existing.deletedAt !== null || !existing.isActive) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (entityId !== session.memberId) {
    return { ok: false, reason: 'Cannot modify another member preferences' };
  }
  const language = payload.language === undefined ? existing.language : payload.language;
  if (!isValidLocale(language)) return { ok: false, reason: 'Invalid language' };
  const theme = payload.theme === undefined ? existing.theme : payload.theme;
  if (!isValidTheme(theme)) return { ok: false, reason: 'Invalid theme' };
  const row = {
    ...existing,
    language,
    theme,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
  };
  caches.membersById.set(entityId, row);
  const statement = db
    .update(members)
    .set({
      language: row.language,
      theme: row.theme,
      updatedAt: row.updatedAt,
      serverUpdatedAt: row.serverUpdatedAt,
    })
    .where(and(eq(members.id, entityId), eq(members.familyId, familyId)));
  return { ok: true, statement };
}

function upsertMemberRole(ctx: MutationContext): UpsertBuildResult {
  const { db, caches, session, familyId, entityId, payload, incomingUpdatedAt, serverUpdatedAt } = ctx;
  if (session.role !== 'owner' && session.role !== 'admin') {
    return { ok: false, reason: 'Forbidden for member role' };
  }
  const existing = caches.membersById.get(entityId);
  if (!existing || existing.familyId !== familyId || existing.deletedAt !== null || !existing.isActive) {
    return { ok: false, reason: GENERIC_CONFLICT_REASON };
  }
  if (existing.role === 'owner') {
    return { ok: false, reason: 'Owner role cannot be changed via sync' };
  }
  let role = existing.role;
  if (payload.role !== undefined) {
    if (payload.role !== 'member' && payload.role !== 'admin') {
      return { ok: false, reason: 'Role must be member or admin' };
    }
    role = payload.role;
  }
  const viewScope = payload.viewScope === undefined ? existing.viewScope : payload.viewScope;
  if (!isValidViewScope(viewScope)) {
    return { ok: false, reason: 'Invalid viewScope' };
  }
  const row = {
    ...existing,
    role,
    viewScope,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
  };
  caches.membersById.set(entityId, row);
  const statement = db
    .update(members)
    .set({
      role: row.role,
      viewScope: row.viewScope,
      updatedAt: row.updatedAt,
      serverUpdatedAt: row.serverUpdatedAt,
    })
    .where(and(eq(members.id, entityId), eq(members.familyId, familyId)));
  return { ok: true, statement };
}

function upsertRateOverride(ctx: MutationContext): UpsertBuildResult {
  const { db, caches, familyId, entityId, payload, incomingUpdatedAt, serverUpdatedAt } = ctx;
  if (!VALID_FOREIGN_CURRENCIES.has(entityId as ForeignCurrencyCode)) {
    return { ok: false, reason: 'Invalid currency' };
  }
  const currency = entityId as ForeignCurrencyCode;
  if (!isPositiveNumber(payload.rateToUzs)) {
    return { ok: false, reason: 'rateToUzs must be a positive number' };
  }
  const existing = caches.rateOverridesByCurrency.get(currency);
  const row: RateOverrideRow = {
    familyId,
    currency,
    rateToUzs: payload.rateToUzs,
    updatedAt: incomingUpdatedAt,
    serverUpdatedAt,
    deletedAt: null,
  };
  caches.rateOverridesByCurrency.set(currency, row);
  const statement = existing
    ? db
        .update(familyExchangeRateOverrides)
        .set({
          rateToUzs: row.rateToUzs,
          updatedAt: row.updatedAt,
          serverUpdatedAt: row.serverUpdatedAt,
          deletedAt: null,
        })
        .where(
          and(
            eq(familyExchangeRateOverrides.familyId, familyId),
            eq(familyExchangeRateOverrides.currency, currency),
          ),
        )
    : db.insert(familyExchangeRateOverrides).values(row);
  return { ok: true, statement };
}

const UPSERT_BUILDERS: Record<SyncEntityType, (ctx: MutationContext) => UpsertBuildResult> = {
  category: upsertCategory,
  transaction: upsertTransaction,
  budget: upsertBudget,
  debt: upsertDebt,
  debt_payment: upsertDebtPayment,
  recurring_payment: upsertRecurringPayment,
  recurring_instance: upsertRecurringInstance,
  savings_goal: upsertSavingsGoal,
  goal_contribution: upsertGoalContribution,
  member_preferences: upsertMemberPreferences,
  member_role: upsertMemberRole,
  rate_override: upsertRateOverride,
};

function appendParentRecomputeStatements(
  db: DrizzleD1,
  familyId: string,
  affectedDebtIds: Set<string>,
  affectedGoalIds: Set<string>,
  goalIdsTouchedByContrib: Set<string>,
  serverCursor: string,
  writeStatements: BatchStatement[],
): { debtIds: string[]; goalIds: string[] } {
  const debtIds = [...affectedDebtIds];
  const goalIds = [...affectedGoalIds];

  for (const debtId of debtIds) {
    const paidSubquery = sql<number>`COALESCE((SELECT SUM(${debtPayments.appliedParentAmountMinor}) FROM ${debtPayments} WHERE ${debtPayments.familyId} = ${familyId} AND ${debtPayments.debtId} = ${debts.id} AND ${debtPayments.deletedAt} IS NULL), 0)`;
    writeStatements.push(
      db
        .update(debts)
        .set({
          paidAmountMinor: paidSubquery,
          status: sql<DebtStatus>`CASE WHEN ${paidSubquery} >= ${debts.totalAmountMinor} THEN 'settled' ELSE 'active' END`,
          serverUpdatedAt: serverCursor,
        })
        .where(and(eq(debts.id, debtId), eq(debts.familyId, familyId))),
    );
  }

  for (const goalId of goalIds) {
    const netContribSubquery = sql<number>`MAX(0, COALESCE((SELECT SUM(CASE WHEN ${goalContributions.direction} = 'deposit' THEN ${goalContributions.appliedParentAmountMinor} ELSE -${goalContributions.appliedParentAmountMinor} END) FROM ${goalContributions} WHERE ${goalContributions.familyId} = ${familyId} AND ${goalContributions.goalId} = ${savingsGoals.id} AND ${goalContributions.deletedAt} IS NULL), 0))`;
    const statusExpr = goalIdsTouchedByContrib.has(goalId)
      ? sql<SavingsGoalStatus>`CASE WHEN ${netContribSubquery} >= ${savingsGoals.targetAmountMinor} THEN 'completed' WHEN ${savingsGoals.status} = 'archived' THEN 'archived' ELSE 'active' END`
      : sql<SavingsGoalStatus>`CASE WHEN ${savingsGoals.status} = 'archived' THEN 'archived' WHEN ${netContribSubquery} >= ${savingsGoals.targetAmountMinor} THEN 'completed' ELSE 'active' END`;

    writeStatements.push(
      db
        .update(savingsGoals)
        .set({
          currentAmountMinor: netContribSubquery,
          status: statusExpr,
          serverUpdatedAt: serverCursor,
        })
        .where(and(eq(savingsGoals.id, goalId), eq(savingsGoals.familyId, familyId))),
    );
  }

  return { debtIds, goalIds };
}

async function fetchRecomputedParents(
  db: DrizzleD1,
  familyId: string,
  debtIds: string[],
  goalIds: string[],
): Promise<{ debts: Debt[]; savingsGoals: SavingsGoal[] } | undefined> {
  if (debtIds.length === 0 && goalIds.length === 0) {
    return undefined;
  }

  const [recomputedDebts, recomputedGoals] = await Promise.all([
    debtIds.length > 0
      ? db
          .select()
          .from(debts)
          .where(and(eq(debts.familyId, familyId), inArray(debts.id, debtIds)))
      : Promise.resolve<Debt[]>([]),
    goalIds.length > 0
      ? db
          .select()
          .from(savingsGoals)
          .where(and(eq(savingsGoals.familyId, familyId), inArray(savingsGoals.id, goalIds)))
      : Promise.resolve<SavingsGoal[]>([]),
  ]);

  if (recomputedDebts.length === 0 && recomputedGoals.length === 0) {
    return undefined;
  }

  return { debts: recomputedDebts, savingsGoals: recomputedGoals };
}

/**
 * Process up to 25 offline sync operations idempotently for the authenticated family.
 * Enforces strict tenant isolation, RBAC/viewScope rules, LWW conflict resolution,
 * and atomic parent recomputations for debts and savings goals.
 */
export async function processSyncPush(
  db: DrizzleD1,
  session: SessionContextData,
  ops: SyncOperation[],
  now: Date = new Date(),
): Promise<SyncPushResponse> {
  if (ops.length > MAX_SYNC_PUSH_OPS) {
    throw new SyncBatchLimitError();
  }

  const familyId = session.familyId;
  if (ops.length === 0) {
    return {
      serverCursor: now.toISOString(),
      results: [],
    };
  }

  const caches = await prefetchBatchState(db, familyId, ops);
  const nowMs = now.getTime();
  const batchCursorMs = Math.max(
    nowMs,
    caches.maxFamilyCursorMs > 0 ? caches.maxFamilyCursorMs + 1 : 0,
  );
  const batchCursor = new Date(batchCursorMs).toISOString();

  const seenOpIdsInBatch = new Set<string>();
  const writeStatements: BatchStatement[] = [];
  const affectedDebtIds = new Set<string>();
  const affectedGoalIds = new Set<string>();
  const goalIdsTouchedByContrib = new Set<string>();
  const results: SyncOpResult[] = [];

  for (const op of ops) {
    if (!isPlainObject(op)) {
      results.push(rejectResult('', 'Invalid sync operation'));
      continue;
    }

    const opId = typeof op.opId === 'string' ? op.opId : '';
    if (!isRequiredString(opId, 128)) {
      results.push(rejectResult(opId, 'Valid opId is required'));
      continue;
    }

    if (seenOpIdsInBatch.has(opId)) {
      results.push({ opId, status: 'duplicate' });
      continue;
    }

    const processedRow = caches.processedOpsById.get(opId);
    if (processedRow) {
      if (processedRow.familyId !== familyId) {
        results.push(rejectResult(opId, GENERIC_CONFLICT_REASON));
        continue;
      }
      seenOpIdsInBatch.add(opId);
      // The first answer may have been lost, so the client learns here which version its operation made
      results.push({
        opId,
        status: 'duplicate',
        serverUpdatedAt: processedRow.processedAt,
      });
      continue;
    }

    if (
      typeof op.entityType !== 'string' ||
      !VALID_ENTITY_TYPES.has(op.entityType as SyncEntityType)
    ) {
      results.push(rejectResult(opId, 'Unsupported entityType'));
      continue;
    }
    const entityType = op.entityType as SyncEntityType;

    if (!isRequiredString(op.entityId, 128)) {
      results.push(rejectResult(opId, 'Valid entityId is required'));
      continue;
    }
    const entityId = op.entityId;

    if (op.action !== 'upsert' && op.action !== 'delete') {
      results.push(rejectResult(opId, 'Invalid action'));
      continue;
    }
    const action = op.action;

    if (!isValidIsoTimestamp(op.clientUpdatedAt)) {
      results.push(rejectResult(opId, 'Invalid clientUpdatedAt timestamp'));
      continue;
    }
    const usesVersionProtocol = Object.prototype.hasOwnProperty.call(op, 'baseVersion');
    if (
      usesVersionProtocol &&
      op.baseVersion !== null &&
      op.baseVersion !== undefined &&
      !isValidIsoTimestamp(op.baseVersion)
    ) {
      results.push(rejectResult(opId, 'Invalid baseVersion timestamp'));
      continue;
    }

    const rawPayload =
      action === 'delete' && (op.payload === undefined || op.payload === null)
        ? {}
        : op.payload;
    if (!isPlainObject(rawPayload)) {
      results.push(rejectResult(opId, 'Invalid payload object'));
      continue;
    }

    if (rawPayload.id !== undefined && rawPayload.id !== entityId) {
      results.push(rejectResult(opId, 'Payload id mismatch'));
      continue;
    }

    if (
      (rawPayload.familyId !== undefined && rawPayload.familyId !== familyId) ||
      (rawPayload.family_id !== undefined && rawPayload.family_id !== familyId)
    ) {
      results.push(rejectResult(opId, GENERIC_CONFLICT_REASON));
      continue;
    }

    const existing = getExistingFromCache(caches, entityType, entityId);
    if (existing && existing.familyId !== familyId) {
      results.push(rejectResult(opId, GENERIC_CONFLICT_REASON));
      continue;
    }
    if (action === 'delete' && !existing) {
      results.push(rejectResult(opId, GENERIC_CONFLICT_REASON));
      continue;
    }
    if (
      action === 'delete' &&
      (entityType === 'member_preferences' || entityType === 'member_role')
    ) {
      results.push(rejectResult(opId, 'Unsupported delete action'));
      continue;
    }

    const accessCheck = canMemberAccessRecord(
      session,
      entityType,
      action,
      entityId,
      existing ? existing.ownerMemberId : null,
      rawPayload,
    );
    if (!accessCheck.allowed) {
      results.push(rejectResult(opId, accessCheck.reason));
      continue;
    }

    let incomingUpdatedAt = op.clientUpdatedAt;
    if (rawPayload.updatedAt !== undefined) {
      if (!isValidIsoTimestamp(rawPayload.updatedAt)) {
        results.push(rejectResult(opId, 'Invalid updatedAt timestamp'));
        continue;
      }
      incomingUpdatedAt = rawPayload.updatedAt;
    }

    if (usesVersionProtocol) {
      const baseVersion = op.baseVersion ?? null;
      if (existing) {
        if (baseVersion === null || baseVersion !== existing.serverUpdatedAt) {
          results.push({
            opId,
            status: 'conflict',
            reason: 'Record changed on server; pull and retry',
          });
          continue;
        }
      } else if (baseVersion !== null) {
        results.push({
          opId,
          status: 'conflict',
          reason: 'Record no longer exists on server; pull and retry',
        });
        continue;
      }
    } else if (existing && Date.parse(incomingUpdatedAt) < Date.parse(existing.updatedAt)) {
      seenOpIdsInBatch.add(opId);
      writeStatements.push(
        db.insert(syncProcessedOps).values({
          opId,
          familyId,
          processedAt: batchCursor,
        }),
      );
      results.push({
        opId,
        status: 'skipped_stale',
        reason: 'Superseded by newer server record',
      });
      continue;
    }

    if (action === 'delete') {
      let deletedAt = incomingUpdatedAt;
      if (rawPayload.deletedAt !== undefined) {
        if (!isValidIsoTimestamp(rawPayload.deletedAt)) {
          results.push(rejectResult(opId, 'Invalid deletedAt timestamp'));
          continue;
        }
        deletedAt = rawPayload.deletedAt;
      }

      const stmt = buildSoftDeleteStatement(
        db,
        caches,
        entityType,
        entityId,
        familyId,
        deletedAt,
        incomingUpdatedAt,
        batchCursor,
        affectedDebtIds,
        affectedGoalIds,
        goalIdsTouchedByContrib,
      );
      seenOpIdsInBatch.add(opId);
      writeStatements.push(
        stmt,
        db.insert(syncProcessedOps).values({
          opId,
          familyId,
          processedAt: batchCursor,
        }),
      );
      results.push({ opId, status: 'applied' });
      continue;
    }

    const built = UPSERT_BUILDERS[entityType]({
      db,
      caches,
      session,
      familyId,
      entityId,
      payload: rawPayload,
      incomingUpdatedAt,
      serverUpdatedAt: batchCursor,
      affectedDebtIds,
      affectedGoalIds,
      goalIdsTouchedByContrib,
    });
    if (!built.ok) {
      results.push(rejectResult(opId, built.reason));
      continue;
    }

    seenOpIdsInBatch.add(opId);
    writeStatements.push(
      built.statement,
      db.insert(syncProcessedOps).values({
        opId,
        familyId,
        processedAt: batchCursor,
      }),
    );
    results.push({ opId, status: 'applied' });
  }

  const { debtIds, goalIds } = appendParentRecomputeStatements(
    db,
    familyId,
    affectedDebtIds,
    affectedGoalIds,
    goalIdsTouchedByContrib,
    batchCursor,
    writeStatements,
  );

  await executeBatch(db, writeStatements);

  const recomputedParents = await fetchRecomputedParents(db, familyId, debtIds, goalIds);

  return {
    serverCursor: batchCursor,
    results,
    ...(recomputedParents ? { recomputedParents } : {}),
  };
}

/**
 * Pull full family bootstrap (when `since` is omitted) or incremental deltas
 * including soft-delete tombstones (`server_updated_at > since`), strictly
 * scoped to `session.familyId` and `session.viewScope`.
 */
export async function processSyncPull(
  db: DrizzleD1,
  session: SessionContextData,
  since?: string,
): Promise<SyncPullResponse> {
  let normalizedSince: string | undefined;
  if (since !== undefined && since !== '') {
    if (!isValidIsoTimestamp(since)) {
      throw new InvalidSyncCursorError();
    }
    normalizedSince = new Date(Date.parse(since)).toISOString();
  }

  const fullBootstrap = normalizedSince === undefined;
  const familyId = session.familyId;
  const isOwnScoped = session.role === 'member' && session.viewScope === 'own';

  const syncScopeFilter = <
    T extends {
      familyId: AnySQLiteColumn;
      serverUpdatedAt: AnySQLiteColumn;
      deletedAt: AnySQLiteColumn;
    },
  >(
    table: T,
  ) =>
    normalizedSince !== undefined
      ? and(eq(table.familyId, familyId), gt(table.serverUpdatedAt, normalizedSince))
      : and(eq(table.familyId, familyId), isNull(table.deletedAt));

  const [
    rates,
    memberRows,
    categoryRows,
    transactionRows,
    budgetRows,
    debtRows,
    debtPaymentRows,
    recurringPaymentRows,
    recurringInstanceRows,
    savingsGoalRows,
    goalContributionRows,
    cbuRateRows,
    rateOverrideRows,
  ] = await Promise.all([
    getEffectiveFamilyRates(db, familyId),
    db
      .select()
      .from(members)
      .where(
        isOwnScoped
          ? and(
              normalizedSince !== undefined
                ? and(eq(members.familyId, familyId), gt(members.serverUpdatedAt, normalizedSince))
                : eq(members.familyId, familyId),
              eq(members.id, session.memberId),
            )
          : normalizedSince !== undefined
            ? and(eq(members.familyId, familyId), gt(members.serverUpdatedAt, normalizedSince))
            : eq(members.familyId, familyId),
      )
      .orderBy(asc(members.serverUpdatedAt)),
    db
      .select()
      .from(categories)
      .where(syncScopeFilter(categories))
      .orderBy(asc(categories.sortOrder), asc(categories.serverUpdatedAt)),
    db
      .select()
      .from(transactions)
      .where(
        isOwnScoped
          ? and(syncScopeFilter(transactions), eq(transactions.memberId, session.memberId))
          : syncScopeFilter(transactions),
      )
      .orderBy(asc(transactions.serverUpdatedAt)),
    isOwnScoped
      ? Promise.resolve<Budget[]>([])
      : db
          .select()
          .from(budgets)
          .where(syncScopeFilter(budgets))
          .orderBy(asc(budgets.serverUpdatedAt)),
    isOwnScoped
      ? Promise.resolve<Debt[]>([])
      : db
          .select()
          .from(debts)
          .where(syncScopeFilter(debts))
          .orderBy(asc(debts.serverUpdatedAt)),
    isOwnScoped
      ? Promise.resolve<DebtPayment[]>([])
      : db
          .select()
          .from(debtPayments)
          .where(syncScopeFilter(debtPayments))
          .orderBy(asc(debtPayments.serverUpdatedAt)),
    isOwnScoped
      ? Promise.resolve<RecurringPayment[]>([])
      : db
          .select()
          .from(recurringPayments)
          .where(syncScopeFilter(recurringPayments))
          .orderBy(asc(recurringPayments.serverUpdatedAt)),
    isOwnScoped
      ? Promise.resolve<RecurringInstance[]>([])
      : db
          .select()
          .from(recurringInstances)
          .where(syncScopeFilter(recurringInstances))
          .orderBy(asc(recurringInstances.serverUpdatedAt)),
    isOwnScoped
      ? Promise.resolve<SavingsGoal[]>([])
      : db
          .select()
          .from(savingsGoals)
          .where(syncScopeFilter(savingsGoals))
          .orderBy(asc(savingsGoals.serverUpdatedAt)),
    isOwnScoped
      ? Promise.resolve<GoalContribution[]>([])
      : db
          .select()
          .from(goalContributions)
          .where(syncScopeFilter(goalContributions))
          .orderBy(asc(goalContributions.serverUpdatedAt)),
    db.select().from(cbuExchangeRates),
    db
      .select()
      .from(familyExchangeRateOverrides)
      .where(eq(familyExchangeRateOverrides.familyId, familyId))
      .orderBy(asc(familyExchangeRateOverrides.currency)),
  ]);

  let cursorMs = normalizedSince !== undefined ? Date.parse(normalizedSince) : 0;
  const allRows: Array<{ serverUpdatedAt?: string }> = [
    ...memberRows,
    ...categoryRows,
    ...transactionRows,
    ...budgetRows,
    ...debtRows,
    ...debtPaymentRows,
    ...recurringPaymentRows,
    ...recurringInstanceRows,
    ...savingsGoalRows,
    ...goalContributionRows,
  ];
  for (const row of allRows) {
    cursorMs = maxTimestampMs(cursorMs, row.serverUpdatedAt);
  }

  return {
    serverCursor: new Date(cursorMs).toISOString(),
    fullBootstrap,
    members: memberRows.map((row) => serializeMember(row, session.memberId)),
    categories: categoryRows,
    transactions: transactionRows,
    budgets: budgetRows,
    debts: debtRows,
    debtPayments: debtPaymentRows,
    recurringPayments: recurringPaymentRows,
    recurringInstances: recurringInstanceRows,
    savingsGoals: savingsGoalRows,
    goalContributions: goalContributionRows,
    rates,
    cbuRates: cbuRateRows.map((row) => ({
      currency: row.currency,
      rateToUzs: row.rateToUzs,
      effectiveDate: row.effectiveDate,
      updatedAt: row.updatedAt,
    })),
    rateOverrides: rateOverrideRows.map((row) => ({
      currency: row.currency,
      rateToUzs: row.rateToUzs,
      updatedAt: row.updatedAt,
      serverUpdatedAt: row.serverUpdatedAt,
      deletedAt: row.deletedAt,
    })),
  };
}