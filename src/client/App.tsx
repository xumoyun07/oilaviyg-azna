import React, { useState } from 'react';
import { Route, Switch } from 'wouter';
import { AppShell } from './components/layout/AppShell';
import { QuickEntryModal } from './components/transactions/QuickEntryModal';
import { ToastProvider } from './components/ui';
import { DisplayCurrencyProvider } from './context/DisplayCurrencyContext';
import { SessionProvider, useSession } from './context/SessionContext';
import { ThemeProvider } from './context/ThemeContext';
import { type OilaviyLocalDb } from './db/local-db';
import { I18nProvider, useI18n } from './i18n/use-i18n';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { FamilyPage } from './pages/FamilyPage';
import { FeedPage } from './pages/FeedPage';
import { JoinPage } from './pages/JoinPage';
import { PlanningPage } from './pages/PlanningPage';
import { type createAuthApi } from './sync/api-client';
import { type SyncManager } from './sync/sync-manager';
import type { Transaction } from '../shared/types';

export interface AppProps {
  db?: OilaviyLocalDb;
  syncManagerInstance?: SyncManager;
  authApiInstance?: ReturnType<typeof createAuthApi>;
  workspaceFallback?: React.ReactNode;
}

function AppRoutes({
  db,
  syncManagerInstance,
  authApiInstance,
  workspaceFallback,
}: {
  db?: OilaviyLocalDb;
  syncManagerInstance?: SyncManager;
  authApiInstance?: ReturnType<typeof createAuthApi>;
  workspaceFallback?: React.ReactNode;
}): React.ReactElement {
  const { user, isHydrating } = useSession();
  const { t } = useI18n();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(
    null,
  );

  const openQuickAdd = () => {
    setEditingTransaction(null);
    setQuickAddOpen(true);
  };

  const openEditTransaction = (tx: Transaction) => {
    setEditingTransaction(tx);
    setQuickAddOpen(true);
  };

  const closeQuickEntry = () => {
    setQuickAddOpen(false);
    setEditingTransaction(null);
  };

  return (
    <>
      <Switch>
        <Route path="/join/:token?">
          {(params) => (
            <JoinPage token={params.token ?? ''} authApiInstance={authApiInstance} />
          )}
        </Route>

        <Route>
          {() => {
            if (isHydrating) {
              return (
                <div
                  className="og-shell"
                  role="status"
                  aria-label={t('app.loading')}
                  style={{
                    padding: '24px 16px',
                    maxWidth: '1040px',
                    width: '100%',
                    margin: '0 auto',
                    gap: '20px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                    }}
                  >
                    <div className="og-skel-line" style={{ width: '160px', height: '24px' }} />
                    <div className="og-skel-line" style={{ width: '88px', height: '32px', borderRadius: '99px' }} />
                  </div>
                  <div className="og-kpi-grid-4">
                    {[0, 1, 2, 3].map((idx) => (
                      <div
                        key={idx}
                        className="og-skeleton"
                        aria-hidden="true"
                        style={{ height: '84px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}
                      >
                        <div className="og-skel-line" style={{ width: '48%', backgroundColor: 'var(--border-hairline)' }} />
                        <div className="og-skel-line" style={{ width: '74%', height: '20px', backgroundColor: 'var(--border-hairline)' }} />
                      </div>
                    ))}
                  </div>
                  <div className="og-skeleton" aria-hidden="true" style={{ height: '200px' }} />
                  <span className="og-mobile-sync-text">{t('app.loading')}</span>
                </div>
              );
            }

            if (!user) {
              return <AuthPage />;
            }

            return (
              <AppShell onQuickAdd={openQuickAdd}>
                {workspaceFallback ? (
                  workspaceFallback
                ) : (
                  <Switch>
                    <Route path="/">
                      {() => (
                        <DashboardPage
                          onQuickAdd={openQuickAdd}
                          onEditTransaction={openEditTransaction}
                          db={db}
                        />
                      )}
                    </Route>
                    <Route path="/feed">
                      {() => (
                        <FeedPage
                          onEditTransaction={openEditTransaction}
                          db={db}
                          sync={syncManagerInstance}
                        />
                      )}
                    </Route>
                    <Route path="/planning">
                      {() => (
                        <PlanningPage db={db} sync={syncManagerInstance} />
                      )}
                    </Route>
                    <Route path="/analytics">
                      {() => <AnalyticsPage db={db} />}
                    </Route>
                    <Route path="/family">
                      {() => (
                        <FamilyPage db={db} sync={syncManagerInstance} />
                      )}
                    </Route>
                    <Route>
                      {() => (
                        <DashboardPage
                          onQuickAdd={openQuickAdd}
                          onEditTransaction={openEditTransaction}
                          db={db}
                        />
                      )}
                    </Route>
                  </Switch>
                )}

                <QuickEntryModal
                  open={quickAddOpen}
                  onClose={closeQuickEntry}
                  initialTransaction={editingTransaction}
                  db={db}
                  sync={syncManagerInstance}
                />
              </AppShell>
            );
          }}
        </Route>
      </Switch>
    </>
  );
}

export function App({
  db,
  syncManagerInstance,
  authApiInstance,
  workspaceFallback,
}: AppProps): React.ReactElement {
  return (
    <I18nProvider>
      <ThemeProvider db={db}>
        <DisplayCurrencyProvider db={db}>
          <ToastProvider>
            <SessionProvider
              db={db}
              syncManagerInstance={syncManagerInstance}
              authApiInstance={authApiInstance}
            >
              <AppRoutes
                db={db}
                syncManagerInstance={syncManagerInstance}
                authApiInstance={authApiInstance}
                workspaceFallback={workspaceFallback}
              />
            </SessionProvider>
          </ToastProvider>
        </DisplayCurrencyProvider>
      </ThemeProvider>
    </I18nProvider>
  );
}

export default App;
