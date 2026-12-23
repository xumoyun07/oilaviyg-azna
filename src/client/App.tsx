import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Redirect, Route, Switch } from 'wouter';
import { AppShell } from './components/layout/AppShell';
import { QuickEntryModal } from './components/transactions/QuickEntryModal';
import { ToastProvider } from './components/ui';
import { DisplayCurrencyProvider } from './context/DisplayCurrencyContext';
import { SessionProvider, useSession } from './context/SessionContext';
import { ThemeProvider } from './context/ThemeContext';
import { type OilaviyLocalDb } from './db/local-db';
import { I18nProvider, useI18n } from './i18n/use-i18n';
import { SIGN_IN_PATH } from '../shared/paths';
import { belongsOnPublicSite, openPublicSite } from './pwa/guest';
const AnalyticsPage = lazy(() =>
  import('./pages/AnalyticsPage').then((module) => ({ default: module.AnalyticsPage })),
);
const AuthPage = lazy(() =>
  import('./pages/AuthPage').then((module) => ({ default: module.AuthPage })),
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((module) => ({ default: module.DashboardPage })),
);
const FamilyPage = lazy(() =>
  import('./pages/FamilyPage').then((module) => ({ default: module.FamilyPage })),
);
const FeedPage = lazy(() =>
  import('./pages/FeedPage').then((module) => ({ default: module.FeedPage })),
);
const JoinPage = lazy(() =>
  import('./pages/JoinPage').then((module) => ({ default: module.JoinPage })),
);
const PlanningPage = lazy(() =>
  import('./pages/PlanningPage').then((module) => ({ default: module.PlanningPage })),
);
import { type createAuthApi } from './sync/api-client';
import { type SyncManager } from './sync/sync-manager';
import type { Transaction } from '../shared/types';

export interface AppProps {
  db?: OilaviyLocalDb;
  syncManagerInstance?: SyncManager;
  authApiInstance?: ReturnType<typeof createAuthApi>;
  workspaceFallback?: React.ReactNode;
}

function RouteFallback(): React.ReactElement {
  const { t } = useI18n();
  return (
    <div
      className="og-shell"
      role="status"
      aria-label={t('app.loading')}
      style={{ padding: '24px 16px', maxWidth: '1040px', width: '100%', margin: '0 auto' }}
    >
      <div className="og-skeleton" aria-hidden="true" style={{ height: '84px' }} />
      <div className="og-skeleton" aria-hidden="true" style={{ height: '200px', marginTop: '20px' }} />
      <span className="og-mobile-sync-text">{t('app.loading')}</span>
    </div>
  );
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

  // Only right after opening: somebody whose session ends while they work stays in the app and signs in again
  const [isLeaving, setIsLeaving] = useState(false);
  const isSettledRef = useRef(false);
  useEffect(() => {
    if (isHydrating || isSettledRef.current) return;
    isSettledRef.current = true;
    if (user || !import.meta.env.PROD) return;
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const { pathname } = window.location;
    if (belongsOnPublicSite({ pathname, online: navigator.onLine, standalone })) {
      setIsLeaving(true);
      void openPublicSite().then((left) => {
        if (!left) setIsLeaving(false);
      });
    }
  }, [isHydrating, user]);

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
            <Suspense fallback={<RouteFallback />}>
              <JoinPage token={params.token ?? ''} authApiInstance={authApiInstance} />
            </Suspense>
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

            if (!user && isLeaving) return <RouteFallback />;

            if (!user) {
              return (
                <Suspense fallback={<RouteFallback />}>
                  <AuthPage />
                </Suspense>
              );
            }

            return (
              <AppShell onQuickAdd={openQuickAdd}>
                {workspaceFallback ? (
                  workspaceFallback
                ) : (
                  <Suspense fallback={<RouteFallback />}>
                    <Switch>
                    <Route path={SIGN_IN_PATH}>
                      <Redirect to="/" replace />
                    </Route>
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
                          onQuickAdd={openQuickAdd}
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
                  </Suspense>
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