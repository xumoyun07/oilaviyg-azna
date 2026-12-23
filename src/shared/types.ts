/** Supported monetary currencies across Oilaviy G'azna. */
export type CurrencyCode = 'UZS' | 'USD' | 'RUB' | 'EUR';

/** Role-based access levels within a family workspace. */
export type Role = 'owner' | 'admin' | 'member';

/** Visibility scope for a family member's feed and analytics. */
export type ViewScope = 'family' | 'own';

/** Supported UI languages (Uzbek Latin default, Russian, English). */
export type Locale = 'uz' | 'ru' | 'en';

/** UI theme preference stored per user/device. */
export type ThemePreference = 'light' | 'dark' | 'system';

export type TransactionType = 'expense' | 'income';
export type PaymentMethod = 'cash' | 'card';
export type TransactionSourceType = 'manual' | 'recurring' | 'debt' | 'goal';

export type DebtKind = 'i_owe' | 'owed_to_me';
export type DebtType = 'personal' | 'installment' | 'loan';
export type DebtStatus = 'active' | 'settled';

export type RecurringFrequency = 'monthly' | 'weekly' | 'yearly';
export type RecurringInstanceStatus = 'pending' | 'paid' | 'skipped';

export type SavingsGoalStatus = 'active' | 'completed' | 'archived';
export type GoalContributionDirection = 'deposit' | 'withdraw';

export interface Family {
  id: string;
  name: string;
  familyCode: string;
  createdAt: string;
  updatedAt: string;
}

export interface Member {
  id: string;
  familyId: string;
  displayName: string;
  login: string | null;
  role: Role;
  viewScope: ViewScope;
  locale: Locale;
  theme?: ThemePreference;
  hasPin: boolean;
  hasLogin?: boolean;
  hasPassword?: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  serverUpdatedAt?: string;
  deletedAt: string | null;
}

export interface SessionUser {
  memberId: string;
  familyId: string;
  familyCode: string;
  familyName: string;
  role: Role;
  viewScope: ViewScope;
  displayName: string;
  locale: Locale;
  theme?: ThemePreference;
}

export interface MemberPreferencesSync {
  memberId: string;
  language: Locale;
  theme: ThemePreference;
  updatedAt: string;
}

export interface MemberRoleSync {
  memberId: string;
  role: Role;
  viewScope: ViewScope;
  updatedAt: string;
}

export interface Category {
  id: string;
  familyId: string;
  type: TransactionType;
  name: string;
  i18nKey: string | null;
  icon: string;
  isArchived: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  serverUpdatedAt?: string;
  deletedAt: string | null;
}

export interface Transaction {
  id: string;
  familyId: string;
  memberId: string;
  type: TransactionType;
  amountMinor: number;
  currency: CurrencyCode;
  rateToUzs: number;
  uzsEquivalentMinor: number;
  categoryId: string;
  occurredOn: string;
  note: string | null;
  paymentMethod: PaymentMethod | null;
  sourceType: TransactionSourceType;
  sourceId: string | null;
  createdAt: string;
  updatedAt: string;
  serverUpdatedAt?: string;
  deletedAt: string | null;
}

export interface Budget {
  id: string;
  familyId: string;
  monthKey: string;
  categoryId: string | null;
  limitMinor: number;
  currency: CurrencyCode;
  createdAt: string;
  updatedAt: string;
  serverUpdatedAt?: string;
  deletedAt: string | null;
}

export interface Debt {
  id: string;
  familyId: string;
  kind: DebtKind;
  debtType: DebtType;
  counterpartyName: string;
  title: string;
  totalAmountMinor: number;
  currency: CurrencyCode;
  paidAmountMinor: number;
  installmentMonths: number | null;
  monthlyPaymentMinor: number | null;
  dueDate: string | null;
  nextPaymentDate: string | null;
  status: DebtStatus;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  serverUpdatedAt?: string;
  deletedAt: string | null;
}

export interface DebtPayment {
  id: string;
  familyId: string;
  debtId: string;
  memberId: string;
  amountMinor: number;
  currency: CurrencyCode;
  rateToUzs: number;
  appliedParentAmountMinor: number;
  paidOn: string;
  linkedTransactionId: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  serverUpdatedAt?: string;
  deletedAt: string | null;
}

export interface RecurringPayment {
  id: string;
  familyId: string;
  title: string;
  categoryId: string;
  expectedAmountMinor: number;
  currency: CurrencyCode;
  frequency: RecurringFrequency;
  dayOfMonth: number;
  startDate?: string;
  dayOfWeek?: number | null;
  monthOfYear?: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  serverUpdatedAt?: string;
  deletedAt: string | null;
}

export interface RecurringInstance {
  id: string;
  familyId: string;
  recurringId: string;
  periodKey: string;
  status: RecurringInstanceStatus;
  actualAmountMinor: number | null;
  paidOn: string | null;
  paidByMemberId: string | null;
  linkedTransactionId: string | null;
  createdAt: string;
  updatedAt: string;
  serverUpdatedAt?: string;
  deletedAt: string | null;
}

export interface SavingsGoal {
  id: string;
  familyId: string;
  title: string;
  targetAmountMinor: number;
  currentAmountMinor: number;
  currency: CurrencyCode;
  targetDate: string | null;
  status: SavingsGoalStatus;
  createdAt: string;
  updatedAt: string;
  serverUpdatedAt?: string;
  deletedAt: string | null;
}

export interface GoalContribution {
  id: string;
  familyId: string;
  goalId: string;
  memberId: string;
  direction: GoalContributionDirection;
  amountMinor: number;
  currency: CurrencyCode;
  rateToUzs: number;
  appliedParentAmountMinor: number;
  contributedOn: string;
  linkedTransactionId: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  serverUpdatedAt?: string;
  deletedAt: string | null;
}

export interface EffectiveRateRow {
  currency: CurrencyCode;
  rateToUzs: number;
  source: 'cbu' | 'manual';
  effectiveDate: string;
  updatedAt?: string;
}

export interface GlobalRateRow {
  currency: Exclude<CurrencyCode, 'UZS'>;
  rateToUzs: number;
  effectiveDate: string;
  updatedAt?: string;
}

export interface RateOverrideRow {
  currency: Exclude<CurrencyCode, 'UZS'>;
  rateToUzs: number;
  updatedAt: string;
  serverUpdatedAt?: string;
  deletedAt: string | null;
}

export type ExchangeRateMap = Record<CurrencyCode, number>;

export type SyncEntityType =
  | 'category'
  | 'transaction'
  | 'budget'
  | 'debt'
  | 'debt_payment'
  | 'recurring_payment'
  | 'recurring_instance'
  | 'savings_goal'
  | 'goal_contribution'
  | 'member_preferences'
  | 'member_role'
  | 'rate_override';

export type SyncAction = 'upsert' | 'delete';

export interface SyncOperation {
  opId: string;
  entityType: SyncEntityType;
  entityId: string;
  action: SyncAction;
  payload: Record<string, unknown>;
  clientUpdatedAt: string;
  baseVersion?: string | null;
}

export interface SyncOpResult {
  opId: string;
  status: 'applied' | 'duplicate' | 'skipped_stale' | 'conflict' | 'rejected';
  reason?: string;
  serverUpdatedAt?: string;
}

export interface SyncPushRequest {
  operations: SyncOperation[];
}

export interface SyncPushResponse {
  results: SyncOpResult[];
  serverCursor: string;
  recomputedParents?: {
    debts: Debt[];
    savingsGoals: SavingsGoal[];
  };
}

export interface SyncPullResponse {
  serverCursor: string;
  fullBootstrap: boolean;
  members: Member[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  debts: Debt[];
  debtPayments: DebtPayment[];
  recurringPayments: RecurringPayment[];
  recurringInstances: RecurringInstance[];
  savingsGoals: SavingsGoal[];
  goalContributions: GoalContribution[];
  rates: EffectiveRateRow[];
  cbuRates?: GlobalRateRow[];
  rateOverrides?: RateOverrideRow[];
}
