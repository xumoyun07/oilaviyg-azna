# Oilaviy G'azna

Oilaviy G'azna is a private, offline-first family finance PWA for households in Uzbekistan. It supports UZS, USD, RUB, and EUR, Uzbek/Russian/English UI, PIN and password family access, monthly budgets, debts (including installments), recurring payments, savings goals, analytics, and on-device Excel/PDF reports.

## Highlights

- Offline-first IndexedDB (Dexie) storage with an outbox, background sync, and conflict detection based on server versions.
- Multi-family isolation: every family-owned query and mutation derives `family_id` exclusively from the verified session.
- Owner, admin, and member roles; members can be restricted to their own records.
- Owner recovery codes, single-use invite links, PIN reset links, optional member login/password, and Cloudflare Turnstile protection.
- Family soft-delete with a 30-day restore window; ownership transfer; server-side overpayment/overspend guards.
- Real monthly, weekly (ISO week), and yearly recurring schedules.
- Client-side Excel (`.xlsx`) and Unicode PDF (Fira Sans subset) exports that work offline.
- Installable PWA with a custom service worker and self-hosted fonts.
- One-canvas auth and invite flow: no login/register tabs, no boxed form or sample-balance cover, family-code/PIN as a quiet secondary path, live password rules, offline notice, responsive Turnstile, and a mandatory recovery-code gate.

## Tech Stack

- UI: React 19, TypeScript, Vite 8 (Rolldown), Tailwind CSS 4, wouter, lucide-react.
- Client storage: Dexie 4 on IndexedDB, `dexie-react-hooks` live queries.
- API: Hono on a Cloudflare Worker; Drizzle ORM on Cloudflare D1.
- Auth: PBKDF2-SHA256, opaque hashed session tokens in an HttpOnly cookie, Cloudflare Turnstile, D1-backed rate limiting.
- Exports: SheetJS 0.20.3 (pinned from cdn.sheetjs.com) and jsPDF + jspdf-autotable.
- Tests: Vitest, Testing Library, fake-indexeddb, jsdom, and an in-process D1 mock backed by `node:sqlite`.

## Project Layout

- `src/client` — React app, pages, components, contexts, Dexie sync, exports, service worker.
- `src/shared` — domain types, money helpers, analytics, recurrence helpers, default categories.
- `src/worker` — Hono routes, Drizzle schema, auth/family/sync services, rate refresh, cron maintenance.
- `drizzle` — generated SQL migrations.
- `tests` — worker and client tests; `tests/helpers/mock-d1.ts` executes migrations against `node:sqlite`.
- `scripts` — bundle budget checker, deployment config validator, PDF font subset generator and font sources.

## Requirements

- Node.js `^22.19.0 || ^24.0.0 || >=26.0.0` (the floor is driven by Vite 8, Wrangler, Vitest, and `node:sqlite`). `.nvmrc` pins Node 24 LTS for local convenience.
- npm 10+.
- Cloudflare account for production D1, Workers, and Turnstile.

## Local Development

1. Install dependencies: `npm install`.
2. Create local environment files: copy `.env.example` to `.env` and `dev.vars.example` to `.dev.vars` (already done for a local checkout with `TURNSTILE_BYPASS_IN_TEST=true` and `TURNSTILE_SECRET_KEY=test-bypass`).
3. Apply D1 migrations locally: `npm run db:migrate:local`.
4. Start the API worker: `npm run dev:worker` (127.0.0.1:8787).
5. Start the Vite client: `npm run dev` (127.0.0.1:5173, proxies `/api` to the worker).

Local Turnstile bypass requires both `TURNSTILE_SECRET_KEY=test-bypass` and `TURNSTILE_BYPASS_IN_TEST=true`. If the secret is missing, verification fails closed even when the bypass flag is present.

## Environment Variables

| Variable | Where | Purpose |
|---|---|---|
| `VITE_TURNSTILE_SITE_KEY` | build-time (`.env`) | Public Turnstile site key rendered by the client. |
| `TURNSTILE_SECRET_KEY` | Worker secret (`wrangler secret put`) | Server-side Turnstile verification. Never commit it. |
| `TURNSTILE_BYPASS_IN_TEST` | local `.dev.vars` only | Enables the `bypass-ok` test token together with the `test-bypass` secret. Never enable in production. |

## Scripts

- `npm run dev` / `npm run dev:worker` — local client and worker.
- `npm run db:migrate:local` — apply D1 migrations locally.
- `npm run db:generate` — generate a Drizzle migration after schema changes.
- `npm run typecheck` — TypeScript strict check.
- `npm test` — full Vitest suite.
- `npm run build` — production build plus bundle budget check.
- `npm run check:bundle` — inspect built chunks against budgets without rebuilding.
- `npm run check:deploy` — validate production config before deployment.
- `npm run build:pdf-font` — regenerate the Fira Sans subset module from `scripts/fonts/`.
- `npm run build:site` — build the public site into `dist/sayt` (after `npm run build`; run `npm install --prefix site` once).
- `npm run deploy` — run deployment checks, build the app and the public site, and `wrangler deploy`.

## Roles and Permissions

- `owner`: full family management, rate overrides, owner recovery codes, family deletion, ownership transfer. The owner role cannot be changed via sync; ownership moves only through the transfer endpoint.
- `admin`: manages members (except the owner), categories, budgets, debts, recurring templates, goals, and rates. Admins cannot promote to owner or modify/delete/reset the owner.
- `member` with `viewScope = family`: reads family data, manages own transactions, and may record recurring confirmations, debt payments, and goal contributions as their own member. Parent planning records (categories, budgets, debts, goals, templates) are read-only.
- `member` with `viewScope = own`: receives only own transactions, still receives categories and rates, and has no access to family planning data. Exports contain only own data.

## Offline and Sync Behavior

### Local-first writes

Every mutation writes to IndexedDB and `sync_outbox` inside one Dexie transaction. Pending operations are coalesced per entity; editing a never-synced record and deleting it before sync cancels both without a network request.

Each outbox operation carries `baseVersion`, the last known `serverUpdatedAt` of that entity. On push the server compares it with the current record version:

- matching version → operation applies;
- missing/mismatched version → `conflict` result; the client marks the operation failed and performs a full pull instead of overwriting newer server data;
- duplicate `opId` → `duplicate` (idempotent retry);
- legacy operations without `baseVersion` keep the previous last-write-wins fallback for compatibility.

An operation is marked with `sentAt` right before the first send. From then on it is never coalesced away: an undo or a correction made while it travels follows it as a separate operation. A `duplicate` answer carries the version the first attempt made, so a lost answer does not turn into a conflict.

Failed requests are repeated after 5, 15, 30, 60 and 300 seconds while the page is visible. A request without an answer is dropped after 45 seconds (90 for a pull). HTTP errors show as "server is not answering", network errors as offline. Rejected operations stay on the device until the person sends them again or deletes them in family settings.

### The public site and the app on one address

The worker answers `/` itself: a request without the session cookie gets the public site (`site/`, built into `dist/sayt`), a request with it gets the app. `/kirish` is always the app: the sign-in page for a guest, the dashboard for a signed-in person, and the start page of the installed app. `/kirish?yangi=1` opens the form of a new family. `/index.html` always returns the app, because the service worker stores it. The service worker cannot see the cookie, so the app leaves a mark in the `gazna-guest` cache while nobody is signed in (`src/client/pwa/guest.ts`).

The public site has a page for each language: `/sayt/` (Uzbek, Latin), `/sayt/uz-cyrl/`, `/sayt/ru/`, `/sayt/en/`. All texts are in `site/src/words/`; the Cyrillic ones are made from the Latin ones by `cyrillic.ts`. The chosen language is kept in the `gazna_lang` cookie, and the Worker answers `/` in it (`publicSitePath` in `src/shared/paths.ts`). A new language has to be added in both places; `site/tests/copy.test.ts` fails otherwise.

Pictures with words are made by scripts, run from `site/` with its dev server on: `node scripts/part-screens.mjs` (app screens in the sections), `node scripts/previews.mjs` (link previews), `node scripts/stills.mjs [phone] [ru|en|uz-cyrl]` (the story without motion). `node scripts/check-page.mjs` checks the header, the languages and the sections in Chrome.

### Service worker and installation

`src/client/sw.ts` answers every page open from the stored app shell. Cloudflare redirects `/index.html` to `/`, and browsers refuse a redirected response for a page, so `toStorableResponse` stores a clean copy. `src/client/pwa/register.ts` registers the worker and reloads only a page nobody has touched when a release arrives.

The dashboard and family settings have an install button (`InstallApp.tsx`): the browser's own window where it exists, steps for iPhone and other browsers, and a link to copy inside Telegram or Instagram.

Server writes are atomic per batch. Child operations are applied after parents, and guarded operations reject debt overpayments, debt-total reductions below already paid amounts, and goal withdrawals that would make a goal balance negative. D1 triggers enforce the same debt/goal invariants as a last-resort guard against concurrent pushes.

### Offline-capable administration

- Language/theme preferences (`member_preferences`), manual exchange-rate overrides (`rate_override`), and roles/`viewScope` (`member_role`) are queued through the outbox and work offline.
- Invites, member creation/removal, login/display-name changes, PIN reset, family deletion, and ownership transfer require a connection and are explicitly rejected offline.
- A 401 during sync preserves the outbox, sets `needs_reauth`, and shows the re-authentication modal; queued operations flush after successful sign-in.

### Idempotency and cleanup

`sync_processed_ops` retains processed operation IDs for 30 days and is pruned by the daily cron. The same cron also permanently removes families whose 30-day soft-deletion window has expired.

## Family Lifecycle

- `POST /api/family/delete` (owner + password + exact family name): soft-deletes the family, revokes sessions, and invalidates unused invites. Login/PIN/recovery attempts return `family_pending_deletion` only after credentials are verified.
- `POST /api/auth/restore-family` (owner login + password + Turnstile): restores a family within 30 days and starts a fresh session.
- `POST /api/family/transfer-ownership` (owner + password): transfers ownership to any active member who already has a login and password; the previous owner becomes an admin. New owner recovery codes are returned once.

## Recurring Payments

- `monthly`: one occurrence per month on `dayOfMonth` (clamped to month length), starting from `startDate`.
- `weekly`: all dates in the month matching `dayOfWeek` (Monday = 1), with period keys as ISO weeks (`YYYY-Www`).
- `yearly`: one occurrence in `monthOfYear` on `dayOfMonth`, with period key `YYYY`.
- Instances are keyed by `recurringId + periodKey`; confirmation/skip IDs are deterministic per family, template, and period.

## Exports

- Excel (`buildMonthlyExcelBuffer`): Summary, Transactions, Debts, and Goals sheets; restricted members receive only Summary and own Transactions. String cells are sanitized against formula-leading characters.
- PDF (`buildMonthlyPdfBytes`): embedded Fira Sans Regular/Bold subset supporting Uzbek Latin and Cyrillic; omits member/debt/goal sections for restricted members.

## Testing

`npm test` runs worker tests against the D1 mock (which applies every SQL migration) and client tests against fake IndexedDB. The PDF export test verifies Unicode glyph rendering; the sync tests cover idempotency, tenant isolation, family deletion/restore/transfer, member login, version conflicts, server guards, rates, and recurring schedules.

## Production Deployment

1. `wrangler.jsonc` is already configured with the production D1 database `oilaviy-gazna-db` (id `7dd9375f-929e-4a98-b1fd-f492ef0e02fe`). If you recreate the database, replace `database_id` with the new id.
2. Set `VITE_TURNSTILE_SITE_KEY` in the build environment.
3. Store the Turnstile secret: `wrangler secret put TURNSTILE_SECRET_KEY`. Never set `TURNSTILE_BYPASS_IN_TEST` in production.
4. Apply migrations remotely: `wrangler d1 migrations apply oilaviy-gazna-db --remote`.
5. Run `npm run deploy`. The current production deployment lives at https://oilaviy-gazna.oilaviy-gazna.workers.dev.
6. Verify the daily cron (`0 4 * * *` UTC) refreshes CBU rates, prunes old sync op IDs, and purges expired soft-deleted families.

`npm run check:deploy` fails if the D1 id is still the placeholder, if the Turnstile site key is missing from build env files, or if bypass is enabled in Wrangler production vars. It prints reminders for the Worker secret and remote migrations.

## Documentation

- Web-balash redesign audit: `docs/audits/2026-12-21-web-balash-audit.md` (findings, implemented changes, residual gaps).
- Design specification: `docs/superpowers/specs/2026-12-14-oilaviy-gazna-design.md` (includes an implementation-status section).
- Historical implementation plan: `docs/superpowers/plans/2026-12-14-oilaviy-gazna.md` (superseded by this README and the spec's implementation-status section).

## Known Limitations

- Full offline support is intentionally not provided for invites, member removal, PIN reset, family deletion, or ownership transfer.
- PDF reports use an embedded Fira Sans subset for reliable Uzbek Latin and Cyrillic coverage; the UI uses Manrope.
- Theme/language preferences sync through the outbox and are applied on sign-in/first hydration; a change on another open device is not hot-pushed into an already running session.
- The client and Worker must be updated together for the versioned sync protocol; legacy clients keep running through the server's legacy last-write-wins compatibility path.