# Oilaviy G'azna Implementation Plan

> **Historical document.** This implementation plan was superseded by the current code, the README, and the Implementation Status section in the design specification. Some tasks below describe earlier behaviour and should not be treated as current requirements.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build **Oilaviy G'azna**, a multi-family, offline-first Web + PWA family finance tracker in Uzbek (default), Russian, and English with dual-character `Shares Light` / `Slash Dark` themes, 4 linked currencies (`UZS`, `USD`, `RUB`, `EUR`), budgets/pacing, debts/installments, recurring payments, savings goals, monthly analytics, and client-side PDF/Excel export, running permanently on Cloudflare Free Tier.

**Architecture:** Single Cloudflare Worker project using `@cloudflare/vite-plugin` serving a React + TypeScript + Tailwind v4 PWA via Workers Static Assets (0 Worker CPU for UI) alongside a Hono REST/Sync API backed by Cloudflare D1 (Drizzle ORM) and a daily `cbu.uz` Cron Trigger. All domain reads/writes execute locally first in IndexedDB (`Dexie.js`) with an idempotent `sync_outbox` pushing ≤25-op chunks to `/api/sync/push` and pulling scoped deltas from `/api/sync/pull`.

**Tech Stack:** React 19, TypeScript, Vite, Tailwind CSS v4, `@cloudflare/vite-plugin`, Hono, Cloudflare D1, Drizzle ORM, Dexie.js, `vite-plugin-pwa`, `lucide-react`, `@fontsource-variable/inter`, `@fontsource-variable/manrope`, `@fontsource/playfair-display`, `xlsx` (SheetJS) / `write-excel-file`, `jsPDF` + `jspdf-autotable`, Vitest, `fake-indexeddb`, `@testing-library/react`.

**Spec:** [docs/superpowers/specs/2026-12-14-oilaviy-gazna-design.md](../specs/2026-12-14-oilaviy-gazna-design.md)

## Global Constraints

- **Windows PowerShell environment:** Always invoke `npm.cmd` and `npx.cmd` instead of `npm` / `npx` (`.ps1` scripts are blocked by host ExecutionPolicy).
- **Cloudflare Free Tier:** Workers `100,000` req/day, **10 ms CPU/request**, D1 `5M` reads/day & `100k` writes/day, `500 MB`/DB; static PWA served via Workers Static Assets (`not_found_handling: "single-page-application"`, `run_worker_first: ["/api/*"]`); PDF/Excel export runs 100% client-side.
- **Cloudflare Workers defaults:** Current `compatibility_date` (`2026-12-14`), `observability.enabled = true`, `observability.traces.enabled = true`, structured JSON logging excluding secrets/PINs/notes, keep `wrangler types` synced.
- **Strict multi-family isolation:** Every domain table has non-null `family_id`; every server query/mutation derives `family_id` exclusively from the verified session cookie and rejects cross-family IDs.
- **Exact money math:** Store all monetary amounts as 64-bit integer minor units (`amount_minor = Math.round(amount * 100)`); format `UZS` with 0 decimals (`1 250 000 so'm`) and `USD`/`RUB`/`EUR` with 2 decimals.
- **Auth security:** Web Crypto `PBKDF2-SHA256` at `100,000` iterations + 16-byte salt; 30-day `HttpOnly; Secure; SameSite=Lax` cookie storing opaque token hashed with SHA-256 in D1; 5 failed auth attempts → 15-minute lockout; Cloudflare Turnstile on public registration/login/recovery.
- **Dual-character design discipline:** 98% monochrome, zero card/button drop shadows, monoline 1.5–2px `lucide-react` icons only, zero emojis, `tabular-nums` on all figures; `[data-theme="light"]` = Shares (`#ffffff`/`#f6f6f6`/`#594ff4`/Manrope/`36px` cards/`99px` pills); `[data-theme="dark"]` = Slash (`#08080a`/`#040406`/`#121317`/`#cc9166`/Gilded Gradient charts/Playfair Display ≥28px + Inter/`10px` cards/`9999px` pills).
- **Languages:** `uz` (Uzbek Latin, default), `ru`, `en` per user preference.

## Review Focus

1. **Cross-family tenant spoofing:** Client sends a forged `family_id` or another family's `entity_id` in `/api/sync/push` → Server ignores client `family_id`, rejects cross-family entity IDs without leaking existence (pinned in Task 4).
2. **Offline session expiry with unsynced data:** User logs transactions offline, reconnects after cookie expires (`401`) → Sync Manager pauses without clearing `sync_outbox`, flags `needsReauth`, and flushes intact after PIN re-entry (pinned in Task 5).
3. **Concurrent offline debt/goal payments:** Two members pay toward the same USD debt offline (one in UZS, one in USD) and sync later → Server recomputes `paid_amount_minor` by summing `applied_parent_amount_minor` rows instead of LWW-overwriting the parent scalar (pinned in Task 4).
4. **Unicode corruption in Uzbek/Russian PDF exports:** Report contains `"O'ziq-ovqat"`, `"G'azna"`, and `"Коммунальные услуги"` → PDF generator embeds UTF-8 Inter font with zero garbled glyphs offline (pinned in Task 11).
5. **FX drift breaking currency-specific budgets or settled debts:** USD/UZS jumps 20% mid-month after paying `$500` rent against a `$500` USD budget and settling a `$300` debt → Rent budget stays `100%` and settled debt stays `settled` (pinned in Tasks 4 & 8).

---

## File Structure

```text
├── package.json
├── tsconfig.json
├── vite.config.ts                       # React + Tailwind v4 + @cloudflare/vite-plugin + vite-plugin-pwa
├── vitest.config.ts                     # Unit & component test config
├── wrangler.jsonc                       # Worker, Static Assets, D1, Cron (0 4 * * *), Observability
├── drizzle.config.ts                    # Drizzle Kit D1 migration config
├── drizzle/0000_init.sql                # Initial D1 SQL schema + indexes
├── index.html                           # PWA shell + theme anti-FOUC script
├── public/
│   └── icons/                           # Monoline PWA icons (192, 512, maskable)
├── src/
│   ├── shared/
│   │   ├── types.ts                     # Shared entity, sync, role, currency & API DTO types
│   │   ├── money.ts                     # Minor-unit math, inline expression parser, FX conversion & formatting
│   │   ├── default-categories.ts        # Seeded UZ/RU/EN categories + Lucide icon keys
│   │   └── analytics.ts                 # Pure monthly KPI, Plan-vs-Fact, pacing & calendar calculations
│   ├── worker/
│   │   ├── index.ts                     # Worker entrypoint: exports { fetch: app.fetch, scheduled }
│   │   ├── env.ts                       # Worker Bindings & Hono Variables types
│   │   ├── db/
│   │   │   ├── schema.ts                # Drizzle SQLite/D1 schema (all tables + indexes)
│   │   │   └── client.ts                # Drizzle(D1) factory
│   │   ├── lib/
│   │   │   ├── crypto.ts                # Web Crypto PBKDF2, SHA-256, random tokens, recovery & family codes
│   │   │   ├── turnstile.ts             # Cloudflare Turnstile server-side siteverify
│   │   │   ├── rate-limit.ts            # D1 auth_attempts 5-failure / 15-min lockout guard
│   │   │   └── logger.ts                # Structured JSON logger (redacting secrets/PINs/notes)
│   │   ├── middleware/
│   │   │   └── auth.ts                  # Session cookie loader + requireAuth / requireAdmin guards
│   │   ├── services/
│   │   │   ├── rates.ts                 # CBU JSON fetcher, Cron handler, per-family rate resolver
│   │   │   └── sync-engine.ts           # Idempotent push processor, LWW, parent recomputation, scoped pull
│   │   └── routes/
│   │       ├── auth.ts                  # Register owner, login, PIN login, join/reset, recover, me, logout
│   │       ├── family.ts                # Member CRUD, invite/reset links, roles, scope, recovery regen, rates
│   │       └── sync.ts                  # POST /api/sync/push, GET /api/sync/pull
│   └── client/
│       ├── main.tsx                     # React entry + self-hosted fonts + SW registration
│       ├── App.tsx                      # Router + Auth/Sync/Theme/I18n providers
│       ├── styles/
│       │   ├── tokens.css               # Shares Light & Slash Dark CSS custom properties + @theme
│       │   └── global.css               # Base typography, tabular-nums, hairline tables, print styles
│       ├── db/
│       │   └── local-db.ts              # Dexie IndexedDB schema mirroring family tables + sync_outbox + meta
│       ├── sync/
│       │   ├── api-client.ts            # Typed fetch wrapper for /api/*
│       │   └── sync-manager.ts          # Local atomic mutations, outbox chunked push, pull merge, 401 pause
│       ├── i18n/
│       │   ├── translations.ts          # Complete UZ (Latin), RU, EN dictionaries
│       │   └── use-i18n.ts              # Context + translator + locale date/number helpers
│       ├── context/
│       │   ├── ThemeContext.tsx         # light/dark/system state synced to data-theme & IndexedDB
│       │   └── SessionContext.tsx       # Cached offline session + online verification + re-auth modal state
│       ├── components/
│       │   ├── ui/                      # Button, Card, Input, Badge, Modal, Tabs, EmptyState, Toast
│       │   ├── layout/
│       │   │   ├── AppShell.tsx         # Desktop sticky nav + Mobile bottom bar + sync/currency/theme pills
│       │   │   └── ReauthModal.tsx      # Gentle PIN/password re-auth preserving offline outbox
│       │   ├── transactions/
│       │   │   └── QuickEntryModal.tsx  # <5s expense/income sheet with math input, +000, FX override, undo
│       │   ├── planning/
│       │   │   ├── BudgetsTab.tsx       # Per-category currency budgets, copy prev month, pacing bars
│       │   │   ├── DebtsTab.tsx         # Qarz daftari & Uzum Nasiya + cross-currency payment modal
│       │   │   ├── RecurringTab.tsx     # Monthly checklist + 1-step confirm-amount payment sheet
│       │   │   └── GoalsTab.tsx         # Savings goals + deposit/withdraw linked to main ledger
│       │   └── charts/
│       │       ├── SpendingTrendChart.tsx # Custom SVG cumulative + pacing line (Gilded Dark / Violet Light)
│       │       └── MonthCalendarGrid.tsx  # Day-by-day spending grid with click drill-down
│       ├── export/
│       │   ├── excel-export.ts          # Client-side multi-sheet .xlsx generator
│       │   └── pdf-export.ts            # Client-side monochrome PDF generator with embedded UTF-8 Inter font
│       └── pages/
│           ├── AuthPage.tsx             # Owner signup (Turnstile + recovery codes) + Family sign-in + Recovery
│           ├── JoinPage.tsx             # /join/:token member PIN setup & PIN reset flow
│           ├── DashboardPage.tsx        # Asosiy: KPI strip, pacing chart, due bills, recent entries
│           ├── FeedPage.tsx             # Lenta: date-grouped searchable/filterable ledger
│           ├── PlanningPage.tsx         # Rejalashtirish: 4-tab hub
│           ├── AnalyticsPage.tsx        # Tahlil: month drill-down, categories, calendar, members, exports
│           └── FamilyPage.tsx           # Oila: members, invites, roles/scope, categories, rates, settings
└── tests/
    ├── shared/
    │   ├── money.test.ts
    │   └── analytics.test.ts
    ├── worker/
    │   ├── rates.test.ts
    │   ├── auth.test.ts
    │   └── sync.test.ts
    └── client/
        ├── sync-manager.test.ts
        ├── theme-and-auth.test.tsx
        ├── feed.test.tsx
        ├── planning.test.tsx
        ├── analytics-page.test.tsx
        ├── export.test.ts
        └── family-page.test.tsx
```

---

### Task 1: Project Scaffolding, Cloudflare Config & Core Money/Currency Math

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `wrangler.jsonc`, `.gitignore`, `index.html`
- Create: `src/shared/types.ts`, `src/shared/money.ts`
- Test: `tests/shared/money.test.ts`

**Interfaces:**
- Consumes: none
- Produces:
  - `CurrencyCode = 'UZS' | 'USD' | 'RUB' | 'EUR'`
  - `Role = 'owner' | 'admin' | 'member'`, `ViewScope = 'family' | 'own'`, `Locale = 'uz' | 'ru' | 'en'`
  - `toMinor(amount: number): number`, `fromMinor(minor: number): number`
  - `evaluateAmountExpression(expr: string): number | null`
  - `convertMinorToUzs(amountMinor: number, rateToUzs: number): number`
  - `convertUzsMinorToCurrency(uzsMinor: number, targetRateToUzs: number): number`
  - `computeAppliedParentMinor(amountMinor: number, paymentRateToUzs: number, parentRateToUzs: number): number`
  - `formatMoney(amountMinor: number, currency: CurrencyCode, locale?: Locale): string`

- [ ] **Step 1: Initialize git repo and scaffold configuration files**
  Initialize git (`git init`), create `.gitignore`, `package.json` (with React 19, Vite, `@cloudflare/vite-plugin`, `@tailwindcss/vite`, `tailwindcss`, `vite-plugin-pwa`, `hono`, `drizzle-orm`, `drizzle-kit`, `dexie`, `dexie-react-hooks`, `lucide-react`, `wouter`, `xlsx`, `jspdf`, `jspdf-autotable`, `@fontsource-variable/inter`, `@fontsource-variable/manrope`, `@fontsource/playfair-display`, `wrangler`, `vitest`, `jsdom`, `fake-indexeddb`, `@testing-library/react`, `@testing-library/jest-dom`), `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `wrangler.jsonc` (`compatibility_date: "2026-12-14"`, `assets: { not_found_handling: "single-page-application", run_worker_first: ["/api/*"] }`, `d1_databases`, `triggers.crons: ["0 4 * * *"]`, `observability: { enabled: true, traces: { enabled: true } }`), install dependencies via `npm.cmd install`, and generate Worker binding types via `npx.cmd wrangler types`.

- [ ] **Step 2: Write the failing test in `tests/shared/money.test.ts`**
  ```ts
  import { describe, it, expect } from 'vitest';
  import {
    toMinor, fromMinor, evaluateAmountExpression,
    convertMinorToUzs, convertUzsMinorToCurrency,
    computeAppliedParentMinor, formatMoney,
  } from '../../src/shared/money';

  describe('money utilities', () => {
    it('converts amounts to/from exact minor units without float drift', () => {
      expect(toMinor(19.99)).toBe(1999);
      expect(toMinor(1250000)).toBe(125000000);
      expect(fromMinor(125000000)).toBe(1250000);
    });

    it('evaluates safe inline math expressions and rejects unsafe input', () => {
      expect(evaluateAmountExpression('45000 + 12000')).toBe(57000);
      expect(evaluateAmountExpression('150000 - 25000 + 5000')).toBe(130000);
      expect(evaluateAmountExpression('12.5 * 4')).toBe(50);
      expect(evaluateAmountExpression('alert(1)')).toBeNull();
      expect(evaluateAmountExpression('10 / 0')).toBeNull();
    });

    it('converts currencies cleanly and computes frozen applied_parent_amount_minor', () => {
      expect(convertMinorToUzs(10000, 12800)).toBe(128000000); // $100 -> 1,280,000 UZS
      expect(convertUzsMinorToCurrency(128000000, 12800)).toBe(10000); // -> $100
      // Paying 640,000 UZS toward a USD debt at 12,800 UZS/USD = $50.00 (5000 minor)
      expect(computeAppliedParentMinor(64000000, 1, 12800)).toBe(5000);
    });

    it('formats UZS with 0 decimals and USD/RUB/EUR with 2 decimals using space separators', () => {
      expect(formatMoney(125000000, 'UZS', 'uz')).toBe("1 250 000 so'm");
      expect(formatMoney(12050, 'USD', 'en')).toBe('$120.50');
      expect(formatMoney(450000, 'RUB', 'ru')).toBe('4 500.00 ₽');
      expect(formatMoney(8500, 'EUR', 'uz')).toBe('€85.00');
    });
  });
  ```

- [ ] **Step 3: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/shared/money.test.ts`
  Expected: FAIL (`Cannot find module '../../src/shared/money'`)

- [ ] **Step 4: Implement `src/shared/types.ts` and `src/shared/money.ts`**
  Define all shared entity interfaces (`Family`, `Member`, `Category`, `Transaction`, `Budget`, `Debt`, `DebtPayment`, `RecurringPayment`, `RecurringInstance`, `SavingsGoal`, `GoalContribution`, `ExchangeRateMap`, `SyncOperation`, `SyncPushResponse`, `SyncPullResponse`) in `src/shared/types.ts`. Implement a recursive-descent parser (no `eval`/`Function`) for `evaluateAmountExpression` and pure integer-minor helpers in `src/shared/money.ts`.

- [ ] **Step 5: Run test to verify it passes**
  Run: `npx.cmd vitest run tests/shared/money.test.ts`
  Expected: PASS (4/4 tests)

- [ ] **Step 6: Commit**
  ```bash
  git add .
  git commit -m "chore: scaffold Cloudflare Workers + Vite PWA project and core money math"
  ```

---

### Task 2: D1 Drizzle Schema, Migrations, Default Categories & CBU Exchange Rates

**Files:**
- Create: `src/worker/db/schema.ts`, `src/worker/db/client.ts`, `drizzle.config.ts`, `drizzle/0000_init.sql`
- Create: `src/shared/default-categories.ts`
- Create: `src/worker/services/rates.ts`, `src/worker/lib/logger.ts`, `src/worker/env.ts`
- Test: `tests/worker/rates.test.ts`

**Interfaces:**
- Consumes: `CurrencyCode`, `Locale` from `src/shared/types.ts`
- Produces:
  - Drizzle tables in `src/worker/db/schema.ts`: `families`, `members`, `sessions`, `inviteTokens`, `recoveryCodes`, `authAttempts`, `cbuExchangeRates`, `familyExchangeRateOverrides`, `categories`, `transactions`, `budgets`, `debts`, `debtPayments`, `recurringPayments`, `recurringInstances`, `savingsGoals`, `goalContributions`, `syncProcessedOps`
  - `DEFAULT_CATEGORIES` and `buildSeedCategories(familyId: string, nowIso: string)` in `src/shared/default-categories.ts`
  - `parseCbuRatesJson(payload: unknown): Record<'USD' | 'RUB' | 'EUR', { rateToUzs: number; effectiveDate: string }>`
  - `refreshCbuRates(db: DrizzleD1, fetcher?: typeof fetch): Promise<{ updated: number; fallback: boolean }>`
  - `getEffectiveFamilyRates(db: DrizzleD1, familyId: string): Promise<EffectiveRateRow[]>`

- [ ] **Step 1: Write the failing test in `tests/worker/rates.test.ts`**
  ```ts
  import { describe, it, expect, vi } from 'vitest';
  import { parseCbuRatesJson, resolveEffectiveRates } from '../../src/worker/services/rates';
  import { DEFAULT_CATEGORIES } from '../../src/shared/default-categories';

  describe('exchange rates and default categories', () => {
    it('parses CBU official JSON for USD, RUB, EUR', () => {
      const sample = [
        { Ccy: 'USD', Rate: '12850.50', Date: '14.12.2026' },
        { Ccy: 'EUR', Rate: '13920.00', Date: '14.12.2026' },
        { Ccy: 'RUB', Rate: '132.40', Date: '14.12.2026' },
        { Ccy: 'GBP', Rate: '16200.00', Date: '14.12.2026' },
      ];
      const parsed = parseCbuRatesJson(sample);
      expect(parsed.USD.rateToUzs).toBe(12850.5);
      expect(parsed.EUR.rateToUzs).toBe(13920);
      expect(parsed.RUB.rateToUzs).toBe(132.4);
    });

    it('isolates manual family overrides so Family A override never affects Family B', () => {
      const globalRates = [
        { currency: 'USD' as const, rateToUzs: 12800, effectiveDate: '2026-12-14' },
        { currency: 'EUR' as const, rateToUzs: 13900, effectiveDate: '2026-12-14' },
        { currency: 'RUB' as const, rateToUzs: 130, effectiveDate: '2026-12-14' },
      ];
      const familyAOverrides = [{ currency: 'USD' as const, rateToUzs: 12950, updatedAt: '2026-12-14T08:00:00Z' }];
      const ratesA = resolveEffectiveRates(globalRates, familyAOverrides);
      const ratesB = resolveEffectiveRates(globalRates, []);
      expect(ratesA.find((r) => r.currency === 'USD')?.rateToUzs).toBe(12950);
      expect(ratesA.find((r) => r.currency === 'USD')?.source).toBe('manual');
      expect(ratesB.find((r) => r.currency === 'USD')?.rateToUzs).toBe(12800);
      expect(ratesB.find((r) => r.currency === 'USD')?.source).toBe('cbu');
    });

    it('includes localized UZ/RU/EN defaults including Jamg\'arma and Jamg\'armadan yechish', () => {
      expect(DEFAULT_CATEGORIES.some((c) => c.i18nKey === 'cat_savings_deposit' && c.type === 'expense')).toBe(true);
      expect(DEFAULT_CATEGORIES.some((c) => c.i18nKey === 'cat_savings_withdraw' && c.type === 'income')).toBe(true);
      for (const c of DEFAULT_CATEGORIES) {
        expect(c.names.uz.length).toBeGreaterThan(0);
        expect(c.names.ru.length).toBeGreaterThan(0);
        expect(c.names.en.length).toBeGreaterThan(0);
      }
    });
  });
  ```

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/worker/rates.test.ts`
  Expected: FAIL

- [ ] **Step 3: Implement Drizzle schema, SQL migration, default categories & rates service**
  Create `src/worker/db/schema.ts` with all 18 tables and composite indexes `(family_id, server_updated_at)` and `(family_id, occurred_on)`; generate `drizzle/0000_init.sql` via `npx.cmd drizzle-kit generate`; create `src/shared/default-categories.ts` (13 expense + 5 income defaults with Lucide icon keys); create `src/worker/services/rates.ts` (`parseCbuRatesJson`, `resolveEffectiveRates`, `refreshCbuRates` fetching `https://cbu.uz/uz/arkhiv-kursov-valyut/json/` with graceful fallback, `getEffectiveFamilyRates`) and `src/worker/lib/logger.ts`.

- [ ] **Step 4: Run test to verify it passes**
  Run: `npx.cmd vitest run tests/worker/rates.test.ts`
  Expected: PASS

- [ ] **Step 5: Commit**
  ```bash
  git add drizzle drizzle.config.ts src/worker/db src/shared/default-categories.ts src/worker/services/rates.ts src/worker/lib/logger.ts src/worker/env.ts tests/worker/rates.test.ts
  git commit -m "feat: add D1 Drizzle schema, localized default categories, and CBU rate service"
  ```

---

### Task 3: Multi-Family Auth, Turnstile, Invite+PIN, Recovery Codes & Family Management API

**Files:**
- Create: `src/worker/lib/crypto.ts`, `src/worker/lib/turnstile.ts`, `src/worker/lib/rate-limit.ts`
- Create: `src/worker/middleware/auth.ts`
- Create: `src/worker/routes/auth.ts`, `src/worker/routes/family.ts`, `src/worker/index.ts`
- Test: `tests/worker/auth.test.ts`

**Interfaces:**
- Consumes: `src/worker/db/schema.ts`, `buildSeedCategories`, `getEffectiveFamilyRates`
- Produces:
  - `hashSecret(secret: string): Promise<string>`, `verifySecret(secret: string, stored: string): Promise<boolean>`
  - `verifyTurnstile(token: string, env: Env, remoteIp?: string): Promise<boolean>`
  - `checkRateLimit` / `recordAuthFailure` / `clearAuthFailures`
  - `authMiddleware`, `requireAdminOrOwner`
  - Endpoints: `/api/auth/register-owner`, `/api/auth/login`, `/api/auth/login-pin`, `/api/auth/join`, `/api/auth/recover-owner`, `/api/auth/me`, `/api/auth/logout`, `/api/family/members` (GET/POST/PATCH/DELETE), `/api/family/members/:id/reset-pin`, `/api/family/recovery-codes/regenerate`, `/api/family/rates` (GET/PUT/DELETE)

- [ ] **Step 1: Write the failing test in `tests/worker/auth.test.ts`**
  Cover with an in-memory SQLite/D1 test harness:
  - `test_owner_registration_creates_family_seeds_categories_and_returns_6_recovery_codes`
  - `test_turnstile_rejection_blocks_registration`
  - `test_member_invite_link_sets_pin_and_authenticates`
  - `test_five_failed_pin_attempts_lock_out_for_15_minutes`
  - `test_reset_pin_reuses_member_id_and_revokes_previous_sessions`
  - `test_owner_recovery_code_resets_password_and_cannot_be_reused`
  - `test_admin_cannot_demote_or_delete_owner_and_cannot_access_other_family`

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/worker/auth.test.ts`
  Expected: FAIL

- [ ] **Step 3: Implement crypto, Turnstile, rate limiter, auth middleware, auth & family routes, and Hono Worker entry**
  - `crypto.ts`: Web Crypto `PBKDF2-SHA256` (`100_000` iterations, 16-byte random salt, constant-time compare), `sha256Hex`, `generateFamilyCode` (6 unambiguous uppercase chars), `generateRecoveryCodes(6)`.
  - `turnstile.ts`: Verifies `cf-turnstile-response` against `https://challenges.cloudflare.com/turnstile/v0/siteverify`; honors test secret when `TURNSTILE_BYPASS_IN_TEST` is set in unit tests only.
  - `rate-limit.ts`: Tracks `auth_attempts` by key (`login:<normalized>` or `pin:<familyCode>:<memberName>` or `ip:<ip>`); 5 consecutive failures lock for `900s` (`429` with `retryAfter`).
  - `routes/auth.ts` & `routes/family.ts`: Strict session-derived `family_id`, role checks (`owner` irrevocable by `admin`), single-use 7-day `invite_tokens` supporting `purpose: 'invite' | 'reset_pin'`, session cookie (`oilaviy_session`, `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`).
  - `src/worker/index.ts`: Mounts Hono routes + exports `{ fetch: app.fetch, scheduled }`.

- [ ] **Step 4: Run test to verify it passes**
  Run: `npx.cmd vitest run tests/worker/auth.test.ts`
  Expected: PASS (7/7 tests)

- [ ] **Step 5: Commit**
  ```bash
  git add src/worker/lib src/worker/middleware src/worker/routes/auth.ts src/worker/routes/family.ts src/worker/index.ts tests/worker/auth.test.ts
  git commit -m "feat: implement multi-family auth, Turnstile, invite+PIN, recovery codes, and RBAC"
  ```

---

### Task 4: Server Sync Engine (`/api/sync/push` & `/api/sync/pull`) & Atomic Server Recalculations

**Files:**
- Create: `src/worker/services/sync-engine.ts`, `src/worker/routes/sync.ts`
- Modify: `src/worker/index.ts` (mount `/api/sync`)
- Test: `tests/worker/sync.test.ts`

**Interfaces:**
- Consumes: `authMiddleware`, Drizzle schema, `getEffectiveFamilyRates`
- Produces:
  - `processSyncPush(db, session, ops: SyncOperation[]): Promise<SyncPushResponse>`
  - `processSyncPull(db, session, since?: string): Promise<SyncPullResponse>`
  - Endpoints: `POST /api/sync/push` (max 25 ops/request), `GET /api/sync/pull?since=<iso>`

- [ ] **Step 1: Write the failing test in `tests/worker/sync.test.ts`**
  Include Review Focus tests #1, #3, #5:
  - `test_push_is_idempotent_on_duplicate_op_id`
  - `test_push_rejects_spoofed_family_id_and_cross_family_entity_id` *(Review Focus #1)*
  - `test_member_cannot_edit_other_member_transaction_or_modify_budgets`
  - `test_pull_with_own_scope_hides_other_members_transactions_and_debts`
  - `test_concurrent_offline_debt_payments_sum_applied_parent_amount_minor_and_auto_settle` *(Review Focus #3 & #5: USD debt $100 paid by Member A with $40 USD and Member B with 768,000 UZS (`applied_parent_amount_minor = 6000`) → `paid_amount_minor = 10000`, `status = 'settled'`; subsequent USD rate change keeps `status = 'settled'`)*
  - `test_goal_deposit_and_withdraw_recompute_current_amount_minor_and_link_transactions`
  - `test_soft_delete_tombstone_propagates_via_pull`

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/worker/sync.test.ts`
  Expected: FAIL

- [ ] **Step 3: Implement `src/worker/services/sync-engine.ts` and `src/worker/routes/sync.ts`**
  Enforce ≤25 ops per push; check `sync_processed_ops`; strip/override `family_id` with `session.familyId`; verify existing record ownership if updating; apply LWW (`incoming.updatedAt >= existing.updatedAt`); recompute affected parent `debts.paid_amount_minor`/`status` and `savings_goals.current_amount_minor`/`status` inside the same push handler from non-deleted child rows; return `serverCursor` ISO timestamp and scoped delta tables in pull.

- [ ] **Step 4: Run test to verify it passes**
  Run: `npx.cmd vitest run tests/worker/sync.test.ts`
  Expected: PASS (7/7 tests)

- [ ] **Step 5: Commit**
  ```bash
  git add src/worker/services/sync-engine.ts src/worker/routes/sync.ts src/worker/index.ts tests/worker/sync.test.ts
  git commit -m "feat: add idempotent offline sync push/pull engine with strict tenant isolation"
  ```

---

### Task 5: Client Offline-First Storage (`Dexie.js`), Sync Manager & i18n (`UZ` / `RU` / `EN`)

**Files:**
- Create: `src/client/db/local-db.ts`
- Create: `src/client/sync/api-client.ts`, `src/client/sync/sync-manager.ts`
- Create: `src/client/i18n/translations.ts`, `src/client/i18n/use-i18n.ts`
- Test: `tests/client/sync-manager.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `/api/sync/push`, `/api/sync/pull`
- Produces:
  - `localDb: OilaviyLocalDb` (Dexie instance with all family tables, `syncOutbox`, `meta`)
  - `syncManager`: `enqueueMutation(op)`, `enqueueBatch(ops)`, `syncNow()`, `bootstrapPull()`, `getStatus()` (`'synced' | 'syncing' | 'offline' | 'pending' | 'needs_reauth'`), `subscribe(listener)`
  - `useI18n()`: `{ locale, setLocale, t(key, params?), formatDate(iso), formatMonth(monthKey), getCategoryLabel(cat) }`

- [ ] **Step 1: Write the failing test in `tests/client/sync-manager.test.ts`**
  Using `fake-indexeddb`, include Review Focus test #2:
  - `test_offline_write_persists_to_indexeddb_and_enqueues_outbox`
  - `test_reconnect_pushes_in_25_op_chunks_and_clears_acked_outbox_items`
  - `test_401_on_sync_preserves_unsynced_outbox_and_sets_needs_reauth` *(Review Focus #2: log 5 offline transactions → mock 401 → verify all 5 stay in `syncOutbox` and status is `needs_reauth` → mock 200 after re-auth → verify all 5 flush)*
  - `test_atomic_batch_writes_goal_contribution_and_linked_transaction_together`
  - `test_pull_applies_remote_upserts_and_soft_delete_tombstones`

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/client/sync-manager.test.ts`
  Expected: FAIL

- [ ] **Step 3: Implement `local-db.ts`, `api-client.ts`, `sync-manager.ts`, and `i18n`**
  Implement Dexie tables, transactional local write + outbox enqueue helpers (for single entities and linked atomic pairs), 25-op chunked push with retry/backoff, `401` graceful pause, pull merge updating `meta.last_synced_at`, online/`visibilitychange`/800ms-debounced auto-sync listeners, and full `uz` / `ru` / `en` dictionaries.

- [ ] **Step 4: Run test to verify it passes**
  Run: `npx.cmd vitest run tests/client/sync-manager.test.ts`
  Expected: PASS (5/5 tests)

- [ ] **Step 5: Commit**
  ```bash
  git add src/client/db src/client/sync src/client/i18n tests/client/sync-manager.test.ts
  git commit -m "feat: add Dexie offline-first store, sync manager, and UZ/RU/EN i18n"
  ```

---

### Task 6: Dual-Character Design System (`Shares Light` & `Slash Dark`), App Shell & Auth UI

**Files:**
- Create: `src/client/styles/tokens.css`, `src/client/styles/global.css`
- Create: `src/client/context/ThemeContext.tsx`, `src/client/context/SessionContext.tsx`
- Create: `src/client/components/ui/Button.tsx`, `Card.tsx`, `Input.tsx`, `Badge.tsx`, `Modal.tsx`, `Tabs.tsx`, `Toast.tsx`, `EmptyState.tsx`
- Create: `src/client/components/layout/AppShell.tsx`, `ReauthModal.tsx`
- Create: `src/client/pages/AuthPage.tsx`, `JoinPage.tsx`
- Create: `src/client/main.tsx`, `src/client/App.tsx`
- Test: `tests/client/theme-and-auth.test.tsx`

**Interfaces:**
- Consumes: `localDb`, `syncManager`, `useI18n`, `/api/auth/*`
- Produces:
  - `useTheme()`: `{ theme, resolvedTheme, setTheme }`
  - `useSession()`: `{ session, isLoading, needsReauth, login, loginPin, registerOwner, logout, refreshSession }`
  - UI primitives adhering strictly to `DESIGN.md` (Light: `#ffffff`/`#f6f6f6`/`#594ff4`/`36px` cards/Manrope) & `DESIGN (1).md` (Dark: `#08080a`/`#040406`/`#121317`/`#cc9166`/Playfair Display ≥28px + Inter/`10px` cards/`1px` `#1c1d22` borders)
  - `AppShell` with responsive desktop top nav + mobile bottom bar + center `+` trigger

- [ ] **Step 1: Write the failing test in `tests/client/theme-and-auth.test.tsx`**
  - `test_theme_toggle_switches_document_data_theme_between_light_and_dark`
  - `test_cached_offline_session_renders_appshell_without_network_call`
  - `test_needs_reauth_renders_pin_reauth_modal_without_unmounting_workspace`
  - `test_owner_signup_displays_six_recovery_codes_before_entering_app`

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/client/theme-and-auth.test.tsx`
  Expected: FAIL

- [ ] **Step 3: Implement tokens, UI primitives, contexts, AppShell, AuthPage & JoinPage**
  Map every design token from `DESIGN.md` and `DESIGN (1).md` into `[data-theme="light"]` and `[data-theme="dark"]` in `tokens.css`; import self-hosted `@fontsource-variable/inter`, `@fontsource-variable/manrope`, and `@fontsource/playfair-display` in `main.tsx` for 100% offline font rendering; implement `AppShell`, `ReauthModal`, `AuthPage` (with Cloudflare Turnstile widget + recovery-code download/copy step + owner password reset tab), and `JoinPage` (`/join/:token` for both new member PIN setup and `reset_pin`).

- [ ] **Step 4: Run test to verify it passes**
  Run: `npx.cmd vitest run tests/client/theme-and-auth.test.tsx`
  Expected: PASS (4/4 tests)

- [ ] **Step 5: Commit**
  ```bash
  git add src/client/styles src/client/context src/client/components/ui src/client/components/layout src/client/pages/AuthPage.tsx src/client/pages/JoinPage.tsx src/client/main.tsx src/client/App.tsx index.html tests/client/theme-and-auth.test.tsx
  git commit -m "feat: build dual-character Shares/Slash design system, AppShell, and Auth/Join UI"
  ```

---

### Task 7: Quick-Entry Expense/Income Sheet & Unified Feed (`Lenta`)

**Files:**
- Create: `src/client/components/transactions/QuickEntryModal.tsx`
- Create: `src/client/pages/FeedPage.tsx`
- Modify: `src/client/App.tsx` (wire `+` modal & `/feed` route)
- Test: `tests/client/feed.test.tsx`

**Interfaces:**
- Consumes: `localDb`, `syncManager`, `evaluateAmountExpression`, `convertMinorToUzs`, `formatMoney`, `useSession`, `useI18n`
- Produces:
  - `<QuickEntryModal open onClose initialTransaction? />`
  - `<FeedPage />`

- [ ] **Step 1: Write the failing test in `tests/client/feed.test.tsx`**
  - `test_quick_entry_evaluates_inline_math_saves_offline_and_supports_undo`
  - `test_foreign_currency_entry_snapshots_active_rate_and_accepts_manual_rate_override`
  - `test_feed_filters_transactions_offline_by_search_category_member_and_payment_tag`
  - `test_member_cannot_edit_or_delete_another_members_transaction_while_admin_can`

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/client/feed.test.tsx`
  Expected: FAIL

- [ ] **Step 3: Implement `QuickEntryModal.tsx` and `FeedPage.tsx`**
  - `QuickEntryModal`: Defaults to `expense`, `UZS`, today, current user; inline math expression input + quick `+000` chip; currency pill (`UZS | USD | RUB | EUR`) revealing collapsible `Kursni o'zgartirish` input when non-UZS; 1-tap monoline Lucide category grid sorted by recent usage; optional `naqd` / `karta` tag; saves optimistically to Dexie + outbox and shows 5-second Undo toast.
  - `FeedPage`: Month selector, instant offline search bar, filter pills (type, category, member, currency, payment tag), date-grouped rows showing original amount + converted UZS equivalent, author badge, and edit/delete drawer respecting RBAC.

- [ ] **Step 4: Run test to verify it passes**
  Run: `npx.cmd vitest run tests/client/feed.test.tsx`
  Expected: PASS (4/4 tests)

- [ ] **Step 5: Commit**
  ```bash
  git add src/client/components/transactions src/client/pages/FeedPage.tsx src/client/App.tsx tests/client/feed.test.tsx
  git commit -m "feat: implement <5s QuickEntryModal and searchable offline FeedPage"
  ```

---

### Task 8: Monthly Analytics Engine & Per-Currency Budgets (`Byudjetlar`)

**Files:**
- Create: `src/shared/analytics.ts`
- Create: `src/client/components/planning/BudgetsTab.tsx`
- Test: `tests/shared/analytics.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `src/shared/money.ts`
- Produces:
  - `computeMonthlySummary(input): MonthlySummary` (income, expense, savingsPortionMinor, netBalance, dailyAverage, prevMonthExpenseDeltaPct, categoryBreakdown, dailySeries, memberBreakdown)
  - `computeBudgetProgress(budget, monthTransactions, activeRates, monthKey, todayIso): BudgetProgress` (`spentMinor`, `limitMinor`, `percentUsed`, `elapsedMonthPct`, `pacingStatus`, `safeDailyAllowanceMinor`)
  - `<BudgetsTab monthKey />`

- [ ] **Step 1: Write the failing test in `tests/shared/analytics.test.ts`**
  Include Review Focus test #5:
  - `test_same_currency_usd_budget_has_zero_fx_drift_when_uzs_rate_jumps_20_percent` *(Review Focus #5: `$500` rent tx vs `$500` USD budget stays `100%` even after USD/UZS moves from 12,500 to 15,000)*
  - `test_mixed_currency_expenses_convert_into_category_budget_currency`
  - `test_pacing_flags_fast_pace_when_spent_exceeds_elapsed_by_more_than_15_percent`
  - `test_monthly_summary_separates_savings_goal_subcaption_while_counting_in_expense`
  - `test_safe_daily_allowance_handles_last_day_of_month_without_divide_by_zero`

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/shared/analytics.test.ts`
  Expected: FAIL

- [ ] **Step 3: Implement `src/shared/analytics.ts` and `src/client/components/planning/BudgetsTab.tsx`**
  Build pure deterministic calculation functions in `analytics.ts`. Build `BudgetsTab` with overall monthly cap card, per-category Plan vs Fact cards with currency badge & pacing bar, `owner`/`admin` budget create/edit modal (with currency picker `UZS | USD | RUB | EUR`), and 1-click "Copy limits from previous month" preserving each category's currency and limit.

- [ ] **Step 4: Run test to verify it passes**
  Run: `npx.cmd vitest run tests/shared/analytics.test.ts`
  Expected: PASS (5/5 tests)

- [ ] **Step 5: Commit**
  ```bash
  git add src/shared/analytics.ts src/client/components/planning/BudgetsTab.tsx tests/shared/analytics.test.ts
  git commit -m "feat: add monthly analytics engine and per-currency BudgetsTab with pacing"
  ```

---

### Task 9: Planning Hub — Debts (`Qarz va nasiya`), Recurring Payments (`Doimiy to'lovlar`) & Savings Goals (`Maqsadlar`)

**Files:**
- Create: `src/client/components/planning/DebtsTab.tsx`, `RecurringTab.tsx`, `GoalsTab.tsx`
- Create: `src/client/pages/PlanningPage.tsx`
- Modify: `src/client/App.tsx` (wire `/planning` route)
- Test: `tests/client/planning.test.tsx`

**Interfaces:**
- Consumes: `localDb`, `syncManager`, `computeAppliedParentMinor`, `BudgetsTab`, `useSession`, `useI18n`
- Produces:
  - `<PlanningPage />` with 4 segmented tabs (`Byudjetlar`, `Doimiy to'lovlar`, `Qarz va nasiya`, `Maqsadlar`)

- [ ] **Step 1: Write the failing test in `tests/client/planning.test.tsx`**
  - `test_cross_currency_debt_payment_freezes_applied_parent_amount_and_optionally_logs_transaction`
  - `test_marking_recurring_bill_paid_with_adjusted_amount_creates_linked_expense`
  - `test_goal_deposit_creates_linked_expense_and_withdraw_creates_linked_income`
  - `test_deleting_goal_contribution_soft_deletes_linked_transaction_atomically`

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/client/planning.test.tsx`
  Expected: FAIL

- [ ] **Step 3: Implement `DebtsTab.tsx`, `RecurringTab.tsx`, `GoalsTab.tsx`, and `PlanningPage.tsx`**
  - `DebtsTab`: Split view for `Men qarzman` (`i_owe`, personal/Uzum Nasiya/loan) and `Menga qarz` (`owed_to_me`); payment modal supports paying in any currency with live editable `applied_parent_amount_minor` preview and checked-by-default `"Asosiy lentaga yozish"` toggle; optimistic update of parent `paid_amount_minor` + atomic batch enqueue.
  - `RecurringTab`: Monthly status groups (Overdue, Due in 5 days, Upcoming, Paid); 1-step `"To'landi"` sheet prefilled with expected amount (editable for variable gas/electricity bills) creating linked `recurring_instances` + `transactions` atomically.
  - `GoalsTab`: Progress cards with % bar & recommended monthly saving to reach `target_date`; Deposit/Withdraw modal supporting any currency with frozen `applied_parent_amount_minor` and automatic linked expense (`cat_savings_deposit`) or income (`cat_savings_withdraw`) transaction.

- [ ] **Step 4: Run test to verify it passes**
  Run: `npx.cmd vitest run tests/client/planning.test.tsx`
  Expected: PASS (4/4 tests)

- [ ] **Step 5: Commit**
  ```bash
  git add src/client/components/planning src/client/pages/PlanningPage.tsx src/client/App.tsx tests/client/planning.test.tsx
  git commit -m "feat: implement PlanningPage with Debts, Recurring Payments, and Savings Goals"
  ```

---

### Task 10: Dashboard (`Asosiy`) & Detailed Monthly Analytics (`Tahlil`)

**Files:**
- Create: `src/client/components/charts/SpendingTrendChart.tsx`, `MonthCalendarGrid.tsx`
- Create: `src/client/pages/DashboardPage.tsx`, `AnalyticsPage.tsx`
- Modify: `src/client/App.tsx` (wire `/` and `/analytics` routes)
- Test: `tests/client/analytics-page.test.tsx`

**Interfaces:**
- Consumes: `computeMonthlySummary`, `computeBudgetProgress`, `localDb`, `useTheme`, `useSession`, `useI18n`
- Produces:
  - `<SpendingTrendChart dailySeries budgetCapMinor? />` (SVG with Slash Gilded Gradient `#ae9357 → #fff0cc → #ae9357` in dark mode and Signal Violet `#594ff4` in light mode, plus dashed ideal pacing line)
  - `<MonthCalendarGrid monthKey dailyTotals onSelectDate />`
  - `<DashboardPage />`, `<AnalyticsPage />`

- [ ] **Step 1: Write the failing test in `tests/client/analytics-page.test.tsx`**
  - `test_analytics_page_switches_display_currency_and_recalculates_kpis`
  - `test_clicking_category_row_or_calendar_day_opens_filtered_transaction_drilldown`
  - `test_own_scoped_member_sees_only_own_totals_and_no_member_breakdown`

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/client/analytics-page.test.tsx`
  Expected: FAIL

- [ ] **Step 3: Implement SVG charts, `DashboardPage.tsx`, and `AnalyticsPage.tsx`**
  - `DashboardPage`: Hero KPI strip (Playfair Display `≥36px` in Dark / Manrope Bold in Light) for Income, Expense (+ savings sub-caption), Net Balance, Safe Daily Allowance; `SpendingTrendChart`; Upcoming recurring bills & active budget alerts; 5 most recent transactions.
  - `AnalyticsPage`: Month navigator (`< Dekabr 2026 >`), display currency pill (`UZS | USD | RUB | EUR`), member filter (for `family` scope), Export PDF / Excel buttons (wired in Task 11), ranked category bars with drill-down drawer, `MonthCalendarGrid` with click-to-inspect day transactions, and member breakdown table.

- [ ] **Step 4: Run test to verify it passes**
  Run: `npx.cmd vitest run tests/client/analytics-page.test.tsx`
  Expected: PASS (3/3 tests)

- [ ] **Step 5: Commit**
  ```bash
  git add src/client/components/charts src/client/pages/DashboardPage.tsx src/client/pages/AnalyticsPage.tsx src/client/App.tsx tests/client/analytics-page.test.tsx
  git commit -m "feat: add DashboardPage, AnalyticsPage, and theme-aware SVG charts"
  ```

---

### Task 11: Client-Side Monthly Report Export (`PDF` with UTF-8 + `Excel .xlsx`)

**Files:**
- Create: `src/client/export/excel-export.ts`, `src/client/export/pdf-export.ts`, `src/client/export/inter-font-base64.ts` (bundled Unicode Inter Regular/Bold subset supporting Uzbek Latin + Cyrillic)
- Modify: `src/client/pages/AnalyticsPage.tsx` (connect Export Excel & Export PDF actions)
- Test: `tests/client/export.test.ts`

**Interfaces:**
- Consumes: `MonthlySummary`, `Transaction`, `Debt`, `SavingsGoal`, `formatMoney`, `useI18n`
- Produces:
  - `buildMonthlyExcelBuffer(input): Uint8Array` & `downloadMonthlyExcel(input): void`
  - `buildMonthlyPdfBytes(input): Uint8Array` & `downloadMonthlyPdf(input): void`

- [ ] **Step 1: Write the failing test in `tests/client/export.test.ts`**
  Include Review Focus test #4:
  - `test_excel_export_contains_four_sheets_with_summary_transactions_debts_and_goals`
  - `test_pdf_export_embeds_unicode_font_and_renders_uzbek_and_cyrillic_without_error` *(Review Focus #4: input contains `"O'ziq-ovqat"`, `"Oilaviy G'azna"`, `"Коммунальные услуги"` → returns valid `%PDF-` `Uint8Array` with embedded custom font registered)*
  - `test_export_respects_own_view_scope_omitting_debts_and_other_members`

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/client/export.test.ts`
  Expected: FAIL

- [ ] **Step 3: Implement `excel-export.ts`, `pdf-export.ts`, and wire into `AnalyticsPage.tsx`**
  - `excel-export.ts`: Uses SheetJS (`xlsx`) client-side to build a 4-sheet workbook (Summary, Full Ledger with original currency + rate + UZS equivalent + note, Active Debts, Savings Goals; for `own` scope exports only Summary + own Transactions).
  - `pdf-export.ts`: Uses `jsPDF` + `jspdf-autotable`, registers the bundled UTF-8 Inter TTF font (`doc.addFileToVFS` / `doc.addFont` / `doc.setFont('Inter')`), renders a crisp monochrome financial ledger header, KPI block, category table, and itemized transaction log. Zero Worker CPU used, 100% offline capable.

- [ ] **Step 4: Run test to verify it passes**
  Run: `npx.cmd vitest run tests/client/export.test.ts`
  Expected: PASS (3/3 tests)

- [ ] **Step 5: Commit**
  ```bash
  git add src/client/export src/client/pages/AnalyticsPage.tsx tests/client/export.test.ts
  git commit -m "feat: add offline client-side Excel (.xlsx) and Unicode PDF monthly report exports"
  ```

---

### Task 12: Family & Settings (`Oila`), PWA Icons/Manifest & End-to-End Verification

**Files:**
- Create: `src/client/pages/FamilyPage.tsx`
- Create: `public/icons/icon-192.svg`, `public/icons/icon-512.svg`, `public/icons/icon-192.png`, `public/icons/icon-512.png`, `public/favicon.svg`
- Modify: `src/client/App.tsx` (wire `/family` route)
- Modify: `vite.config.ts` (finalize PWA manifest name `"Oilaviy G'azna"`, theme colors, Workbox precache globs including `.woff2`)
- Test: `tests/client/family-page.test.tsx`

**Interfaces:**
- Consumes: `localDb`, `syncManager`, `/api/family/*`, `useSession`, `useTheme`, `useI18n`
- Produces:
  - `<FamilyPage />`: Family code copy card, Member list + Invite modal (role `member`/`admin`, `view_scope` `family`/`own`, copyable `/join/<token>` link), `"PIN tiklash"` reset-link action, Custom category manager, Exchange rates panel (CBU rates + manual override + reset-to-CBU), Owner recovery codes regenerator, Theme & Language preferences, Logout button.

- [ ] **Step 1: Write the failing test in `tests/client/family-page.test.tsx`**
  - `test_member_sees_personal_preferences_but_no_admin_member_management_controls`
  - `test_admin_can_toggle_member_view_scope_and_generate_pin_reset_link_but_cannot_remove_owner`
  - `test_manual_exchange_rate_override_updates_local_rates_and_saves_to_api`

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx.cmd vitest run tests/client/family-page.test.tsx`
  Expected: FAIL

- [ ] **Step 3: Implement `FamilyPage.tsx`, PWA icons, and finalize `vite-plugin-pwa` config**
  Ensure Service Worker precaches all `.js`, `.css`, `.html`, `.woff2`, `.svg`, `.png` assets and excludes `/api/*` from navigation fallback so offline startup works identically on iOS Safari, Android Chrome, and Desktop.

- [ ] **Step 4: Run full test suite, typecheck, and production Cloudflare build**
  Run:
  - `npx.cmd vitest run` → Expected: ALL tests PASS
  - `npx.cmd tsc --noEmit` → Expected: 0 type errors
  - `npm.cmd run build` → Expected: Clean Vite client + Worker bundle + generated `sw.js` & `manifest.webmanifest` in `dist/`

- [ ] **Step 5: Commit**
  ```bash
  git add src/client/pages/FamilyPage.tsx src/client/App.tsx public vite.config.ts tests/client/family-page.test.tsx
  git commit -m "feat: add Family & Settings management, PWA icons, and finalize offline build"
  ```