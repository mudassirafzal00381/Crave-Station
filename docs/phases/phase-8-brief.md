# Phase 8 brief (owner, 2026-12-12)

PHASE 8: KITCHEN FLOW.

1. Route /kitchen: realtime Kitchen Display for tablets. New orders appear instantly with order type, table, items with modifiers, notes and a timer. Color changes when late (configurable minutes). Sound alert for new orders.
2. Statuses: new, preparing, ready, served. Kitchen taps to advance. The cashier screen shows ready orders and notifies when one is ready.
3. Optional stations (oven, fryer, counter): each category is routed to its station.
4. KOT printing: when an order is sent, print automatically to the kitchen thermal printer (silent, through the Electron wrapper or ESC/POS). Reprints say DUPLICATE. Cancelled or changed items print a clear CANCEL ticket and are recorded in the audit log.
5. Support dine-in, takeaway and delivery with the right fields (table, customer phone, address).
6. The kitchen role sees only the kitchen screen: no prices, no sales.

Done when: with two browser sessions an order created on the cashier screen appears on the kitchen screen within 2 seconds and status changes sync back (tested), a cancelled item generates a CANCEL ticket (preview), and real printer behaviour is listed as NOT VERIFIED with a manual test for me.
