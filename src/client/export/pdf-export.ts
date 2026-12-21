import { jsPDF } from 'jspdf';
import autoTable, { type UserOptions } from 'jspdf-autotable';
import { formatMoney } from '../../shared/money';
import { translate } from '../i18n/use-i18n';
import type { MonthlyExportContext } from '../pages/AnalyticsPage';
import {
  formatCategoryName,
  formatDisplayMoney,
  formatMemberName,
  formatMonthHeading,
  formatPacingStatus,
  formatPaymentTag,
  formatReportDate,
  getExportLabels,
  normalizeExportContext,
  toDisplayMinor,
  triggerBlobDownload,
} from './export-helpers';

const MARGIN_X = 14;
const TOP_Y = 16;
const BOTTOM_MARGIN = 18;
const CHARCOAL: [number, number, number] = [31, 31, 31];
const MUTED: [number, number, number] = [102, 102, 102];
const ROW_ALT: [number, number, number] = [246, 246, 246];
const HAIRLINE: [number, number, number] = [224, 224, 224];
const WHITE: [number, number, number] = [255, 255, 255];

interface JsPdfWithAutoTable extends jsPDF {
  lastAutoTable?: { finalY?: number };
}

function createTextSanitizer(doc: jsPDF): (raw: string) => string {
  const fontObj = doc.getFont() as unknown as {
    metadata?: { characterToGlyph?: (code: number) => number };
  };
  const metadata = fontObj?.metadata;
  const charToGlyph = metadata?.characterToGlyph;

  return (raw: string): string => {
    if (!raw || typeof charToGlyph !== 'function') return raw;
    let out = '';
    for (const ch of raw) {
      if (ch === '\r') continue;
      if (ch === '\t' || ch === ' ') {
        out += ' ';
        continue;
      }
      if (ch === '\n') {
        out += '\n';
        continue;
      }
      const cp = ch.codePointAt(0);
      if (cp === undefined || cp > 0xffff) continue;
      if (charToGlyph.call(metadata, cp) > 0) {
        out += ch;
      }
    }
    return out;
  };
}

function buildTableBaseOptions(
  fontFamily: string,
  startY: number,
): Partial<UserOptions> {
  return {
    startY,
    margin: { left: MARGIN_X, right: MARGIN_X, top: TOP_Y, bottom: BOTTOM_MARGIN },
    theme: 'grid',
    styles: {
      font: fontFamily,
      fontStyle: 'normal',
      fontSize: 8.5,
      textColor: CHARCOAL,
      lineColor: HAIRLINE,
      lineWidth: 0.15,
      cellPadding: { top: 2.2, right: 2.5, bottom: 2.2, left: 2.5 },
      overflow: 'linebreak',
    },
    headStyles: {
      font: fontFamily,
      fontStyle: 'bold',
      fontSize: 8.5,
      fillColor: CHARCOAL,
      textColor: WHITE,
      lineColor: CHARCOAL,
      lineWidth: 0.15,
    },
    alternateRowStyles: {
      fillColor: ROW_ALT,
    },
  };
}

/**
 * Generate a monochrome, UTF-8 Unicode-capable PDF monthly financial report
 * completely client-side (0 network fetches, 0 Worker CPU).
 */
export async function buildMonthlyPdfBytes(
  ctx: MonthlyExportContext,
): Promise<Uint8Array> {
  const data = normalizeExportContext(ctx);
  const { locale, summary, displayCurrency, rateToUzs, categoryMap, memberMap } =
    data;
  const labels = getExportLabels(locale);

  const fontMod = await import('./unicode-font-base64');
  const fontFamily = fontMod.UNICODE_FONT_FAMILY;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  }) as JsPdfWithAutoTable;

  doc.addFileToVFS(
    fontMod.UNICODE_FONT_REGULAR_FILE,
    fontMod.UNICODE_FONT_REGULAR_BASE64,
  );
  doc.addFont(fontMod.UNICODE_FONT_REGULAR_FILE, fontFamily, 'normal');

  doc.addFileToVFS(
    fontMod.UNICODE_FONT_BOLD_FILE,
    fontMod.UNICODE_FONT_BOLD_BASE64,
  );
  doc.addFont(fontMod.UNICODE_FONT_BOLD_FILE, fontFamily, 'bold');

  doc.setFont(fontFamily, 'normal');
  const clean = createTextSanitizer(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  let cursorY = TOP_Y;

  const ensureSpace = (minNeededMm: number) => {
    if (cursorY + minNeededMm > pageHeight - BOTTOM_MARGIN) {
      doc.addPage();
      cursorY = TOP_Y;
    }
  };

  const drawSectionHeading = (heading: string) => {
    ensureSpace(24);
    doc.setFont(fontFamily, 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...CHARCOAL);
    doc.text(clean(heading), MARGIN_X, cursorY);
    cursorY += 3.5;
  };

  // Document Header
  doc.setFont(fontFamily, 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...MUTED);
  doc.text(clean(data.familyName), MARGIN_X, cursorY);
  cursorY += 6.5;

  doc.setFont(fontFamily, 'bold');
  doc.setFontSize(17);
  doc.setTextColor(...CHARCOAL);
  doc.text(clean(labels.reportTitle), MARGIN_X, cursorY);
  cursorY += 5.5;

  doc.setFont(fontFamily, 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  const metaLine = [
    `${labels.monthLabel}: ${formatMonthHeading(data.monthKey, locale)}`,
    `${labels.displayCurrencyLabel}: ${displayCurrency}`,
    `${labels.generatedDateLabel}: ${formatReportDate(data.todayIso, locale)}`,
  ].join('  ·  ');
  doc.text(clean(metaLine), MARGIN_X, cursorY);
  cursorY += 3.5;

  doc.setDrawColor(...HAIRLINE);
  doc.setLineWidth(0.3);
  doc.line(MARGIN_X, cursorY, pageWidth - MARGIN_X, cursorY);
  cursorY += 7;

  // 1. KPI Summary Table
  drawSectionHeading(labels.kpiSection);
  const kpiRows: string[][] = [
    [
      clean(translate(locale, 'dashboard.monthlyIncome')),
      clean(
        formatDisplayMoney(
          summary.totalIncomeUzsMinor,
          displayCurrency,
          rateToUzs,
          locale,
        ),
      ),
    ],
    [
      clean(translate(locale, 'dashboard.monthlyExpense')),
      clean(
        formatDisplayMoney(
          summary.totalExpenseUzsMinor,
          displayCurrency,
          rateToUzs,
          locale,
        ),
      ),
    ],
    [
      clean(labels.savingsPortion),
      clean(
        formatDisplayMoney(
          summary.savingsDepositUzsMinor,
          displayCurrency,
          rateToUzs,
          locale,
        ),
      ),
    ],
    [
      clean(translate(locale, 'dashboard.netBalance')),
      clean(
        formatDisplayMoney(
          summary.netBalanceUzsMinor,
          displayCurrency,
          rateToUzs,
          locale,
        ),
      ),
    ],
    [
      clean(translate(locale, 'analytics.dailyAverage')),
      clean(
        formatDisplayMoney(
          summary.dailyAverageExpenseUzsMinor,
          displayCurrency,
          rateToUzs,
          locale,
        ),
      ),
    ],
  ];

  autoTable(doc, {
    ...buildTableBaseOptions(fontFamily, cursorY),
    head: [[clean(labels.metricCol), clean(labels.valueCol)]],
    body: kpiRows,
    columnStyles: {
      0: { cellWidth: 112 },
      1: { halign: 'right', fontStyle: 'bold' },
    },
  });
  cursorY = (doc.lastAutoTable?.finalY ?? cursorY) + 8;

  // 2. Category Breakdown Table
  drawSectionHeading(labels.categorySection);
  const catRows: string[][] =
    summary.categoryBreakdown.length === 0
      ? [[clean(labels.noData), '—', '—', '0', '—']]
      : summary.categoryBreakdown.map((item) => {
          const catTitle = formatCategoryName(item.categoryId, categoryMap, locale);
          const amountText = formatDisplayMoney(
            item.totalUzsMinor,
            displayCurrency,
            rateToUzs,
            locale,
          );
          const shareText = `${item.sharePct.toFixed(1)}%`;
          const budgetText = item.budgetProgress
            ? `${formatMoney(
                item.budgetProgress.limitMinor,
                item.budgetProgress.budget.currency,
                locale,
              )} (${formatPacingStatus(item.budgetProgress.pacingStatus, locale)})`
            : '—';
          return [
            clean(catTitle),
            clean(amountText),
            clean(shareText),
            String(item.txCount),
            clean(budgetText),
          ];
        });

  autoTable(doc, {
    ...buildTableBaseOptions(fontFamily, cursorY),
    head: [
      [
        clean(translate(locale, 'tx.category')),
        clean(translate(locale, 'tx.amount')),
        clean(translate(locale, 'analytics.shareColumn')),
        clean(translate(locale, 'analytics.countColumn')),
        clean(labels.budgetLimitCol),
      ],
    ],
    body: catRows,
    columnStyles: {
      0: { cellWidth: 52 },
      1: { halign: 'right' },
      2: { halign: 'right', cellWidth: 18 },
      3: { halign: 'right', cellWidth: 16 },
      4: { halign: 'right' },
    },
  });
  cursorY = (doc.lastAutoTable?.finalY ?? cursorY) + 8;

  // 3. Member Breakdown Table (strictly omitted for restricted viewScope='own')
  if (!data.isRestrictedOwn) {
    drawSectionHeading(labels.memberSection);
    const memberRows: string[][] =
      summary.memberBreakdown.length === 0
        ? [[clean(labels.noData), '—', '—', '0', '—']]
        : summary.memberBreakdown.map((item) => [
            clean(formatMemberName(item.memberId, memberMap)),
            clean(
              formatDisplayMoney(
                item.incomeUzsMinor,
                displayCurrency,
                rateToUzs,
                locale,
              ),
            ),
            clean(
              formatDisplayMoney(
                item.expenseUzsMinor,
                displayCurrency,
                rateToUzs,
                locale,
              ),
            ),
            String(item.txCount),
            `${item.sharePct.toFixed(1)}%`,
          ]);

    autoTable(doc, {
      ...buildTableBaseOptions(fontFamily, cursorY),
      head: [
        [
          clean(translate(locale, 'feed.filterByMember')),
          clean(translate(locale, 'tx.income')),
          clean(translate(locale, 'tx.expense')),
          clean(translate(locale, 'analytics.countColumn')),
          clean(translate(locale, 'analytics.shareColumn')),
        ],
      ],
      body: memberRows,
      columnStyles: {
        0: { cellWidth: 50 },
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right', cellWidth: 18 },
        4: { halign: 'right', cellWidth: 20 },
      },
    });
    cursorY = (doc.lastAutoTable?.finalY ?? cursorY) + 8;
  }

  // 4. Itemized Monthly Transactions Ledger
  drawSectionHeading(labels.transactionsSection);
  const formatTxAmountCell = (tx: (typeof data.transactions)[number]): string => {
    const sign = tx.type === 'income' ? '+' : '-';
    const nativeAmt = `${sign}${formatMoney(tx.amountMinor, tx.currency, locale)}`;
    if (tx.currency === displayCurrency) {
      return clean(nativeAmt);
    }
    const converted = formatMoney(
      toDisplayMinor(tx.uzsEquivalentMinor, displayCurrency, rateToUzs),
      displayCurrency,
      locale,
    );
    return clean(`${nativeAmt} (${converted})`);
  };

  if (data.isRestrictedOwn) {
    const txRows: string[][] =
      data.transactions.length === 0
        ? [[clean(labels.noData), '—', '—', '—', '—']]
        : data.transactions.map((tx) => [
            tx.occurredOn,
            clean(formatCategoryName(tx.categoryId, categoryMap, locale)),
            clean(tx.note ?? '—'),
            clean(formatPaymentTag(tx.paymentMethod, locale)),
            formatTxAmountCell(tx),
          ]);

    autoTable(doc, {
      ...buildTableBaseOptions(fontFamily, cursorY),
      head: [
        [
          clean(translate(locale, 'tx.date')),
          clean(translate(locale, 'tx.category')),
          clean(translate(locale, 'tx.note')),
          clean(translate(locale, 'tx.paymentMethod')),
          clean(translate(locale, 'tx.amount')),
        ],
      ],
      body: txRows,
      columnStyles: {
        0: { cellWidth: 23 },
        1: { cellWidth: 40 },
        2: { cellWidth: 55 },
        3: { cellWidth: 20 },
        4: { halign: 'right' },
      },
    });
  } else {
    const txRows: string[][] =
      data.transactions.length === 0
        ? [[clean(labels.noData), '—', '—', '—', '—', '—']]
        : data.transactions.map((tx) => [
            tx.occurredOn,
            clean(formatCategoryName(tx.categoryId, categoryMap, locale)),
            clean(formatMemberName(tx.memberId, memberMap)),
            clean(tx.note ?? '—'),
            clean(formatPaymentTag(tx.paymentMethod, locale)),
            formatTxAmountCell(tx),
          ]);

    autoTable(doc, {
      ...buildTableBaseOptions(fontFamily, cursorY),
      head: [
        [
          clean(translate(locale, 'tx.date')),
          clean(translate(locale, 'tx.category')),
          clean(translate(locale, 'feed.filterByMember')),
          clean(translate(locale, 'tx.note')),
          clean(translate(locale, 'tx.paymentMethod')),
          clean(translate(locale, 'tx.amount')),
        ],
      ],
      body: txRows,
      columnStyles: {
        0: { cellWidth: 22 },
        1: { cellWidth: 34 },
        2: { cellWidth: 26 },
        3: { cellWidth: 42 },
        4: { cellWidth: 18 },
        5: { halign: 'right' },
      },
    });
  }

  // Subtle footer with page numbers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont(fontFamily, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(
      `${p} / ${totalPages}`,
      pageWidth - MARGIN_X,
      pageHeight - 8,
      { align: 'right' },
    );
  }

  return new Uint8Array(doc.output('arraybuffer'));
}

/** Generate and trigger a browser download for `oilaviy-gazna-YYYY-MM.pdf`. */
export async function downloadMonthlyPdf(
  ctx: MonthlyExportContext,
): Promise<void> {
  const bytes = await buildMonthlyPdfBytes(ctx);
  const safeMonth = ctx.monthKey.replace(/[^0-9-]/g, '') || 'report';
  triggerBlobDownload(bytes, 'application/pdf', `oilaviy-gazna-${safeMonth}.pdf`);
}
