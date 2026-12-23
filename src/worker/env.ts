import type { Locale, Role, ThemePreference, ViewScope } from '../shared/types';
import type { DrizzleD1 } from './db/client';

export interface WorkerEnv
  extends Omit<Env, 'TURNSTILE_SECRET_KEY' | 'TURNSTILE_BYPASS_IN_TEST'> {
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_BYPASS_IN_TEST?: string;
}

export interface SessionContextData {
  sessionId: string;
  memberId: string;
  familyId: string;
  familyCode: string;
  familyName: string;
  role: Role;
  viewScope: ViewScope;
  displayName: string;
  locale: Locale;
  theme?: ThemePreference;
}

export interface AppVariables {
  db: DrizzleD1;
  session: SessionContextData;
  requestId: string;
}
