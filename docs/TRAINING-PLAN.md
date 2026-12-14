# Training plan

Three sessions, five hours together. Everything is practised in **practice mode**: the
real app with a made-up shop, made-up prices and a month of made-up sales. Nothing
reaches the real shop, and every start is fresh.

## Before

1. A laptop with Node.js 22 and this repository; in `app`: `npm ci` once, with internet.
2. Start (about one minute):

```powershell
npm run demo
```

Three windows open: **till**, **kitchen**, **owner's phone**. The terminal shows the
made-up accounts and the owner's code, and stays open. Type `off` + Enter there to take the
internet away, `on` + Enter to bring it back. Practise one round yourself.

3. Printed for everybody: their part of [USER_MANUAL.md](USER_MANUAL.md) (English or اردو).
4. Best order: kitchen, cashiers, owner. The manager joins the cashier **and** the owner session.
5. Real printers are not part of practice mode. Show them in the real shop (M1, M2, M4 in
   [UAT-CHECKLIST.md](UAT-CHECKLIST.md)). If a browser print window opens, press Cancel.

Way to teach: show once, let them do it twice, let them explain it. Everybody presses
the buttons themselves.

## Session 1: Cashier (2 hours)

| Time | Topic | Exercise |
|---|---|---|
| 0:00 | Why own PIN, nothing can be deleted | Sign in, sign out |
| 0:10 | The one order screen: groups, items, order, **Tables**, **Kitchen**; Bills and Shift under **☰ More** | Find table 3 (food ready) and table 5 (cooking) |
| 0:20 | Orders: item = 1 press, pizza = extras then size; Undo; Repeat last | Table 7: large pizza with extra cheese, loaded fries, note "less spicy" |
| 0:35 | Takeaway, delivery, adding to a table | One delivery with address; two drinks more for table 5 |
| 0:45 | Bill in cash | Table 7, customer gives 5,000. How much change? |
| 0:55 | Other payments | Split: 1,000 cash, the rest Easypaisa; one bill now, paid later |
| 1:05 | *Break* | |
| 1:15 | With the manager | Small discount alone; 20% discount, one cancelled item, one refund with the manager's PIN |
| 1:30 | No internet | Trainer types `off`: two sales. `on`: the waiting number goes to zero |
| 1:40 | Cash | Expense 300 for gas; close the shift by counting notes |
| 1:50 | Test | See below |

**Passed when the cashier, without help:** takes an order with size, extra and note · makes a
cash bill with change · splits a payment · knows who approves a refund · goes on without
internet and says what must not be done (clear the browser) · closes a shift.

## Session 2: Kitchen (1 hour)

| Time | Topic | Exercise |
|---|---|---|
| 0:00 | Sign in, sound | Turn the sound on |
| 0:05 | Reading a card | Which order is oldest? What is the note on table 5? |
| 0:15 | Start, ready | Trainer sends four orders; Start preparing → Mark ready in the right order |
| 0:30 | CANCEL and DUPLICATE | Trainer cancels an item: what do you do? |
| 0:40 | Paper tickets | Find an old ticket, print preview |
| 0:45 | Losses (if the owner allows it), no internet | Enter a burnt pizza; work from paper |
| 0:50 | Test | |

**Passed when the cook, without help:** starts the oldest order first · reads size, extra and
note aloud · stops at CANCEL · does not cook a DUPLICATE twice · marks ready at once.

## Session 3: Owner and manager (2 hours)

| Time | Topic | Exercise |
|---|---|---|
| 0:00 | Two-step sign-in, recovery codes, PIN is secret | Sign in with the code from the terminal. Where do the 10 codes lie? |
| 0:15 | **Dashboard** | Read today, week, month, and yesterday with Custom. What is "estimated profit", and what is not in it? |
| 0:30 | **Alerts** | Find a refund and a shortage; who, when, why; mark as seen |
| 0:40 | **Reports** | Items of the month as PDF; profit as Excel; download of all data |
| 0:55 | *Break* | |
| 1:05 | **Approvals** | The cashier asks for a 20% discount, a void, a refund: read the amount first, then the PIN |
| 1:15 | **Cash closing** | A shift 500 short: Cash summary → Review → Sign off; close the day |
| 1:30 | Menu, stock, staff | Change a price; receive a delivery that is short; switch off a cashier; new PIN |
| 1:45 | **Backup** | What "Last backup" says, what red means, where the passphrase is, who calls whom |
| 1:50 | Test | |

**Passed when the owner, without help:** signs in with the code · says yesterday's sales and the
difference of the last shift · refuses an approval whose amount is wrong · closes a day ·
switches off an account · knows where recovery codes and backup passphrase are.

## First week

- Day 1: somebody who knows the app stands at the till during the rush.
- Every evening: cash difference and alerts with the manager, 10 minutes.
- Day 7: stocktake of cheese, chicken and flour; compare with the app; correct recipes.

## Attendance

| Name | Role | Session | Date | Passed | Signature |
|---|---|---|---|---|---|
| | | | | | |
| | | | | | |
| | | | | | |
| | | | | | |
| | | | | | |
