import type { Category, Locale, TransactionType } from './types';

export interface DefaultCategoryDef {
  i18nKey: string;
  type: TransactionType;
  icon: string;
  sortOrder: number;
  names: Record<Locale, string>;
}

export const DEFAULT_CATEGORIES: readonly DefaultCategoryDef[] = [
  // 13 Expense defaults
  {
    i18nKey: 'cat_groceries',
    type: 'expense',
    icon: 'ShoppingBag',
    sortOrder: 1,
    names: {
      uz: 'Oziq-ovqat va bozor',
      ru: 'Продукты и базар',
      en: 'Groceries & Bazaar',
    },
  },
  {
    i18nKey: 'cat_utilities',
    type: 'expense',
    icon: 'Zap',
    sortOrder: 2,
    names: {
      uz: 'Kommunal xizmatlar',
      ru: 'Коммуналка',
      en: 'Utilities',
    },
  },
  {
    i18nKey: 'cat_transport',
    type: 'expense',
    icon: 'Car',
    sortOrder: 3,
    names: {
      uz: 'Transport va benzin',
      ru: 'Транспорт и топливо',
      en: 'Transport & Fuel',
    },
  },
  {
    i18nKey: 'cat_housing',
    type: 'expense',
    icon: 'Home',
    sortOrder: 4,
    names: {
      uz: 'Uy-joy va ijara',
      ru: 'Жильё и аренда',
      en: 'Housing & Rent',
    },
  },
  {
    i18nKey: 'cat_health',
    type: 'expense',
    icon: 'HeartPulse',
    sortOrder: 5,
    names: {
      uz: "Sog'liq va dorixona",
      ru: 'Здоровье и аптека',
      en: 'Health & Pharmacy',
    },
  },
  {
    i18nKey: 'cat_education',
    type: 'expense',
    icon: 'GraduationCap',
    sortOrder: 6,
    names: {
      uz: "Ta'lim va kurslar",
      ru: 'Образование и курсы',
      en: 'Education & Courses',
    },
  },
  {
    i18nKey: 'cat_clothing',
    type: 'expense',
    icon: 'Shirt',
    sortOrder: 7,
    names: {
      uz: 'Kiyim-kechak',
      ru: 'Одежда и обувь',
      en: 'Clothing',
    },
  },
  {
    i18nKey: 'cat_dining',
    type: 'expense',
    icon: 'Utensils',
    sortOrder: 8,
    names: {
      uz: 'Kafe va ovqatlanish',
      ru: 'Кафе и рестораны',
      en: 'Dining & Cafes',
    },
  },
  {
    i18nKey: 'cat_telecom',
    type: 'expense',
    icon: 'Wifi',
    sortOrder: 9,
    names: {
      uz: 'Aloqa va internet',
      ru: 'Связь и интернет',
      en: 'Phone & Internet',
    },
  },
  {
    i18nKey: 'cat_family',
    type: 'expense',
    icon: 'Users',
    sortOrder: 10,
    names: {
      uz: 'Oila va bolalar',
      ru: 'Семья и дети',
      en: 'Family & Kids',
    },
  },
  {
    i18nKey: 'cat_debt_payment',
    type: 'expense',
    icon: 'CreditCard',
    sortOrder: 11,
    names: {
      uz: "Qarz va nasiya to'lovi",
      ru: 'Долги и рассрочки',
      en: 'Debt & Installments',
    },
  },
  {
    i18nKey: 'cat_savings_deposit',
    type: 'expense',
    icon: 'PiggyBank',
    sortOrder: 12,
    names: {
      uz: "Jamg'arma / Maqsadlar",
      ru: 'Накопления / Цели',
      en: 'Savings Goals',
    },
  },
  {
    i18nKey: 'cat_other_expense',
    type: 'expense',
    icon: 'MoreHorizontal',
    sortOrder: 13,
    names: {
      uz: 'Boshqa xarajatlar',
      ru: 'Прочие расходы',
      en: 'Other Expenses',
    },
  },

  // 5 Income defaults
  {
    i18nKey: 'cat_salary',
    type: 'income',
    icon: 'Wallet',
    sortOrder: 1,
    names: {
      uz: 'Oylik maosh',
      ru: 'Зарплата',
      en: 'Salary',
    },
  },
  {
    i18nKey: 'cat_business',
    type: 'income',
    icon: 'Briefcase',
    sortOrder: 2,
    names: {
      uz: "Biznes va qo'shimcha",
      ru: 'Бизнес и подработка',
      en: 'Business & Side Income',
    },
  },
  {
    i18nKey: 'cat_bonus',
    type: 'income',
    icon: 'Gift',
    sortOrder: 3,
    names: {
      uz: 'Bonus va mukofot',
      ru: 'Премии и бонусы',
      en: 'Bonuses & Gifts',
    },
  },
  {
    i18nKey: 'cat_savings_withdraw',
    type: 'income',
    icon: 'ArrowDownCircle',
    sortOrder: 4,
    names: {
      uz: "Jamg'armadan yechish",
      ru: 'Снятие из целей',
      en: 'Savings Withdrawal',
    },
  },
  {
    i18nKey: 'cat_other_income',
    type: 'income',
    icon: 'PlusCircle',
    sortOrder: 5,
    names: {
      uz: 'Boshqa daromad',
      ru: 'Прочий доход',
      en: 'Other Income',
    },
  },
] as const;

export function buildSeedCategories(
  familyId: string,
  nowIso: string,
  locale: Locale = 'uz',
): Category[] {
  return DEFAULT_CATEGORIES.map((def) => ({
    id: crypto.randomUUID(),
    familyId,
    type: def.type,
    name: def.names[locale],
    i18nKey: def.i18nKey,
    icon: def.icon,
    isArchived: false,
    sortOrder: def.sortOrder,
    createdAt: nowIso,
    updatedAt: nowIso,
    serverUpdatedAt: nowIso,
    deletedAt: null,
  }));
}
