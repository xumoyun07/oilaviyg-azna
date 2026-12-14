// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import {
  buildMonthlyExcelBuffer,
  downloadMonthlyExcel,
} from '../../src/client/export/excel-export';
import {
  buildMonthlyPdfBytes,
  downloadMonthlyPdf,
} from '../../src/client/export/pdf-export';
import type { MonthlyExportContext } from '../../src/client/pages/AnalyticsPage';
import { computeMonthlySummary } from '../../src/shared/analytics';
import { buildSeedCategories } from '../../src/shared/default-categories';
import type {
  CurrencyCode,
  Debt,
  Locale,
  Member,
  SavingsGoal,
  SessionUser,
  Transaction,
} from '../../src/shared/types';

const NOW_ISO = '2026-12-15T10:00:00.000Z';
const MONTH_KEY = '2026-12';
const TODAY_ISO = '2026-12-15';

const RATES_MAP: Record<CurrencyCode, number> = {
  UZS: 1,
  USD: 12850,
  RUB: 135,
  EUR: 13900,
};

const OWNER_USER: SessionUser = {
  memberId: 'mem-owner-1',
  familyId: 'fam-1',
  familyCode: 'KRM42X',
  familyName: 'Karimovlar',
  role: 'owner',
  viewScope: 'family',
  displayName: 'Anvar',
  locale: 'uz',
};

const OWN_SCOPE_USER: SessionUser = {
  memberId: 'mem-member-3',
  familyId: 'fam-1',
  familyCode: 'KRM42X',
  familyName: "Oilaviy G'azna",
  role: 'member',
  viewScope: 'own',
  displayName: 'Jasur',
  locale: 'uz',
};

const MEMBERS: Member[] = [
  {
    id: 'mem-owner-1',
    familyId: 'fam-1',
    displayName: 'Anvar',
    login: 'anvar',
    role: 'owner',
    viewScope: 'family',
    locale: 'uz',
    hasPin: false,
    isActive: true,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
  },
  {
    id: 'mem-member-2',
    familyId: 'fam-1',
    displayName: 'Madina',
    login: null,
    role: 'member',
    viewScope: 'family',
    locale: 'uz',
    hasPin: true,
    isActive: true,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
  },
  {
    id: 'mem-member-3',
    familyId: 'fam-1',
    displayName: 'Jasur',
    login: null,
    role: 'member',
    viewScope: 'own',
    locale: 'uz',
    hasPin: true,
    isActive: true,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
  },
];

function makeExportContext(opts: {
  user?: SessionUser;
  locale?: Locale;
  displayCurrency?: CurrencyCode;
  transactions: Transaction[];
  debts?: Debt[];
  savingsGoals?: SavingsGoal[];
  members?: Member[];
}): MonthlyExportContext {
  const user = opts.user ?? OWNER_USER;
  const locale = opts.locale ?? 'uz';
  const displayCurrency = opts.displayCurrency ?? 'UZS';
  const categories = buildSeedCategories('fam-1', NOW_ISO, locale);
  const summary = computeMonthlySummary({
    monthKey: MONTH_KEY,
    transactions: opts.transactions,
    prevMonthTransactions: [],
    budgets: [],
    ratesMap: RATES_MAP,
    todayIso: TODAY_ISO,
    memberFilterId:
      user.role === 'member' && user.viewScope === 'own' ? user.memberId : null,
  });

  return {
    monthKey: MONTH_KEY,
    displayCurrency,
    ratesMap: RATES_MAP,
    summary,
    transactions: opts.transactions,
    categories,
    members: opts.members ?? MEMBERS,
    debts: opts.debts ?? [],
    savingsGoals: opts.savingsGoals ?? [],
    user,
    locale,
  };
}

function withPdfTextCapture(
  fn: (renderedTextCalls: string[]) => Promise<void>,
): Promise<void> {
  const renderedTextCalls: string[] = [];
  const events = (
    jsPDF as unknown as {
      API: { events: Array<[string, (this: jsPDF) => void]> };
    }
  ).API.events;

  const listener: [string, (this: jsPDF) => void] = [
    'initialized',
    function (this: jsPDF) {
      const origText = this.text;
      this.text = function (
        this: jsPDF,
        text: string | string[],
        x: number,
        y: number,
        options?: unknown,
        transform?: unknown,
      ) {
        if (Array.isArray(text)) {
          renderedTextCalls.push(...text.map(String));
        } else if (text !== undefined && text !== null) {
          renderedTextCalls.push(String(text));
        }
        return origText.call(
          this,
          text,
          x,
          y,
          options as never,
          transform as never,
        );
      } as jsPDF['text'];
    },
  ];

  events.push(listener);
  return fn(renderedTextCalls).finally(() => {
    const idx = events.indexOf(listener);
    if (idx !== -1) events.splice(idx, 1);
  });
}

describe('Monthly Report Exports (Excel .xlsx & Unicode PDF)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('buildMonthlyExcelBuffer generates a valid 4-sheet .xlsx workbook (parsed back via XLSX.read) containing accurate Summary, Transactions, Debts, and Goals rows', () => {
    const categories = buildSeedCategories('fam-1', NOW_ISO, 'uz');
    const salaryCat = categories.find((c) => c.i18nKey === 'cat_salary')!;
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const utilitiesCat = categories.find((c) => c.i18nKey === 'cat_utilities')!;

    const transactions: Transaction[] = [
      {
        id: 'tx-1',
        familyId: 'fam-1',
        memberId: 'mem-owner-1',
        type: 'income',
        amountMinor: 1285000000, // 12 850 000 so'm
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 1285000000,
        categoryId: salaryCat.id,
        occurredOn: `${MONTH_KEY}-01`,
        note: 'Oylik maosh',
        paymentMethod: 'card',
        sourceType: 'manual',
        sourceId: null,
        createdAt: `${MONTH_KEY}-01T08:00:00.000Z`,
        updatedAt: `${MONTH_KEY}-01T08:00:00.000Z`,
        deletedAt: null,
      },
      {
        id: 'tx-2',
        familyId: 'fam-1',
        memberId: 'mem-member-2',
        type: 'expense',
        amountMinor: 10000, // $100.00 -> 1 285 000 so'm
        currency: 'USD',
        rateToUzs: 12850,
        uzsEquivalentMinor: 128500000,
        categoryId: groceriesCat.id,
        occurredOn: `${MONTH_KEY}-10`,
        note: "O'ziq-ovqat xaridi",
        paymentMethod: 'cash',
        sourceType: 'manual',
        sourceId: null,
        createdAt: `${MONTH_KEY}-10T12:00:00.000Z`,
        updatedAt: `${MONTH_KEY}-10T12:00:00.000Z`,
        deletedAt: null,
      },
      {
        id: 'tx-3',
        familyId: 'fam-1',
        memberId: 'mem-owner-1',
        type: 'expense',
        amountMinor: 35000000, // 350 000 so'm
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 35000000,
        categoryId: utilitiesCat.id,
        occurredOn: `${MONTH_KEY}-05`,
        note: 'Elektr energiyasi',
        paymentMethod: null,
        sourceType: 'recurring',
        sourceId: 'rec-1',
        createdAt: `${MONTH_KEY}-05T09:00:00.000Z`,
        updatedAt: `${MONTH_KEY}-05T09:00:00.000Z`,
        deletedAt: null,
      },
    ];

    const debts: Debt[] = [
      {
        id: 'debt-1',
        familyId: 'fam-1',
        kind: 'i_owe',
        debtType: 'installment',
        counterpartyName: 'Texnomart',
        title: 'Noutbuk nasiya',
        totalAmountMinor: 800000000, // 8 000 000 so'm
        currency: 'UZS',
        paidAmountMinor: 200000000, // 2 000 000 so'm
        installmentMonths: 8,
        monthlyPaymentMinor: 100000000,
        dueDate: '2027-06-01',
        nextPaymentDate: '2027-01-01',
        status: 'active',
        note: null,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
        deletedAt: null,
      },
    ];

    const savingsGoals: SavingsGoal[] = [
      {
        id: 'goal-1',
        familyId: 'fam-1',
        title: "Umra jamg'armasi",
        targetAmountMinor: 5000000000, // 50 000 000 so'm
        currentAmountMinor: 1250000000, // 12 500 000 so'm (25%)
        currency: 'UZS',
        targetDate: '2027-12-01',
        status: 'active',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
        deletedAt: null,
      },
    ];

    const ctx = makeExportContext({
      user: OWNER_USER,
      locale: 'uz',
      displayCurrency: 'UZS',
      transactions,
      debts,
      savingsGoals,
    });
    // Ensure consistent categories reference
    ctx.categories = categories;

    const buffer = buildMonthlyExcelBuffer(ctx);
    expect(buffer).toBeInstanceOf(Uint8Array);
    expect(buffer.byteLength).toBeGreaterThan(1000);

    const wb = XLSX.read(buffer, { type: 'array', cellStyles: true });
    expect(wb.SheetNames).toEqual(['Xulosa', 'Operatsiyalar', 'Qarzlar', 'Maqsadlar']);

    // Sheet 1: Summary
    const summarySheet = wb.Sheets['Xulosa']!;
    expect(summarySheet['!cols']?.length).toBeGreaterThan(0);
    const summaryRows = XLSX.utils.sheet_to_json<unknown[]>(summarySheet, {
      header: 1,
    });
    const summaryFlat = summaryRows.flat().map((v) => String(v ?? ''));
    expect(summaryFlat).toContain('Karimovlar');
    expect(summaryFlat).toContain(MONTH_KEY);
    expect(summaryFlat).toContain('UZS');
    expect(summaryFlat).toContain('Oziq-ovqat va bozor');
    expect(summaryFlat).toContain('Anvar');
    expect(summaryFlat).toContain('Madina');
    // Total Income 12 850 000, Total Expense 1 635 000, Net 11 215 000
    expect(summaryRows.flat()).toContain(12850000);
    expect(summaryRows.flat()).toContain(1635000);
    expect(summaryRows.flat()).toContain(11215000);

    // Sheet 2: Transactions sorted by occurredOn desc (2026-12-10 -> 2026-12-05 -> 2026-12-01)
    const txSheet = wb.Sheets['Operatsiyalar']!;
    expect(txSheet['!cols']?.length).toBeGreaterThan(0);
    const txRows = XLSX.utils.sheet_to_json<unknown[]>(txSheet, { header: 1 });
    expect(txRows.length).toBe(4); // header + 3 rows
    expect(txRows[1]![0]).toBe(`${MONTH_KEY}-10`);
    expect(txRows[1]).toContain(100); // $100.00 original amount
    expect(txRows[1]).toContain('USD');
    expect(txRows[1]).toContain(12850);
    expect(txRows[1]).toContain(1285000);
    expect(txRows[1]).toContain("O'ziq-ovqat xaridi");
    expect(txRows[2]![0]).toBe(`${MONTH_KEY}-05`);
    expect(txRows[3]![0]).toBe(`${MONTH_KEY}-01`);

    // Sheet 3: Debts
    const debtSheet = wb.Sheets['Qarzlar']!;
    const debtRows = XLSX.utils.sheet_to_json<unknown[]>(debtSheet, { header: 1 });
    expect(debtRows.length).toBe(2);
    expect(debtRows[1]).toContain('Texnomart');
    expect(debtRows[1]).toContain('Noutbuk nasiya');
    expect(debtRows[1]).toContain(8000000);
    expect(debtRows[1]).toContain(2000000);
    expect(debtRows[1]).toContain(6000000);

    // Sheet 4: Goals
    const goalSheet = wb.Sheets['Maqsadlar']!;
    const goalRows = XLSX.utils.sheet_to_json<unknown[]>(goalSheet, { header: 1 });
    expect(goalRows.length).toBe(2);
    expect(goalRows[1]).toContain("Umra jamg'armasi");
    expect(goalRows[1]).toContain(50000000);
    expect(goalRows[1]).toContain(12500000);
    expect(goalRows[1]).toContain(37500000);
    expect(goalRows[1]).toContain(25);

    expect(typeof downloadMonthlyExcel).toBe('function');
  });

  it('buildMonthlyPdfBytes embeds a real UTF-8 Unicode TTF font and renders Uzbek ("O\'ziq-ovqat", "Oilaviy G\'azna") and Russian Cyrillic ("Коммунальные услуги") into a valid %PDF- byte array with embedded FontFile2 stream and zero encoding errors', async () => {
    const categories = buildSeedCategories('fam-1', NOW_ISO, 'ru');
    const utilitiesCat = categories.find((c) => c.i18nKey === 'cat_utilities')!;
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;

    const transactions: Transaction[] = [
      {
        id: 'tx-pdf-1',
        familyId: 'fam-1',
        memberId: 'mem-owner-1',
        type: 'expense',
        amountMinor: 27000000, // 270 000 so'm => 2 000.00 RUB
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 27000000,
        categoryId: utilitiesCat.id,
        occurredOn: `${MONTH_KEY}-12`,
        note: 'Коммунальные услуги',
        paymentMethod: 'card',
        sourceType: 'manual',
        sourceId: null,
        createdAt: `${MONTH_KEY}-12T10:00:00.000Z`,
        updatedAt: `${MONTH_KEY}-12T10:00:00.000Z`,
        deletedAt: null,
      },
      {
        id: 'tx-pdf-2',
        familyId: 'fam-1',
        memberId: 'mem-member-2',
        type: 'expense',
        amountMinor: 13500000, // 135 000 so'm => 1 000.00 RUB
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 13500000,
        categoryId: groceriesCat.id,
        occurredOn: `${MONTH_KEY}-11`,
        note: "O'ziq-ovqat",
        paymentMethod: 'cash',
        sourceType: 'manual',
        sourceId: null,
        createdAt: `${MONTH_KEY}-11T10:00:00.000Z`,
        updatedAt: `${MONTH_KEY}-11T10:00:00.000Z`,
        deletedAt: null,
      },
    ];

    const ctx = makeExportContext({
      user: { ...OWNER_USER, familyName: "Oilaviy G'azna" },
      locale: 'ru',
      displayCurrency: 'RUB',
      transactions,
    });
    ctx.categories = categories;

    await withPdfTextCapture(async (renderedTextCalls) => {
      const pdfBytes = await buildMonthlyPdfBytes(ctx);
      expect(pdfBytes).toBeInstanceOf(Uint8Array);
      expect(pdfBytes.byteLength).toBeGreaterThan(5000);

      const rawPdf = new TextDecoder('latin1').decode(pdfBytes);
      expect(rawPdf.startsWith('%PDF-')).toBe(true);
      expect(rawPdf.trimEnd().endsWith('%%EOF')).toBe(true);
      expect(rawPdf).toContain('/FontFile2');
      expect(rawPdf).toContain('/Identity-H');
      expect(rawPdf).toContain('/ToUnicode');

      // Verify ToUnicode CMap actually mapped Cyrillic and currency glyphs (no .notdef truncation!)
      expect(rawPdf.toLowerCase()).toContain('<041a>'); // Cyrillic 'К'
      expect(rawPdf.toLowerCase()).toContain('<0443>'); // Cyrillic 'у'
      expect(rawPdf.toLowerCase()).toContain('<20bd>'); // Ruble sign '₽'

      const joinedRendered = renderedTextCalls.join('\n');
      expect(joinedRendered).toContain("Oilaviy G'azna");
      expect(joinedRendered).toContain("O'ziq-ovqat");
      expect(joinedRendered).toContain('Коммунальные услуги');
      expect(joinedRendered).toContain('Продукты и базар');
    });

    expect(typeof downloadMonthlyPdf).toBe('function');
  });

  it("both Excel and PDF exports strictly enforce viewScope='own' for non-admin members (Excel has only 2 sheets omitting Debts/Goals and other members' rows; PDF omits other members)", async () => {
    const categories = buildSeedCategories('fam-1', NOW_ISO, 'uz');
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;

    // Intentionally pass UNFILTERED mixed-member transactions, debts, and goals
    // to verify excel-export and pdf-export enforce viewScope='own' themselves
    const mixedTransactions: Transaction[] = [
      {
        id: 'tx-owner-secret',
        familyId: 'fam-1',
        memberId: 'mem-owner-1',
        type: 'expense',
        amountMinor: 100000000,
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 100000000,
        categoryId: groceriesCat.id,
        occurredOn: `${MONTH_KEY}-08`,
        note: 'Anvar maxfiy xaridi',
        paymentMethod: 'card',
        sourceType: 'manual',
        sourceId: null,
        createdAt: `${MONTH_KEY}-08T10:00:00.000Z`,
        updatedAt: `${MONTH_KEY}-08T10:00:00.000Z`,
        deletedAt: null,
      },
      {
        id: 'tx-jasur-own',
        familyId: 'fam-1',
        memberId: 'mem-member-3',
        type: 'expense',
        amountMinor: 25000000,
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 25000000,
        categoryId: groceriesCat.id,
        occurredOn: `${MONTH_KEY}-09`,
        note: 'Jasur shaxsiy xaridi',
        paymentMethod: 'cash',
        sourceType: 'manual',
        sourceId: null,
        createdAt: `${MONTH_KEY}-09T10:00:00.000Z`,
        updatedAt: `${MONTH_KEY}-09T10:00:00.000Z`,
        deletedAt: null,
      },
    ];

    const secretDebts: Debt[] = [
      {
        id: 'debt-secret',
        familyId: 'fam-1',
        kind: 'i_owe',
        debtType: 'personal',
        counterpartyName: 'Sirli Kreditor',
        title: 'Sirli qarz',
        totalAmountMinor: 50000000,
        currency: 'UZS',
        paidAmountMinor: 0,
        installmentMonths: null,
        monthlyPaymentMinor: null,
        dueDate: null,
        nextPaymentDate: null,
        status: 'active',
        note: null,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
        deletedAt: null,
      },
    ];

    const secretGoals: SavingsGoal[] = [
      {
        id: 'goal-secret',
        familyId: 'fam-1',
        title: 'Sirli maqsad',
        targetAmountMinor: 100000000,
        currentAmountMinor: 20000000,
        currency: 'UZS',
        targetDate: null,
        status: 'active',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
        deletedAt: null,
      },
    ];

    const ctx = makeExportContext({
      user: OWN_SCOPE_USER,
      locale: 'uz',
      displayCurrency: 'UZS',
      transactions: mixedTransactions,
      debts: secretDebts,
      savingsGoals: secretGoals,
      members: MEMBERS,
    });
    ctx.categories = categories;

    // 1) Verify Excel enforces 2-sheet own scope
    const xlsxBytes = buildMonthlyExcelBuffer(ctx);
    const wb = XLSX.read(xlsxBytes, { type: 'array' });
    expect(wb.SheetNames).toEqual(['Xulosa', 'Operatsiyalar']);

    const allExcelText = wb.SheetNames.map((name) =>
      XLSX.utils
        .sheet_to_json<unknown[]>(wb.Sheets[name]!, { header: 1 })
        .flat()
        .map((v) => String(v ?? ''))
        .join(' '),
    ).join('\n');

    expect(allExcelText).toContain('Jasur shaxsiy xaridi');
    expect(allExcelText).not.toContain('Anvar maxfiy xaridi');
    expect(allExcelText).not.toContain('Anvar');
    expect(allExcelText).not.toContain('Madina');
    expect(allExcelText).not.toContain('Sirli qarz');
    expect(allExcelText).not.toContain('Sirli maqsad');

    // 2) Verify PDF enforces own scope
    await withPdfTextCapture(async (renderedTextCalls) => {
      const pdfBytes = await buildMonthlyPdfBytes(ctx);
      const rawPdf = new TextDecoder('latin1').decode(pdfBytes);
      expect(rawPdf.startsWith('%PDF-')).toBe(true);
      expect(rawPdf).toContain('/FontFile2');

      const pdfText = renderedTextCalls.join('\n');
      expect(pdfText).toContain('Jasur shaxsiy xaridi');
      expect(pdfText).not.toContain('Anvar maxfiy xaridi');
      expect(pdfText).not.toContain('Anvar');
      expect(pdfText).not.toContain('Madina');
      expect(pdfText).not.toContain('Sirli qarz');
      expect(pdfText).not.toContain('Sirli maqsad');
      // Also check own KPI figure (250 000 so'm, not 1 250 000 so'm)
      expect(pdfText).toContain("250 000 so'm");
      expect(pdfText).not.toContain("1 250 000 so'm");
    });
  });

  it('downloadMonthlyExcel and downloadMonthlyPdf trigger offline Blob downloads with expected filenames', async () => {
    const categories = buildSeedCategories('fam-1', NOW_ISO, 'en');
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const ctx = makeExportContext({
      user: OWNER_USER,
      locale: 'en',
      displayCurrency: 'USD',
      transactions: [
        {
          id: 'tx-dl-1',
          familyId: 'fam-1',
          memberId: 'mem-owner-1',
          type: 'expense',
          amountMinor: 5000,
          currency: 'USD',
          rateToUzs: 12850,
          uzsEquivalentMinor: 64250000,
          categoryId: groceriesCat.id,
          occurredOn: `${MONTH_KEY}-14`,
          note: 'Offline export check',
          paymentMethod: 'card',
          sourceType: 'manual',
          sourceId: null,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deletedAt: null,
        },
      ],
    });
    ctx.categories = categories;

    // jsdom may not define URL.createObjectURL / revokeObjectURL by default
    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    const createObjectUrlSpy = vi.fn(() => 'blob:mock-export-url');
    const revokeObjectUrlSpy = vi.fn();
    URL.createObjectURL = createObjectUrlSpy;
    URL.revokeObjectURL = revokeObjectUrlSpy;

    const clickedDownloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedDownloads.push(this.download);
    });

    try {
      downloadMonthlyExcel(ctx);
      await downloadMonthlyPdf(ctx);

      expect(createObjectUrlSpy).toHaveBeenCalledTimes(2);
      expect(clickedDownloads).toEqual([
        `oilaviy-gazna-${MONTH_KEY}.xlsx`,
        `oilaviy-gazna-${MONTH_KEY}.pdf`,
      ]);
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
      URL.revokeObjectURL = originalRevokeObjectUrl;
    }
  });
});
