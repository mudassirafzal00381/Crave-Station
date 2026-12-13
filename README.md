# Crave Station POS

Point of sale and restaurant management for a pizza and fast-food shop: orders,
kitchen screen, bills, stock by recipe, purchases, staff, cash shifts, and a live
dashboard on the owner's phone. It goes on selling without internet and can be
re-branded for another restaurant.

> **State (2026-12-13):** finished and tested, **not live**. The live site still runs
> an older version and the live database has migrations 0001–0012 only. The order of
> the go-live is in [docs/HANDOVER.md](docs/HANDOVER.md).

## Documents

| For | Document |
|---|---|
| Cashier, kitchen, owner (English + اردو) | [docs/USER_MANUAL.md](docs/USER_MANUAL.md) |
| Trainer | [docs/TRAINING-PLAN.md](docs/TRAINING-PLAN.md) |
| Acceptance test, 13 areas | [docs/UAT-CHECKLIST.md](docs/UAT-CHECKLIST.md) |
| Go-live, ownership, sign-off | [docs/HANDOVER.md](docs/HANDOVER.md) |
| How it is built | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| A new restaurant from zero | [docs/NEW_CLIENT_SETUP.md](docs/NEW_CLIENT_SETUP.md) |
| Backup and restore | [docs/RESTORE.md](docs/RESTORE.md) |
| Two-step sign-in, devices, limits | [docs/SECURITY.md](docs/SECURITY.md) |
| Without internet | [docs/OFFLINE.md](docs/OFFLINE.md) |
| Dashboard and phone messages | [docs/OWNER-DASHBOARD.md](docs/OWNER-DASHBOARD.md) |
| Kitchen and receipt printer | [desktop/README.md](desktop/README.md) |
| History and decisions | [docs/PROGRESS.md](docs/PROGRESS.md) |

## Folders

| Folder | What |
|---|---|
| `app/` | the web app (React, TypeScript, Vite); `app/db` database tests, `app/e2e` screen tests |
| `supabase/migrations/` | the database, numbered; never edit an old file |
| `supabase/functions/` | `crave-auth` (sign-in, accounts), `push-alerts` (messages to the phone) |
| `backup/` | the nightly encrypted backup and the restore |
| `desktop/` | optional Windows program for silent printing |
| `renderer/`, `server.js`, `main.js` | the **old** app; kept for reference, no new features, not deployed |

## Run it on a computer

Needs Node.js 22 or newer and Git.

```powershell
cd app
npm ci
```

**Practice mode** — the real app on a made-up shop, in three windows. No internet, no
account, nothing is saved:

```powershell
npm run demo
```

**Development** — needs `.env` in the main folder (copy `.env.example`); this uses the
database named there, so never point it at a live shop to try things:

```powershell
npm run dev
```

## Tests

In `app/`, after `npm ci` there and in `backup/`:

```powershell
npm test
```

```powershell
npm run test:coverage
```

```powershell
$env:E2E_BROWSER_CHANNEL = 'msedge'; npm run test:e2e
```

None of them touches a real project: the database is a real Postgres in memory with
all migrations of this repository. In the main folder `npm test` runs the checks of the
old app, the brand and the documents. GitHub runs everything on each push.

## Settings (names only)

| Name | Where |
|---|---|
| `CRAVE_SUPABASE_URL`, `CRAVE_SUPABASE_PUBLISHABLE_KEY` | Vercel → Environment Variables; `.env` on a computer |
| `BACKUP_DB_URL`, `BACKUP_PASSPHRASE`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_KEY_ID`, `BACKUP_S3_SECRET` | GitHub → Settings → Secrets → Actions |
| `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, `PUSH_HOOK_SECRET`, `PUSH_CONTACT` | Supabase → Edge Functions → Secrets (optional) |

Never put a value into git, chat or e-mail.
