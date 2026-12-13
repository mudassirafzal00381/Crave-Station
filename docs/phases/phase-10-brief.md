# Phase 10 brief (owner, 2026-12-13)

PHASE 10: OFFLINE BILLING WITH SAFE SYNC.

1. Service worker (vite-plugin-pwa or Workbox) so the app loads offline.
2. Cache menu, modifiers, tables, settings and permitted staff data in IndexedDB (Dexie). Recipes stay on the server; stock deduction happens on the server at sync time.
3. All writes (orders, bills, payments, expenses, cash entries) go into a local outbox queue. Each item has a client-generated UUID idempotency_key and a device id.
4. Offline invoice numbers: each device has a series code (for example A-0001) so numbers never collide. The server may add its own sequential number after sync.
5. Sync: on reconnect replay the outbox in order through server RPCs using ON CONFLICT (idempotency_key) DO NOTHING. Stock deduction is idempotent (ledger unique constraint), so duplicate bills or deductions are impossible. Bills are never overwritten; menu and price changes are pulled down.
6. UI: online/offline badge, pending-sync counter, a failed-sync screen with retry and details. Data must survive tab close, crash and reboot.
7. Local printing for receipts and KOT must work offline.
8. An already logged-in cashier can continue offline. Offline login is allowed only for staff who logged in on that device within the last 24 hours.

Done when: an automated test with the network off creates 20 bills, closes the page mid-sync, reconnects, and shows exactly 20 bills, one stock deduction each, no duplicates and intact audit entries. If your workspace cannot simulate this, write the Playwright test anyway and give me a manual airplane-mode test marked NOT VERIFIED.
