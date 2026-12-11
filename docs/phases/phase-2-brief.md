# Phase 2 brief — Security and login (from the owner, 2026-12-11)

Owner decisions taken before the phase started (see docs/PROGRESS.md D11–D13):

- **Supabase project:** `erldcdaxnhxasrudbiyi` ("Crave Station", Mumbai) — the
  project the app already runs on. The brief's words "NEW Supabase project
  (crave-station)" were clarified by the owner to mean this project, NOT
  `hrksensdpaxtksswlwcg`.
- **server.js:** protect it (option B of item 5), do not delete it — Electron
  silent printing uses `/api/print`.
- **Where:** a new chat opened in `D:\Projects\crave-station-pos`.

---

PHASE 2: SECURITY AND LOGIN.

Verified problems in the current app: a hardcoded bypass (passwordVal === 1234
works for admin, order1, order2 even after the password is changed); the login
page auto-fills passwords and shows the default PIN; app_users stores plain-text
passwords; every table has an RLS policy USING (true), so anyone with the public
key can read and write everything; server.js has no auth, CORS * and listens on
0.0.0.0.

1. Remove the 1234 bypass, the auto-fill on quick-select cards, the visible
   default PIN and all default accounts. Add a first-run setup wizard that
   creates the Owner account and business info.
2. Use Supabase Auth. Owner: email + password (2FA comes in Phase 11). Staff:
   PIN login through an Edge Function (deploy it with the connector) that
   verifies a hashed PIN (argon2 or bcrypt) and returns a session. Rate limit:
   5 wrong attempts, then a 5 minute lockout. Log failed attempts.
3. Create profiles (user_id, name, role, active, pin_hash) with roles owner,
   manager, cashier, kitchen. Users are deactivated, never deleted.
4. Replace every USING (true) policy with role-based policies. Cashier: create
   orders and bills, read menu, cannot change prices, recipes, purchases or
   stock. Kitchen: update order status only. Manager: operational data. Owner:
   everything. No DELETE policy on orders, bills, payments, stock or audit
   tables.
5. Delete the Node server.js, or protect every route with a verified JWT,
   restrict CORS to the app origin, bind to 127.0.0.1 unless LAN mode is
   explicitly enabled, and remove /api/save-all.
6. Move all keys to .env files, provide .env.example, never commit a
   service-role key. Tell me exactly which variables to add in Vercel.
7. Idle auto-logout (default 15 minutes for cashier) and a change-PIN flow.
8. Add Content-Security-Policy and other security headers in vercel.json.

Done when: tests prove (a) a cashier calling the API directly cannot change a
menu price, (b) anonymous requests get no data, (c) the 6th wrong PIN is locked
out, (d) no plain-text password exists anywhere. The Supabase security advisor
shows no RLS errors.

---

## Notes from the end of Phase 1 for whoever starts this phase

- The legacy app syncs every table from every device through
  `renderer/cloud-sync.js` (`CLOUD_TABLE_SPECS` in `renderer/index.html`). Once
  RLS is role-based, a cashier device must not try to push rows it may not
  write (menu, stock, …): the sync will get refused writes. Plan for per-role
  specs or server-side checks so a cashier's sync does not loop on reloads.
- The `sync_guard` trigger and `sync_table_versions()` RPC (migrations
  0001/0002) run as the calling role; keep them working under the new
  policies. Next migration number is 0003.
- Current rows in `erldcdaxnhxasrudbiyi`: 12 restaurant tables, 3 default
  users (admin/order1/order2, plain-text `1234`), no orders, sales or menu.
  Removing the default accounts deletes those 3 `app_users` rows — rule 7:
  confirm with the owner before dropping data.
- The Electron app and real SQLite cannot be run on this machine (Windows
  Application Control blocks `better-sqlite3`); `tests/server-orders.test.js`
  shows how to test `server.js` with an in-memory stand-in.
