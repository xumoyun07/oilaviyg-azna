# Oilaviy G'azna — Design Specification

**Date:** 2026-12-14  
**Status:** Approved  
**Target Platform:** Web + Offline-First PWA on Cloudflare Free Tier (Multi-Family, Strictly Isolated)

---

## 1. Intent & Why

**Oilaviy G'azna** is a private family finance web application (installable PWA) designed for an Uzbek household to record monthly incomes and daily expenses with minimal friction, and review detailed end-of-month analytics ("where, when, who, and how much").

### Problem Being Solved
Based on our competitive analysis of global leaders (Monarch Money, YNAB, Copilot, Spendee, Money Manager) and local Uzbek solutions (Payme, Click, Uzum Bank, Tejovchi/Hisobchi, #Pulim, Telegram AI bots):
- Payment super-apps (Payme, Click, Uzum) miss cash/bazaar spending, misclassify P2P transfers, cannot combine multiple family members, and clutter the UI with ads/loans.
- Global family trackers (Monarch, Copilot) require paid subscriptions, depend on Western bank sync APIs unavailable in Uzbekistan, or lock families into Apple-only hardware.
- Local trackers and manual apps suffer from outdated/noisy UIs, weak multi-user family collaboration, or broken offline/cross-platform sync.

**Oilaviy G'azna** fills this exact gap: a calm, monochrome, dual-theme fintech PWA tailored to Uzbek family realities (4 linked currencies, *Qarz daftari* & *Uzum Nasiya*, utility bills, savings goals, Uzbek/Russian/English UI) that works seamlessly offline on phones and runs permanently at `$0/month` on Cloudflare.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Frictionless daily logging (<5 seconds):** Enter an expense or income in a few taps, even with zero internet connection (e.g., at a bazaar or in transit).
- **True offline-first PWA:** Full read/write/analytics/export capability offline via IndexedDB + Service Worker, with automatic, idempotent background sync when connectivity returns.
- **Crystal-clear end-of-month details:** Monthly income vs expense vs net balance, spending pace (pacing indicator), category Plan vs Fact, day-by-day calendar/trend drill-down, member breakdown, searchable full ledger, and **PDF + Excel (`.xlsx`)** export.
- **Family-friendly access & roles:** Head of family (`owner`), promotable `admin`s with equal management rights, and `member`s who join via a simple invite link + 4–6 digit PIN (no email verification friction). Default shared family visibility with a per-member toggle to restrict visibility to own entries.
- **4-currency linkage:** Native support for **UZS, USD, RUB, EUR** with automated daily official CBU (`cbu.uz`) rates, manual override capability, and per-transaction historical rate snapshots.
- **Localized UX:** Primary language **Uzbek (Latin)**, secondary **Russian** and **English**, selectable individually per family member.
- **Authentic dual-character design:** Faithful implementation of both user-provided design references — **Shares (Light)** and **Slash (Dark)**.
- **Zero-cost forever hosting (Multi-Family Safe):** Runs entirely inside Cloudflare's Free Tier with zero external BaaS dependencies that auto-pause, supports open registration for multiple independent families with strict tenant isolation (zero cross-family visibility), and protects signup endpoints against spam/bot abuse.

### Non-Goals (Out of Scope for v1)
- Automated bank card / Uzcard / Humo / SMS scraping or Open Banking integrations.
- Double-entry multi-wallet balance reconciliation (user explicitly chose a unified income/expense feed rather than separate cash/card account ledgers).
- Telegram bot, voice-to-expense AI parsing, or Soliq QR receipt scanning (potential Phase 2 enhancements).
- Investment / stock / crypto portfolio tracking.
- SaaS monetization, paid subscription tiers, or public marketing/blog pages (open multi-family registration is supported free of charge).

### Anti-Goals (Failure Modes to Avoid)
- **Visual clutter / broken restraint:** Adding rainbow category icons, emojis, drop-shadow cards, or gradients outside Slash's chart line.
- **Data loss or duplicates during offline sync:** Retrying an offline submission must never duplicate an expense or wipe unsynced entries if a session expires.
- **Hitting Cloudflare Free Tier limits:** Never run heavy PDF/Excel generation or SSR inside a Worker where the 10ms CPU limit could trigger failures.
- **Forced technical friction for family members:** Requiring email verification links or complex passwords for parents/family members.

---

## 3. Technical & Platform Constraints

- **Cloudflare Free Tier Limits (verified):**
  - Workers: `100,000` requests/day, **10 ms CPU time per invocation**, 128 MB memory, 50 subrequests per request.
  - Workers Static Assets: **Unlimited** free static requests & bandwidth (serving the React PWA consumes 0 Worker CPU).
  - Cloudflare D1 (SQLite): `5,000,000` row reads/day, `100,000` row writes/day, `500 MB` per DB (`5 GB` total).
  - Cron Triggers: up to `5` free triggers per account (we use `1` daily cron for CBU exchange rates).
- **Browser Compatibility:** iOS Safari (installed to Home Screen PWA), Android Chrome (installed PWA), modern desktop Chromium/Firefox/Safari.
- **Typography & Script Support:** Full Unicode coverage for Uzbek Latin (including `o'`, `g'`), Russian Cyrillic, and English across UI, charts, and exported PDF/Excel files.

---

## 4. Architectural Approaches Considered & Selected

| Approach | Summary | Trade-offs | Decision |
| :--- | :--- | :--- | :--- |
| **1. React + Vite Offline-First PWA (Workers Static Assets) + Hono API + Cloudflare D1** | Single Cloudflare Worker project (`@cloudflare/vite-plugin`): static SPA/PWA served free via Workers Static Assets; Hono JSON API + Drizzle ORM + D1; Dexie/IndexedDB local-first store & sync engine; browser-side PDF/Excel export; built-in Web Crypto auth. | No SSR (irrelevant for a private app behind login). Zero external services, zero auto-pause risk, UI delivery costs 0 Worker CPU, API calls stay well under 10ms CPU, ideal for offline-first PWA. | **Selected by user** |
| **2. Full-Stack SSR Framework (TanStack Start / SvelteKit + D1)** | Server-rendered pages inside Cloudflare Worker + D1. | Every navigation burns Worker invocations and risks breaching the 10ms Free CPU cap on rich analytics views; harder to run purely offline as a local-first PWA. | Rejected |
| **3. Cloudflare Frontend + Supabase Free (Postgres + Auth)** | Static frontend on Cloudflare with Supabase handling DB & auth. | Supabase Free auto-pauses databases after 7 days of inactivity (breaks "forever without issues"), splits ops across two accounts, and standard email auth complicates invite+PIN onboarding. | Rejected |

---

## 5. Users, Roles, Authentication & Permissions

### 5.1 Role Hierarchy
| Capability | `owner` (Глава семьи) | `admin` (Админ) | `member` (`view_scope: 'family'`) | `member` (`view_scope: 'own'`) |
| :--- | :---: | :---: | :---: | :---: |
| Add / edit / delete own transactions | Yes | Yes | Yes | Yes |
| Edit / delete any family member's transactions | Yes | Yes | No | No |
| View full family feed, dashboard & monthly analytics | Yes | Yes | Yes | Own only |
| Manage categories, monthly budgets, exchange rates | Yes | Yes | Read-only | Hidden / Own only |
| Manage debts (*Qarz / Nasiya*), recurring payments, savings goals | Yes | Yes | View + mark paid / contribute *(agent call)* | Hidden |
| Export monthly PDF / Excel | Full family | Full family | Full family *(agent call: read-only export allowed for `family` scope, own-only for `own` scope)* | Own only |
| Invite / remove members, toggle `view_scope` | Yes | Yes (cannot touch `owner`) | No | No |
| Promote / demote `admin` role | Yes | Yes (cannot demote `owner`) | No | No |
| Delete family / transfer ownership | Yes | No | No | No |

> **Agent call (explicitly marked for review):** Members with `view_scope = 'family'` can mark recurring bills as paid and add contributions to shared savings goals (since family members routinely pay utilities or contribute to a shared goal), while structural creation/deletion of budgets, categories, debts, and members stays with `owner`/`admin`.

### 5.2 Multi-Family Isolation, Authentication & Recovery Flows
- **Strict Tenant Isolation (Multi-Family):**
  - Open self-registration allows any household to create its own independent family space on the same deployed site.
  - Every domain table contains a non-null `family_id` foreign key. All server API handlers and sync endpoints derive `family_id` **exclusively from the verified server session** (never trusting a client-passed `family_id`) and enforce `WHERE family_id = :session.family_id` on every query and mutation. One family can never view, query, or discover another family's existence or data.
  - **Spam & Bot Protection:** Public registration and sign-in endpoints are protected by **Cloudflare Turnstile** (free, unlimited widget verification via Worker siteverify) plus D1-backed IP rate limiting in `auth_attempts` so automated spam cannot exhaust Free Tier D1 quotas.
- **Owner Registration:**
  - Fields: Family name, Owner display name, globally unique Login (email or username, normalized lowercase), Password (min 8 chars), Preferred language (defaults to `uz`).
  - Creates the family workspace with a unique 6-character alphanumeric `family_code`, sets `role = 'owner'`, `view_scope = 'family'`, seeds default localized categories, and generates **6 one-time recovery codes** (displayed once with Copy / Download `.txt` options; stored hashed in `recovery_codes`) so the owner can recover access without any email provider *(agent call)*.
- **Inviting Family Members (Zero-Email Friction):**
  - `owner` or `admin` creates a member entry (Display Name, Role `member` or `admin`, `view_scope` defaulting to `'family'`).
  - Server generates a single-use invite token (`purpose = 'invite'`, valid 7 days) + shareable link (`/join/<token>`).
  - Member opens the link on their phone, chooses a **4–6 digit PIN** (or optional alphanumeric password), and is immediately authenticated.
- **Forgotten PIN & Owner Password Recovery *(Agent Call)*:**
  - **Member forgot PIN / switched phone:** `owner` or `admin` triggers **"PIN tiklash / Сбросить PIN"** on an existing member → creates a single-use 7-day token in `invite_tokens` with `purpose = 'reset_pin'` bound to that existing `member_id`. Opening the link lets the member set a new PIN, immediately revokes all previous sessions for that member, and preserves 100% of their transaction history.
  - **Owner forgot password:** Owner submits Login + any unused one-time recovery code + new password (protected by Turnstile + rate limiter) → resets password, consumes that recovery code, and revokes existing sessions. Owner can regenerate a fresh set of 6 recovery codes anytime from Settings while logged in.
- **Returning Sign-In (New Device / Session Expired):**
  - Owner/Admin can sign in with Login + Password (or `family_code` + Name + PIN if they also set a PIN).
  - Members sign in with `family_code` + Name + PIN.
- **Session & Security Mechanics *(Agent Call)*:**
  - Password/PIN/Recovery-code hashing: Native Web Crypto `PBKDF2-SHA256` with `100,000` iterations (Cloudflare Workers' supported maximum) and a unique 16-byte random salt per secret.
  - Sessions: Opaque 32-byte random token stored hashed (SHA-256) in D1 `sessions` table, delivered via `HttpOnly; Secure; SameSite=Lax` cookie (`30-day` sliding expiration).
  - Brute-force protection (critical for 4–6 digit PINs): D1-backed rate limiter in `auth_attempts` — **5 consecutive failures** per account/IP triggers a **15-minute lockout** (returned with `retry_after` seconds).
  - **Offline Session Continuity:** Client stores non-sensitive profile metadata (`memberId`, `familyId`, `familyCode`, `role`, `viewScope`, `displayName`, `language`, `theme`) in IndexedDB `meta`. When offline, the PWA opens directly into the workspace using local IndexedDB data. If the session cookie has expired once connectivity returns, sync pauses safely (preserving `sync_outbox` intact!) and displays a lightweight PIN/password re-authentication modal; upon success, queued mutations flush automatically.

---

## 6. Functional Modules & Domain Model

### 6.1 Monetary Representation & Multi-Currency Engine
- **Supported Currencies:** `UZS` (default display base), `USD`, `RUB`, `EUR`.
- **Precision (Agent Call):** All monetary values are stored as exact 64-bit `INTEGER`s in minor units (`amount_minor = Math.round(amount * 100)`) across all currencies to eliminate floating-point rounding bugs. Display formatting uses `0` decimal places for `UZS` (`1 250 000 so'm`) and `2` decimal places for `USD`, `RUB`, `EUR` (`$120.50`, `4 500.00 ₽`, `€85.00`).
- **Exchange Rates (`cbu_exchange_rates` + `family_exchange_rate_overrides`):**
  - **Global CBU table (`cbu_exchange_rates`):** Automated daily Cloudflare Cron Trigger (`0 4 * * *` UTC = 09:00 Tashkent) fetches official rates from `https://cbu.uz/uz/arkhiv-kursov-valyut/json/` for `USD`, `RUB`, `EUR` relative to `UZS` (`UZS = 1`) and upserts just **3 global rows** (independent of how many families exist). If `cbu.uz` fails or times out, the worker logs a structured warning and retains the latest stored rates.
  - **Per-Family Overrides (`family_exchange_rate_overrides`):** `owner`/`admin` can manually override any currency's rate solely for their own family (`family_id`, `currency`, `rate_to_uzs`, `updated_at`); manual overrides take precedence for that family until cleared back to CBU auto-sync, and never leak across families.
  - **Snapshot & Backdated Transaction Rule *(Agent Call)*:** When creating a foreign-currency transaction (including backdated entries, which must work offline), the app snapshots the family's currently active rate (`manual` override if set, otherwise latest `cbu` rate cached locally in IndexedDB) into `rate_to_uzs` and computes `uzs_equivalent_minor`. Foreign-currency transaction forms also include a collapsible **"Kursni o'zgartirish / Изменить курс"** input so the user can enter the exact bazaar/bank rate they actually paid. Editing `occurred_on` later preserves the saved `rate_to_uzs` unless explicitly edited by the user, ensuring past months never drift.
  - **Display Currency Toggle:** Users can switch the dashboard/analytics/export display currency (`UZS | USD | RUB | EUR`) at any time; totals convert cleanly from `uzs_equivalent_minor` using the active rate, while each transaction row shows its original currency alongside the converted figure.

### 6.2 Unified Income & Expense Feed (`transactions`)
- Single streamlined ledger for monthly incomes and daily expenses (no multi-wallet balance reconciliation).
- Fields: `id` (UUIDv4), `family_id`, `member_id`, `type` (`'expense' | 'income'`), `amount_minor`, `currency`, `rate_to_uzs`, `uzs_equivalent_minor`, `category_id`, `occurred_on` (`YYYY-MM-DD`), `note` (optional text), `payment_method` (optional lightweight tag: `'cash' | 'card' | null` — *agent call*, lets families optionally filter cash vs card without managing account balances), `source_type` (`'manual' | 'recurring' | 'debt' | 'goal'`), `source_id` (optional FK), `created_at`, `updated_at`, `deleted_at`.
- **Quick-Entry UX (<5 seconds):**
  - Prominent Pill `+` CTA accessible from every screen.
  - Defaults to `Expense`, `UZS`, `Today`, current user.
  - Custom fast amount input supporting inline math (`45000 + 12000`) and quick UZS multiplier chips (`+000` / `ming`).
  - 1-tap monoline category grid (most-recently-used categories surfaced first).
  - Instant optimistic save to IndexedDB + toast with 5-second **Undo**.

### 6.3 Categories (`categories`)
- Seeded on family creation with localized names (UZ / RU / EN) and monoline Lucide icon keys:
  - **Expense defaults:** Oziq-ovqat va bozor (Продукты и базар), Kommunal xizmatlar (Коммуналка), Transport va benzin (Транспорт), Uy-joy va ijara (Жильё и аренда), Sog'liq va dorixona (Здоровье), Ta'lim va kurslar (Образование), Kiyim-kechak (Одежда), Kafe va ovqatlanish (Кафе и рестораны), Aloqa va internet (Связь и интернет), Oila va bolalar (Семья и дети), Qarz va nasiya to'lovi (Долги и рассрочки), **Jamg'arma / Maqsadlar (Накопления / Цели)**, Boshqa xarajatlar (Прочее).
  - **Income defaults:** Oylik maosh (Зарплата), Biznes va qo'shimcha (Бизнес и подработка), Bonus va mukofot (Премии), Jamg'armadan yechish (Снятие из целей), Boshqa daromad (Прочий доход).
- `owner`/`admin` can add, rename, or archive custom categories (archiving preserves historical transactions).

### 6.4 Monthly Budgets & Spending Pacing (`budgets`)
- Monthly limits per category for a given month (`month_key`: `'YYYY-MM'`), plus an optional overall monthly spending cap (`category_id IS NULL`).
- **Per-Budget Currency:** Each budget row stores `limit_minor` and **`currency`** (`'UZS' | 'USD' | 'RUB' | 'EUR'`), freely chosen by `owner`/`admin` per category (e.g., `Oziq-ovqat` in `UZS`, `Ijara` in `$500 USD`).
- **Plan vs Fact Comparison Math:**
  - Transactions recorded in the **same currency** as the category budget sum directly in native `amount_minor` (zero FX drift: a `$500` rent payment against a `$500` rent budget is always exactly `100%`).
  - Transactions recorded in a **different currency** convert into the budget's currency using `tx.uzs_equivalent_minor / active_rate_to_uzs(budget.currency)` so mixed-currency spending in a category still tracks cleanly.
  - Overall monthly cap compares total `uzs_equivalent_minor` converted into the cap's configured currency.
- Supports 1-click **"Copy limits from previous month"** (preserving each category's configured `currency` and `limit_minor`) so setup takes 1 second on the 1st of every month.
- **Pacing Engine:**
  - Compares `% of category budget spent` against `% of month elapsed` (e.g., Day 12 of 30 = `40%`).
  - States: `On track` (neutral/sage), `Fast pace` (spent > elapsed + 15% margin → restrained copper indicator), `Exceeded` (spent > 100% → restrained crimson indicator).
  - Computes **Safe Daily Allowance** = `(remaining_budget) / (remaining_days_in_month)`.

### 6.5 Debts & Installments (`debts`, `debt_payments`) — *Qarz daftari & Uzum Nasiya*
- Supports both informal family/friend debts (*qarz*) and structured installments/loans (*Uzum Nasiya*, bank credits).
- `debts` fields: `id`, `family_id`, `kind` (`'i_owe' | 'owed_to_me'`), `debt_type` (`'personal' | 'installment' | 'loan'`), `counterparty_name`, `title`, `total_amount_minor`, `currency`, `paid_amount_minor`, `installment_months` (nullable), `monthly_payment_minor` (nullable), `due_date` (nullable), `next_payment_date` (nullable), `status` (`'active' | 'settled'`), `note`, timestamps + `deleted_at`.
- `debt_payments` fields: `id`, `family_id`, `debt_id`, `member_id`, `amount_minor`, `currency`, `rate_to_uzs`, **`applied_parent_amount_minor`** (frozen exact credit in the parent debt's currency *(agent call)*), `paid_on`, `linked_transaction_id` (nullable), `note`, timestamps + `deleted_at`.
- **Cross-Currency Debt Payment Rule *(Agent Call)*:** A debt in `USD` can be paid in `UZS` (or any of the 4 currencies). When payment currency differs from debt currency, the UI auto-calculates `applied_parent_amount_minor` using active exchange rates and lets the user adjust it before saving (matching actual exchange-office rate). Because `applied_parent_amount_minor` is frozen on the child row, future FX changes never un-settle a paid debt.
- Recording a payment offers a checkbox **"Asosiy lentaga yozish" / "Записать в основную ленту"** (checked by default) so paying a Nasiya installment automatically appears in that month's expenses (or receiving repaid debt appears as income).

### 6.6 Recurring Mandatory Payments (`recurring_payments`, `recurring_instances`)
- Covers monthly/weekly/yearly obligations: gaz, elektr, suv, internet, ijara, bog'cha, maktab, repetitor, mobil aloqa.
- `recurring_payments` (template): `id`, `family_id`, `title`, `category_id`, `expected_amount_minor`, `currency`, `frequency` (`'monthly' | 'weekly' | 'yearly'`), `day_of_month` (1–31), `is_active`, timestamps + `deleted_at`.
- `recurring_instances` (monthly occurrence status): `id`, `family_id`, `recurring_id`, `period_key` (`'YYYY-MM'`), `status` (`'pending' | 'paid' | 'skipped'`), `actual_amount_minor`, `paid_on`, `paid_by_member_id`, `linked_transaction_id`, timestamps.
- Monthly checklist displays **Overdue**, **Due within 5 days**, **Upcoming**, and **Paid**. Tapping **"To'landi" (Mark paid)** opens a 1-step confirm sheet allowing quick adjustment of the actual amount (crucial for variable utility bills!) and logs the linked expense transaction.

### 6.7 Savings Goals (`savings_goals`, `goal_contributions`)
- Shared family targets (e.g., Ta'til, Remont, Avtomobil, Zaxira jamg'armasi).
- `savings_goals`: `id`, `family_id`, `title`, `target_amount_minor`, `current_amount_minor`, `currency`, `target_date` (nullable), `status` (`'active' | 'completed' | 'archived'`), timestamps + `deleted_at`.
- `goal_contributions`: `id`, `family_id`, `goal_id`, `member_id`, `direction` (`'deposit' | 'withdraw'`), `amount_minor`, `currency`, `rate_to_uzs`, **`applied_parent_amount_minor`** (frozen credit/debit in the goal's currency, following the same cross-currency rule as `debt_payments` *(agent call)*), `contributed_on`, `linked_transaction_id`, `note`, timestamps + `deleted_at`.
- **Main-Feed Ledger Integration (User Decision):**
  - Every `deposit` into a savings goal **automatically creates a linked `expense` transaction** (`source_type = 'goal'`, `source_id = goal_contribution.id`, category = *"Jamg'arma / Накопления"*) in the main feed, reducing the month's remaining cash balance.
  - Every `withdraw` from a savings goal **automatically creates a linked `income` transaction** (`source_type = 'goal'`, category = *"Jamg'armadan yechish / Снятие из целей"*), returning the funds to the monthly balance.
  - Deleting a goal contribution soft-deletes its linked transaction atomically in the same Dexie / D1 batch (and vice versa).
- Displays progress %, remaining amount, and recommended monthly contribution needed to hit `target_date`.

### 6.8 Detailed Monthly Analytics & Export (PDF / Excel)
- **Analytics Screen (Month Drill-Down):**
  - Month navigator (`< Dekabr 2026 >`) + Display Currency switcher (`UZS | USD | RUB | EUR`) + Member filter pill (`Hammasi` or specific family member, when `view_scope = 'family'`).
  - **KPI Strip:** Total Income, Total Expense (with a quiet sub-caption showing how much of it went into Savings Goals), Net Remaining Balance, Daily Average Spend, and Month-over-Month delta (`%`).
  - **Daily Spending Trend & Pacing Chart:** Cumulative spend vs ideal linear budget pace across days 1..31 (rendered with **Gilded Gradient** stroke in Slash Dark and **Signal Violet** stroke in Shares Light).
  - **Category Breakdown:** Sorted horizontal bars showing exact spend, `%` share, Plan vs Fact status, and MoM change. Clicking any category drills down into its filtered transactions.
  - **Day-by-Day Calendar View:** Monthly grid displaying daily spend totals; tapping any day shows the exact list of purchases made that day.
  - **Member Contribution & Spend Breakdown:** Side-by-side summary per family member (for `family` scope).
  - **Searchable Ledger:** Instant client-side search (works offline!) by note, category, amount, member, currency, payment tag, or date range.
- **Client-Side Monthly Export (0 Worker CPU, Works Offline):**
  - **Excel (`.xlsx`):** Multi-sheet workbook:
    1. `Xulosa / Сводка` — KPIs, category totals, Plan vs Fact, member breakdown.
    2. `Operatsiyalar / Операции` — Full ledger (Date, Type, Category, Member, Original Amount, Currency, Rate, UZS Equivalent, Payment Tag, Note).
    3. `Qarzlar / Долги` — Active debts & installments snapshot.
    4. `Maqsadlar / Цели` — Savings goals snapshot.
  - **PDF Report:** Clean, executive monochrome ledger layout matching the app's editorial precision, **with embedded UTF-8 Unicode font (Inter)** so Uzbek Latin (`o'`, `g'`) and Russian Cyrillic render with 100% fidelity (never corrupted Latin-1 glyphs).

---

## 7. Offline-First & Synchronization Architecture

### 7.1 Local Storage & App Shell
- **Service Worker (`vite-plugin-pwa` / Workbox):** Precaches HTML shell, JS/CSS bundles, self-hosted fonts (Manrope, Inter, Playfair Display), and PWA manifest/icons. Domain data is read exclusively from IndexedDB and synchronized via explicit `/api/sync/*` calls (never cached by Service Worker HTTP rules), eliminating stale-cache conflicts completely.
- **IndexedDB (`Dexie.js`):** Mirrors all family tables locally plus:
  - `sync_outbox`: `{ op_id (UUIDv4), entity_type, entity_id, action ('upsert' | 'delete'), payload, client_updated_at, created_at, status ('pending' | 'failed'), error_message }`.
  - `meta`: `{ key, value }` storing `last_synced_at`, `session_cache`, `ui_theme`, `display_currency`.

### 7.2 Sync Protocol
- **Write Path:** Every user action writes to IndexedDB inside a Dexie transaction (updating the local table + appending to `sync_outbox`). UI reflects changes immediately via reactive queries (`useLiveQuery`).
- **Push (`POST /api/sync/push`):**
  - Sends pending outbox operations in chunks of **≤25 operations per request** (staying well within D1's 50-query subrequest limit and 10ms Worker CPU budget).
  - Server enforces idempotency via `sync_processed_ops (op_id PRIMARY KEY, family_id, processed_at)` so network retries never duplicate writes.
  - Server validates actor role & `view_scope` per operation (e.g., a `member` cannot edit another member's transaction or modify budgets; unauthorized ops return structured `rejected` status without failing valid ops in the batch).
  - **Conflict Resolution:** Per-record **Last-Write-Wins** using `updated_at` timestamps + `deleted_at` tombstones (soft deletes propagate cleanly to all devices). For additive parent totals, server recomputes `debts.paid_amount_minor = SUM(applied_parent_amount_minor)` across non-deleted `debt_payments` and `savings_goals.current_amount_minor = SUM(CASE WHEN direction = 'deposit' THEN applied_parent_amount_minor ELSE -applied_parent_amount_minor END)` across non-deleted `goal_contributions`, automatically updating `status` (`active` ↔ `settled`/`completed`) so concurrent offline payments by two family members **never overwrite each other** and FX rate changes never un-settle a paid debt!
  - **Atomic Linked Operations:** When a recurring payment confirmation, debt payment, or savings goal contribution creates/deletes a linked `transaction`, both records are written in a single Dexie transaction and pushed together in the same `/api/sync/push` batch.
- **Pull (`GET /api/sync/pull?since=<iso_cursor>`):**
  - Returns all records in the family where `server_updated_at > since` (including `deleted_at` tombstones), strictly scoped by the requester's `view_scope` (`own` receives only their own transactions + categories + rates).
  - On first login on a new device (`since` omitted), performs a full bootstrap snapshot pull.
- **Sync Triggers & UI Feedback:**
  - Triggers: App startup, `online` browser event, `visibilitychange` (returning to app), debounced `800ms` after local writes when online, and manual Sync button.
  - Header displays a quiet monochrome status pill: synced (subtle dot) / `N kutilmoqda` (pending count) / `Oflayn` (offline mode) / `Qayta kirish kerak` (if session expired while offline, with outbox preserved).

---

## 8. Dual-Character UI/UX Design System

Both themes obey strict **98% monochrome discipline**, **zero drop shadows on cards/buttons**, **monoline 1.5–2px icons (`lucide-react`)**, **zero emojis**, and `font-variant-numeric: tabular-nums` for all financial figures. Theme preference (`light` / `dark` / `system`) switches a root `data-theme` attribute, swapping **colors, typography roles, border radii, and chart accents** together:

### 8.1 Light Theme — *Shares* (`[data-theme="light"]`)
- **Identity:** Clinical porcelain fintech workspace where one vivid violet marks deliberate actions.
- **Surfaces:** Page `#ffffff` (Porcelain), Cards/Panels `#f6f6f6` (Cloud — elevation through tint, no borders or shadows), Hairlines `#e7e7e7` / `#b0b0b0`, Inverted dark footer/drawer `#1f1f1f`.
- **Text:** Primary `#1f1f1f` (Inkstone), Secondary `#5d5d5d` (Slate), Muted `#888888` (Smoke).
- **Accent:** Signal Violet `#594ff4` — reserved exclusively for primary pill CTAs, active nav states, active filter pills, and chart stroke.
- **Typography:** Geometric sans (**Manrope** / **Inter** as web-safe Cyrillic+Uzbek substitute for Aeonik) at weights `500` (body/UI) and `700` (headings/KPI figures); uppercase section eyebrows at `13–14px` with `0.075em` letter-spacing.
- **Geometry:** Generously soft cards (`36px` radius desktop / `24px` mobile), `16px` inputs/accordions, `99px` full-pill buttons & tags.

### 8.2 Dark Theme — *Slash* (`[data-theme="dark"]`)
- **Identity:** Midnight vault with gilded ledger lines — editorial serif gravitas paired with crisp dark tables.
- **Surfaces:** Page `#08080a` (Obsidian/Void), Cards `#040406` (Onyx), Elevated panels/inputs `#121317` (Carbon), Hairline `1px` structural borders `#1c1d22` (Graphite) & `#2e3038` (Slate).
- **Text:** Headings/Primary emphasis `#ffffff` (Paper White), Body `#e2e3e9` (Bone — prevents eye strain), Secondary `#9194a1` (Fog), Muted `#5e616e` (Ash).
- **Accents:**
  - Scarce primary CTA: Paper White `#ffffff` pill fill with `#000000` text (at most one per viewport).
  - Editorial punctuation: Copper `#cc9166` exclusively for category eyebrows, active tags, and editorial links.
  - Financial charts: **Gilded Gradient** (`linear-gradient(103deg, #ae9357, #fff0cc 40%, #ae9357 70%)`) exclusively for trend line strokes.
- **Typography (Serif/Sans Collision):** **Playfair Display** (Cyrillic+Uzbek substitute for Ivy Presto) strictly for headings and hero financial KPI numbers `≥28px` (`400`/`500`, `0.01em` tracking); **Inter** for all UI text, tables, inputs, and buttons (`12–20px`).
- **Geometry:** Crisp `10px` card radius, `9999px` full-pill buttons/inputs/tags, `2px` nav underline, compact table rows separated by `1px` `#1c1d22` dividers.

### 8.3 Semantic Finance Tokens (Restrained Across Both Themes)
- **Income / Positive delta:** Muted sage green (`#1a8a6e` light / `#6db89a` dark border & text).
- **Pacing warning:** Muted amber (`#b45309` light) / Copper (`#cc9166` dark).
- **Overspend / Deficit:** Restrained crimson (`#c23b3b` light / `#d97777` dark) — used only for small status badges and negative delta text, never full card fills.

### 8.4 Navigation & Responsive Shell
- **Desktop (`≥1024px`):** Clean sticky top bar (`max-width: 1216px` centered content) with Brand mark, 5 primary destinations (**Asosiy**, **Lenta**, **Rejalashtirish**, **Tahlil**, **Oila**), sync status pill, currency pill, theme toggle, language switcher, and primary `+ Qo'shish` pill button.
- **Mobile (`<1024px`):** Compact header (month/sync/theme) + bottom navigation bar with 4 tabs (**Asosiy**, **Lenta**, **Reja**, **Tahlil**) and a prominent center `+` pill action button; **Oila & Sozlamalar** accessible from the top-right profile avatar.
- **Rejalashtirish (Planning) Hub:** Clean segmented tabs inside one focused destination for **Byudjetlar**, **Doimiy to'lovlar**, **Qarz va nasiya**, and **Maqsadlar** — keeping top-level navigation calm and uncluttered.

---

## 9. Internationalization (`UZ` / `RU` / `EN`)

- Languages: `uz` (Uzbek Latin — default), `ru` (Russian), `en` (English).
- Stored in each member's profile and cached locally so every member reads the interface in their own language independently.
- Default seeded categories store localized display labels (or `i18n_key`) so switching languages translates built-in categories automatically while keeping custom user-created category names intact.
- Dates & numbers formatted consistently per locale with space thousand-separators (`12 450 000 so'm`).

---

## 10. Cloudflare Infrastructure, Deployment & Observability

- **Single Worker Deployment:** Built with `@cloudflare/vite-plugin` + Hono + Workers Static Assets (`not_found_handling: "single-page-application"`, `run_worker_first: ["/api/*"]`).
- **Database:** Single Cloudflare D1 database managed with Drizzle ORM schema & SQL migrations (`drizzle/`). All queries parameterized and indexed on `(family_id, server_updated_at)` and `(family_id, occurred_on)` to keep D1 row reads minimal.
- **Cron Trigger:** Daily schedule (`0 4 * * *`) calling the `scheduled()` Worker handler to refresh global `cbu_exchange_rates` (3 rows: USD, RUB, EUR) from `cbu.uz` in D1.
- **Bot & Spam Protection:** Cloudflare Turnstile (free tier) verifying public registration, sign-in, and password-recovery endpoints via server-side siteverify (configured with Cloudflare's official always-pass test keys in local development and real site/secret keys via Workers Secrets in production).
- **Observability (per Cloudflare Workers defaults):**
  - `observability.enabled: true` and `observability.traces.enabled: true` in Wrangler/Cloudflare config.
  - Structured JSON logs on errors, sync batch summaries, and cron runs (strictly excluding PINs, passwords, session tokens, and private financial notes).
  - Current `compatibility_date` and synced `wrangler types`.

---

## 11. What's Left to the Builder

The builder has full freedom to choose:
- Concrete directory layout (e.g., `src/client/`, `src/server/`, `src/shared/`).
- Client-side router (`react-router` client mode, `wouter`, or `@tanstack/react-router`).
- Chart implementation (thin custom SVG charts are encouraged for exact Gilded Gradient rendering and minimal offline bundle size, or `recharts`).
- Specific browser-side Excel (`xlsx` / `write-excel-file` / `exceljs`) and PDF (`jsPDF` + `jspdf-autotable` with bundled Inter TTF subset) packages.
- Unit & integration test structure (Vitest + Cloudflare Workers Vitest pool / Miniflare + Dexie fake-indexeddb for offline sync tests).
- Self-hosted font bundling strategy (`@fontsource-variable/inter`, `@fontsource-variable/manrope`, `@fontsource/playfair-display` so fonts work 100% offline in the PWA!).
