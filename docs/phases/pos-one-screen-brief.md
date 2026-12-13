# Owner brief, 2026-12-13: one fast POS screen

TASK: FAST, ONE-SCREEN, RUSH-HOUR UI FOR CRAVE STATION POS

Problem (from the owner, who uses the old app daily): the software is hard to use in a rush. The cashier has to move across multiple screens (order, tickets, kitchen, billing), and on PC the pages need vertical and horizontal scrolling. In rush hour, staff must be able to take and bill an order fast, with few taps, without hunting for buttons. I want an easy, fast and user-friendly workflow.

STEP 0. AUDIT FIRST (no code yet)
1. List every screen a cashier must open today to complete one dine-in order and one takeaway order, and count the taps/clicks. Show me this as a short table: current screens, current taps, target screens, target taps.
2. List every place where horizontal scrolling or page-level vertical scrolling happens (wide tables, fixed pixel widths, fixed-height containers, 100vh problems on mobile browsers) and the cause of each.
3. Wait for my OK on the plan before building.

UI RULES (save these in CLAUDE.md so every later phase follows them)
1. NO HORIZONTAL SCROLL, EVER, at any supported screen size. The page itself never scrolls. Use height 100dvh, overflow hidden on the app shell, and let ONLY inner panels scroll vertically (item grid, cart lines, ticket list). No fixed pixel widths on containers; use flex/grid with min-width: 0.
2. Supported screens, all must work: 1366x768 PC (the most common cashier laptop, treat it as the main target), 1920x1080 PC, 10 inch tablet landscape and portrait, and 380px phone. Test every screen at all of these.
3. Wide tables must not exist on cashier screens. Use cards or compact rows. On small screens, collapse columns instead of scrolling sideways. Reports may use tables but must wrap or collapse columns at phone width.
4. Touch first, mouse friendly: every tap target at least 48x48px, spacing between buttons at least 8px, font size at least 16px, no hover-only actions, no tiny icons without labels, and no double-tap-to-zoom (touch-action: manipulation).
5. Primary actions are always visible without scrolling: total, Send to Kitchen and Pay stay pinned at the bottom of the cart panel.
6. No full-page reloads or full re-renders. Update only the changed parts. Never re-render while a modal is open or someone is typing. No flicker every few seconds (the old app re-rendered every 7 seconds). Use optimistic updates so a tap responds in under 100ms, even offline.
7. Colours carry meaning and always have text too: free table, occupied, bill requested, order ready, late. High contrast, readable in a bright shop. Support English and Urdu names without breaking layout (use a font that supports both, allow text wrapping, never cut off with overflow).
8. Mistakes are cheap: every destructive action has Undo or a clear confirmation, and nothing is lost if the screen is closed by accident (cart is saved as a draft automatically).

SCREEN DESIGN: ONE MAIN POS SCREEN (cashier role)
Layout on PC and tablet landscape (three fixed panes inside one screen):
- Left: category rail (vertical, big buttons, scrolls inside itself). Plus tabs on top for: Dine-in, Takeaway, Delivery.
- Center: item grid (big cards with name, price, optional photo). Search box with auto focus; typing filters instantly. A Favorites / Best sellers category at the top. Out-of-stock items are greyed with a label.
- Right: the live cart (always visible, never a separate page). Each line has big plus and minus buttons, a note button and a remove button. Under it: subtotal, discount, tax, total, then two large buttons: SEND TO KITCHEN and PAY.
On phone and portrait tablet: same screen as one pane with a bottom bar (categories scroll horizontally as chips inside their own row only, items grid, a sticky cart summary bar that opens the cart as a bottom sheet). The page itself still never scrolls sideways.

FAST ORDER FLOW (targets, measure them)
- Add a simple item: 1 tap. Add pizza with size: 2 taps (item, size) using a bottom sheet or popover with big size buttons. Common modifiers (extra cheese, crust) appear as one-tap toggles in the same sheet with a clear price. Show "Repeat last" and "Same again" for repeat customers.
- Take a complete takeaway order and send it: at most 5 taps for 2 items. Dine-in: pick table (1 tap on a visual table map with colours), add items, send.
- Pay: one PAY screen, no extra pages. Show payment method buttons (Cash, Card, Online), quick cash buttons (exact, 500, 1000, 5000), automatic change calculation, split payment, discount button (asks manager PIN above the limit), and one big CONFIRM. After confirm: print receipt automatically, clear the cart, and go back to the empty POS screen, ready for the next customer, within 1 second.
- Add more items to an open table (add-on): tap the table, the existing cart opens, add items, send. No separate screen.
- Kitchen ticket list and ready-orders list are a collapsible side drawer on the POS screen (a badge shows the count of ready orders), not a separate page the cashier must navigate to. The kitchen role gets its own full kitchen display screen.
- Keyboard shortcuts for PC: F1 new order, F2 search, F3 tables, F4 pay, Enter confirm, Esc cancel or close, number keys to set quantity, and arrow keys to move in the item grid. Show a small shortcut help overlay.
- Every role sees only the screens it needs. A cashier sees ONE screen plus the tables drawer; no menus full of admin items. Admin and owner screens stay separate.

CLEAN UP
- Remove or merge screens that exist only because of the old tab layout. Do not leave dead routes.
- Replace any table that overflows with a responsive card or list layout.
- Loading states: skeletons instead of blank screens. Empty states with a clear message and one button.
- Errors in plain language (English and Roman Urdu) with a retry button, never a raw error.

PERFORMANCE BUDGET
- First load under 3 seconds on a normal shop laptop; cashier screen interactive offline after first load.
- Item grid stays smooth with 300 items (virtualize if needed).
- A tap on an item updates the cart in under 100ms.

TESTS AND PROOF (required, do not just say it works)
1. Playwright tests at these viewports: 1366x768, 1920x1080, 1024x768 (tablet landscape), 768x1024 (tablet portrait), 380x800 (phone). For every main screen assert that document.documentElement.scrollWidth <= clientWidth (no horizontal scroll) and that the page body does not scroll vertically on the POS screen. Fail the test if either is false.
2. A tap-count test: script a full takeaway order (2 items, one pizza with size and extra cheese), pay cash and print; assert it completes within the target tap count and report the number.
3. Screenshots of the POS screen, pay screen, table map and kitchen drawer at 1366x768 and 380x800. Show them to me.
4. A rush simulation: 20 orders created back to back; report average time per order and any UI lag.
5. Anything that needs a real device (touch feel, real tablet, real printer) is NOT VERIFIED: give me an exact 10-minute manual test for the shop with pass/fail points.

DONE WHEN: the audit table is approved, the cashier can take and bill an order from one screen, no horizontal scroll exists at any listed size (tests prove it), the tap targets and measured tap counts meet the targets, and the Phase Report is written in the agreed format. Update CLAUDE.md with the UI RULES and docs/PROGRESS.md.
