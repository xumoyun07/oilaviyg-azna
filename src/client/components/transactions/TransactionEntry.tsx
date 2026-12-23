import React from 'react';
import { Banknote, CalendarDays, CreditCard, HandCoins, Repeat, Target } from 'lucide-react';
import { formatMoney } from '../../../shared/money';
import type { CurrencyCode, Transaction } from '../../../shared/types';
import { useI18n } from '../../i18n/use-i18n';
import { CategoryIcon, Fact, PersonFact } from '../ui';

const SOURCE = {
  recurring: { icon: Repeat, label: 'tx.sourceRecurring' },
  debt: { icon: HandCoins, label: 'tx.sourceDebt' },
  goal: { icon: Target, label: 'tx.sourceGoal' },
} as const;

export interface TransactionEntryProps {
  tx: Transaction;
  /** What the money went for: the category, or the note inside a category list. */
  title: string;
  iconName?: string | null;
  note?: string | null;
  memberName?: string | null;
  showDate?: boolean;
  /** The sum in the display currency when the entry has another one. */
  converted?: { minor: number; currency: CurrencyCode } | null;
  actions?: React.ReactNode;
}

/**
 * One entry, the same on every screen. Each kind of fact has its own look: the category is a heading,
 * the note is plain text, the person is a letter in a circle, payment and origin have icons.
 */
export function TransactionEntry({
  tx,
  title,
  iconName,
  note,
  memberName,
  showDate = false,
  converted,
  actions,
}: TransactionEntryProps): React.ReactElement {
  const { locale, t, formatDate } = useI18n();
  const isIncome = tx.type === 'income';
  const source = tx.sourceType === 'manual' ? null : SOURCE[tx.sourceType];
  const person = memberName?.trim();

  return (
    <>
      <div className={`og-token ${isIncome ? 'og-token--in' : 'og-token--out'}`}>
        <CategoryIcon name={iconName} size={18} />
      </div>

      <div className="og-entry">
        <div className="og-entry__head">
          <span className="og-entry__name">{title}</span>
          <span className="og-entry__sum">
            <span className={`og-sum${isIncome ? ' og-entry__sum--in' : ''}`}>
              {isIncome ? '+' : '-'}
              {formatMoney(tx.amountMinor, tx.currency, locale)}
            </span>
            {converted ? (
              <span className="og-entry__converted">
                ≈ {formatMoney(converted.minor, converted.currency, locale)}
              </span>
            ) : null}
          </span>
        </div>

        <div className="og-entry__body">
          <div className="og-entry__text">
            {note ? (
              <p className="og-entry__note" title={note}>
                {note}
              </p>
            ) : null}
            <div className="og-facts">
              {showDate ? <Fact icon={CalendarDays}>{formatDate(tx.occurredOn)}</Fact> : null}
              {person ? <PersonFact name={person} /> : null}
              {tx.paymentMethod ? (
                <Fact icon={tx.paymentMethod === 'cash' ? Banknote : CreditCard}>
                  {t(tx.paymentMethod === 'cash' ? 'tx.cash' : 'tx.card')}
                </Fact>
              ) : null}
              {source ? <Fact icon={source.icon}>{t(source.label)}</Fact> : null}
            </div>
          </div>
          {actions}
        </div>
      </div>
    </>
  );
}
