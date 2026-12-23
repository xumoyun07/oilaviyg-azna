import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import type {
  CurrencyCode,
  DebtKind,
  DebtStatus,
  DebtType,
  GoalContributionDirection,
  Locale,
  PaymentMethod,
  RecurringFrequency,
  RecurringInstanceStatus,
  Role,
  SavingsGoalStatus,
  ThemePreference,
  TransactionSourceType,
  TransactionType,
  ViewScope,
} from '../../shared/types';

export type ForeignCurrencyCode = Exclude<CurrencyCode, 'UZS'>;

export const families = sqliteTable('families', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  familyCode: text('family_code').notNull().unique(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
}, (t) => [index('idx_families_deleted').on(t.deletedAt)]);

export const members = sqliteTable(
  'members',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    login: text('login').unique(),
    passwordHash: text('password_hash'),
    pinHash: text('pin_hash'),
    role: text('role').$type<Role>().notNull(),
    viewScope: text('view_scope').$type<ViewScope>().notNull(),
    language: text('language').$type<Locale>().notNull().default('uz'),
    theme: text('theme').$type<ThemePreference>().notNull().default('system'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [index('idx_members_family_sync').on(t.familyId, t.serverUpdatedAt)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    memberId: text('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull(),
    revokedAt: text('revoked_at'),
  },
  (t) => [index('idx_sessions_family_member').on(t.familyId, t.memberId)],
);

export const inviteTokens = sqliteTable(
  'invite_tokens',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    memberId: text('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    purpose: text('purpose').$type<'invite' | 'reset_pin'>().notNull(),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_invite_tokens_family_member').on(t.familyId, t.memberId)],
);

export const recoveryCodes = sqliteTable(
  'recovery_codes',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    memberId: text('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: text('used_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_recovery_codes_family_member').on(t.familyId, t.memberId)],
);

export const authAttempts = sqliteTable('auth_attempts', {
  key: text('key').primaryKey(),
  failures: integer('failures').notNull().default(0),
  lockedUntil: text('locked_until'),
  updatedAt: text('updated_at').notNull(),
});

export const cbuExchangeRates = sqliteTable('cbu_exchange_rates', {
  currency: text('currency').$type<ForeignCurrencyCode>().primaryKey(),
  rateToUzs: real('rate_to_uzs').notNull(),
  effectiveDate: text('effective_date').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const familyExchangeRateOverrides = sqliteTable(
  'family_exchange_rate_overrides',
  {
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    currency: text('currency').$type<ForeignCurrencyCode>().notNull(),
    rateToUzs: real('rate_to_uzs').notNull(),
    updatedAt: text('updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [
    primaryKey({ columns: [t.familyId, t.currency] }),
    index('idx_family_rates_family_sync').on(t.familyId, t.serverUpdatedAt),
  ],
);

export const categories = sqliteTable(
  'categories',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    type: text('type').$type<TransactionType>().notNull(),
    name: text('name').notNull(),
    i18nKey: text('i18n_key'),
    icon: text('icon').notNull(),
    isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [index('idx_categories_family_sync').on(t.familyId, t.serverUpdatedAt)],
);

export const transactions = sqliteTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    memberId: text('member_id')
      .notNull()
      .references(() => members.id),
    type: text('type').$type<TransactionType>().notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').$type<CurrencyCode>().notNull(),
    rateToUzs: real('rate_to_uzs').notNull(),
    uzsEquivalentMinor: integer('uzs_equivalent_minor').notNull(),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    occurredOn: text('occurred_on').notNull(),
    note: text('note'),
    paymentMethod: text('payment_method').$type<PaymentMethod>(),
    sourceType: text('source_type')
      .$type<TransactionSourceType>()
      .notNull()
      .default('manual'),
    sourceId: text('source_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [
    index('idx_transactions_family_sync').on(t.familyId, t.serverUpdatedAt),
    index('idx_transactions_family_occurred').on(t.familyId, t.occurredOn),
  ],
);

export const budgets = sqliteTable(
  'budgets',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    categoryId: text('category_id').references(() => categories.id),
    monthKey: text('month_key').notNull(),
    limitMinor: integer('limit_minor').notNull(),
    currency: text('currency').$type<CurrencyCode>().notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [
    index('idx_budgets_family_sync').on(t.familyId, t.serverUpdatedAt),
    index('idx_budgets_family_month').on(t.familyId, t.monthKey),
  ],
);

export const debts = sqliteTable(
  'debts',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<DebtKind>().notNull(),
    debtType: text('debt_type').$type<DebtType>().notNull(),
    counterpartyName: text('counterparty_name').notNull(),
    title: text('title').notNull(),
    totalAmountMinor: integer('total_amount_minor').notNull(),
    currency: text('currency').$type<CurrencyCode>().notNull(),
    paidAmountMinor: integer('paid_amount_minor').notNull().default(0),
    installmentMonths: integer('installment_months'),
    monthlyPaymentMinor: integer('monthly_payment_minor'),
    dueDate: text('due_date'),
    nextPaymentDate: text('next_payment_date'),
    status: text('status').$type<DebtStatus>().notNull().default('active'),
    note: text('note'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [index('idx_debts_family_sync').on(t.familyId, t.serverUpdatedAt)],
);

export const debtPayments = sqliteTable(
  'debt_payments',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    debtId: text('debt_id')
      .notNull()
      .references(() => debts.id, { onDelete: 'cascade' }),
    memberId: text('member_id')
      .notNull()
      .references(() => members.id),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').$type<CurrencyCode>().notNull(),
    rateToUzs: real('rate_to_uzs').notNull(),
    appliedParentAmountMinor: integer('applied_parent_amount_minor').notNull(),
    paidOn: text('paid_on').notNull(),
    linkedTransactionId: text('linked_transaction_id'),
    note: text('note'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [
    index('idx_debt_payments_family_sync').on(t.familyId, t.serverUpdatedAt),
    index('idx_debt_payments_family_debt').on(t.familyId, t.debtId),
  ],
);

export const recurringPayments = sqliteTable(
  'recurring_payments',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    expectedAmountMinor: integer('expected_amount_minor').notNull(),
    currency: text('currency').$type<CurrencyCode>().notNull(),
    frequency: text('frequency').$type<RecurringFrequency>().notNull(),
    dayOfMonth: integer('day_of_month').notNull(),
    startDate: text('start_date').notNull().default('1970-01-01'),
    dayOfWeek: integer('day_of_week'),
    monthOfYear: integer('month_of_year'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [index('idx_recurring_payments_family_sync').on(t.familyId, t.serverUpdatedAt)],
);

export const recurringInstances = sqliteTable(
  'recurring_instances',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    recurringId: text('recurring_id')
      .notNull()
      .references(() => recurringPayments.id, { onDelete: 'cascade' }),
    periodKey: text('period_key').notNull(),
    status: text('status').$type<RecurringInstanceStatus>().notNull(),
    actualAmountMinor: integer('actual_amount_minor'),
    paidOn: text('paid_on'),
    paidByMemberId: text('paid_by_member_id').references(() => members.id),
    linkedTransactionId: text('linked_transaction_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [
    index('idx_recurring_instances_family_sync').on(t.familyId, t.serverUpdatedAt),
    index('idx_recurring_instances_family_period').on(t.familyId, t.periodKey),
  ],
);

export const savingsGoals = sqliteTable(
  'savings_goals',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    targetAmountMinor: integer('target_amount_minor').notNull(),
    currentAmountMinor: integer('current_amount_minor').notNull().default(0),
    currency: text('currency').$type<CurrencyCode>().notNull(),
    targetDate: text('target_date'),
    status: text('status').$type<SavingsGoalStatus>().notNull().default('active'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [index('idx_savings_goals_family_sync').on(t.familyId, t.serverUpdatedAt)],
);

export const goalContributions = sqliteTable(
  'goal_contributions',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    goalId: text('goal_id')
      .notNull()
      .references(() => savingsGoals.id, { onDelete: 'cascade' }),
    memberId: text('member_id')
      .notNull()
      .references(() => members.id),
    direction: text('direction').$type<GoalContributionDirection>().notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').$type<CurrencyCode>().notNull(),
    rateToUzs: real('rate_to_uzs').notNull(),
    appliedParentAmountMinor: integer('applied_parent_amount_minor').notNull(),
    contributedOn: text('contributed_on').notNull(),
    linkedTransactionId: text('linked_transaction_id'),
    note: text('note'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [
    index('idx_goal_contributions_family_sync').on(t.familyId, t.serverUpdatedAt),
    index('idx_goal_contributions_family_goal').on(t.familyId, t.goalId),
  ],
);

export const syncProcessedOps = sqliteTable(
  'sync_processed_ops',
  {
    opId: text('op_id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    processedAt: text('processed_at').notNull(),
  },
  (t) => [
    index('idx_sync_processed_ops_family_processed').on(t.familyId, t.processedAt),
    index('idx_sync_processed_ops_processed').on(t.processedAt),
  ],
);
