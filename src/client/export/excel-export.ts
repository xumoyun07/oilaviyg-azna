import * as XLSX from 'xlsx';
import { fromMinor } from '../../shared/money';
import type { Debt, Locale, SavingsGoal } from '../../shared/types';
import { translate } from '../i18n/use-i18n';
import type { MonthlyExportContext } from '../pages/AnalyticsPage';
import {
  type NormalizedExportData,
  formatCategoryName,
  formatMemberName,
  formatPacingStatus,
  formatPaymentTag,
  getExportLabels,
  normalizeExportContext,
  toDisplayMajor,
  triggerBlobDownload,
} from './export-helpers';

type SheetCell = string | number | boolean | null;
type SheetRow = SheetCell[];

/** Neutralize leading spreadsheet formula triggers on untrusted string cells. */
function safeExcelCell(cell: SheetCell): SheetCell {
  if (typeof cell !== 'string' || cell.length === 0) return cell;
  const first = cell[0];
  if (
    first === '=' ||
    first === '@' ||
    first === '+' ||
    first === '-' ||
    first === '\t' ||
    first === '\r'
  ) {
    return `'${cell}`;
  }
  return cell;
}

function buildAutoColWidths(rows: SheetRow[]): XLSX.ColInfo[] {
  const maxLengths: number[] = [];
  for (const row of rows) {
    for (let col = 0; col < row.length; col++) {
      const val = row[col];
      const len = val === null || val === undefined ? 0 : String(val).length;
      if (len > (maxLengths[col] ?? 0)) {
        maxLengths[col] = len;
      }
    }
  }
  return maxLengths.map((len) => ({
    wch: Math.min(48, Math.max(12, len + 3)),
  }));
}

function createSheet(rows: SheetRow[]): XLSX.WorkSheet {
  const sanitizedRows = rows.map((row) => row.map(safeExcelCell));
  const ws = XLSX.utils.aoa_to_sheet(sanitizedRows);
  ws['!cols'] = buildAutoColWidths(sanitizedRows);
  return ws;
}

function roundPct(value: number): number {
  return Math.round(value * 10) / 10;
}

function buildSummarySheet(data: NormalizedExportData): XLSX.WorkSheet {
  const { locale, summary, displayCurrency, rateToUzs, categoryMap, memberMap } =
    data;
  const labels = getExportLabels(locale);

  const rows: SheetRow[] = [
    [labels.reportTitle, data.familyName],
    [labels.familyLabel, data.familyName],
    [labels.monthLabel, data.monthKey],
    [labels.displayCurrencyLabel, displayCurrency],
    [labels.generatedDateLabel, data.todayIso],
    [],
    [labels.kpiSection, labels.valueCol, translate(locale, 'tx.currency')],
    [
      translate(locale, 'dashboard.monthlyIncome'),
      toDisplayMajor(summary.totalIncomeUzsMinor, displayCurrency, rateToUzs),
      displayCurrency,
    ],
    [
      translate(locale, 'dashboard.monthlyExpense'),
      toDisplayMajor(summary.totalExpenseUzsMinor, displayCurrency, rateToUzs),
      displayCurrency,
    ],
    [
      labels.savingsPortion,
      toDisplayMajor(summary.savingsDepositUzsMinor, displayCurrency, rateToUzs),
      displayCurrency,
    ],
    [
      translate(locale, 'dashboard.netBalance'),
      toDisplayMajor(summary.netBalanceUzsMinor, displayCurrency, rateToUzs),
      displayCurrency,
    ],
    [
      translate(locale, 'analytics.dailyAverage'),
      toDisplayMajor(
        summary.dailyAverageExpenseUzsMinor,
        displayCurrency,
        rateToUzs,
      ),
      displayCurrency,
    ],
    [],
    [labels.categorySection],
    [
      translate(locale, 'tx.category'),
      `${translate(locale, 'tx.amount')} (${displayCurrency})`,
      `${translate(locale, 'analytics.shareColumn')} (%)`,
      translate(locale, 'analytics.countColumn'),
      labels.budgetLimitCol,
      labels.statusCol,
    ],
  ];

  if (summary.categoryBreakdown.length === 0) {
    rows.push([labels.noData]);
  } else {
    for (const item of summary.categoryBreakdown) {
      const catLabel = formatCategoryName(item.categoryId, categoryMap, locale);
      const amount = toDisplayMajor(item.totalUzsMinor, displayCurrency, rateToUzs);
      const budgetLimit = item.budgetProgress
        ? `${fromMinor(item.budgetProgress.limitMinor)} ${item.budgetProgress.budget.currency}`
        : '—';
      const budgetStatus = item.budgetProgress
        ? formatPacingStatus(item.budgetProgress.pacingStatus, locale)
        : '—';
      rows.push([
        catLabel,
        amount,
        roundPct(item.sharePct),
        item.txCount,
        budgetLimit,
        budgetStatus,
      ]);
    }
  }

  if (!data.isRestrictedOwn) {
    rows.push([]);
    rows.push([labels.memberSection]);
    rows.push([
      translate(locale, 'feed.filterByMember'),
      `${translate(locale, 'tx.income')} (${displayCurrency})`,
      `${translate(locale, 'tx.expense')} (${displayCurrency})`,
      translate(locale, 'analytics.countColumn'),
      `${translate(locale, 'analytics.shareColumn')} (%)`,
    ]);

    if (summary.memberBreakdown.length === 0) {
      rows.push([labels.noData]);
    } else {
      for (const item of summary.memberBreakdown) {
        rows.push([
          formatMemberName(item.memberId, memberMap),
          toDisplayMajor(item.incomeUzsMinor, displayCurrency, rateToUzs),
          toDisplayMajor(item.expenseUzsMinor, displayCurrency, rateToUzs),
          item.txCount,
          roundPct(item.sharePct),
        ]);
      }
    }
  }

  return createSheet(rows);
}

function buildTransactionsSheet(data: NormalizedExportData): XLSX.WorkSheet {
  const { locale, transactions, categoryMap, memberMap, displayCurrency, rateToUzs } =
    data;
  const labels = getExportLabels(locale);

  const rows: SheetRow[] = [
    [
      translate(locale, 'tx.date'),
      labels.typeCol,
      translate(locale, 'tx.category'),
      translate(locale, 'feed.filterByMember'),
      labels.originalAmountCol,
      translate(locale, 'tx.currency'),
      labels.rateToUzsCol,
      labels.uzsEquivalentCol,
      `${labels.displayAmountCol} (${displayCurrency})`,
      translate(locale, 'tx.paymentMethod'),
      translate(locale, 'tx.note'),
    ],
  ];

  for (const tx of transactions) {
    rows.push([
      tx.occurredOn,
      tx.type === 'income'
        ? translate(locale, 'tx.income')
        : translate(locale, 'tx.expense'),
      formatCategoryName(tx.categoryId, categoryMap, locale),
      formatMemberName(tx.memberId, memberMap),
      fromMinor(tx.amountMinor),
      tx.currency,
      tx.rateToUzs,
      fromMinor(tx.uzsEquivalentMinor),
      toDisplayMajor(tx.uzsEquivalentMinor, displayCurrency, rateToUzs),
      formatPaymentTag(tx.paymentMethod, locale),
      tx.note ?? '',
    ]);
  }

  return createSheet(rows);
}

function formatDebtKind(kind: Debt['kind'], locale: Locale): string {
  return kind === 'i_owe'
    ? translate(locale, 'debts.iOwe')
    : translate(locale, 'debts.owedToMe');
}

function formatDebtType(debtType: Debt['debtType'], locale: Locale): string {
  if (debtType === 'installment') return translate(locale, 'debts.installment');
  if (debtType === 'loan') return translate(locale, 'debts.loan');
  return translate(locale, 'debts.personal');
}

function buildDebtsSheet(data: NormalizedExportData): XLSX.WorkSheet {
  const { locale, debts } = data;
  const labels = getExportLabels(locale);

  const rows: SheetRow[] = [
    [
      translate(locale, 'debts.kind'),
      translate(locale, 'debts.type'),
      translate(locale, 'debts.counterparty'),
      translate(locale, 'debts.debtTitle'),
      translate(locale, 'debts.totalAmount'),
      translate(locale, 'debts.paidAmount'),
      translate(locale, 'debts.remainingAmount'),
      translate(locale, 'tx.currency'),
      labels.statusCol,
      translate(locale, 'debts.dueDate'),
    ],
  ];

  for (const debt of debts) {
    const remainingMinor = Math.max(0, debt.totalAmountMinor - debt.paidAmountMinor);
    rows.push([
      formatDebtKind(debt.kind, locale),
      formatDebtType(debt.debtType, locale),
      debt.counterpartyName,
      debt.title,
      fromMinor(debt.totalAmountMinor),
      fromMinor(debt.paidAmountMinor),
      fromMinor(remainingMinor),
      debt.currency,
      debt.status === 'settled'
        ? translate(locale, 'debts.statusSettled')
        : translate(locale, 'debts.statusActive'),
      debt.dueDate ?? '—',
    ]);
  }

  return createSheet(rows);
}

function formatGoalStatus(status: SavingsGoal['status'], locale: Locale): string {
  if (status === 'completed') return translate(locale, 'goals.statusCompleted');
  if (status === 'archived') return translate(locale, 'goals.statusArchived');
  return translate(locale, 'goals.statusActive');
}

function buildGoalsSheet(data: NormalizedExportData): XLSX.WorkSheet {
  const { locale, savingsGoals } = data;
  const labels = getExportLabels(locale);

  const rows: SheetRow[] = [
    [
      translate(locale, 'debts.debtTitle'),
      translate(locale, 'goals.targetAmount'),
      translate(locale, 'goals.currentAmount'),
      translate(locale, 'goals.remainingAmount'),
      translate(locale, 'tx.currency'),
      `${translate(locale, 'goals.progress')} (%)`,
      labels.statusCol,
      translate(locale, 'goals.targetDate'),
    ],
  ];

  for (const goal of savingsGoals) {
    const remainingMinor = Math.max(
      0,
      goal.targetAmountMinor - goal.currentAmountMinor,
    );
    const progressPct =
      goal.targetAmountMinor > 0
        ? roundPct((goal.currentAmountMinor * 100) / goal.targetAmountMinor)
        : 0;
    rows.push([
      goal.title,
      fromMinor(goal.targetAmountMinor),
      fromMinor(goal.currentAmountMinor),
      fromMinor(remainingMinor),
      goal.currency,
      progressPct,
      formatGoalStatus(goal.status, locale),
      goal.targetDate ?? '—',
    ]);
  }

  return createSheet(rows);
}

/**
 * Build a multi-sheet .xlsx monthly report buffer completely client-side.
 * Enforces `viewScope='own'` by exporting only Summary and Transactions sheets
 * and omitting Debts, Goals, and other members for restricted members.
 */
export function buildMonthlyExcelBuffer(ctx: MonthlyExportContext): Uint8Array {
  const data = normalizeExportContext(ctx);
  const labels = getExportLabels(data.locale);
  const wb = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(wb, buildSummarySheet(data), labels.sheetSummary);
  XLSX.utils.book_append_sheet(
    wb,
    buildTransactionsSheet(data),
    labels.sheetTransactions,
  );

  if (!data.isRestrictedOwn) {
    XLSX.utils.book_append_sheet(wb, buildDebtsSheet(data), labels.sheetDebts);
    XLSX.utils.book_append_sheet(wb, buildGoalsSheet(data), labels.sheetGoals);
  }

  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as
    | ArrayBuffer
    | Uint8Array;
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}

/** Generate and trigger a browser download for `oilaviy-gazna-YYYY-MM.xlsx`. */
export function downloadMonthlyExcel(ctx: MonthlyExportContext): void {
  const bytes = buildMonthlyExcelBuffer(ctx);
  const safeMonth = ctx.monthKey.replace(/[^0-9-]/g, '') || 'report';
  triggerBlobDownload(
    bytes,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    `oilaviy-gazna-${safeMonth}.xlsx`,
  );
}
