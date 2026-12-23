import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type {
  Locale,
  SessionUser,
  ThemePreference,
  ViewScope,
} from '../../shared/types';
import {
  clearFamilyDataOnLogout,
  localDb,
  type OilaviyLocalDb,
} from '../db/local-db';
import { useI18n } from '../i18n/use-i18n';
import { hasExplicitThemePreference, useTheme } from './ThemeContext';
import {
  ApiError,
  authApi,
  type createAuthApi,
  type JoinInviteInput,
  type LoginInput,
  type LoginPinInput,
  type RecoverOwnerInput,
  type RegisterOwnerInput,
  type RestoreFamilyInput,
} from '../sync/api-client';
import {
  syncManager,
  type SyncManager,
  type SyncSnapshot,
} from '../sync/sync-manager';
import { SIGN_IN_PATH } from '../../shared/paths';
import { rememberGuest } from '../pwa/guest';

const SESSION_META_KEY = 'session_cache';

export interface RegisterOwnerOptions {
  deferSessionActivation?: boolean;
}

export interface LocalPreferenceUpdate {
  locale?: Locale;
  theme?: ThemePreference;
  displayName?: string;
  viewScope?: ViewScope;
}

export interface SessionContextValue {
  user: SessionUser | null;
  isHydrating: boolean;
  needsReauth: boolean;
  syncSnapshot: SyncSnapshot;
  registerOwner: (
    input: RegisterOwnerInput,
    options?: RegisterOwnerOptions,
  ) => Promise<{ user: SessionUser; recoveryCodes: string[] }>;
  activatePendingRegistration: (user: SessionUser) => Promise<void>;
  login: (input: LoginInput) => Promise<SessionUser>;
  loginPin: (input: LoginPinInput) => Promise<SessionUser>;
  joinInvite: (input: JoinInviteInput) => Promise<SessionUser>;
  recoverOwner: (input: RecoverOwnerInput) => Promise<SessionUser>;
  restoreFamily: (input: RestoreFamilyInput) => Promise<SessionUser>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<SessionUser | null>;
  updateLocalPreferences: (prefs: LocalPreferenceUpdate) => Promise<void>;
  updatePreferences: (prefs: {
    locale?: Locale;
    theme?: ThemePreference;
  }) => Promise<void>;
  syncNow: () => Promise<SyncSnapshot>;
}

function isValidSessionUser(raw: unknown): raw is SessionUser {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.memberId === 'string' &&
    typeof obj.familyId === 'string' &&
    typeof obj.familyCode === 'string' &&
    typeof obj.familyName === 'string' &&
    typeof obj.role === 'string' &&
    typeof obj.viewScope === 'string' &&
    typeof obj.displayName === 'string' &&
    typeof obj.locale === 'string'
  );
}

function parseSessionCache(raw: string | null | undefined): SessionUser | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isValidSessionUser(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const defaultSyncSnapshot: SyncSnapshot = {
  status: 'synced',
  pendingCount: 0,
  failedCount: 0,
  lastSyncedAt: null,
  lastError: null,
};

const SessionContext = createContext<SessionContextValue>({
  user: null,
  isHydrating: false,
  needsReauth: false,
  syncSnapshot: defaultSyncSnapshot,
  registerOwner: async () => {
    throw new Error('SessionProvider is not mounted');
  },
  activatePendingRegistration: async () => {},
  login: async () => {
    throw new Error('SessionProvider is not mounted');
  },
  loginPin: async () => {
    throw new Error('SessionProvider is not mounted');
  },
  joinInvite: async () => {
    throw new Error('SessionProvider is not mounted');
  },
  recoverOwner: async () => {
    throw new Error('SessionProvider is not mounted');
  },
  restoreFamily: async () => {
    throw new Error('SessionProvider is not mounted');
  },
  logout: async () => {},
  refreshMe: async () => null,
  updateLocalPreferences: async () => {},
  updatePreferences: async () => {},
  syncNow: async () => defaultSyncSnapshot,
});

export interface SessionProviderProps {
  db?: OilaviyLocalDb;
  syncManagerInstance?: SyncManager;
  authApiInstance?: ReturnType<typeof createAuthApi>;
  children: React.ReactNode;
}

const SIGN_OUT_KEY = 'gazna_sign_out_owed';

function setSignOutOwed(owed: boolean): void {
  try {
    if (owed) window.localStorage.setItem(SIGN_OUT_KEY, '1');
    else window.localStorage.removeItem(SIGN_OUT_KEY);
  } catch {
    // Storage can be closed in a private window
  }
}

function isSignOutOwed(): boolean {
  try {
    return window.localStorage.getItem(SIGN_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

/** Ends the session on the server if the person has signed out. False: the server has not heard it yet. */
async function finishSignOut(api: { logout: () => Promise<unknown> }): Promise<boolean> {
  if (!isSignOutOwed()) return true;
  try {
    await api.logout();
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) return false;
  }
  setSignOutOwed(false);
  return true;
}

export function SessionProvider({
  db = localDb,
  syncManagerInstance = syncManager,
  authApiInstance = authApi,
  children,
}: SessionProviderProps): React.ReactElement {
  const { setLocale } = useI18n();
  const { setTheme } = useTheme();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isHydrating, setIsHydrating] = useState<boolean>(true);
  const [syncSnapshot, setSyncSnapshot] = useState<SyncSnapshot>(() =>
    syncManagerInstance.getSnapshot(),
  );

  const userRef = useRef<SessionUser | null>(null);
  userRef.current = user;

  const isEffectivelyOnline = useCallback(() => {
    const navOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    return navOnline && syncManagerInstance.isOnline();
  }, [syncManagerInstance]);

  const applyServerThemeIfNeeded = useCallback(
    (nextUser: SessionUser) => {
      if (nextUser.theme && !hasExplicitThemePreference()) {
        setTheme(nextUser.theme);
      }
    },
    [setTheme],
  );

  const refreshMe = useCallback(async (): Promise<SessionUser | null> => {
    if (!isEffectivelyOnline()) {
      return userRef.current;
    }
    try {
      const prevUser = userRef.current;
      const res = await authApiInstance.me();
      await db.meta.put({
        key: SESSION_META_KEY,
        value: JSON.stringify(res.user),
      });
      userRef.current = res.user;
      setUser(res.user);
      applyServerThemeIfNeeded(res.user);
      if (
        prevUser &&
        (prevUser.viewScope !== res.user.viewScope || prevUser.role !== res.user.role)
      ) {
        await syncManagerInstance.bootstrapPull().catch(() => undefined);
      }
      return res.user;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        if (userRef.current) {
          void syncManagerInstance.syncNow().catch(() => undefined);
          return userRef.current;
        }
        setUser(null);
      }
      return null;
    }
  }, [applyServerThemeIfNeeded, authApiInstance, db, isEffectivelyOnline, syncManagerInstance]);

  // Keep sync snapshot reactive and manage auto-sync listeners
  useEffect(() => {
    setSyncSnapshot(syncManagerInstance.getSnapshot());
    const unsubscribe = syncManagerInstance.subscribe((snap) => {
      setSyncSnapshot(snap);
    });
    const stopAutoSync = syncManagerInstance.startAutoSync();
    return () => {
      unsubscribe();
      stopAutoSync();
    };
  }, [syncManagerInstance]);

  useEffect(() => {
    if (!isHydrating) void rememberGuest(user === null);
  }, [isHydrating, user]);

  // A sign-out made without internet reaches the server as soon as the network is back
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      if (!userRef.current) void finishSignOut(authApiInstance);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [authApiInstance]);

  // Refresh server session on foreground resume when online
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        userRef.current &&
        isEffectivelyOnline()
      ) {
        void refreshMe();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isEffectivelyOnline, refreshMe]);

  // Offline-first startup hydration from IndexedDB session_cache
  useEffect(() => {
    let active = true;

    async function hydrateSession(): Promise<void> {
      try {
        const cachedMeta = await db.meta.get(SESSION_META_KEY);
        const cachedUser = parseSessionCache(cachedMeta?.value);

        if (!active) return;

        if (cachedUser) {
          // Immediately land inside AppShell without blocking on /api/auth/me
          userRef.current = cachedUser;
          setUser(cachedUser);
          setIsHydrating(false);
          if (
            typeof window !== 'undefined' &&
            !window.localStorage?.getItem('oilaviy_gazna_locale')
          ) {
            setLocale(cachedUser.locale);
          }
          applyServerThemeIfNeeded(cachedUser);
          if (isEffectivelyOnline()) {
            void refreshMe();
            void syncManagerInstance.syncNow().catch(() => undefined);
          }
          return;
        }

        // No local session cached — check server only when online
        if (!isEffectivelyOnline()) {
          setUser(null);
          setIsHydrating(false);
          return;
        }

        try {
          if (!(await finishSignOut(authApiInstance))) {
            if (!active) return;
            setUser(null);
            setIsHydrating(false);
            return;
          }
          const res = await authApiInstance.me();
          if (!active) return;
          await db.meta.put({
            key: SESSION_META_KEY,
            value: JSON.stringify(res.user),
          });
          setUser(res.user);
          setLocale(res.user.locale);
          applyServerThemeIfNeeded(res.user);
          setIsHydrating(false);
          void syncManagerInstance.bootstrapPull().catch(() => undefined);
        } catch {
          if (!active) return;
          setUser(null);
          setIsHydrating(false);
        }
      } catch {
        if (!active) return;
        setUser(null);
        setIsHydrating(false);
      }
    }

    void hydrateSession();
    return () => {
      active = false;
    };
  }, [
    authApiInstance,
    db,
    isEffectivelyOnline,
    refreshMe,
    setLocale,
    syncManagerInstance,
  ]);

  const persistAndActivateSession = useCallback(
    async (nextUser: SessionUser, mode: 'sync' | 'bootstrap') => {
      let prevUser = userRef.current;
      if (!prevUser) {
        const cachedMeta = await db.meta.get(SESSION_META_KEY).catch(() => undefined);
        prevUser = parseSessionCache(cachedMeta?.value);
      }
      // Always wipe local family store when switching to a different family or member
      if (
        prevUser &&
        (prevUser.familyId !== nextUser.familyId ||
          prevUser.memberId !== nextUser.memberId)
      ) {
        await clearFamilyDataOnLogout(db);
      }

      setSignOutOwed(false);
      await db.meta.put({
        key: SESSION_META_KEY,
        value: JSON.stringify(nextUser),
      });
      setUser(nextUser);
      setLocale(nextUser.locale);
      applyServerThemeIfNeeded(nextUser);

      if (mode === 'bootstrap') {
        await syncManagerInstance.bootstrapPull().catch(() => undefined);
      } else {
        await syncManagerInstance.syncNow().catch(() => undefined);
      }
    },
    [applyServerThemeIfNeeded, db, setLocale, syncManagerInstance],
  );

  const registerOwner = useCallback(
    async (input: RegisterOwnerInput, options?: RegisterOwnerOptions) => {
      const res = await authApiInstance.registerOwner(input);
      if (!options?.deferSessionActivation) {
        await persistAndActivateSession(res.user, 'bootstrap');
      }
      return res;
    },
    [authApiInstance, persistAndActivateSession],
  );

  const activatePendingRegistration = useCallback(
    async (registeredUser: SessionUser) => {
      await persistAndActivateSession(registeredUser, 'bootstrap');
    },
    [persistAndActivateSession],
  );

  const login = useCallback(
    async (input: LoginInput): Promise<SessionUser> => {
      const res = await authApiInstance.login(input);
      await persistAndActivateSession(res.user, 'sync');
      return res.user;
    },
    [authApiInstance, persistAndActivateSession],
  );

  const loginPin = useCallback(
    async (input: LoginPinInput): Promise<SessionUser> => {
      const res = await authApiInstance.loginPin(input);
      await persistAndActivateSession(res.user, 'sync');
      return res.user;
    },
    [authApiInstance, persistAndActivateSession],
  );

  const joinInvite = useCallback(
    async (input: JoinInviteInput): Promise<SessionUser> => {
      const res = await authApiInstance.join(input);
      await persistAndActivateSession(res.user, 'bootstrap');
      return res.user;
    },
    [authApiInstance, persistAndActivateSession],
  );

  const recoverOwner = useCallback(
    async (input: RecoverOwnerInput): Promise<SessionUser> => {
      const res = await authApiInstance.recoverOwner(input);
      await persistAndActivateSession(res.user, 'sync');
      return res.user;
    },
    [authApiInstance, persistAndActivateSession],
  );

  const restoreFamily = useCallback(
    async (input: RestoreFamilyInput): Promise<SessionUser> => {
      const res = await authApiInstance.restoreFamily(input);
      await persistAndActivateSession(res.user, 'bootstrap');
      return res.user;
    },
    [authApiInstance, persistAndActivateSession],
  );

  const logout = useCallback(async () => {
    // Only the server can drop the sign-in cookie. Without internet the wish is kept until it answers.
    setSignOutOwed(true);
    await finishSignOut(authApiInstance);
    await clearFamilyDataOnLogout(db);
    if (
      typeof window !== 'undefined' &&
      typeof window.history?.replaceState === 'function'
    ) {
      try {
        window.history.replaceState(null, '', SIGN_IN_PATH);
      } catch {
        // Ignore restricted history environments
      }
    }
    setUser(null);
    await syncManagerInstance.init().catch(() => undefined);
  }, [authApiInstance, db, syncManagerInstance]);

  const updateLocalPreferences = useCallback(
    async (prefs: LocalPreferenceUpdate) => {
      const current = userRef.current;
      if (!current) return;
      const updated: SessionUser = {
        ...current,
        ...(prefs.locale !== undefined ? { locale: prefs.locale } : {}),
        ...(prefs.theme !== undefined ? { theme: prefs.theme } : {}),
        ...(prefs.displayName !== undefined
          ? { displayName: prefs.displayName }
          : {}),
        ...(prefs.viewScope !== undefined ? { viewScope: prefs.viewScope } : {}),
      };
      await db.meta.put({
        key: SESSION_META_KEY,
        value: JSON.stringify(updated),
      });
      setUser(updated);
      if (prefs.locale !== undefined) {
        setLocale(prefs.locale);
      }
    },
    [db, setLocale],
  );

  const updatePreferences = useCallback(
    async (prefs: { locale?: Locale; theme?: ThemePreference }) => {
      const current = userRef.current;
      if (!current) return;
      const locale = prefs.locale ?? current.locale;
      const theme = prefs.theme ?? current.theme ?? 'system';
      if (prefs.locale !== undefined) setLocale(prefs.locale);
      if (prefs.theme !== undefined) setTheme(prefs.theme);
      const updated: SessionUser = { ...current, locale, theme };
      await db.meta.put({
        key: SESSION_META_KEY,
        value: JSON.stringify(updated),
      });
      userRef.current = updated;
      setUser(updated);
      const updatedAt = new Date().toISOString();
      await syncManagerInstance
        .writeLocalAndQueue({
          entityType: 'member_preferences',
          entityId: current.memberId,
          action: 'upsert',
          payload: {
            memberId: current.memberId,
            language: locale,
            theme,
            updatedAt,
          },
          clientUpdatedAt: updatedAt,
        })
        .catch(() => undefined);
    },
    [db, setLocale, setTheme, syncManagerInstance],
  );

  const syncNow = useCallback(async () => {
    return syncManagerInstance.syncNow();
  }, [syncManagerInstance]);

  const selfMember = useLiveQuery(
    async () => (user ? db.members.get(user.memberId) : undefined),
    [db, user?.memberId],
  );

  useEffect(() => {
    if (!user || !selfMember) return;
    if (selfMember.role !== user.role || selfMember.viewScope !== user.viewScope) {
      void refreshMe();
    }
  }, [refreshMe, selfMember?.role, selfMember?.viewScope, user]);

  const needsReauth = user !== null && syncSnapshot.status === 'needs_reauth';

  const value = useMemo<SessionContextValue>(
    () => ({
      user,
      isHydrating,
      needsReauth,
      syncSnapshot,
      registerOwner,
      activatePendingRegistration,
      login,
      loginPin,
      joinInvite,
      recoverOwner,
      restoreFamily,
      logout,
      refreshMe,
      updateLocalPreferences,
      updatePreferences,
      syncNow,
    }),
    [
      user,
      isHydrating,
      needsReauth,
      syncSnapshot,
      registerOwner,
      activatePendingRegistration,
      login,
      loginPin,
      joinInvite,
      recoverOwner,
      restoreFamily,
      logout,
      refreshMe,
      updateLocalPreferences,
      updatePreferences,
      syncNow,
    ],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  return useContext(SessionContext);
}