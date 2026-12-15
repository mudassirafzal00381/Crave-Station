# Crave Station POS — Progress

## Phase checklist

Phase list approved by the owner on 2026-12-11. The owner's Phase 1 brief
(same day) made Phase 1 "fix the verified bugs in the existing app"; the
planned phases after it keep their names and move down by one (A3).
Phase Report format: see CLAUDE.md.

- [x] **Phase 0 — Project setup** (fresh repo, CLAUDE.md, empty Supabase project, secret scan)
- [x] **Phase 1 — Fix verified bugs in the existing app** (business date, order route, sync deletes/stale writes, XSS, damaged names, dead code, safe schema, destructive purges, background poll)
- [x] **Phase 2 — Security and login** (Supabase Auth, owner email login, staff PIN via Edge Function with lockout, profiles and roles, role-based RLS, protected server.js, .env, idle logout, security headers) — brief: docs/phases/phase-2-brief.md; live checks passed 2026-12-12
- [x] **Phase 3 — Rebrand to Crave Station and make the app white-label** (owner brief 2026-12-12; replaced the planned "Database foundation" phase, see A4)
- [x] **Phase 4 — New app foundation** (owner brief 2026-12-12: Vite + React + TypeScript PWA in /app, login and role guards, core screens ported, Vitest + Playwright + CI, Vercel deploys the new app) — brief: docs/phases/phase-4-brief.md; took the Phase 4 slot, see A5
- [x] **Phase 5 — Tamper-proof billing core** (owner brief 2026-12-12: docs/phases/phase-5-brief.md) — code and tests finished 2026-12-12; **live since 2026-12-14**. Covers the planned "Database foundation" phase, see A6
- [x] **Phase 6A — Recipes and automatic inventory** (owner brief 2026-12-12: docs/phases/phase-6a-brief.md) — code and tests finished 2026-12-12; **live since 2026-12-14** (migrations 0014 and 0015)
- [x] **Phase 6B — Purchase management and stock control** (owner brief 2026-12-12: docs/phases/phase-6b-brief.md) — code and tests finished 2026-12-12; **live since 2026-12-14** (migrations 0016 and 0017)
- [x] **Phase 7 (owner brief) — Staff and cash management** (docs/phases/phase-7-brief.md) — code and tests finished 2026-12-12; **live since 2026-12-14** (migrations 0018 and 0019)
- [x] **Phase 8 (owner brief) — Kitchen flow** (docs/phases/phase-8-brief.md) — code and tests finished 2026-12-13; **live since 2026-12-14** (migrations 0020 and 0021); real printers NOT VERIFIED
- [x] **Phase 9 (owner brief) — Owner mobile dashboard and reports** (docs/phases/phase-9-brief.md) — code and tests finished 2026-12-13; **live since 2026-12-14** (migrations 0022 and 0023); phone messages NOT VERIFIED
- [x] **Phase 10 (owner brief) — Offline billing with safe sync** (docs/phases/phase-10-brief.md) — code and tests finished 2026-12-13; **live since 2026-12-14** (migrations 0024 and 0025); real device in airplane mode NOT VERIFIED
- [x] **Phase 11 (owner brief) — Backup, 2FA and hardening** (docs/phases/phase-11-brief.md) — code and tests finished 2026-12-13; **live since 2026-12-14** (migrations 0026 and 0027); restore into a real blank Supabase project NOT VERIFIED (needs a second project, owner asked)
- [x] **Phase 12 (owner brief) — Testing, training and handover** (docs/phases/phase-12-brief.md) — tests, practice shop and documents finished 2026-12-13; **live since 2026-12-14; open:** transfers, manual checks M1–M11 (docs/HANDOVER.md, docs/UAT-CHECKLIST.md)
- [ ] Phase 6 — Order taking, kitchen and printing — its whole list was built in Phase 4 and the owner's Phase 8; owner to decide what this slot becomes (A9)
- [ ] Phase 7 — Billing and anti-fraud — its list (immutable bills, void/refund/discount with approval and reason, split payments) was built in Phase 5; owner to decide what this slot becomes (A6)
- [ ] Phase 8 — Purchases — its whole list was built in Phases 6A and 6B; owner to decide what this slot becomes (A7)
- [ ] Phase 9 — Staff and cash — its whole list was built in the owner's Phase 7; owner to decide what this slot becomes (A8)
- [ ] Phase 10 — Reports and owner mobile dashboard — its whole list was built in the owner's Phase 9; owner to decide what this slot becomes (A10)
- [ ] Phase 11 — Offline mode — its whole list was built in the owner's Phase 10; owner to decide what this slot becomes (A11)
- [ ] Phase 12 — Backup, 2FA and security hardening — its whole list was built in the owner's Phase 11; owner to decide what this slot becomes (A12)
- [ ] Phase 13 — Testing, training, go-live and ownership handover — covered by the owner's Phase 12 except the go-live itself (A13)

## Recipes and opening stock for the whole menu (2026-12-15, live)

The stock rules were live since the go-live, but without a single recipe, so no sale moved any stock.
Migration **0033** (live) fills in 56 ingredients with costs, low-stock limits and an opening stock, and
1,656 recipe lines: every item and size on sale, Extra Cheese, Extra Chicken and the parts of all 28 deals.

- **Every number is an estimate** (asked for by the owner, to show the client how it works). Before the
  stock and profit figures count, the shop must check the recipes, costs and quantities: Menu → Recipe,
  Stock → Import (docs/stock-estimate/ingredients.csv and recipes.csv) and one full stocktake.
- Packing is taken for every sale, also when the guest eats in.
- Sales from before 0033 stay under "Sold without recipe"; nothing is deducted for them afterwards.
- Checked: app/db/menuRecipes.db.test.ts (2 tests), the live rows equal the tested ones (fingerprint), and
  one sale on the live project inside a rolled-back transaction: Large pizza with extra cheese and Deal 1
  moved 20 ingredients, no gap. Advisors: nothing new.

## The client's list for the receipt (2026-12-14)

**Live since 2026-12-15** (owner's yes the same day): migration 0032, then the push to `main`. Checked on the live
project in a rolled-back transaction: next number INV-000009, a part of Rs 100 leaves the bill open and takes no
stock, the rest pays it and takes the stock, a wrong sum is refused. The 8 bills from before are unchanged.
All tests: 393 unit and database tests; 60 browser tests (one hung while loading a page, passed alone) and 9 speed tests.

- **Receipt (80 mm):** every item with unit price ("Rs 150 each") and total, discount on its own line, a box
  **Payment status PAID / UNPAID / PARTIAL**, payment method, paid amount (the cash handed over), change or balance to
  pay, order type, DUPLICATE on a copy, cashier from the signed-in account, device number. It is always made from
  the recorded bill and its payments; the app and the database offer no way to edit them.
- **Invoice number:** runs on for ever (INV-000009, …) and never starts again (migration 0032). Older bills keep
  their number. Without internet the receipt has the number of the device (B-0007); the INV number follows when it is sent.
- **Part payment (new):** PAY → **Pay a part**. The bill stays open with the balance; the table stays taken. Voiding a
  part-paid bill gives the part back in new rows. A day can only be closed when no bill is open, also no part-paid one.
- **Payment methods:** Cash, Card, JazzCash, Bank transfer (stored as `online`, called "Online" before), Easypaisa.
- **Kitchen ticket (KOT), the client's 7 points:** own paper beside the receipt, no prices, Preparing and Ready on the
  kitchen screen, and a cancelled item with sound, on the screen and as a CANCEL ticket were there already (Phase 8). New:
  "ORDER NUMBER" and "Date and time" in words, instructions in bigger type, **REPRINT** (was DUPLICATE) on a second
  print, and buttons for the usual wishes of one item (Spicy, Without onion …, `app/src/lib/kitchenNote.ts`).
  Extra Cheese stays an extra with a price, so it is also on the bill.
- **NOT VERIFIED:** the receipt and the kitchen ticket on the real printers (M4, M1).

## New receipt, takeaway and delivery first (2026-12-14)

- **Receipt:** new look in `app/src/lib/receipt.ts` (logo, order type and number in a box, black TOTAL bar; only
  black and white for thermal printers). Shop number 03093451000 (live in business_settings, default in
  brand.config.json); the developer's name and number stand at the bottom of every receipt and bill.
- **Two windows:** **Takeaway & Delivery** (F6) with the items, phone and address of every open order, and
  **Tables** (F3) with small tiles for dine-in only. The list beside the menu shows the items too.
- **Delivery:** phone and address are no longer in the order panel; a window asks for both at **Send to
  kitchen** or **Pay**, and nothing goes out before both are there.
- **More tables:** Business → "Number of dine-in tables" now really adds tables; a smaller number hides the last
  ones (never deleted), not while one is in use. No migration.
- **NOT VERIFIED:** the new receipt on the real printer (M4).

## Logo, sign-in page, owner password, English only (2026-12-14)

- **Logo:** the owner's logo without background on every screen, in the old app and as app icon. White paper
  (receipts, PDF reports) gets a black version that is part of the page, so it also prints without internet.
- **Sign-in page:** never scrolls; checked at ten window sizes, also with an error on it and at first-time setup.
- **Owner:** username and password. The phone code is off by default and can be switched on in Security
  (migration 0031, `crave-auth` version 3). The owner was told what this exposes and said yes.
- **English only:** all Roman Urdu texts were taken out of the app. The Urdu half of USER_MANUAL.md stays.
- **Tests:** Vitest 381 passed; Playwright 56 passed (two of them on a second run: the PC had gone to sleep during
  the first); tests/sql/phase11 on the live database: PASS, rolled back. Advisors: nothing new.
- **NOT VERIFIED:** the logo on paper from the real receipt printer (M4); a real sign-in of the owner after the change.

## Go-live — done (2026-12-14)

The owner said "make everything live". Older sections below that say "not live" describe the day they were written.

- **Before:** copy of the 30 live tables in the schema `golive_backup_20261214` (no access for app users).
  It is in the same database, so it does not replace the daily backup (M8).
- **Database:** 0013 to 0027 and 0030 applied. The structure equals the rehearsal at each of the ten points compared.
  Row counts as before; as planned, the one old sale (Rs. 450, discount 50) became a bill.
- **Checks on the live database, all rolled back:** the eight files phase5 to phase11 in tests/sql: 8 of 8 PASS.
  Afterwards no test user, item, shift or bill was left.
- **Advisors:** no RLS warning. Security: 2 INFO (private tables without access, on purpose) and 1 WARN (check for leaked
  passwords is off, a Supabase setting). Performance: INFO only (indexes not used yet, copy tables without a key).
- **Sign-in function:** `crave-auth` version 2; refuses wrong and missing sign-ins as it should.
- **App:** `main` = ed75eec, deployed by Vercel. In a real Edge the sign-in page opens, the service worker
  installs (31 files) and the page opens again without internet.
- **NOT VERIFIED:** a real sign-in with password and authenticator, a real sale, printers, tablets and phones (M1–M11).
- **Open for the owner:** docs/HANDOVER.md part 1, first of all the sign-in with the authenticator and the four
  old open orders.

## One fast POS screen (owner brief of 2026-12-13)

**Live since 2026-12-14.** Brief: docs/phases/pos-one-screen-brief.md,
audit and plan: docs/phases/pos-one-screen-audit.md. It went live with the go-live; migration 0030
(favourites, structure only) came after 0027. Rules for every screen: "UI RULES" in CLAUDE.md.

- The cashier works on /pos only: groups, items, order; Tables, Kitchen and Pay open on top of it.
  The pages Tables, Order, Billing, Bill and Receipt are gone. Money rules in the database did not change.
- Presses, counted by app/e2e/rush.spec.ts for items in Favourites: takeaway to the kitchen 5 (before 9),
  with payment and receipt 7 (14), dine-in 11 (15), one item more 3 (5).
- Every screen at 1366x768, 1920x1080, 1024x768, 768x1024 and 380x800: nothing moves sideways, the page
  does not scroll, buttons 48 px, text 16 px (app/e2e/screens.spec.ts).
- Bugs found by the tests and fixed: after a receipt printed, the keys F1 to F9 did nothing (focus stayed in the
  hidden print frame); a key pressed in the first moment of a window was lost.
- Speed on this PC, production build: tap to order 8 to 15 ms on average, 27 ms at most; Confirm to empty screen
  0.4 to 0.7 s on average, once 1.25 s while the PC was busy; first start about 1 s on simulated 4G. With the browser slowed 4 times and 300 items, five single taps
  were painted in 14 to 82 ms, but the robot's 20 orders took up to 148 ms per tap and up to 2.4 s from
  Confirm to the empty screen: the limits of 100 ms and 1 s are **not** proven for a very slow PC.
- **NOT VERIFIED:** real tablet, phone, fingers, printer and internet loss: docs/SHOP-TEST.md (10 minutes, M11).
- Also found and fixed: after **Send**, Send and Pay stayed off until all lists were loaded again (long on
  a slow line), and Pay pressed right after Send could work from the old list, without the items just sent.
- Tests on 2026-12-14: Vitest 380, Playwright 64, root 69 passed, tsc and eslint clean. **Not in one run:** the last full
  runs had 3 Playwright failures and 3 Vitest files in timeouts while this PC stood still for minutes; all of
  them passed when run again alone. The made-up data of five weeks refunded more than a small bill on
  some days; fixed in seedMonths.ts. Not proven is the cause of offline.spec.ts "the browser crashes"
  failing once more (6 of 6 alone, passed in the last full run); do manual check M7 with care.

## New menu (2026-12-13)

On the owner's request the old menu was retired (72 items, 24 deals; tombstones only, nothing
deleted) and the menu from the owner's two pictures put on the **live** project with migration 0028,
before 0013. It is data only. Contents on live equal the tested copy (five checksums). 80 items and 28
deals on sale; "7th Street" in a name became "Crave Station". app/db/newMenu.db.test.ts orders every
item in every size, every extra and every deal; app/e2e/menu-on-sale.spec.ts shows it on the till.
Fixed in the new app on the way (not live until the go-live): the order left the screen with many
categories, the deal buttons did not show quantities, the price warning counted switched-off items.

Tests: Vitest 363 passed, root 69 passed, Playwright 50 of 51. The one failure, offline.spec.ts "the
browser crashes", could not open the page without internet after the crash; run again six times it
passed six times. Cause not proven (probably the crash came before the browser had written the
freshly installed app to disk); watch it, and do manual check M7 with care.

Assumptions, owner to confirm:

- **D91:** Soft drinks are not on the paper: the four old ones keep their prices (350 ml 80, 1 l 170,
  1.5 l 200, 2.25 l 280). Half liter 100 and 2 liter 210: prices from the owner the same day, live with migration 0029
  (82 items on sale).
- **D92:** Extra cheese / chicken on a Family pizza costs the Large price (150 / 200); the paper has none.
- **D93:** Pasta, loaded and zinger fries have two prices: taken as Small and Large.
- **D94:** Deal 20 (Behari Pizza, no size on the paper) is a Large; "Jumbo" is the 2.25 liter bottle.
- **D95:** Beef Burger stands twice on the paper (36 and 90, both 500) and once in the app. Crust
  choices, sauces and the other toppings of the old menu are off. Where the paper says Tikka/Fajita,
  the till lets the cashier pick any of the 12 normal pizzas; the label says which are meant.

## Go-live — preparation (2026-12-13)

Owner asked to start the go-live. Apart from the new menu (0028, above) **nothing live
was changed, nothing pushed.** The structure on live stands at 0012, identical to the repository. Rehearsal on
a copy with the live order and sale: 0013 to 0027 run, all eight checks PASS, the old sale of
Rs. 450 becomes a bill. `crave-auth` (Phase 11 version) now tested with its real code. Open before
the evening: one open order, the owner's yes, the owner present
with a phone. Steps: docs/HANDOVER.md part 1.

## Phase 12 (owner brief) — Testing, training and handover

**Finished 2026-12-13** on branch `crave-station` (brief: docs/phases/phase-12-brief.md),
as far as it can be done from here. **Not done: everything that needs the owner, real
hardware or the live project** — listed in docs/HANDOVER.md and as M1 to M10 in
docs/UAT-CHECKLIST.md. Nothing is pushed, nothing is live.

| Brief item | Done as |
|---|---|
| Tests | new: books after a month of sales, till against database to the paisa, a whole evening on three screens, a cashier who leaves, a new client from zero; `npm run test:coverage` |
| Demo data | `npm run demo` (app/): practice shop in three windows, in memory only; app/db/demo.ts |
| UAT | docs/UAT-CHECKLIST.md, 13 areas; tests/uat-docs.test.js checks that every named test exists |
| Docs | README.md, ARCHITECTURE.md, USER_MANUAL.md (English + Urdu) new; NEW_CLIENT_SETUP.md rewritten; RESTORE.md from Phase 11; a wrong lock time in SECURITY.md corrected |
| Training | docs/TRAINING-PLAN.md: 2 h cashier, 1 h kitchen, 2 h owner |
| Handover | docs/HANDOVER.md: go-live order, accounts, credentials by name, sign-off page |

Bug found and fixed: with a tax or service percentage that has decimals (0.35%, for example) the
till could be 1 paisa below the database, and the database then refused the bill. Whole
percentages were never affected.

Phase 12 decisions:

- **D87:** The client's list of 13 feature areas was not found in the repository or in the
  chats. The 13 areas of the checklist come from the owner's phase briefs; owner to compare.
- **D88:** The demo data lives only in memory. A script that can fill a real project could one
  day be pointed at the live one; this one has no address, key or connection.
- **D89:** The checklist ticks only what an automatic test proves; manual items stay empty
  until the owner writes a result.
- **D90:** Screens are measured by what the browser tests do, not by a percentage; the
  coverage summary covers the logic (lib, data, auth, backup) and the database functions.
- **A13:** The old list slot Phase 13 (testing, training, go-live, handover) is covered by
  this phase except the go-live itself, which stays open.

Tests (2026-12-13):

| Suite | Result |
|---|---|
| app `npm run test:coverage` (units, database) | 355 passed, 34 files |
| app Playwright, all screens | 50 passed; whole-day.spec.ts passed again after the last change of the practice data |
| root `npm test` | 69 passed, 0 failed, 6 skipped (live tests without keys) |
| lint, typecheck, build | clean |

| Coverage | |
|---|---|
| Database functions the app may call | 77 of 77 run |
| Database functions behind them | 132 of 132 run |
| Triggers | 20 of 22; the other two only refuse, which Postgres does not count, and the immutability tests provoke them |
| `money.ts`, `bill.ts`, `payments.ts`, `menuRules.ts` | 100% of the lines |
| `app/src/lib` | 75% of the lines |
| `lib` + `data` + `auth` together | 54% of the lines; the rest is only run by the browser tests, which are not in this figure |

NOT VERIFIED: M1 to M10 of docs/UAT-CHECKLIST.md; the Edge Function `crave-auth` with its
Phase 11 changes on Supabase's own servers (its code is tested here since the go-live preparation); the go-live itself; the transfers. The Urdu text was
not read by a native speaker yet.

## Phase 11 (owner brief) — Backup, 2FA and hardening

**Code finished 2026-12-13** on branch `crave-station` (brief:
docs/phases/phase-11-brief.md; backup and restore: docs/RESTORE.md; sign-in and
limits: docs/SECURITY.md). **Not live yet:** migrations 0026 and 0027 are tested in
memory only, the backup workflow has never run on GitHub. Nothing is pushed.

| Brief item | Done as |
|---|---|
| Owner 2FA | TOTP of Supabase; the database gives an owner session without it nothing (restrictive rule on every table, check in every function) |
| Managers | can switch it on themselves; the owner switches it off when a phone is lost |
| Recovery codes | 10, shown once, stored as hashes; a used one removes the old authenticator and signs out all other devices |
| Devices | page Security: person, device, address, last use; sign-out counts in the database at once |
| Backup | GitHub Action every night: pg_dump → AES-256-GCM → S3 storage → read back → test restore → delete after 30 days |
| Restore | `backup/restore.mjs`: only into a blank project, all or nothing, compares every table, row, rule and right |
| Dashboard | "Last backup", red after 26 hours; a failed backup is an alert |
| Exports | 12 lists as CSV or Excel, or everything in one Excel file; owner only, audited |
| Hardening | HTTPS and headers checked on the live site; app packages 0 known holes (8 before); all 622 files of the git history scanned, no secret; password, PIN and recovery code lock after 5 wrong tries; alert to the owner |

Go-live order: first the lists below up to 0025, then in one go 0026, 0027, the
function `crave-auth` and the push of the app (the old app has no screen for the
code, so the owner cannot get in with it). Both advisors;
tests/sql/phase11-security-check.sql must answer "PHASE11 RESULT: PASS"; regenerate
app/src/lib/database.types.ts. The owner sets up two steps right after. Then the six
secrets of docs/RESTORE.md and the first run by hand.

Phase 11 decisions:

- **D78:** The code is checked in the database, not in the app: a half sign-in reads
  empty tables and is refused by every function, also without our screens.
- **D79:** Remote sign-out works through the list of sessions in Supabase Auth, which
  the database asks on every request, not only when the token runs out.
- **D80:** The owner's password goes through `crave-auth`, so that wrong ones are
  counted and reported. Asking Supabase directly avoids that list, but gives nothing
  without the code.
- **D81:** Somebody with two steps cannot sign in without internet.
- **D82:** S3 storage instead of Google Drive: a key for one bucket that does not
  expire. Encrypted before it leaves GitHub; the storage company cannot read it.
- **D83:** Every backup is restored for a test on the same night. The dashboard says so.
- **D84:** Authenticator apps and sessions are not in a backup; the owner sets up two
  steps again after a restore.
- **D85:** The newest 7 files always stay, also when the backup has stopped working.
- **D86:** Not fixed: 14 known holes in the old app's packages and 12 in desktop/
  (Electron 33 of the old app and the installer builder). They are not in the web app.
  The old app should be retired, not upgraded.
- **A12:** The old list slot Phase 12 is covered by this phase; the owner decides
  what it becomes.

Tests (2026-12-13): app `npm test` 339 passed (32 files); root `npm test` 67 passed, 6
skipped (live tests without keys); Playwright 47 of 48 passed in the full run, the last
one (a test that did not wait for the saving) twice after its repair. Lint, typecheck
and build clean. Backup: five weeks of trading, 75 tables, 9172 rows, restored and
compared equal; `restore.mjs` run as a command over a network connection; the app signs
in, shows old bills and makes the next bill on the restored database.

NOT VERIFIED: restore into a real blank Supabase project; the workflow on GitHub with
the real pg_dump and real storage; a real authenticator app with the live project
(tried: the same code calculation, against a stand-in for Supabase Auth).

## Phase 10 (owner brief) — Offline billing with safe sync

**Code finished 2026-12-13** on branch `crave-station` (brief:
docs/phases/phase-10-brief.md; how it works, rules for the staff and the
airplane-mode test: docs/OFFLINE.md). **Not live yet:** migrations 0024 and 0025
are tested in memory only. Nothing is pushed.

| Brief item | Done as |
|---|---|
| App loads offline | the service worker holds the whole app except the PDF and Excel writers of the reports |
| Local copy | menu, extras, tables, settings, stations, open orders, bills, shift and the signed-in person's rights in IndexedDB (Dexie); no recipes |
| Outbox | every order, bill, payment, expense and opened shift, with its own key and device id; written to the device before it is sent, also with internet |
| Numbers | one letter per device: A-0001; the server adds its own number after the sync |
| Sync | one function, `sync_push`, in order; `sync_log` with the key as primary key and ON CONFLICT DO NOTHING; bills are never changed |
| Screens | badge, waiting and not-accepted counters, page "Waiting entries" with reason, details, retry; managers: list of devices and missing numbers |
| Printing | receipt and one kitchen ticket per station from the device itself |
| Sign-in | a signed-in person goes on; without internet only with a PIN the server accepted on this device in the last 24 hours |

Go-live order: first the lists below up to 0023, then 0024 and 0025, both
advisors, tests/sql/phase10-offline-check.sql must answer "PHASE10 RESULT: PASS",
regenerate app/src/lib/database.types.ts, and only then push the app.

Phase 10 decisions:

- **D71:** One door for every entry, online too. The screen waits for the server's
  answer; when none comes in time the sale goes on as an offline one, with the same key.
- **D72:** A bill made without internet keeps its time, its person, its prices and
  its tax. A difference to the server's price goes to the audit log and to the
  owner's alerts; the bill is not changed and not refused.
- **D73:** An entry the server refuses stays on the device with the reason and is
  tried again every minute. Only a manager can remove one (with the bill and the
  payment made from it), with a reason, an audit entry and an alert.
- **D74:** A bill of a shift that was closed meanwhile waits until a shift is open;
  its cash then counts in that shift. A bill of a closed day goes to the first open
  day. On one device a shift cannot be closed while something waits.
- **D75:** Needs internet on purpose: void, refund, cancelling, discounts above the
  limit, cash withdrawals, closing a shift or day, the owner's sign-in. All of them
  need a check only the server can do.
- **D76:** The kitchen ticket is printed on the device that took the order. The
  order waits up to 60 seconds for that answer before it is sent, so that the
  kitchen printer does not print it a second time.
- **D77:** The PIN is never stored. A slow salted hash is (PBKDF2, 600 000 rounds),
  for at most 24 hours; a clock that was turned back does not make it longer.
- **A11:** The old list slot Phase 11 is covered by this phase; the owner decides
  what it becomes.

Tests (2026-12-13): app `npm test` 296 passed (27 files); root `npm test` 67 passed, 6
skipped (live tests without keys); Playwright: 40 of 41 passed in the full run, the last
one (a space in the test's own text pattern) after its repair; all 4 offline tests passed
again together at the end. Lint, typecheck and build clean. app/e2e/offline.spec.ts uses
the production build in Edge: network off, 20 bills, 1 expense, tab closed and opened,
the page killed after the 17th of 41 entries was carried out but not answered; afterwards
exactly 20 bills, 20 payments, one stock deduction each, complete audit log, no missing
number. All seven check files of tests/sql answer PASS in memory.

NOT VERIFIED: a real phone or PC in airplane mode with the live server and a real
printer (docs/OFFLINE.md has the exact steps and the expected result); a power cut
(tried: a crashed browser process, not a switched-off PC).

## Phase 9 (owner brief) — Owner mobile dashboard and reports

**Code finished 2026-12-13** on branch `crave-station` (brief:
docs/phases/phase-9-brief.md; how to use it: docs/OWNER-DASHBOARD.md). **Not live
yet:** migrations 0022 and 0023 are tested in memory only; 0013 is still not live
(checked 2026-12-13). Nothing is pushed.

| Brief item | Done as |
|---|---|
| Installable PWA | `/owner` with its own sign-in, manifest and home-screen icon; owner and manager only, checked by the database too |
| Live dashboard | one call, `owner_dashboard(from, to)`: all figures of the brief, hourly / 14-day / 12-month charts, top items, low stock, dues, open shifts, alerts, activity. Realtime on ten tables, once a minute as a safety net |
| Date filter | today, week (from Monday), month (from the 1st), custom (up to 800 days) |
| Reports | 14 reports from one function, `owner_report(name, from, to)`; the screen, the PDF (pdf-lib) and the Excel file (exceljs) are drawn from the same answer |
| Alerts | void, refund, discount above the approval limit, cash shortage: rows in `owner_alerts`, written by the database |
| Phone messages | Edge Function push-alerts (written and tested, **not deployed**); the owner sets the keys |
| Read-only | the dashboard functions are STABLE: Postgres itself refuses any write |

Go-live order: first the lists below up to 0021, then 0022 and 0023, both
advisors, tests/sql/phase9-dashboard-check.sql must answer "PHASE9 RESULT: PASS",
regenerate app/src/lib/database.types.ts, and only then push the app. Messages
are a separate, optional step (docs/OWNER-DASHBOARD.md).

Phase 9 decisions:

- **D65:** Estimated profit = sales − refunds − tax − food cost − expenses, as in
  the brief. Wasted food is shown beside it and not taken off.
- **D66:** The food cost of each sold line is kept on the day of the sale
  (`bill_item_costs`), so later recipe or price changes do not rewrite old months.
  Every stock movement is rounded to the paisa before adding, so days, months and
  items give the same total.
- **D67:** Voids, refunds and large discounts appear only in the dashboard; the red
  bar on the owner's POS screens stays for cash shortages.
- **D68:** `bills`, `payments` and other money tables are now in the live channel.
  Supabase sends a row only to those who may read it; the kitchen gets none.
- **D69:** The audit report holds at most 5000 rows per file and says so.
- **D70:** The PDF uses the built-in Latin fonts; Urdu letters become "?". Excel and
  the screen show Urdu correctly.
- **A10:** The old list slot Phase 10 is covered by this phase; the owner decides
  what it becomes.

Tests (2026-12-13): app `npm test` 259 passed (23 files); root `npm test` 67 passed, 6
skipped (live tests without keys); Playwright 37 passed, the owner screens also against
the production build with the security headers of vercel.json; lint, typecheck and build
clean. The dashboard equals tests/sql/phase9-manual-totals.sql for today and for five
weeks of made-up trading. All 28 report files were opened again by a second program
(PyMuPDF, openpyxl), and the PDFs looked at. No page is wider than the screen at 380 px.

NOT VERIFIED: the dashboard and Realtime on the live project; installing on a real
Android phone and iPhone; phone messages end to end (encryption checked against
the example of RFC 8291, delivery by Google/Apple not tried).

## Phase 8 (owner brief) — Kitchen flow

**Code finished 2026-12-13** on branch `crave-station` (brief:
docs/phases/phase-8-brief.md). **Not live yet:** migrations 0020 and 0021 are
tested in memory only; 0013 is still not live (checked 2026-12-13). Nothing is
pushed.

| Brief item | Done as |
|---|---|
| 1. Kitchen Display | `/kitchen`: cards with number, type, table, items, extras, note and a running timer; orange at half the limit, red at the limit (Business → "Kitchen ticket turns red after", default 15 min); sounds for a new order and a cancellation; the tablet stays awake |
| 2. Statuses | new → preparing → ready → served. Green "Ready" bar with sound and message on every selling screen, "Food ready" on the table |
| 3. Stations | Business → Kitchen stations: categories per station, one ticket per station; deals are split by their parts. No station = one ticket |
| 4. Printing | `kitchen_prints` is a queue: the PC marked "prints the kitchen tickets" takes each ticket once. DUPLICATE on reprints, CANCEL tickets for cancelled items, both in the audit log. Preview under Kitchen → Paper tickets. Silent through /desktop or an Edge shortcut (desktop/README.md) |
| 5. Order types | Takeaway: phone optional; delivery: phone and address required, checked by the database too |
| 6. Kitchen role | Only the two kitchen screens; the database gives it no orders, prices, deals or bills |

Go-live order: first the lists below up to 0019, then 0020 and 0021 while no
order is open (older open orders get no kitchen ticket), both advisors,
tests/sql/phase8-kitchen-check.sql must answer "PHASE8 RESULT: PASS", regenerate
app/src/lib/database.types.ts, and only then push the app.

Phase 8 decisions:

- **D58:** The kitchen works on its own tickets, not on the orders. Before, a paid
  takeaway vanished from the kitchen while the food was still being made; now it
  stays until it is served.
- **D59:** Orders get a short number per business day (#1, #2, …) that is on the
  kitchen screen, the paper tickets and the receipt.
- **D60:** The kitchen account may no longer enter losses, because the brief says
  it sees only the kitchen (changes D41). The owner can allow it again under
  Staff → Permissions.
- **D61:** The box "Print kitchen ticket on send" is gone. Printing belongs to the
  PC with the printer, so orders from a phone or tablet print as well.
- **D62:** A PC that took a ticket and never answered may have printed it: after a
  minute the ticket comes out again as DUPLICATE. A ticket is tried for two hours.
  The program never switches to another printer by itself.
- **D63:** A changed order is a cancelled item (CANCEL ticket) plus an add-on order
  (new ticket); there is no silent editing of a sent order.
- **D64:** The live channel only says that something changed; the screens then read
  the database. If it is down, they ask every 5 seconds.
- **A9:** Phase 6 (Order taking, kitchen and printing) is now empty; the owner
  decides what it becomes.

Tests (2026-12-13): app `npm test` 197 passed; root `npm test` 67 passed, 6 skipped
(live tests without keys); Playwright 31 passed; lint, typecheck and build clean. Two
browser sessions on one test database: order → kitchen 0.8 to 1.9 seconds in
all runs, ready → cashier 0.3 to 0.6 seconds. The live channel in that test is an imitation of
Supabase Realtime. desktop/main.js was run in Electron 33 with the printing
itself replaced by a PDF.

NOT VERIFIED: any real printer (silent printing, paper width, cut); Supabase
Realtime on the live project; sound and screen-awake on a real tablet; the
desktop installer. Electron 45 is blocked on the development PC by Windows
because it is not signed (see desktop/README.md for the way without it).

## Phase 7 (owner brief) — Staff and cash management

**Code finished 2026-12-12** on branch `crave-station` (brief:
docs/phases/phase-7-brief.md). **Not live yet:** migrations 0018 and 0019 are
tested in memory only; 0013 is still not live (checked the same day). Nothing is
pushed.

| Brief item | Done as |
|---|---|
| Staff 1. Accounts | Staff → Sign-in accounts: add, change name and role, reset PIN, switch off. No delete |
| Staff 2. Permissions | `role_permissions` (0018) read by `private.can()` in RLS and in every function, and by the app for its screens. Staff → Permissions (owner) |
| Staff 3. Employees | Staff → Employees and salary, Attendance: `staff_attendance`, `staff_payments`; each salary or advance is one `expense_ledger` row; all audited |
| Cash 1. Shift | `cash_sessions`, one open per till and person; orders and payments are refused without it |
| Cash 2. During the shift | Payments carry the shift; `cash_movements` for expenses (category, reason) and withdrawals (reason, manager PIN) |
| Cash 3. Closing | Count by notes or total; expected cash is worked out by the database and shown after the count |
| Cash 4. Sign-off | Closed shifts cannot change; `cash_session_reviews`; a shortage above `cash_shortage_limit` (default Rs. 500) makes an `owner_alerts` row and a red bar on the owner's screens |
| Cash 5. Day | Shift → Cash summary: every shift and the totals of the day |

Go-live order: first the lists below up to 0017, then 0018 and 0019, both
advisors, tests/sql/phase7-staff-cash-check.sql must answer "PHASE7 RESULT:
PASS", regenerate app/src/lib/database.types.ts, and only then push the app.
From 0019 on no order or payment works without an open shift, so apply it while
the shop is closed and push the app at once.

Phase 7 decisions:

- **D49:** A shift belongs to a till (cash drawer). The person who opened it is
  accountable; others may sell into it on the same till. There is one till at
  first; more are added under Business and chosen per device on the Shift screen.
- **D50:** Blind count: before the count the Shift screen does not say how much
  should be there, so the cashier cannot simply type that figure. (A cashier can
  still add up the bills they may see.)
- **D51:** Only shortages above the limit alert the owner, not surpluses. Nobody
  but the owner signs off a shift they opened or closed; a flagged one needs a note.
- **D52:** Cash paid to suppliers and staff can be marked "taken from the till".
  Suppliers are an own line in the formula, staff counts as an expense. No more
  cash can be taken out than the drawer should hold. Replaces D48.
- **D53:** A deducted advance is not an expense again: the money left with the
  advance. "Settle" closes an advance without cash.
- **D54:** A business day can be closed only after all its shifts are closed. A
  shift may be closed with unpaid bills; they go to the next shift.
- **D55:** Some permissions are fixed and cannot be switched even by the owner:
  what the brief forbids cashiers, the owner settings for managers, and staff
  accounts for managers. Tax, service charge, limits, currency, timezone and the
  business day hour are owner settings.
- **D56:** 0018 moves the old attendance, salary and advance lists into the new
  tables and stops direct writing to `employees`, `expense_ledger` and
  `petty_cash`. The old program's staff and expense pages cannot save after that.
- **D57:** Not in the brief, so not built: adding change money to the till during
  a shift, and handing a running shift to another person.
- **A8:** Phase 9 (Staff and cash) is now empty; the owner decides what it becomes.

Tests (2026-12-12): app `npm test` 172 passed; root `npm test` 63 passed, 6
skipped (live tests without keys); Playwright 23 passed; lint, typecheck and build
clean. The four live checks (phase5, 6a, 6b, 7) are now part of the app tests
(app/db/livechecks.db.test.ts).

NOT VERIFIED: everything on the live project (advisors, live check, staff
accounts through the real crave-auth function from the new Change button); real
phones and tablets.

## Phase 6B — Purchase management and stock control

**Code finished 2026-12-12** on branch `crave-station` (brief:
docs/phases/phase-6b-brief.md). **Not live yet:** migrations 0016 and 0017 are
tested in memory only; 0013 is still not live (checked the same day). Nothing is
pushed.

| Brief item | Done as |
|---|---|
| 1. Purchases | `suppliers`, `purchase_orders`, `goods_receipts`, `supplier_payments` (0016). Stock → Purchases: ordered, received and difference per ingredient, invoice number, payment status, account with running balance. A receipt writes `purchase` ledger rows and the average cost |
| 2. Losses | Screen Losses with a page and record list each for wastage, expired, damaged, staff meals, complimentary; reason always; manager PIN above `loss_approval_value` (default Rs. 500 of cost) |
| 3. Stocktake | Stock → Stocktake: count, difference with money value, close with reason and approval; one ledger row per difference; closed ones cannot change |
| 4. Expiry | Optional date per delivered line; Stock → Expiring soon (`expiry_warning_days`, default 7) |
| 5. Reports | Reports: purchases by supplier, dues, losses by reason, stocktake differences |
| 6. Permissions | RLS: only owner and manager read purchases, costs and counts; every table has an audit trigger |

Go-live order: first the Phase 6A list below up to 0015, then 0016 and 0017, both
advisors, tests/sql/phase6b-purchasing-check.sql must answer "PHASE6B RESULT:
PASS", regenerate app/src/lib/database.types.ts, and only then push the app.

Phase 6B decisions:

- **D40:** The free stock entry of 6A (`record_stock`) is removed: it would get
  round the approvals. Stock now moves only through sales, deliveries, losses and
  stocktakes. Goods bought at the market are a delivery without an order;
  correcting one ingredient is a stocktake of one ingredient. Replaces D38/D39.
- **D41:** Cashier and kitchen may enter a loss, because they see it first. They
  get names and units only, never a cost, a stock level or the record list.
- **D42:** The limit is per entry, at average cost, and only the owner changes it.
  An ingredient without a known cost always needs approval. Managers type their
  PIN too, as in Phase 5. An approval is bound to exactly that entry.
- **D43:** Staff meals and complimentary food can be entered as menu items; the
  stock goes by the recipe. Complimentary food makes no bill and no kitchen ticket.
- **D44:** A receipt or payment is never edited. Cancelling a receipt takes back
  stock, average cost and debt; money already paid stays as an advance.
- **D45:** A payment without a receipt clears the opening balance first, then the
  oldest receipts. The opening balance is set once, with the new supplier.
- **D46:** The stocktake compares each count with the system stock of the moment
  it was entered, so the shop can stay open. Uncounted ingredients stay as they are.
- **D47:** Expiring batches are an estimate: the oldest delivery counts as used first.
- **D48:** Cash paid to suppliers is not taken off "Cash that should be in the
  drawer"; that belongs to the cash sessions of Phase 9. (Replaced by D52.)
- **A7:** Phase 8 (Purchases) is now empty; the owner decides what it becomes.

Tests (2026-12-12): app `npm test` 140 passed; root `npm test` 63 passed, 6
skipped (live tests without keys); Playwright 18 passed; lint, typecheck and build
clean. The three live checks (phase5, 6a, 6b) passed on the in-memory database.

NOT VERIFIED: everything on the live project (advisors, live check); real phones
and tablets.

## Phase 6A — Recipes and automatic inventory

**Code finished 2026-12-12** on branch `crave-station` (brief:
docs/phases/phase-6a-brief.md). **Not live yet:** migrations 0014 and 0015 are
tested in memory only, because 0013 must be live first. Nothing is pushed.

| Brief item | Done as |
|---|---|
| 1. Units, ingredients | `units`, `ingredients` (0014), packaging included; Stock screen |
| 2. Recipes | `recipes` per item and size, `modifier_recipes` per extra (general or per size); deals use the recipes of their items |
| 3. Stock ledger | `stock_ledger`, append-only, UNIQUE (ref_type, ref_id, ingredient_id, type); stock is the sum, view `stock_levels` |
| 4. Deduction | `private.deduct_stock_for_bill` inside the payment transaction, once per bill; full refund writes reversal rows, plus wastage if the food was made |
| 5. Cost and margin | Menu screen: cost, food cost % and margin per item, size, extra and deal (view `menu_costs`) |
| 6. Alerts and access | Low and below-zero alerts on the Stock screen and in the navigation; RLS lets only owner and manager read recipes, costs and stock |
| 7. CSV | Stock → Import: check first, then save all or nothing. Empty templates in docs/templates and as a download, also one filled with the menu |

Go-live order (each step needs the owner's yes):

1. Phase 5 go-live: migration 0013 together with the Phase 5 app.
2. Migration 0014, then 0015; both advisors; tests/sql/phase6a-inventory-check.sql
   must answer "PHASE6A RESULT: PASS"; regenerate app/src/lib/database.types.ts
   (the 6A objects in it were added by hand).
3. Only then push this app to `main`: it needs 0014 and 0015 (a full refund and
   the Stock screen fail without them).

Phase 6A decisions:

- **D33:** A part refund moves only money. Stock is reversed once, exactly as
  the bill took it (not by today's recipe), when the bill is fully refunded.
- **D34:** Food counts as made when the kitchen started any order of the bill, or
  when the person refunding says so; then it becomes wastage. Cancelling an item
  after the kitchen started is wastage too.
- **D35:** An item without a recipe can still be sold. It is listed under "Sold
  without recipe" and is not deducted later; count the stock once instead.
- **D36:** For deal parts like "any Large pizza" the cashier picks the item. Parts
  with no menu item (Cake, 5 Nuggets, 10 Hot Shots) are "Not in this list" and
  take no stock until the owner creates items for them.
- **D37:** Average cost has 6 decimals per g / ml / piece (unit cost only, rule 3
  stays for money). A purchase with a price updates the weighted average.
- **D38:** Stock entries are made by owner or manager only, need a reason (except
  purchases) and are never changed; a mistake gets a new entry.
- **D39:** Purchases are simple stock entries here. Suppliers, invoices and the
  full stocktake stay in Phase 8. The legacy table `inventory` is not used.

Tests (2026-12-12): app `npm test` 122 passed; root `npm test` 63 passed, 6
skipped (live tests without keys); Playwright 13 passed; lint, typecheck and build
clean. The live check passed on the in-memory database.

NOT VERIFIED: everything on the live project (advisors, live check); a CSV saved
by the owner's own Excel; real phones.

## Phase 5 — Tamper-proof billing core

**Code finished 2026-12-12** on branch `crave-station`, project
`erldcdaxnhxasrudbiyi`. Migrations **0011 and 0012 are applied** (additive).
**0013 is written and tested but NOT applied**: it closes the old way of
billing, so it goes live together with the new app.

Until 0013 is applied, the live app still records sales the old way and the
old tables can still be written by a signed-in cashier. The fraud protection
starts with the go-live, not before.

| Brief item | Done as |
|---|---|
| Data model | orders (extended), order_items, order_cancellations, bills, payments, bill_adjustments, approvals, day_closes, audit_log (0011); all writes through functions (0012) |
| 1. Bills never edited or deleted | No UPDATE/DELETE right for any app role, and `private.refuse_change` triggers stop every role, also the table owner and service_role. Status is worked out from the rows (view `bill_list`) |
| 2. Void / refund | Before payment: void. After payment: refund only (negative payment row). Both need a manager/owner PIN and a reason |
| 3. Discounts | Above `discount_approval_percent` (default 10, owner changes it in Business) a manager must approve; amount, percent, reason and approver are stored |
| 4. Cancelled items/orders | Kept in order_cancellations: who, when, why, approver, whether the kitchen had started |
| 5. audit_log | Written by triggers with user, role, device, time, before and after values; nobody can change or delete it |
| 6. Duplicate requests | `idempotency_key` on orders, bills, payments and adjustments; a repeat returns the first result |
| 7. Day close | Fixed copy of the day's figures; refused while a bill is unpaid; later sales count for the next day |
| 8. Screens | Manager approval window, reason list + free text, Bills (history) and bill detail with all adjustments; no Delete anywhere |
| 9. Reports | Reports screen: day figures, close day, voids/refunds/discounts/cancelled items per cashier per day |

Phase 5 decisions:

- **D25:** The database decides prices, tax and totals from the menu and the
  saved order; the app only sends choices and the total it showed. A different
  total is refused.
- **D26:** Approval takes two steps: the manager's PIN gives a one-time approval
  (3 minutes, for one requester, action, record and maximum amount), then the
  action uses it. 5 wrong PINs lock approving for 5 minutes.
- **D27:** The owner signs in with a password, so approves without a PIN on their
  own sign-in until they set an approval PIN (Business). After that the PIN is
  always asked. It can only be changed with the old PIN.
- **D28:** Cancelling any item after it was sent needs a manager, also before the
  kitchen starts. A void either reopens the orders (to make a corrected bill) or
  cancels them.
- **D29:** Invoice numbers are `YYYYMMDD-0001`, without gaps, per business day. A
  void bill keeps its number.
- **D30:** Every discount needs a reason, also below the limit.
- **D31:** Cashiers can read the bills of the last 24 hours; managers and the
  owner read all.
- **D32:** Database tests run the real migrations in an in-memory Postgres
  (PGlite, dev dependency, `app/db`). The Playwright tests use the same
  database instead of the hand-written mock (replaces D22).

Assumptions to confirm: the 10% discount limit, D28, D31.

- **A6 (2026-12-12):** The owner's Phase 5 brief covers the planned "Database
  foundation" (5) and "Billing and anti-fraud" (7). Numbers of the later phases
  are unchanged until the owner decides.

Tests run 2026-12-12:

| Check | Result |
|---|---|
| `npm run lint`, `npm run typecheck`, `npm run build` (app) | pass |
| `npm test` (app) | 10 files, 90 tests passed (31 of them database rules) |
| `E2E_BROWSER_CHANNEL=msedge npm run test:e2e` | 9 passed |
| `npm test` (root) | 69 tests: 63 pass, 0 fail, 6 skipped (live) |
| `tests/sql/phase5-billing-check.sql` on the live database, rolled back | PASS — same request twice: 1 bill; direct SQL refused 28 of 28; refund without approval refused; refund with manager PIN accepted; audit before/after recorded |
| Role and PIN lockout check (shortened phase2-rls-check) on the live database, rolled back | PASS |
| Advisors after 0012 | security: no RLS finding, 1 WARN (leaked-password protection is off, an Auth setting); performance: unused-index INFO only |

Two root tests were failing before this phase's app work and were corrected:
the made-up e2e key looked like a real one to the secret check (it was never a
real key), and the header test still expected the pre-Phase 4 Vercel settings
(D23, `app/dist`).

Go-live order (needs the owner's yes, best with no open tables):
1. push `crave-station`, wait for green CI;
2. apply 0013, run the advisors;
3. push `main`; refresh every device.
Between 2 and 3 (a few minutes) no bill can be made. The legacy Electron app
cannot record sales after this.

NOT VERIFIED: the new screens on the live site, real tablets and phones, the
thermal printer, two devices billing the same table at the same moment.

## Phase 4 — New app foundation

**Finished 2026-12-12** on branch `crave-station` (pushed at 1a665b1). Project
`erldcdaxnhxasrudbiyi`. Migration 0007 applied via the connector; advisors
after it: security 0, performance INFO only (the same 3 unused indexes).
Next migration number: 0008.

| Brief item | Done as |
|---|---|
| 1. New app | `app/`: Vite 8, React 19, TypeScript (strict), vite-plugin-pwa (installable, offline app shell). React Router, React Query (5 s refresh of tables/orders/bills), zustand cart, Dexie (menu snapshot and cart draft survive a reload), error boundary per screen, design system with 48–72 px touch buttons. Typed Supabase client from connector-generated types (`app/src/lib/database.types.ts`). |
| 2. Login and roles | Owner email + password; staff username + PIN via the `crave-auth` Edge Function; first-run owner setup screen. Role guards: cashier → tables, order, kitchen, billing; kitchen → kitchen only; owner/manager → also menu, staff, business. Idle logout: owner/manager 30 min, cashier 15, kitchen 120 (`settings.security.idleMinutes` overrides). Switched-off accounts are signed out. |
| 3. Core screens | Tables, Take Order (dine-in / takeaway / delivery, sizes, modifiers, deals, add-on orders onto an open table bill), Kitchen tickets (start → ready, KOT print), Billing (discount, delivery charge, per-head, cash/online, change), Receipt (80 mm, DUPLICATE on reprint), Menu admin (items, categories, sizes, modifiers with per-size prices, deals), Staff, Business settings. Brand from `business_settings` + `brand.config.json` everywhere. |
| 4. renderer/ | Untouched. Not removed yet: parity is not fully proven (real login, printers, Electron — see NOT VERIFIED). Removal will be its own commit after the owner's check. |
| 5. Tests and CI | Vitest (53 unit tests), Playwright e2e (cashier flow against a mock Supabase), `.github/workflows/ci.yml`: lint, type-check, Vitest, build and e2e on every push; legacy node tests in a second job. |
| 6. Vercel | `vercel.json`: install `cd app && npm ci`, build `cd app && npm run build`, output `app/dist`, SPA rewrite, security headers kept. |

Phase 4 decisions:

- **D20:** Sale discounts are audited by a database trigger (migration 0007,
  `private.audit_sale_discount`): a `discount` audit row when a sale is
  recorded with a discount, `discount_change` if it changes later. Manager
  approval for discounts belongs to the billing/anti-fraud phase.
- **D21:** The new app keeps the legacy data rules (order id `ORD`+time,
  bill key = table number for dine-in, tombstones instead of deletes,
  `updated_at` optimistic lock on open bills), so the legacy app and the new
  app can share the database until the switch-over.
- **D22:** End-to-end tests use an in-memory mock of Supabase
  (`app/e2e/mockSupabase.ts`): no real staff accounts exist, and CI must not
  create accounts in the client's project. The real database side of the
  same flow is checked by `tests/sql/phase4-cashier-flow-check.sql`
  (rolled back).
- **D23:** The Vercel CSP allows same-origin framing (`frame-ancestors 'self'`,
  `X-Frame-Options: SAMEORIGIN`) because receipts print through a
  same-origin iframe; framing by other sites stays blocked. No inline
  scripts (`script-src 'self'`).
- **D24:** On this PC the downloaded Playwright browser is blocked by Windows
  Application Control; locally the e2e test runs with
  `E2E_BROWSER_CHANNEL=msedge`. CI uses Playwright's own Chromium.

Tests run 2026-12-12:

| Check | Result |
|---|---|
| `npm run lint` (app) | 0 problems |
| `npm run typecheck` (app) | pass |
| `npm test` (app, Vitest) | 7 files, 53 tests passed |
| `npm run build` (app) | built, service worker generated |
| `E2E_BROWSER_CHANNEL=msedge npm run test:e2e` (dev server) | 2 passed (wrong PIN refused; full cashier flow) |
| Same e2e against the production build served with the vercel.json headers | 2 passed (no CSP breakage) |
| `npm test` (root, legacy) | 69 tests: 63 pass, 0 fail, 6 skipped (live) |
| `tests/sql/phase4-cashier-flow-check.sql` via execute_sql (rolled back) | PASS — cashier reads menu; 2 orders + 2 open bills + table occupied; kitchen item change refused; double settle refused (23505); 1 discount audit row; nothing left behind |

GitHub Actions: CI green for 1a665b1, as reported by the owner on 2026-12-12
(private repo, not seen from this workspace).

Live since 2026-12-12: https://crave-station.vercel.app (Vercel project
`crave-station`, Hobby plan, deploys GitHub `main`). Checked: build from
4778cac, setup screen, SPA routes, security headers, repo files not served.
GitHub `main` was fast-forwarded to the new app (owner approved), so every push
to `main` goes live; pushes to `crave-station` should only make previews.
The owner created the real owner account; owner sign-in reaches Tables
(1 active owner in the database). The four Eden Crust Vercel projects were
deleted at the owner's request; `dogar-sajji-rms` was not touched.

Menu (migration 0008, 2026-12-12): 63 items and 22 deals from the owner's price
list PDF (previous brand's name left out), plus prices for Zinger Burger, Regular
Fries, Extra Cheese and Extra Chicken. Migration 0009 retired the 10
unpriced sample items and 2 sample deals from 0006 (owner approved, tombstones
only). Live now: 66 items, 22 deals. Still PRICE_TBD: 23 items (18 pizzas, 5
wraps) and 8 modifier options.

Bugs found while the owner tried the live app (2026-12-12):
- Sign out ended the account's sessions on every device, and the other screen
  still looked signed in. Fixed in 7496e89 (this device only; an ended session
  now returns to the login screen).
- Creating staff always failed ("Account is not active"): service_role had no
  rights on `profiles`, so no staff action in crave-auth had ever worked live.
  Fixed by migration 0010; tests/sql/staff-admin-check.sql passes (rolled back).
  crave-auth still shows "Account is not active" for any database error there.

Seen on the live app 2026-12-12: the owner created a staff member, a cashier signed
in with a PIN, and the owner's dine-in sale with a discount was recorded and
audited.

NOT VERIFIED: a bill made by the cashier on the live app, idle logout with a real session,
receipt/KOT on the thermal printer, tablets and phones. The Vercel Hobby plan is
for non-commercial use: choose a plan before daily use in the shop.

## Phase 3 — Rebrand to Crave Station and white-label

**Finished 2026-12-12** on branch `crave-station`, project
`erldcdaxnhxasrudbiyi`. Migrations 0005 and 0006 applied via the connector;
advisors after each: security 0, performance INFO only (3 unused indexes on
new/empty tables).

| Brief item | Done as |
|---|---|
| 1. Brand config | `business_settings` table (one row) + `brand.config.json` → `npm run config` writes `renderer/brand-defaults.js` and package.json productName / appId. `renderer/brand.js` feeds sign-in, top bar, page title, favicon, splash, receipts, KOTs, closeout reports. Owner/manager edit it in the app: 🏷 Business. Old-name grep is a test (`tests/brand.test.js`). |
| 2. Logo | Placeholder text logo `renderer/assets/brand/logo.svg` + `icon.png` (also `build/icon.png`). Replace the files, or set a logo URL in 🏷 Business. |
| 3. Fresh schema | Migrations 0005 (white-label, sizes, modifiers, deal components, tax fields, audit triggers, RLS) and 0006 (Crave Station seed). No default users. |
| 4. Starter menu | 8 categories, 7 pizzas × 4 sizes, 6 other items, 2 deals; every price 0 + PRICE_TBD. Orange PRICE_TBD banner on Take Order and Menu until all prices are set. |
| 5. Modifiers and deals | Groups Crust (pick 1), Extra Toppings, Sauces; price per size (`modifier_option_prices`). Deals list their parts in `deal_components`. Price screen: 💲 Deals & Modifier Prices. |
| 6. Receipt and KOT | `renderer/receipt.js` (80 mm): brand header, address, phone, invoice #, order type, table, cashier, items with modifiers, service charge, tax, total, footer. Reprints say DUPLICATE (receipt from the transaction log, KOT from the kitchen board). |
| 7. Tables | `business_settings.table_count` (default 10); 10 tables seeded, 11–12 tombstoned. Changing the number in 🏷 Business adds tables or retires free ones. |
| 8. Setup guide | `docs/NEW_CLIENT_SETUP.md`. |

Phase 3 decisions:

- **D14 (2026-12-12, owner):** The owner's Phase 3 brief (rebrand +
  white-label) replaces the planned "Database foundation" Phase 3 (now Phase 4).
- **D15:** Anonymous visitors may read only `id, name, tagline, logo_url,
  theme` of `business_settings` (the sign-in screen needs the name and logo).
  Address, phone, tax and the rest need a signed-in staff member.
- **D16:** Migration 0006 is Crave Station's own data; a new client skips it
  or runs an edited copy (see NEW_CLIENT_SETUP.md).
- **D17:** Bill math: discount first, then service charge on (subtotal −
  discount), then tax on (that + service charge); per-head and delivery
  charges are added untaxed. Money is integer paisa in `receipt.js`.
- **D18:** appId stays `com.cravestation.rms` so installs on the shop PC
  upgrade instead of installing a second app.
- **D19:** The modifier price-per-size table and the deal parts are new
  cloud tables; the offline SQLite copy does not hold them yet (the app reads
  them from the cloud). Offline mode belongs to Phase 11 (was 10 before A5).

## Phase 2 — Security and login

**Finished 2026-12-12** (code 2026-12-11: bc530e1 migrations 0003–0004,
8ced714 login, PIN Edge Function, protected server.js, env config, security
headers). Security advisor: 0 findings.

Done-criteria, run live against `erldcdaxnhxasrudbiyi`:

| Criterion | How tested | Result |
|---|---|---|
| (a) cashier cannot change a menu price via the API | `tests/sql/phase2-rls-check.sql`: throw-away cashier + manager, queries run as role `authenticated` with their JWT claims (the PostgREST path), whole transaction rolled back | PASS — cashier: price/size/deal/tax updates change 0 rows, menu insert and modifier price refused, cannot read PIN hashes or change its role; manager control: 1 row changed and 1 `price_change` audit row |
| (b) anonymous requests get no data | `npm run test:live` (publishable key only): every public table, writes, RPCs | PASS — no rows from 24 tables; only the brand columns of business_settings are public (D15); insert/update/delete and RPCs refused |
| (c) the 6th wrong PIN is locked | `npm run test:live` via the `crave-auth` Edge Function (unknown username) + SQL check with a real PIN | PASS — 401 ×4, then 429 on the 5th and 6th, lock ≈ 5 min; a real cashier's RIGHT PIN is refused while locked |
| (d) no plain-text password anywhere | `tests/no-plaintext-secrets.test.js`; DB check | PASS — app_users has no password column and 0 rows; PIN hashes are bcrypt (constraint) |

Browser check (static preview, real project): first-run setup screen shows,
its checks stop a short or mismatched password before any request; staff
PIN sign-in with a wrong PIN shows "Wrong username or PIN". Password fields
use `autocomplete` new/current-password and nothing is pre-filled.

Left behind on purpose: 7 `login_attempts` rows for the throw-away
usernames `p2-locktest-*` / `p2-uitest`, and the matching `login_locked`
audit row (audit_log is append-only).

Not verified (no real accounts exist yet, by design): successful owner
sign-in, successful staff PIN sign-in, idle logout and change-PIN with a real
session. They are checked when the owner runs first-time setup (see
NEW_CLIENT_SETUP.md step 7).

Note: `tests/sync-live.test.js` (Phase 1) writes menu rows with the public
key; since Phase 2 that is refused by design, so it would now fail if run.
It needs a signed-in manager session — to be reworked in the offline-mode
phase.

## Phase 1 — Fix verified bugs in the existing app

**Finished 2026-12-11** on branch `crave-station`. Supabase project
`erldcdaxnhxasrudbiyi`; migrations 0001 and 0002 applied via the connector,
advisors after each: security 0, performance 0.

| # | Fix | Where |
|---|---|---|
| 1 | `getBusinessDate()` (Asia/Karachi, cutoff 05:00, configurable) replaces all 21 UTC dates | renderer/business-date.js:58, renderer/index.html (e.g. finalizeSale 4014–4016), ipc.js:82 |
| 2 | PUT /api/orders/:id matches the exact id, 404 when missing; PUT /api/tables/:id added | server.js:198, server.js:230 |
| 3 | Deletes sent as tombstones; tables with cloud history are authoritative; no re-seed | renderer/cloud-sync.js:42, renderer/index.html:6053, 6466, 6622; migration 0001 |
| 4 | Only changed rows written; trigger refuses writes based on an older updated_at | renderer/index.html:6246; supabase/migrations/0001_sync_versioning.sql:24 |
| 5 | `escapeHtml()` / `jsArg()` on user text in HTML and inline handlers | renderer/index.html:749, 754 (+ ~125 call sites) |
| 6 | ROLE_CRDogarTIALS → ROLE_CREDENTIALS (old EDEN→Dogar replace) | renderer/index.html:831 |
| 7 | roti_orders, localStorage/legacy migrations, hfc_/desi-bites keys removed; printers use crave_* settings | renderer/index.html:3783, database.js, server.js, ipc.js, preload.js |
| 8 | Schema idempotent (CREATE IF NOT EXISTS, no DROP); reset moved to dev-only | supabase_schema.sql:18, supabase/dev-only/RESET_DANGER_drops_all_tables.sql |
| 9 | purgeLastTwoDaysData, clearAllExceptMenu, database.clearAllData disabled | renderer/index.html:4677, 6719; database.js:701 |
| 10 | Poll: 1 RPC, only changed tables, paused when hidden; no redraw during modal/form | renderer/index.html:6792, 6169, 6184; migration 0002 |

Tests (`npm test`): 21 pass, 0 fail, 2 skipped (live tests need env vars).
Live run against Supabase: 2 pass (delete stays deleted; stale write refused),
test rows removed afterwards (checked: 0 left). Browser smoke test (static
server, offline mode): login, dashboard, menu render; XSS payload in item and
category names not executed; redraw deferred while modal/input active; poll
does nothing while hidden and fetches only changed tables.

NOT VERIFIED: Electron desktop app, LAN server with real SQLite, thermal
printers, two real devices against the cloud. Manual tests are in the Phase 1
report.

## Phase 0 — status

**Finished 2026-12-11.** Re-checked at close: new Supabase project still has 0 tables and 0 migrations; repo has 33 tracked files, none from the exclude list; no keys in pushed history or docs.

| Step | Status |
|---|---|
| Fresh-history repo, first commit "Initial import from Dogar Sajji RMS", branch `crave-station` | Done |
| Remote repo attached and pushed | Done — `mudassirafzal00381/Crave-Station` (owner chose this repo over a new `crave-station-pos`). Old history replaced by force-push with lease on 2026-12-11 (owner approved). Repo made **private** by the owner; checked 2026-12-11: anonymous GitHub API and web page return 404, authenticated git access works. |
| CLAUDE.md and this file | Done |
| New empty Supabase project `crave-station` | Done, then superseded by D7 — ref `hrksensdpaxtksswlwcg`, ap-south-1 (Mumbai), created at $0 (no cost confirmation requested by Supabase) |
| Migrations | None applied (by design for Phase 0) |
| Secret scan | Done — see Secret scan |
| Read-only CSV backup of old Dogar Sajji DB | Not done — owner: leave Dogar Sajji untouched (D4) |

### Supabase

- Organization: `hafizg00381@gmail.com's Org` (client's account).
- Existing project (not created in this phase, not modified): ref
  `erldcdaxnhxasrudbiyi`, "Crave Station", ap-south-1, created 15:04 UTC by the owner
  in the dashboard. It is NOT the empty project from this phase and NOT Dogar Sajji
  (`obeaiypgrowizbvbzgcr`, owner's own account). Checked 2026-12-11 (read-only):
  15 legacy tables, data only in `tables` (12 rows) and `app_users` (3 default
  users); no orders, sales or menu. **Chosen by the owner as the rewrite's
  project (D7).**
- **New project `crave-station`: ref `hrksensdpaxtksswlwcg`, ap-south-1 (Mumbai),
  created 2026-12-11 via the connector.** Checked right after creation: status
  ACTIVE_HEALTHY, 0 tables in `public`, 0 migrations. **Not used (D7)** — owner
  may delete it.
- The org is now at the free-plan limit (2 active projects).

### Secret scan (2026-12-11)

Values are not written here. Scanned: this repo's files, and the full history of
the old folder (all branches, including what was pushed to the public
`mudassirafzal00381/Crave-Station` repo).

This repo (fresh history): no Supabase URLs or keys. Remaining credential-like
items are hardcoded default passwords `1234` for `admin`, `order1`, `order2`:

- `database.js:751-753` (SQLite seed users)
- `supabase_schema.sql:223-225` (cloud seed users)
- `renderer/index.html:816` (`ADMIN_CREDENTIALS`)
- `renderer/index.html:878-880, 885-887, 930-932, 963-965` (fallback user lists)
- `renderer/index.html:910, 981, 1004, 6402` (fallback to `1234` when no password)
- `renderer/index.html:982` — **login accepts `1234` for admin/order1/order2 even
  after their password was changed** (backdoor)
- `renderer/index.html:676` (login placeholder text shows the default)
- `PROJECT_DOCUMENTATION.md` (2 mentions of the default)

Old history (not in this repo, but public on GitHub `Crave-Station` `main` and
`crave-station` branches, and in `devmudassirafzal/Dogar-Sajji`):

- Dogar Sajji project URL and **anon JWT** (ref `obeaiypgrowizbvbzgcr`, role anon)
  in `renderer/index.html`, `renderer/supabase-config.js`, `supabase-config.js`.
- Crave Station Sydney project URL + publishable key (project deleted).
- Crave Station Mumbai project URL + publishable key (`erldcdaxnhxasrudbiyi`),
  in both config files on the `crave-station` branch.
- No `service_role` / secret keys found anywhere.

## Decisions and Assumptions

- **D1 (2026-12-11):** The import is the current Crave Station state of the
  legacy app (already rebranded, empty menu, isolated storage keys), not the
  untouched Dogar Sajji code — the untouched code contains the old project's
  key. Supabase URL/key in `supabase-config.js` are left blank; the legacy app
  can be pointed at a project from its in-app Cloud settings screen.
- **D2:** `supabase/migrations` from the old folder (0001 legacy baseline, 0002
  grants) were not imported: they describe the old project, and Phase 0 applies
  no migrations. Migration numbering in this repo starts fresh.
- **D3:** `.gitignore` also ignores `.env*` (except `.env.example`) and SQLite
  WAL files.
- **D5 (2026-12-11, owner):** Use the existing `Crave-Station` GitHub repo; its
  `main` and `crave-station` branches were force-pushed with this fresh history.
  Old commits are no longer on any branch, but GitHub can keep unreferenced
  commits reachable by direct link for a while; only GitHub Support can purge them.
- **D4 (2026-12-11, owner):** Dogar Sajji stays exactly as it is — no changes
  to its repo, Supabase project or keys (no rotation, no export). Its anon key
  remains in old public git history; accepted by the owner.
- **D11 (2026-12-11, owner):** Phase 2 = "Security and login" (owner brief,
  saved in docs/phases/phase-2-brief.md). It runs on `erldcdaxnhxasrudbiyi`
  (owner clarified the brief's "NEW project (crave-station)" means this one,
  not `hrksensdpaxtksswlwcg`).
- **D12 (2026-12-11, owner):** server.js is protected (JWT on every route,
  CORS limited to the app origin, 127.0.0.1 unless LAN mode is enabled,
  /api/save-all removed), not deleted — Electron printing uses /api/print.
- **D13 (2026-12-11, owner):** Phase 2 starts in a new chat in
  `D:\Projects\crave-station-pos` (rule 8).
- **D8 (2026-12-11, owner):** Phase 1 = fix the verified bugs in the existing
  (legacy) app, no new features. Because the legacy app now runs on
  `erldcdaxnhxasrudbiyi`, the D7 plan to drop its 15 legacy tables is cancelled;
  migrations 0001/0002 add sync columns, trigger and RPC to them instead.
- **D9 (2026-12-11):** Versioned sync covers the Supabase path, which every
  device treats as the master copy. The offline LAN/SQLite path (server.js
  /api/save-all, Electron SQLite) still saves whole lists; a write there can
  overwrite another device's change while the cloud is unreachable. Proper fix
  belongs to the offline-mode phase (outbox queue).
- **D10 (2026-12-11):** Pakistan is UTC+5 with no DST, so the old UTC date
  happened to equal a 05:00-cutoff business date. Fix #1 changes no stored
  dates today; it makes the rule explicit, timezone-safe and configurable.
- **D7 (2026-12-11, owner):** The rewrite uses the owner's project
  `erldcdaxnhxasrudbiyi`, not `hrksensdpaxtksswlwcg`. Phase 1's first migration
  drops its 15 legacy tables (only 12 restaurant-table rows and 3 default users,
  no orders/sales/menu) — owner approved this drop. After that the legacy app in
  `renderer/` no longer works against this project.
- **D6 (2026-12-11, owner):** Phase list 0–11 and the 8-part Phase Report
  format approved (replaces the earlier proposed 0–12 list).
- **A3:** Owner briefs renamed Phase 1 (bug fixes) and Phase 2 (security and
  login); the other planned phases keep their names and fill 3–12. Owner to
  confirm the order of 3–12.
- **A2 (closed in Phase 3):** the old client's documentation files and
  images were removed from the repo (they are still in git history).
- **A4 (2026-12-12):** Owner's Phase 3 brief took the Phase 3 slot; the old
  Phase 3 (database foundation) is now Phase 4. Owner to confirm the order of
  4–12.
- **A5 (2026-12-12):** The owner's Phase 4 brief (new app foundation) took
  the Phase 4 slot; "Database foundation" is now Phase 5 and the later phases
  move down by one (last is Phase 13). Confirmed by the owner the same day;
  CLAUDE.md updated.
