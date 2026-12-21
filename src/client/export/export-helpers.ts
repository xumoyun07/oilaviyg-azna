import { computeMonthlySummary, type MonthlySummary } from '../../shared/analytics';
import {
  convertUzsMinorToCurrency,
  formatMoney,
  fromMinor,
} from '../../shared/money';
import type {
  Category,
  CurrencyCode,
  Debt,
  Locale,
  Member,
  SavingsGoal,
  Transaction,
} from '../../shared/types';
import { resolveDisplayCurrencyState } from '../components/charts/chart-utils';
import {
  getTodayLocalIso,
  isRestrictedOwnMember,
} from '../components/planning/planning-helpers';
import {
  formatLocalizedDate,
  formatLocalizedMonth,
  getLocalizedCategoryLabel,
  translate,
} from '../i18n/use-i18n';
import type { MonthlyExportContext } from '../pages/AnalyticsPage';

export interface NormalizedExportData {
  monthKey: string;
  locale: Locale;
  familyName: string;
  isRestrictedOwn: boolean;
  displayCurrency: CurrencyCode;
  rateToUzs: number;
  summary: MonthlySummary;
  transactions: Transaction[];
  categories: Category[];
  members: Member[];
  debts: Debt[];
  savingsGoals: SavingsGoal[];
  categoryMap: Map<string, Category>;
  memberMap: Map<string, Member>;
  todayIso: string;
}

export interface ExportLabels {
  sheetSummary: string;
  sheetTransactions: string;
  sheetDebts: string;
  sheetGoals: string;
  reportTitle: string;
  familyLabel: string;
  monthLabel: string;
  displayCurrencyLabel: string;
  generatedDateLabel: string;
  kpiSection: string;
  metricCol: string;
  valueCol: string;
  savingsPortion: string;
  categorySection: string;
  memberSection: string;
  transactionsSection: string;
  originalAmountCol: string;
  rateToUzsCol: string;
  uzsEquivalentCol: string;
  displayAmountCol: string;
  budgetLimitCol: string;
  statusCol: string;
  typeCol: string;
  noData: string;
}

const EXPORT_LABELS: Record<Locale, ExportLabels> = {
  uz: {
    sheetSummary: 'Xulosa',
    sheetTransactions: 'Operatsiyalar',
    sheetDebts: 'Qarzlar',
    sheetGoals: 'Maqsadlar',
    reportTitle: 'Oylik moliyaviy hisobot',
    familyLabel: 'Oila',
    monthLabel: 'Oy',
    displayCurrencyLabel: "Ko'rsatish valyutasi",
    generatedDateLabel: 'Yaratilgan sana',
    kpiSection: "Asosiy ko'rsatkichlar",
    metricCol: "Ko'rsatkich",
    valueCol: 'Qiymat',
    savingsPortion: "Shundan maqsadlarga jamg'arma",
    categorySection: "Kategoriyalar bo'yicha xarajatlar",
    memberSection: "Oila a'zolari kesimida",
    transactionsSection: 'Oylik operatsiyalar',
    originalAmountCol: 'Asl summa',
    rateToUzsCol: "So'mga kursi",
    uzsEquivalentCol: "So'm ekvivalenti",
    displayAmountCol: 'Hisobot valyutasida',
    budgetLimitCol: 'Byudjet limiti',
    statusCol: 'Holat',
    typeCol: 'Turi',
    noData: "Ma'lumot yo'q",
  },
  ru: {
    sheetSummary: 'Сводка',
    sheetTransactions: 'Операции',
    sheetDebts: 'Долги',
    sheetGoals: 'Цели',
    reportTitle: 'Ежемесячный финансовый отчёт',
    familyLabel: 'Семья',
    monthLabel: 'Месяц',
    displayCurrencyLabel: 'Валюта отчёта',
    generatedDateLabel: 'Дата формирования',
    kpiSection: 'Ключевые показатели',
    metricCol: 'Показатель',
    valueCol: 'Значение',
    savingsPortion: 'В том числе на цели накопления',
    categorySection: 'Расходы по категориям',
    memberSection: 'По членам семьи',
    transactionsSection: 'Операции за месяц',
    originalAmountCol: 'Сумма в валюте',
    rateToUzsCol: 'Курс к суму',
    uzsEquivalentCol: 'Эквивалент в сумах',
    displayAmountCol: 'В валюте отчёта',
    budgetLimitCol: 'Лимит бюджета',
    statusCol: 'Статус',
    typeCol: 'Тип',
    noData: 'Нет данных',
  },
  en: {
    sheetSummary: 'Summary',
    sheetTransactions: 'Transactions',
    sheetDebts: 'Debts',
    sheetGoals: 'Goals',
    reportTitle: 'Monthly Financial Report',
    familyLabel: 'Family',
    monthLabel: 'Month',
    displayCurrencyLabel: 'Display Currency',
    generatedDateLabel: 'Generated',
    kpiSection: 'Key Metrics',
    metricCol: 'Metric',
    valueCol: 'Value',
    savingsPortion: 'Savings Goal Deposits',
    categorySection: 'Category Breakdown',
    memberSection: 'Member Breakdown',
    transactionsSection: 'Monthly Transactions',
    originalAmountCol: 'Original Amount',
    rateToUzsCol: 'Rate to UZS',
    uzsEquivalentCol: 'UZS Equivalent',
    displayAmountCol: 'Display Amount',
    budgetLimitCol: 'Budget Limit',
    statusCol: 'Status',
    typeCol: 'Type',
    noData: 'No records',
  },
};

export function getExportLabels(locale: Locale): ExportLabels {
  return EXPORT_LABELS[locale];
}

/**
 * Normalize MonthlyExportContext with defense-in-depth viewScope='own' enforcement
 * so neither Excel nor PDF can ever include other members, debts, or goals for
 * restricted non-admin members even if unfiltered inputs are passed.
 */
export function normalizeExportContext(
  ctx: MonthlyExportContext,
): NormalizedExportData {
  const locale = ctx.locale;
  const isRestrictedOwn = isRestrictedOwnMember(ctx.user);
  const { currency: displayCurrency, rateToUzs } = resolveDisplayCurrencyState(
    ctx.displayCurrency,
    ctx.ratesMap,
  );
  const todayIso = getTodayLocalIso();

  const sortTransactionsDesc = (list: Transaction[]): Transaction[] =>
    [...list].sort((a, b) => {
      if (a.occurredOn !== b.occurredOn) {
        return b.occurredOn.localeCompare(a.occurredOn);
      }
      return b.createdAt.localeCompare(a.createdAt);
    });

  let transactions = sortTransactionsDesc(
    ctx.transactions.filter(
      (tx) => tx.deletedAt === null && tx.occurredOn.startsWith(ctx.monthKey),
    ),
  );
  // Keep soft-deleted members in memberMap so historical rows never show raw UUIDs
  let members = [...ctx.members];
  let debts = ctx.debts.filter((d) => d.deletedAt === null);
  let savingsGoals = ctx.savingsGoals.filter((g) => g.deletedAt === null);
  let summary = ctx.summary;

  if (isRestrictedOwn && ctx.user) {
    const ownMemberId = ctx.user.memberId;
    const hadForeignTx = transactions.some((tx) => tx.memberId !== ownMemberId);
    const hadForeignMemberSummary = summary.memberBreakdown.some(
      (m) => m.memberId !== ownMemberId,
    );

    transactions = transactions.filter((tx) => tx.memberId === ownMemberId);
    members = members.filter((m) => m.id === ownMemberId);
    debts = [];
    savingsGoals = [];

    if (hadForeignTx || hadForeignMemberSummary) {
      summary = computeMonthlySummary({
        monthKey: ctx.monthKey,
        transactions,
        prevMonthTransactions: [],
        budgets: [],
        ratesMap: ctx.ratesMap,
        todayIso,
        memberFilterId: ownMemberId,
      });
    }
    summary = {
      ...summary,
      overallBudget: null,
      memberBreakdown: [],
      categoryBreakdown: summary.categoryBreakdown.map((item) => ({
        ...item,
        budgetProgress: null,
      })),
    };
  }

  const categoryMap = new Map<string, Category>();
  for (const cat of ctx.categories) {
    if (cat.deletedAt === null) {
      categoryMap.set(cat.id, cat);
    }
  }

  const memberMap = new Map<string, Member>();
  for (const member of members) {
    memberMap.set(member.id, member);
  }

  return {
    monthKey: ctx.monthKey,
    locale,
    familyName: ctx.user?.familyName ?? translate(locale, 'app.name'),
    isRestrictedOwn,
    displayCurrency,
    rateToUzs,
    summary,
    transactions,
    categories: ctx.categories,
    members,
    debts,
    savingsGoals,
    categoryMap,
    memberMap,
    todayIso,
  };
}

/** Convert UZS minor units into minor units of the normalized display currency. */
export function toDisplayMinor(
  uzsMinor: number,
  displayCurrency: CurrencyCode,
  rateToUzs: number,
): number {
  if (!Number.isFinite(uzsMinor)) return 0;
  if (displayCurrency === 'UZS' || !Number.isFinite(rateToUzs) || rateToUzs <= 0) {
    return Math.round(uzsMinor);
  }
  return convertUzsMinorToCurrency(uzsMinor, rateToUzs);
}

/** Convert UZS minor units into major numeric units of the normalized display currency. */
export function toDisplayMajor(
  uzsMinor: number,
  displayCurrency: CurrencyCode,
  rateToUzs: number,
): number {
  return fromMinor(toDisplayMinor(uzsMinor, displayCurrency, rateToUzs));
}

export function formatDisplayMoney(
  uzsMinor: number,
  displayCurrency: CurrencyCode,
  rateToUzs: number,
  locale: Locale,
): string {
  return formatMoney(
    toDisplayMinor(uzsMinor, displayCurrency, rateToUzs),
    displayCurrency,
    locale,
  );
}

export function formatCategoryName(
  categoryId: string,
  categoryMap: Map<string, Category>,
  locale: Locale,
): string {
  const cat = categoryMap.get(categoryId);
  return cat ? getLocalizedCategoryLabel(cat, locale) : categoryId;
}

export function formatMemberName(
  memberId: string,
  memberMap: Map<string, Member>,
  fallbackUserName?: string,
): string {
  return memberMap.get(memberId)?.displayName ?? fallbackUserName ?? memberId;
}

export function formatPaymentTag(
  paymentMethod: Transaction['paymentMethod'],
  locale: Locale,
): string {
  if (paymentMethod === 'cash') return translate(locale, 'tx.cash');
  if (paymentMethod === 'card') return translate(locale, 'tx.card');
  return '—';
}

export function formatPacingStatus(
  status: 'on_track' | 'fast_pace' | 'exceeded',
  locale: Locale,
): string {
  if (status === 'exceeded') return translate(locale, 'budgets.paceOver');
  if (status === 'fast_pace') return translate(locale, 'budgets.paceWarning');
  return translate(locale, 'budgets.paceOnTrack');
}

export function formatMonthHeading(monthKey: string, locale: Locale): string {
  return `${formatLocalizedMonth(monthKey, locale)} (${monthKey})`;
}

export function formatReportDate(iso: string, locale: Locale): string {
  return formatLocalizedDate(iso, locale);
}

/** Trigger a client-side file download from an in-memory byte buffer. */
export function triggerBlobDownload(
  bytes: Uint8Array,
  mimeType: string,
  filename: string,
): void {
  const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  }
}
