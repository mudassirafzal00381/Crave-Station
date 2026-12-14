# Architecture

For the developer who takes over. Reasons for single decisions (D1, D2 …) are in
[PROGRESS.md](PROGRESS.md).

## The parts

```
 Till (PC/tablet)      Kitchen screen        Owner's phone
 React PWA             same app, /kitchen    same app, /owner
   │  IndexedDB: copy of menu and orders + outbox
   │
   ├── HTTPS ──►  Supabase (Mumbai)
   │               ├ PostgREST: read tables and views (row level security)
   │               ├ SQL functions: every write
   │               ├ Realtime: "something changed" → the screen reads again
   │               ├ Auth: sessions, authenticator codes
   │               └ Edge Functions: crave-auth (sign-in, accounts), push-alerts
   │
   └── printer: browser print, or desktop/ (Electron) for silent printing

 Vercel: serves app/dist, security headers (vercel.json)
 GitHub Actions: tests on every push; nightly encrypted backup → S3 storage
```

There is no server of our own. The browser holds only the publishable key; the rules
are in the database.

## The main rule: the database decides

The app never writes money, stock or kitchen rows. It calls a function such as
`create_bill`; the function checks the role, takes names and prices from the menu,
works out the total, writes all rows in one transaction and records it in `audit_log`.

- `public.<name>(…)` is a thin wrapper the app may call; `private.<name>(…)` has the
  rule (`security definer`, empty `search_path`) and cannot be called from outside.
- Rights: `role_permissions` (the owner switches them) + row level security on every
  table. The restrictive policy `full_sign_in` gives nothing to a session that has not
  passed its second step or was ended.
- `bills`, `payments`, `bill_adjustments`, `stock_ledger`, `cash_sessions`,
  `cash_movements`, `audit_log` … cannot be changed or deleted, by a right and by a
  trigger. A correction is a new row with a minus.

## One sale, step by step

1. **Order** → `create_order`: rows in `orders`, one `kitchen_tickets` per station, one
   entry in `kitchen_prints`. Deals are split into their parts.
2. **Kitchen** → `set_ticket_status`: new → preparing → ready → served.
3. **Bill** → `create_bill`: number per business day, items copied into the bill,
   `payments`. A discount above the limit needs `request_approval` first: a manager's PIN,
   valid for exactly this bill, for a few minutes, once.
4. **Stock**: when the bill is paid, `stock_ledger` gets one minus row per ingredient of
   the recipe as it is at that moment. The stock shown is the sum of the ledger.
5. **Refund** → minus row in `payments`, and the stock back or booked as waste.
6. **Shift** → `close_shift`: expected = opening + cash sales − refunds − money taken out;
   the difference is stored, a large one becomes an owner alert.

## Without internet

Everything a cashier writes goes through `app/src/data/outbox.ts`, online too: first to
IndexedDB with its own key, then to the one function `sync_push`. `sync_log` has the key
as primary key, so a repeated request returns the first answer. Details: [OFFLINE.md](OFFLINE.md).

## Money, time, quantities

- Database `numeric(12,2)`; in JavaScript whole paisa. Convert only in
  `app/src/lib/money.ts`. `computeBill` (`lib/bill.ts`) must give the same paisa as
  `private.create_bill`; `app/db/invariants.db.test.ts` compares them.
- Quantities in base units (g, ml, pcs); costs per base unit with 6 decimals, moving average.
- Times are UTC; shown in `Asia/Karachi`. `private.business_date()` and
  `lib/businessDate.ts` end the day at `business_day_cutoff_hour` (5).

## Where to find things in `app/src`

| Folder | What |
|---|---|
| `pages/`, `ui/` | screens and their parts |
| `pos/` | the parts of the one order screen (`pages/PosPage.tsx`): menu, order, table map, kitchen drawer, payment; its rules in `posLogic.ts` |
| `data/` | reading (React Query), the outbox, calls of the database functions |
| `lib/` | pure logic without React; most unit tests |
| `auth/` | sign-in, roles, idle sign-out, PIN without internet |
| `state/` | cart and brand |

`lib/database.types.ts` is generated from the live project; regenerate it after the
go-live migrations.

## Migrations

| Numbers | What |
|---|---|
| 0001–0005 | base: sync of the old app, sign-in and roles, brand, sizes, extras, deals |
| 0006, 0008, 0009, 0028, 0029 | **this client's** menu and brand; 0028 and 0029 are the menu on sale |
| 0007, 0010 | discount audit, staff rights |
| 0011–0013 | bills and payments; 0013 closes the old way |
| 0014–0017 | recipes, stock, purchases, losses, stocktake |
| 0018–0021 | staff, shifts, permissions; kitchen tickets and printing |
| 0022–0027 | owner dashboard, offline, two-step sign-in, backup status |

Never edit a committed one; the next number is 0030. After each on a live project: both
Supabase advisors, then the matching `tests/sql/phase…-check.sql`.

## Tests

| What | Where | Database |
|---|---|---|
| Units | `app/src/**/*.test.ts` | none |
| Rules of the database | `app/db/*.db.test.ts` | Postgres in memory (PGlite) with all migrations |
| Screens | `app/e2e/*.spec.ts` | the same, behind `mockSupabase.ts` |
| Live checks | `tests/sql/*-check.sql` | the real project, rolled back at the end |

`mockSupabase.ts` imitates Supabase Auth, PostgREST and Realtime only as far as the app
uses them. The Edge Function `crave-auth` itself is not run by the automatic tests (no
Deno here); its database functions are.

## Known limits

- Old app (`renderer/`, `server.js`, Electron 33): not maintained, 14 known package holes.
  Remove it after the go-live.
- One shop per database; no branches.
- Windows may block the unsigned `desktop/` program ([desktop/README.md](../desktop/README.md)).
- Supabase's free plan pauses a project after about a week without use.
