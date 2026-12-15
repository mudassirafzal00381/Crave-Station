# Acceptance checklist (UAT)

**About the 13 areas:** the client's own list of 13 feature areas is in no file and no
chat of this project. The areas below were put together from the owner's phase briefs
(Phases 2 to 11). Owner: compare them with your list; what is missing gets added here.

- **[x] automatic** = an automatic test does exactly this and passed on 2026-12-13. The
  test is named as `file › beginning of its title`; `tests/uat-docs.test.js` checks that every
  named test exists. They run against a real Postgres in memory, **not** the live project.
- **[ ] manual** = needs real hardware, a real phone or the live project. Nobody has done it
  yet. Do it after the go-live, fill in result, date and name.

Practise the automatic ones yourself with `npm run demo` (docs/TRAINING-PLAN.md).

## 1. Sign-in, roles and security

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | Wrong PIN | refused | `cashier-flow.spec.ts › wrong PIN is refused` |
| [x] | Five wrong passwords | locked, the owner is told | `security.spec.ts › wrong passwords are locked after five` |
| [x] | Owner with two-step sign-in on | the password opens nothing; the code opens | `security.spec.ts › owner with two steps switched on: the password alone opens nothing` |
| [x] | Windows Tables, and Takeaway and delivery | apart; every order shows its items, a delivery also phone and address | `screens.spec.ts › tables have a window` |
| [x] | Sign-in page | no scrolling at any size, logo on it | `screens.spec.ts › the sign-in page never scrolls` |
| [x] | Lost phone | a recovery code works once | `security.spec.ts › owner: username and password are enough` |
| [x] | Sign out another device | it is out at once | `security.spec.ts › the owner sees every device` |
| [x] | Cashier asks the database directly | no price, recipe or stock can be changed | `staffcash.db.test.ts › a cashier changes no price` |
| [x] | Nobody signed in | no data at all | `kitchen.db.test.ts › it cannot write the kitchen tables, and a visitor sees nothing` |

## 2. Menu, sizes, extras, deals, brand

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | Price from the menu, not from the till | a made-up price is refused | `billing.db.test.ts › refuses a price the app made up` |
| [x] | Size and extra | price and recipe of that size | `whole-day.spec.ts › order, kitchen, bill, refund` |
| [x] | Deal with a choice | asks which item | `stock.spec.ts › a deal asks which item goes in` |
| [x] | Another restaurant | own name and menu, first sale works | `migrations.db.test.ts › a new client` |

## 3. Orders: dine-in, takeaway, delivery

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | Order for a table | table is occupied, kitchen has it | `cashier-flow.spec.ts › dine-in → kitchen` |
| [x] | More tables | typed in Business, on the order screen at once; one in use stays | `cashier-flow.spec.ts › more tables` |
| [x] | Delivery without phone or address | cannot be sent | `kitchen.spec.ts › delivery needs phone and address` |
| [x] | Every screen on 5 sizes (PC, big screen, tablet, phone) | nothing moves sideways, buttons at least 48 x 48, text at least 16 px | `screens.spec.ts › every window of the order screen` |
| [x] | Presses for one order | takeaway 5 to the kitchen, 7 with payment; dine-in 11; one item more 3 | `rush.spec.ts › tap count` |
| [x] | Rush hour: 20 orders in a row | all right, screen answers within 0.1 seconds | `rush.spec.ts › 20 orders in a row` |
| [x] | Reload, undo, change of table | no item is lost | `rush.spec.ts › nothing typed is lost` |
| [x] | Keyboard only | a whole sale | `rush.spec.ts › a whole sale with the keyboard` |
| [ ] | **M11** Order screen in the shop | ten points of [SHOP-TEST.md](SHOP-TEST.md) | manual |
| [x] | Pressed twice | one order | `billing.db.test.ts › a repeated request makes one order` |

## 4. Kitchen screen and kitchen tickets

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | New order | on the kitchen screen within 2 seconds | `kitchen.spec.ts › two browsers: the order is in the kitchen` |
| [x] | Cancelled item | CANCEL on screen and ticket | `kitchen.spec.ts › a cancelled item` |
| [x] | Stations | each has its own ticket | `kitchen.spec.ts › stations: the owner routes` |
| [x] | Kitchen account | sees no price anywhere | `kitchen.spec.ts › the kitchen account sees only the kitchen` |
| [ ] | **M1** Kitchen printer | one ticket per order, by itself, readable, right width | manual |
| [ ] | **M2** Printer switched off | red message at the till; printed when it is back on | manual (only with `desktop/`) |
| [ ] | **M3** Kitchen tablet | sound is loud enough; order there within 2 seconds | manual |

## 5. Bills, payments, receipts

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | Cash with change | right change, receipt | `cashier-flow.spec.ts › dine-in → kitchen` |
| [x] | Split payment | parts must give the total | `cashier-flow.spec.ts › cancel an item, split payment` |
| [x] | A part now, the rest later | receipt PARTIAL with the balance, then PAID | `cashier-flow.spec.ts › a part now and the rest later` |
| [x] | Invoice numbers | run on over all days, no gap, no double | `invariants.db.test.ts › bill numbers have no gap` |
| [x] | Bill now, pay later | open until paid | `cashier-flow.spec.ts › bill made first and paid later` |
| [x] | Till and database | never one paisa apart | `invariants.db.test.ts › 60 bills with odd prices` |
| [x] | Instructions for one item | on the kitchen screen and paper; a second print says REPRINT | `kitchen.spec.ts › instructions for one item` |
| [x] | Printed again | says DUPLICATE | `receipt.test.ts › reprint says DUPLICATE` |
| [ ] | **M4** Receipt printer | logo, address, items with unit price, total and payment status readable; paper is cut | manual |

## 6. Protection against cheating

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | Refund without a manager | refused | `billing.db.test.ts › a refund without approval is rejected` |
| [x] | Big discount | needs the manager's PIN for this bill | `billing.db.test.ts › above the limit: needs approval` |
| [x] | Change or delete a bill | impossible, also for the owner and the administrator | `invariants.db.test.ts › no screen account may delete` |
| [x] | Audit log | who, when, device, reason, before and after | `billing.db.test.ts › records user, role, time` |

## 7. Recipes and automatic stock

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | Sale of a large pizza with extra cheese | exactly the recipe goes out | `inventory.db.test.ts › a Large Pepperoni with Extra Cheese` |
| [x] | Same bill sent twice | one deduction | `inventory.db.test.ts › the same bill submitted twice` |
| [x] | Refund | stock back, or waste if it was cooked | `inventory.db.test.ts › a full refund restores the stock` |
| [x] | Month of sales | stock = sum of the ledger | `invariants.db.test.ts › the stock on the screen` |
| [x] | Low stock | alert | `stock.spec.ts › import, sale, low-stock alert` |

## 8. Purchases and suppliers

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | Ordered 10, came 8 | difference shown, 8 in stock | `purchasing.spec.ts › order, short delivery` |
| [x] | Supplier account | balance after each delivery and payment | `purchasing.db.test.ts › payments move the running balance` |
| [x] | Wrong delivery taken back | stock and debt go back | `purchasing.spec.ts › goods without an order` |

## 9. Losses and stocktake

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | Staff meal, waste | out of the stock, own report | `purchasing.spec.ts › the cashier enters a staff meal` |
| [x] | Big loss | needs a manager | `purchasing.db.test.ts › above the limit a manager approves` |
| [x] | Count | difference with its value; closed for ever | `purchasing.spec.ts › stocktake: count` |

## 10. Staff, attendance, salary, rights

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | New cashier | can sign in | `staffcash.spec.ts › staff accounts` |
| [x] | Cashier leaves | switched off, old bills stay; new PIN possible | `whole-day.spec.ts › a cashier who leaves` |
| [x] | Salary with an advance | the advance is taken off once | `staffcash.spec.ts › employees: attendance` |
| [x] | Right switched off | gone in menu and database | `staffcash.spec.ts › the owner switches a permission off` |

## 11. Cash shifts and closing the day

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | No open shift | no order, no payment | `staffcash.db.test.ts › without an open shift` |
| [x] | Short drawer | difference stored, owner told, manager signs | `staffcash.spec.ts › a whole shift` |
| [x] | Two tills | two shifts | `staffcash.spec.ts › the kitchen has no shift` |
| [x] | Close the day | only with all shifts closed | `cashier-flow.spec.ts › manager: report per cashier` |
| [x] | Expected cash of 34 shifts | equals the sum counted by hand | `invariants.db.test.ts › cash in the drawers` |

## 12. Owner's phone: dashboard, reports, alerts

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | Totals | same as the manual SQL | `owner.spec.ts › dashboard: same numbers` |
| [x] | New bill | appears by itself | `owner.spec.ts › a bill and an expense` |
| [x] | 14 reports | PDF and Excel open | `owner.spec.ts › every report shows` |
| [x] | Cashier opens the dashboard | refused | `owner.spec.ts › only owner and manager get in` |
| [ ] | **M5** Owner's real phone | installs to the home screen; "Live"; sale appears within seconds | manual |
| [ ] | **M6** Message on the phone (optional) | arrives when the app is closed | manual, docs/OWNER-DASHBOARD.md |

## 13. Without internet, backup, restore

| | Check | Expected | Proof |
|---|---|---|---|
| [x] | 20 bills without internet, crash while sending | exactly 20 bills, stock once each | `offline.spec.ts › 20 bills without internet` |
| [x] | Refused entry | reason shown, can be sent again | `offline.spec.ts › refused entries` |
| [x] | Backup | encrypted, restored, every row compared | `backup.db.test.ts › works: same dashboard` |
| [x] | App on the restored copy | old bills there, next number right | `restore.spec.ts › the app runs on a restored backup` |
| [ ] | **M7** Airplane mode on a real till | the 7 steps of docs/OFFLINE.md | manual |
| [ ] | **M8** First real backup on GitHub | green; log says all the same; dashboard shows the time | manual, docs/RESTORE.md |
| [ ] | **M9** Restore into a blank Supabase project | "RESTORED …"; owner signs in, yesterday's sales are right | manual, docs/RESTORE.md |
| [ ] | **M10** (optional) Real authenticator app with the live project | code accepted; recovery code works | manual |

## Results of the manual checks

Filled in by the owner. Empty = not done.

| No. | Result (OK / problem: …) | Date | Name |
|---|---|---|---|
| M1 Kitchen printer | | | |
| M2 Printer off | | | |
| M3 Kitchen tablet | | | |
| M4 Receipt printer | | | |
| M5 Owner's phone | | | |
| M6 Phone message (optional) | | | |
| M7 Airplane mode | | | |
| M8 First real backup | | | |
| M9 Restore, real project | | | |
| M10 Authenticator, live | | | |
| M11 Order screen in the shop | | | |
