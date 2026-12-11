# Crave Station POS — Progress

## Phase checklist

Phase names 1–12 are a proposal (see Decisions and Assumptions) until the
owner confirms them.

- [x] **Phase 0 — Project setup** (fresh repo, CLAUDE.md, empty Supabase project, secret scan)
- [ ] Phase 1 — Database foundation (core schema, money as NUMERIC/paisa, business day, audit_log)
- [ ] Phase 2 — Auth and roles (Supabase Auth, RLS per role)
- [ ] Phase 3 — App shell (React + TypeScript + Vite PWA, layout, routing)
- [ ] Phase 4 — Menu and catalog (categories, items, variants, deals)
- [ ] Phase 5 — POS ordering (dine-in tables, takeaway, delivery)
- [ ] Phase 6 — Kitchen display and thermal printing (Electron wrapper)
- [ ] Phase 7 — Billing and payments (discounts, voids, refunds as reversal rows)
- [ ] Phase 8 — Offline mode and sync (Dexie)
- [ ] Phase 9 — Inventory and stock ledger
- [ ] Phase 10 — Staff, cash sessions and expenses
- [ ] Phase 11 — Reports (SQL views, PDF, Excel)
- [ ] Phase 12 — Deployment, go-live and handover

## Phase 0 — status

**Finished 2026-12-11.** Re-checked at close: new Supabase project still has 0 tables and 0 migrations; repo has 33 tracked files, none from the exclude list; no keys in pushed history or docs.

| Step | Status |
|---|---|
| Fresh-history repo, first commit "Initial import from Dogar Sajji RMS", branch `crave-station` | Done |
| Remote repo attached and pushed | Done — `mudassirafzal00381/Crave-Station` (owner chose this repo over a new `crave-station-pos`). Old history replaced by force-push with lease on 2026-12-11 (owner approved). Repo made **private** by the owner; checked 2026-12-11: anonymous GitHub API and web page return 404, authenticated git access works. |
| CLAUDE.md and this file | Done |
| New empty Supabase project `crave-station` | Done — ref `hrksensdpaxtksswlwcg`, ap-south-1 (Mumbai), created at $0 (no cost confirmation requested by Supabase) |
| Migrations | None applied (by design for Phase 0) |
| Secret scan | Done — see Secret scan |
| Read-only CSV backup of old Dogar Sajji DB | Not done — owner: leave Dogar Sajji untouched (D4) |

### Supabase

- Organization: `hafizg00381@gmail.com's Org` (client's account).
- Existing project (not created in this phase, not modified): ref
  `erldcdaxnhxasrudbiyi`, "Crave Station", ap-south-1. It holds the legacy schema
  (15 tables, open policies) from the earlier handover work.
- **New project `crave-station`: ref `hrksensdpaxtksswlwcg`, ap-south-1 (Mumbai),
  created 2026-12-11 via the connector.** Checked right after creation: status
  ACTIVE_HEALTHY, 0 tables in `public`, 0 migrations. This is the project for the
  rewrite; Phase 1 migrations go here.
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
- **A1:** Phase names 1–12 above are proposed, not given by the owner.
- **A2:** `PROJECT_DOCUMENTATION.md` and `Dogar_Sajji_Project_Documentation.doc`
  were kept because they were not in the exclude list; they describe the old
  client and should be replaced before handover.
