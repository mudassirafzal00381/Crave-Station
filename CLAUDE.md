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
  starting at "Initial import from Dogar Sajji RMS". Remote: see
  `docs/PROGRESS.md`. Work on branch `crave-station`.
- **Old folder `D:\Projects\Craving Station`** and the GitHub repos
  `devmudassirafzal/Dogar-Sajji` and `mudassirafzal00381/Crave-Station` hold the
  old history (with old keys). Do not push this repo's history there and do not
  copy history from there.
- **Supabase:** the connector is signed in to the client's account
  (org `hafizg00381@gmail.com's Org`). Project refs are recorded in
  `docs/PROGRESS.md`. Never write keys into the repo, docs or chat.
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

The owner has not provided a template yet. Until then, end each phase with:
what was done, test results (real output), NOT VERIFIED items with manual
tests, decisions made, and what the owner must do.
