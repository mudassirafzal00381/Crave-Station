# Working without internet

## What works, and what does not

| Works without internet | Needs internet |
|---|---|
| Orders, bills, taking payment (also split) | Void, refund, cancelling items |
| Discount within the cashier's limit | Discount above the limit (manager PIN) |
| Receipt and kitchen ticket on the printer of this device | Taking cash out with a manager PIN |
| Cash expense, opening a shift | Closing a shift or a day |
| Signing in with a PIN used on this device in the last 24 hours | Owner sign-in, a new PIN, a new device |
| Menu, tables, open orders and bills as they were last loaded | Kitchen screen on other devices, reports, stock, staff, menu changes |

At the top of every screen: **Online / Offline**, how many entries wait, and how
many the server did not accept. A click opens "Waiting entries" (`/sync`).

## How it stays safe

- Everything a cashier makes is written to the device first (IndexedDB, flushed
  to the disk) with its own key, then sent in order to one database function,
  `sync_push`. The same key twice gives the first answer again, never a second
  bill, payment or stock deduction. This is also the way with internet, so a
  lost answer is harmless.
- Every device has a letter. Its bills are A-0001, A-0002 …; kitchen tickets
  A1, A2 … per day. The server adds its own number (20261213-0007) when the
  bill arrives. The receipt shows the device number.
- A bill is written with the time it was made and the name of the person who
  made it. Stock goes down on the server, when the bill arrives there.
- If a price or the tax was changed meanwhile, the bill stays as the customer
  paid it. It is written to the audit log and the owner gets an alert.
- If the server refuses an entry (for example: the shift was closed on another
  device), it stays on the device with the reason. Solve the reason; it is tried
  again every minute and with "Try again now". Only a manager can remove one,
  with a reason, an audit entry and an alert to the owner.
- Managers see all devices on the same page, with bill numbers that never arrived.

## Rules for the staff

1. **Open the app once with internet on every device, and sign in**, before
   relying on it. Each cashier must have signed in there within 24 hours.
2. While something waits: do not clear the browser data, do not uninstall the
   app, do not use a private window. Those delete what waits, and nobody can get
   it back. Closing the tab, a crash and a restart are fine.
3. Without internet other devices do not see this device's orders. Keep one table
   on one device, and carry the printed kitchen ticket to the kitchen.
4. If the app asks "Print kitchen ticket?" after a bad connection, look whether
   the kitchen already has the order before printing.

## Limits to know

- A PIN has 4 to 8 digits. Its slow hash is on the device for at most 24 hours,
  and five wrong PINs lock it for five minutes, but somebody who steals an
  unlocked device and has the skill could find a short PIN. Use 6 digits or
  more, and lock the PC when nobody is there.
- The device's clock decides the time of a bill made without internet. The server
  corrects a time in the future and moves a bill of a closed day to the next open day.

## Airplane-mode test on a real device — NOT VERIFIED

Automatic tests do this with a real browser and a real Postgres in memory
(app/e2e/offline.spec.ts). On a real phone or PC, with the live server and a real
printer, nobody has done it yet. After migrations 0024 and 0025 are live:

1. With internet: open the app, sign in as a cashier, open a shift, open
   "Tables" and wait 10 seconds. *Expected: "Online" at the top.*
2. Switch airplane mode on (PC: pull the cable and switch Wi-Fi off).
   *Expected: "Offline" within about 30 seconds.*
3. Make three takeaway orders and bill them in cash; print ticket and receipt each time.
   *Expected: numbers A-0001, A-0002, A-0003 (the letter can differ), "Waiting 6".*
4. Close the app completely, restart the device, open the app again, still without
   internet. *Expected: it opens; "Waiting 6"; the three bills are in "Bills".
   If it asks for a sign-in, the same PIN works.*
5. Switch the internet on, and close the app as soon as the number begins to fall.
   Wait a minute and open it again. If it asks for the PIN, type it.
   *Expected: the waiting number goes away by itself.*
6. Look at "Bills" and, as manager, at "Waiting entries" → "Devices and bill
   numbers". *Expected: exactly three bills, missing "none"; in Stock each
   ingredient went down three times, once per bill.*
7. Try to sign in without internet as somebody who never used this device.
   *Expected: refused, with the 24-hour message.*
