# 10-minute test of the order screen in the shop

**NOT VERIFIED yet.** The automatic tests ran in a browser on one PC. Real fingers, the
real tablet, the real printer and real internet loss can only be tested in the shop.

Do it on the practice shop (`npm run demo`, see [TRAINING-PLAN.md](TRAINING-PLAN.md)) or, after
the go-live, with the shop closed. Who: one cashier who has not seen the screen, one person
with a clock and this paper. Write PASS or FAIL. Step 8 needs the real printer.

| Min. | Do this | PASS when | Result |
|---|---|---|---|
| 0–1 | **1.** Open the order screen on the counter PC. Try to push the page left, right, up and down with the mouse wheel and a finger | Only the item list and the order list move. Total, **Send to kitchen** and **Pay** never leave the screen | |
| 1–2 | **2.** Same on the tablet, held sideways and upright, and on a phone | Nothing is cut off, nothing moves sideways (only the row of menu groups on a phone does) | |
| 2–3 | **3.** Takeaway: one burger, one large pizza with extra cheese, send. Cashier does it alone, after being shown once | At most 5 presses (one more for each item that is not a favourite), under 15 seconds, no wrong press | |
| 3–4 | **4.** The same order with payment: customer gives 5,000 | Change is right and easy to read; the screen is empty again within 1 second after **Confirm** | |
| 4–5 | **5.** Dine-in: table 4, two items, send. Then one drink more for table 4 | The table turns "Occupied"; the drink goes to the same table, not to a new one | |
| 5–6 | **6.** Type an order, do not send it. Close the browser and open it again | The order is still there | |
| 6–7 | **7.** Press **Remove** on an item, then **Undo**. Press fast twenty times on different items | Undo brings it back. Every press counts once, nothing hangs | |
| 7–8 | **8.** Real printer: pay a bill | The receipt comes by itself, once, readable. In a normal browser a print window opens first: that is expected without the desktop program | |
| 8–9 | **9.** Pull out the internet cable (tablet: airplane mode). Sell one takeaway. Plug it in again | The sale works as before; "Offline" turns to "Online" and the waiting number goes to nothing within 1 minute | |
| 9–10 | **10.** Kitchen marks the order ready | **Kitchen** on the order screen shows "1 ready", with a sound | |

**Passed:** all ten are PASS. One FAIL in 1, 4, 6, 8 or 9: do not start the rush hour with it;
write down the device, its screen size and what happened.

Signed (cashier / date): ______________________
