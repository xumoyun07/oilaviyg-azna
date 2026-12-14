import React, { useState } from 'react';
import { Route, Switch } from 'wouter';
import { Loader2, Plus } from 'lucide-react';
import { AppShell } from './components/layout/AppShell';
import { QuickEntryModal } from './components/transactions/QuickEntryModal';
import { Button, Card, EmptyState, ToastProvider } from './components/ui';
import { DisplayCurrencyProvider } from './context/DisplayCurrencyContext';
import { SessionProvider, useSession } from './context/SessionContext';
import { ThemeProvider } from './context/ThemeContext';
import { type OilaviyLocalDb } from './db/local-db';
import { I18nProvider, useI18n } from './i18n/use-i18n';
import { AuthPage } from './pages/AuthPage';
import { FeedPage } from './pages/FeedPage';
import { JoinPage } from './pages/JoinPage';
import { type createAuthApi } from './sync/api-client';
import { type SyncManager } from './sync/sync-manager';
import type { Transaction } from '../shared/types';

export interface AppProps {
  db?: OilaviyLocalDb;
  syncManagerInstance?: SyncManager;
  authApiInstance?: ReturnType<typeof createAuthApi>;
  workspaceFallback?: React.ReactNode;
}

function WorkspaceStub({
  title,
  onQuickAdd,
}: {
  title: string;
  onQuickAdd: () => void;
}): React.ReactElement {
  const { user } = useSession();
  const { t } = useI18n();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <span className="og-eyebrow">{user?.familyName ?? t('app.name')}</span>
        <h1 className="og-display-hero">{title}</h1>
      </div>

      <Card padding="lg">
        <EmptyState
          icon={<Plus size={20} strokeWidth={1.75} />}
          title={title}
          description={t('dashboard.emptyState')}
          action={
            <Button
              variant="primary"
              onClick={onQuickAdd}
              icon={<Plus size={16} strokeWidth={2} />}
            >
              {t('tx.addTransaction')}
            </Button>
          }
        />
      </Card>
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
  const { locale, t } = useI18n();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(
    null,
  );

  const planningTitle =
    locale === 'ru'
      ? 'Планирование'
      : locale === 'en'
        ? 'Planning'
        : 'Rejalashtirish';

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
        <Route path="/join/:token">
          {(params) => (
            <JoinPage token={params.token} authApiInstance={authApiInstance} />
          )}
        </Route>

        <Route>
          {() => {
            if (isHydrating) {
              return (
                <div
                  className="og-shell"
                  style={{
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '24px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '12px',
                    }}
                  >
                    <Loader2
                      size={24}
                      strokeWidth={1.75}
                      className="og-spin"
                      style={{ color: 'var(--accent-editorial)' }}
                    />
                    <span style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                      {t('app.loading')}
                    </span>
                  </div>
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
                        <WorkspaceStub
                          title={t('nav.dashboard')}
                          onQuickAdd={openQuickAdd}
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
                        <WorkspaceStub
                          title={planningTitle}
                          onQuickAdd={openQuickAdd}
                        />
                      )}
                    </Route>
                    <Route path="/analytics">
                      {() => (
                        <WorkspaceStub
                          title={t('nav.analytics')}
                          onQuickAdd={openQuickAdd}
                        />
                      )}
                    </Route>
                    <Route path="/family">
                      {() => (
                        <WorkspaceStub
                          title={t('nav.family')}
                          onQuickAdd={openQuickAdd}
                        />
                      )}
                    </Route>
                    <Route>
                      {() => (
                        <WorkspaceStub
                          title={t('nav.dashboard')}
                          onQuickAdd={openQuickAdd}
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
