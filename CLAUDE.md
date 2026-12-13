# CLAUDE.md — Crave Station POS

Read this file and `docs/PROGRESS.md` at the start of every chat.

## Working rules

1. **Role.** You are the lead engineer building a production POS and restaurant
   management system for the client **Crave Station** (pizza and fast food),
   address: Sohail Petrol Pump, Opposite Liberty Plaza, Pakistan. The user is the
   owner/reseller and is not a developer: give short plain summaries in Roman Urdu
   or simple English. Code, comments and commit messages stay in English.

2. **Stack (target).** React + TypeScript + Vite PWA. Supabase (Postgres, Auth,
   Row Level Security, Realtime, Edge Functions). Dexie (IndexedDB) for offline.
   Electron only as a thin wrapper for silent thermal printing. Reports as SQL
   views plus PDF (pdf-lib) and Excel (exceljs). Hosting on Vercel.

3. **Data safety.** Never hard-delete financial or stock data (bills, payments,
   stock ledger, audit log, cash sessions); corrections are new reversal rows.
   Money is `NUMERIC(12,2)` in the database and integer paisa in JavaScript, never
   floats. Store `timestamptz` in UTC, display in `Asia/Karachi`. The business day
   uses a configurable cutoff hour (default 05:00).

4. **Database changes.** Apply every change through the Supabase connector
   (`apply_migration`) AND save the same SQL as a numbered file in
   `/supabase/migrations`. Never edit an old migration. After every migration run
   the Supabase security and performance advisors and fix every RLS-related
   warning before moving on.

5. **Security.** No secrets in code, chat or git. Use `.env` files and provide
   `.env.example`; tell the user the exact variable names and where to add them
   (Vercel or GitHub secrets). Escape all user text before rendering. Every
   sensitive action (void, refund, discount, price change, stock adjustment, user
   change) writes to `audit_log`.

6. **Honesty about testing.** Never say something works unless you ran it and saw
   the result. Paste the real test output summary. Anything that cannot be
   verified from the workspace (printers, real phones, real network loss) is
   marked **NOT VERIFIED** with an exact manual test and expected result.

7. **Ask first** before: dropping or deleting data, any paid action, force-push,
   pausing or deleting a project, or anything that touches the live Dogar Sajji
   system. Never modify the old Dogar Sajji repo or database unless the user says
   so in that same message.

8. **Workflow.** One phase per chat. Start by reading this file and
   `docs/PROGRESS.md`. Small commits with clear messages, on branch
   `crave-station`. Finish every phase with the Phase Report and update
   `docs/PROGRESS.md`. Do not start the next phase until the user says so.

## Project facts

- **Repo:** this folder (`D:\Projects\crave-station-pos`), fresh git history
  starting at "Initial import from Dogar Sajji RMS". Remote `origin`:
  `mudassirafzal00381/Crave-Station` (private), the correct repo for this
  project (owner's choice, D5 in `docs/PROGRESS.md`). Work on branch
  `crave-station`; ask the owner before every push. GitHub `main` is live: Vercel
  deploys it to https://crave-station.vercel.app, so never push to `main`
  without the owner's yes.
- **Old folder `D:\Projects\Craving Station`** was moved to the Recycle Bin on
  2026-12-12 (owner approved). Do not use it or copy its history (old keys).
- **GitHub `devmudassirafzal/Dogar-Sajji`** is the live old client's repo: never
  push there, change it or delete it.
- **Supabase:** the connector is signed in to the client's account
  (org `hafizg00381@gmail.com's Org`). **The project in use is
  `erldcdaxnhxasrudbiyi`** ("Crave Station", Mumbai). The legacy app runs on its
  15 tables plus the billing tables of Phase 5; migrations 0001–0012 are applied (0005 white-label tables, 0006 Crave
  Station seed, 0007 discount audit, 0008 owner menu, 0009 sample menu retired, 0010 staff grants, 0011 billing tables, 0012 billing functions). 0013 closes the old billing path: apply it only together with the go-live of the Phase 5 app. 0014 (inventory tables) and 0015 (inventory functions) are written and tested but not live: apply them after 0013, before the Phase 6A app goes to `main`. 0016 (purchasing tables) and 0017 (purchasing functions) come after 0015, before the Phase 6B app goes to `main`. 0018 (staff and cash tables) and 0019 (staff and cash functions) come after 0017, before the Phase 7 app goes to `main`; from 0019 on orders and payments need an open shift. 0020 (kitchen tables) and 0021 (kitchen functions) come after 0019, with no open order, before the Phase 8 app goes to `main`. 0022 (owner dashboard tables) and 0023 (owner dashboard functions) come after 0021, before the Phase 9 app goes to `main`. 0024 (offline tables) and 0025 (offline functions) come after 0023, before the Phase 10 app goes to `main`. 0026 (security and backup tables) and 0027 (two-step sign-in, devices, exports, backup status) come after 0025, together with the `crave-auth` function and the Phase 11 app: without its screens the owner cannot get in. **0028 (new menu) and 0029 (two drink prices), client data only, are live since 2026-12-13, before 0013.** Next new migration number is 0030. Inserts into the legacy
  tables must send `updated_at = null` or the sync_guard trigger skips them.
  `hrksensdpaxtksswlwcg` is NOT used — never apply migrations there. Never write keys into the repo, docs or chat.
- **Dogar Sajji (live, old client) — never touch without explicit permission
  in the same message:** Supabase ref `obeaiypgrowizbvbzgcr` (owner's own account,
  not reachable from the connector now).
- **Current code is legacy:** Electron + Node HTTP server (`server.js`, port 4850)
  + SQLite (`better-sqlite3`) + single-file frontend `renderer/index.html`. It
  breaks rules 2–5 (floats, hard deletes, open RLS, plain-text passwords, a
  hardcoded `1234` login fallback). The target stack replaces it.
- **Workspace limit:** Windows Application Control blocks the `better-sqlite3`
  native module on this machine, so the legacy server cannot be run here.

## Phase Report

End every phase with exactly these 8 sections:

1. **What changed** — 3 to 6 plain lines.
2. **Files and migrations** — names only.
3. **Tests run** — command, pass/fail count, one line of real output.
4. **NOT VERIFIED** — anything not tested, with an exact manual test and the
   expected result.
5. **Things I must do now** — keys, secrets, hardware, client data.
6. **Risks or assumptions** you made.
7. **docs/PROGRESS.md updated** — yes/no, commit hash.
8. **Next phase** and what it needs from the owner.

## Phases (owner-approved, 2026-12-11; Phase 1 per owner brief)

- Phase 0 — Project setup
- Phase 1 — Fix verified bugs in the existing app (no new features)
- Phase 2 — Security and login (brief: docs/phases/phase-2-brief.md; project erldcdaxnhxasrudbiyi; protect server.js, do not delete it)
- Phase 3 — Rebrand to Crave Station and white-label (owner brief 2026-12-12; done)
- Phase 4 — New app foundation (owner brief 2026-12-12: docs/phases/phase-4-brief.md; new app in /app; Vercel preview still to be checked)
- Phase 5 — Tamper-proof billing core (owner brief 2026-12-12: docs/phases/phase-5-brief.md; covers the planned database foundation)
- Phase 6A — Recipes and automatic inventory (owner brief 2026-12-12: docs/phases/phase-6a-brief.md; code done, not live)
- Phase 6B — Purchase management and stock control (owner brief 2026-12-12: docs/phases/phase-6b-brief.md; code done, not live)
- Phase 7 (owner brief 2026-12-12: docs/phases/phase-7-brief.md) — Staff and cash management (code done, not live)
- Phase 8 (owner brief 2026-12-12: docs/phases/phase-8-brief.md) — Kitchen flow (code done, not live; silent printing: desktop/README.md)
- Phase 9 (owner brief 2026-12-13: docs/phases/phase-9-brief.md) — Owner mobile dashboard and reports (code done, not live; docs/OWNER-DASHBOARD.md)
- Phase 10 (owner brief 2026-12-13: docs/phases/phase-10-brief.md) — Offline billing with safe sync (code done, not live; docs/OFFLINE.md)
- Phase 11 (owner brief 2026-12-13: docs/phases/phase-11-brief.md) — Backup, 2FA and hardening (code done, not live; docs/RESTORE.md, docs/SECURITY.md)
- Phase 12 (owner brief 2026-12-13: docs/phases/phase-12-brief.md) — Testing, training and handover (done as far as possible without the owner; open points: docs/HANDOVER.md, manual checks M1–M10 in docs/UAT-CHECKLIST.md)
- Phase 6 — Order taking, kitchen and printing (built in Phase 4 and the owner's Phase 8; owner to decide what this slot becomes, A9)
- Phase 7 — Billing and anti-fraud (built in Phase 5; owner to decide what this slot becomes, A6)
- Phase 8 — Purchases (built in Phases 6A and 6B; owner to decide what this slot becomes, A7)
- Phase 9 — Staff and cash (built in the owner's Phase 7; owner to decide what this slot becomes, A8)
- Phase 10 — Reports and owner mobile dashboard (built in the owner's Phase 9; owner to decide what this slot becomes, A10)
- Phase 11 — Offline mode (built in the owner's Phase 10; owner to decide what this slot becomes, A11)
- Phase 12 — Backup, 2FA and security hardening (built in the owner's Phase 11; owner to decide what this slot becomes, A12)
- Phase 13 — Testing, training, go-live and ownership handover (covered by the owner's Phase 12 except the go-live itself, A13)

Phases 1–4 follow the owner's briefs; the order of 5–13 was confirmed by the owner on 2026-12-12 (A5 in docs/PROGRESS.md). Every new feature is built only in the new app (/app). Brand: brand.config.json + `npm run config`; live values in business_settings.

## Testing

- `npm test` runs tests/*.test.js with node:test (no extra packages).
- tests/sync-live.test.js hits the real database only when CRAVE_SUPABASE_URL and
  CRAVE_SUPABASE_KEY are set; it uses ids >= 9_900_000_000 and deletes them after.
- `npm run test:live` (reads .env) runs tests/phase2-live.test.js against the real
  project; tests/sql/phase2-rls-check.sql checks role RLS and PIN lockout in a
  rolled-back transaction (run via execute_sql).
- In app/: `npm test` also runs the migrations and billing rules in an in-memory
  Postgres (app/db); `E2E_BROWSER_CHANNEL=msedge npm run test:e2e` runs the
  screens against the same database.
- tests/sql/phase6a-inventory-check.sql does the same for recipes and stock (after 0014/0015), tests/sql/phase6b-purchasing-check.sql for purchases, losses and stocktakes (after 0016/0017), tests/sql/phase7-staff-cash-check.sql for shifts and permissions (after 0018/0019), tests/sql/phase8-kitchen-check.sql for kitchen tickets and printing (after 0020/0021), tests/sql/phase9-dashboard-check.sql for the owner dashboard (after 0022/0023), tests/sql/phase10-offline-check.sql for working without internet (after 0024/0025), tests/sql/phase11-security-check.sql for two-step sign-in and backup status (after 0026/0027). app/db/livechecks.db.test.ts runs all of them in memory.
- backup/ is the daily backup GitHub runs (own package.json: `npm ci` there first). app/db/backup.db.test.ts does backup, encryption, storage and restore in memory; app/e2e/restore.spec.ts runs the app on the restored database. In tests the owner signs in with `totp(OWNER.totp)`.
- app/db/seedMonths.ts makes five weeks of realistic trading (in memory only); tests/sql/phase9-manual-totals.sql counts the dashboard totals by hand. `REPORT_DIR=<folder> npx vitest run db/reportFiles.db.test.ts` keeps every report as PDF and Excel; `SHOTS=<folder>` keeps phone screenshots of app/e2e/owner.spec.ts.
- app/e2e/offline.spec.ts runs against a production build with its service worker (Playwright project `offline`, port 5175); `mock.down` cuts the network, `mock.hangAfter` kills an answer. Everything a cashier writes goes through app/src/data/outbox.ts and the function `sync_push`.
- `npm run test:coverage` (app/): TypeScript lines and database functions that ran. `npm run demo` (app/): practice shop in memory (app/db/demo.ts), also used by app/e2e/whole-day.spec.ts; `node scripts/demo.mjs --check` only tests the start.
- The menu on sale is 0028 and 0029 (app/db/newMenu.db.test.ts, app/e2e/menu-on-sale.spec.ts). createDb() leaves it out by default, because the other tests use the menu of 0008.
- app/db/golive.db.test.ts rehearses 0028, 0029 and 0013–0027 on the live data of before the go-live (GOLIVE_OUT=<file> keeps the fingerprints to compare with tests/sql/fingerprint.sql on the live project); app/db/craveAuth.db.test.ts runs the real Edge Function code.
- tests/uat-docs.test.js: every automatic tick in docs/UAT-CHECKLIST.md must name a test that exists; renaming a test means changing it there.
- app/e2e/kitchen.spec.ts uses two browsers on one database; mockSupabase.ts imitates the Realtime channel. Never print to the real printers of this PC in a test.
- tests/sql/phase5-billing-check.sql checks the billing rules on the live project
  in a rolled-back transaction (run via execute_sql).
- Git author for this repo is `mudassirafzal00381` (set in repo-local git config).

Progress ticks live in docs/PROGRESS.md.
