# Crave Station POS — Progress

## Phase checklist

Phase list approved by the owner on 2026-12-11. The owner's Phase 1 brief
(same day) made Phase 1 "fix the verified bugs in the existing app"; the
planned phases after it keep their names and move down by one (A3).
Phase Report format: see CLAUDE.md.

- [x] **Phase 0 — Project setup** (fresh repo, CLAUDE.md, empty Supabase project, secret scan)
- [x] **Phase 1 — Fix verified bugs in the existing app** (business date, order route, sync deletes/stale writes, XSS, damaged names, dead code, safe schema, destructive purges, background poll)
- [ ] Phase 2 — Security and login (Supabase Auth, owner email login, staff PIN via Edge Function with lockout, profiles and roles, role-based RLS, protected server.js, .env, idle logout, security headers) — brief: docs/phases/phase-2-brief.md
- [ ] Phase 3 — Database foundation (tables, NUMERIC(12,2), 05:00 business day, append-only audit_log by triggers, no DELETE on bills/payments/stock/audit, idempotency keys)
- [ ] Phase 4 — App shell, branding and menu (Crave Station brand config, pizza menu, sizes, modifiers, combos)
- [ ] Phase 5 — Order taking, kitchen and printing (dine-in/takeaway/delivery, kitchen screen, KOT)
- [ ] Phase 6 — Billing and anti-fraud (immutable bills, void/refund/discount with manager approval and reason, split payments)
- [ ] Phase 7 — Recipes, inventory and purchases (recipes per size and modifier, automatic idempotent stock deduction, suppliers, purchase invoices, ordered vs received, wastage, staff meals, stocktake)
- [ ] Phase 8 — Staff and cash (staff admin, cash sessions, expected vs actual cash)
- [ ] Phase 9 — Reports and owner mobile dashboard (live dashboard, PDF and Excel reports)
- [ ] Phase 10 — Offline mode (outbox queue, safe sync, no duplicate bills or stock deduction)
- [ ] Phase 11 — Backup, 2FA and security hardening (daily encrypted backup, owner TOTP 2FA)
- [ ] Phase 12 — Testing, training, go-live and ownership handover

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
- **A2:** `PROJECT_DOCUMENTATION.md` and `Dogar_Sajji_Project_Documentation.doc`
  were kept because they were not in the exclude list; they describe the old
  client and should be replaced before handover.
