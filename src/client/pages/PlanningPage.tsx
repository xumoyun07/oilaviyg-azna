import React, { useEffect, useState } from 'react';
import { useSearch } from 'wouter';
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Handshake,
  PiggyBank,
  Target,
} from 'lucide-react';
import { BudgetsTab } from '../components/planning/BudgetsTab';
import { DebtsTab } from '../components/planning/DebtsTab';
import { GoalsTab } from '../components/planning/GoalsTab';
import { RecurringTab } from '../components/planning/RecurringTab';
import {
  RestrictedPlanningEmptyState,
  getCurrentMonthKey,
  isRestrictedOwnMember,
  shiftMonthKey,
} from '../components/planning/planning-helpers';
import { Tabs, type TabItem } from '../components/ui';
import { useSession } from '../context/SessionContext';
import { localDb, type OilaviyLocalDb } from '../db/local-db';
import { useI18n } from '../i18n/use-i18n';
import { syncManager, type SyncManager } from '../sync/sync-manager';

export type PlanningTabId = 'budgets' | 'recurring' | 'debts' | 'goals';

export interface PlanningPageProps {
  initialTab?: PlanningTabId;
  db?: OilaviyLocalDb;
  sync?: SyncManager;
}

const VALID_PLANNING_TABS: readonly PlanningTabId[] = [
  'budgets',
  'recurring',
  'debts',
  'goals',
];

function parseTabFromSearch(search: string, fallback: PlanningTabId): PlanningTabId {
  const params = new URLSearchParams(search);
  const tab = params.get('tab');
  if (tab && (VALID_PLANNING_TABS as readonly string[]).includes(tab)) {
    return tab as PlanningTabId;
  }
  return fallback;
}

export function PlanningPage({
  initialTab = 'budgets',
  db = localDb,
  sync = syncManager,
}: PlanningPageProps): React.ReactElement {
  const { user } = useSession();
  const { t, formatMonth } = useI18n();
  const search = useSearch();
  const [activeTab, setActiveTab] = useState<PlanningTabId>(() =>
    parseTabFromSearch(search, initialTab),
  );
  const [monthKey, setMonthKey] = useState<string>(getCurrentMonthKey);

  useEffect(() => {
    const params = new URLSearchParams(search);
    const tab = params.get('tab');
    if (tab && (VALID_PLANNING_TABS as readonly string[]).includes(tab)) {
      setActiveTab(tab as PlanningTabId);
    }
  }, [search]);

  const restricted = isRestrictedOwnMember(user);
  const showMonthNav =
    !restricted && (activeTab === 'budgets' || activeTab === 'recurring');

  const tabs: readonly TabItem[] = [
    {
      id: 'budgets',
      label: t('nav.budgets'),
      icon: <Target size={14} strokeWidth={1.75} />,
    },
    {
      id: 'recurring',
      label: t('nav.recurring'),
      icon: <CalendarClock size={14} strokeWidth={1.75} />,
    },
    {
      id: 'debts',
      label: t('nav.debts'),
      icon: <Handshake size={14} strokeWidth={1.75} />,
    },
    {
      id: 'goals',
      label: t('nav.goals'),
      icon: <PiggyBank size={14} strokeWidth={1.75} />,
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header + Shared Month Selector */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <h1 className="og-page-title">{t('planning.title')}</h1>
          <p className="og-page-meta og-hide-mobile" style={{ maxWidth: '65ch' }}>
            {t('planning.subtitle')}
          </p>
        </div>

        {showMonthNav ? (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '4px 6px',
              borderRadius: 'var(--radius-pill)',
              border: '1px solid var(--border-hairline)',
              backgroundColor: 'var(--bg-panel)',
            }}
          >
            <button
              type="button"
              className="og-icon-btn og-icon-btn--compact"
              style={{ border: 'none' }}
              aria-label={t('feed.prevMonth')}
              onClick={() => setMonthKey((prev) => shiftMonthKey(prev, -1))}
            >
              <ChevronLeft size={16} strokeWidth={1.75} />
            </button>
            <span
              className="tabular-nums"
              style={{
                minWidth: '126px',
                textAlign: 'center',
                fontSize: '14px',
                fontWeight: 600,
                color: 'var(--text-heading)',
              }}
            >
              {formatMonth(monthKey)}
            </span>
            <button
              type="button"
              className="og-icon-btn og-icon-btn--compact"
              style={{ border: 'none' }}
              aria-label={t('feed.nextMonth')}
              onClick={() => setMonthKey((prev) => shiftMonthKey(prev, 1))}
            >
              <ChevronRight size={16} strokeWidth={1.75} />
            </button>
          </div>
        ) : null}
      </div>

      {restricted ? (
        <RestrictedPlanningEmptyState />
      ) : (
        <>
          <div style={{ padding: '4px 0', maxWidth: '100%' }}>
            <Tabs
              tabs={tabs}
              activeTab={activeTab}
              onChange={(next) => setActiveTab(next as PlanningTabId)}
              variant="pill"
              ariaLabel={t('planning.title')}
            />
          </div>

          {activeTab === 'budgets' ? (
            <BudgetsTab monthKey={monthKey} db={db} sync={sync} />
          ) : null}
          {activeTab === 'recurring' ? (
            <RecurringTab monthKey={monthKey} db={db} sync={sync} />
          ) : null}
          {activeTab === 'debts' ? <DebtsTab db={db} sync={sync} /> : null}
          {activeTab === 'goals' ? <GoalsTab db={db} sync={sync} /> : null}
        </>
      )}
    </div>
  );
}
