# One fast POS screen — Step 0 audit (2026-12-13)

Brief: [pos-one-screen-brief.md](pos-one-screen-brief.md). **Waiting for the owner's OK; nothing is built yet.**

Measured in a real browser (Edge) on the new app with the real menu, not estimated: every
trusted click was counted. Order: 1 Zinger Burger, 1 Large Chicken Tikka Pizza with extra
cheese, cash 5,000, receipt printed. Opening the browser's print window is not counted.

## 1. Screens and taps

| Job | Screens today | Taps today | Target screens | Target taps |
|---|---|---|---|---|
| Takeaway: take and send | Tables, Take Order | 9 | POS | 5 |
| Takeaway: take, pay, print, ready for the next | Tables, Take Order, Bill, Receipt | 14 | POS | 7 |
| Dine-in: take, send, later pay and print | Tables, Take Order, Bill, Receipt | 15 | POS | 11 |
| Add one item to an open table | Tables, Take Order | 5 | POS | 3 |

The 14 taps: +Takeaway, Burgers, Zinger, Pizzas, Tikka, Large, Extra Cheese, Add to order, Send
(9 up to here), Bill, 5,000, Settle, Print receipt, Tables.

Target takeaway, 7: Zinger, Tikka, Extra Cheese, Large (adds and closes), PAY (also sends to the
kitchen), 5,000, CONFIRM (prints, clears). Only sending: the first 4 and SEND = 5.
Target dine-in, 11: Dine-in, table, the same 4, SEND, table, PAY, 5,000, CONFIRM.
These targets hold for items on the Favourites page. An item from another category costs 1 tap more.

## 2. Wrong scrolling

Sizes: 1366x768, 1920x1080, 1024x768, 768x1024, 380x800. Pixels beyond the screen, practice data.

**The page moves sideways**

| Screen | Size | Too wide by | Cause |
|---|---|---|---|
| Menu (manager) | 380 | 114 | item table without a container, `table.list` |
| Staff (manager) | 380 | 267 | account table without a container, `table.list` |

**A part moves sideways inside the page**

| Part | Size | Cause |
|---|---|---|
| Top navigation, cashier (7 links, 472 px) | 768, 380 | `.nav { overflow-x: auto }`, links hidden off the edge |
| Top navigation, owner (14 links, 1016 px) | 1366, 1024, 768, 380 | the same |
| Tables on Bills, Shift, Reports, Stock, Purchases, Losses, Employees, Attendance, Cash summary | 380 (Cash summary also 768) | `overflow-x: auto` around `table.list` |

**The page scrolls up and down on selling screens** (4 items in the order)

| Screen | 1366 | 1920 | 1024 | 768 | 380 | Cause |
|---|---|---|---|---|---|---|
| Take Order | 83 | 0 | 202 | 595 | 1467 | no fixed height: `.shell` has `min-height`, the menu and the cart grow the page |
| Bill | 0 | 0 | 0 | 134 | 466 | one column below 900 px, pay button last |
| Tables | 0 | 0 | 0 | 0 | 502 | the same |
| Kitchen | 88 | 0 | 76 | 27 | 752 | the same |
| Bills | 509 | 197 | 509 | 752 | 1040 | long list in the page |

Worst case: **Send to kitchen** ends at pixel 818 of a 768 pixel screen with only 4 items; on the phone
at 2240 of 800. The cashier has to scroll to press it. The back office pages scroll too (Menu 5,330 px
at 1366); there the content gets its own scrolling panel.

**Other findings**

- "Item added" messages lie on top of the menu and stay there while the cashier is tapping.
- Much text is below 16 px (`.small`, `.tiny`, badges); `touch-action` is only on buttons, not on menu cards.
- Item size and extras are two windows one after the other, plus an "Add to order" button.
- The customer phone, search and 2 rows of categories take 350 of 768 pixels before the first item.
- The app asks for news every 5 seconds but does not reload the page. Flicker was not measured.
- Not measured: dialogs, a purchase or stocktake being entered, single reports. By the code they use
  the same tables; the new tests will cover them.

## 3. Plan

1. **Shell:** height 100dvh, the page never scrolls, only panels do. The test for all five sizes comes first and must fail.
2. **POS screen:** Dine-in / Takeaway / Delivery on top, categories left, items in the middle, order right;
   on a phone one pane with the order as a sheet from below. Starts on Takeaway and Favourites.
3. **One window for a pizza:** extras first, then the size button adds it and closes.
4. **Table map and kitchen drawer** inside the same screen; a tap on an occupied table opens its order.
5. **PAY window:** cash, card, online, quick cash, change, split, discount with manager PIN, CONFIRM.
   PAY also sends what is not yet sent. Automatic receipt, empty screen for the next customer.
6. **Draft, undo, repeat last, keyboard keys** with a help window.
7. **Removed:** the pages Take Order, Tables, Billing, Bill and Receipt as separate stops. The cashier's
   Shift, Bills (history, reprint, void) and Losses move behind one button "More".
8. **Wide tables** become cards at phone width on every screen.
9. **Tests:** five sizes, tap count, 20 orders in a row, 300 items, screenshots, 10-minute shop test.

The money rules in the database do not change. One small migration (0030) is needed to mark items as
favourites; it is tested in memory and goes live with the rest of the go-live.

Needs to be known:

- Printing without a print window works only in the desktop program (desktop/README.md). In a plain
  browser the print window still needs a click. A real printer is NOT VERIFIED.
- With "PAY sends too" the kitchen gets the order at the moment the customer pays, not before.
