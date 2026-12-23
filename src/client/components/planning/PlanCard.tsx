import React from 'react';
import { CalendarDays, Pencil, Trash2 } from 'lucide-react';
import { useI18n } from '../../i18n/use-i18n';
import { Badge, Card, Fact, PersonFact, type BadgeTone } from '../ui';
import { PlanningProgressBar } from './planning-helpers';

export interface PlanCardLine {
  label: string;
  value: string;
}

export interface PlanCardProps {
  testId: string;
  title: string;
  icon: React.ReactNode;
  tone?: 'in' | 'out';
  raised?: boolean;
  faded?: boolean;
  /** Who, how often, which category: small facts right under the title. */
  facts?: React.ReactNode;
  badges?: React.ReactNode;
  /** The one number the card is opened for. */
  amount: PlanCardLine & { tone?: 'danger' | 'positive' };
  progress?: { percent: number; color?: string; marker?: React.ReactNode };
  /** What is under the two ends of the bar. */
  ends?: readonly [PlanCardLine, PlanCardLine];
  lines?: readonly (PlanCardLine | null)[];
  note?: string | null;
  onEdit?: () => void;
  onDelete?: () => void;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}

/** Budget, bill, debt and goal: the same places for the same things. */
export function PlanCard({
  testId,
  title,
  icon,
  tone = 'out',
  raised = false,
  faded = false,
  facts,
  badges,
  amount,
  progress,
  ends,
  lines = [],
  note,
  onEdit,
  onDelete,
  actions,
  children,
}: PlanCardProps): React.ReactElement {
  const { t } = useI18n();
  const shownLines = lines.filter((line) => line !== null);

  return (
    <Card
      variant={raised ? 'elevated' : 'bordered'}
      padding="md"
      className="og-plan"
      data-testid={testId}
      data-faded={faded ? 'true' : undefined}
    >
      <div className="og-plan__head">
        <div className={`og-token og-token--${tone}`}>{icon}</div>
        <div className="og-plan__titles">
          <h3 className="og-plan__title">{title}</h3>
          {facts ? <div className="og-facts">{facts}</div> : null}
        </div>
        {onEdit || onDelete ? (
          <div className="og-plan__tools">
            {onEdit ? (
              <button
                type="button"
                className="og-icon-btn"
                onClick={onEdit}
                aria-label={`${t('app.edit')}: ${title}`}
                title={t('app.edit')}
              >
                <Pencil size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
            {onDelete ? (
              <button
                type="button"
                className="og-icon-btn"
                onClick={onDelete}
                aria-label={`${t('app.delete')}: ${title}`}
                title={t('app.delete')}
              >
                <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="og-plan__amount">
        <span className="og-plan__label">{amount.label}</span>
        <span className="og-plan__value" data-tone={amount.tone}>
          {amount.value}
        </span>
        {badges ? <span className="og-plan__badges">{badges}</span> : null}
      </div>

      {progress ? (
        <div className="og-plan__progress">
          <div className="og-plan__track">
            <PlanningProgressBar
              percent={progress.percent}
              label={title}
              color={progress.color}
            />
            {progress.marker}
          </div>
          <span className="og-plan__percent">{`${Math.round(progress.percent)}%`}</span>
        </div>
      ) : null}

      {ends ? (
        <dl className="og-plan__ends">
          {ends.map((end) => (
            <div key={end.label}>
              <dt>{end.label}</dt>
              <dd>{end.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {shownLines.length > 0 ? (
        <dl className="og-plan__lines">
          {shownLines.map((line) => (
            <div key={line.label}>
              <dt>{line.label}</dt>
              <dd>{line.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {note ? <p className="og-entry__note">{note}</p> : null}
      {actions ? <div className="og-plan__actions">{actions}</div> : null}
      {children}
    </Card>
  );
}

export interface PlanHistoryRowProps {
  testId: string;
  amount: string;
  /** The same sum in the currency of the debt or goal. */
  applied?: string | null;
  badge?: { tone: BadgeTone; label: string };
  date: string;
  memberName?: string;
  note?: string | null;
  onDelete?: () => void;
}

/** One payment or one contribution inside an opened history. */
export function PlanHistoryRow({
  testId,
  amount,
  applied,
  badge,
  date,
  memberName,
  note,
  onDelete,
}: PlanHistoryRowProps): React.ReactElement {
  const { t, formatDate } = useI18n();
  return (
    <div className="og-plan__past" data-testid={testId}>
      <div className="og-plan__past-main">
        <div className="og-plan__past-sum">
          <span className="og-sum">{amount}</span>
          {applied ? <span className="og-entry__converted">({applied})</span> : null}
          {badge ? (
            <Badge tone={badge.tone} size="sm">
              {badge.label}
            </Badge>
          ) : null}
        </div>
        {note ? <p className="og-entry__note">{note}</p> : null}
        <div className="og-facts">
          <Fact icon={CalendarDays}>{formatDate(date)}</Fact>
          {memberName ? <PersonFact name={memberName} /> : null}
        </div>
      </div>
      {onDelete ? (
        <button
          type="button"
          className="og-icon-btn"
          onClick={onDelete}
          aria-label={t('app.delete')}
          title={t('app.delete')}
        >
          <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
