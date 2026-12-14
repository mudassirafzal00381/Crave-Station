# Go-live, ownership and sign-off

State on 2026-12-14 (the software is live): **[x] = done and checked. [ ] = open.** Nothing in parts 1 to 6 can be
done by tests; most of it needs the owner's sign-in. The handover is complete when no
[ ] is left.

## 1. Go-live (one evening, after closing; about 2 hours)

The app, the database and the sign-in function belong together: do all of it in one go.

- [x] App finished; all automatic tests pass ([UAT-CHECKLIST.md](UAT-CHECKLIST.md))
- [x] Live site answers only over HTTPS, with security headers
- [x] Rehearsal 2026-12-13: the live database is exactly what the repository expects (10 fingerprints);
      0013 to 0027 (and 0030) ran on a copy with the live order and sale, all checks PASS (`app/db/golive.db.test.ts`)
- [x] The sign-in function `crave-auth` ran against the migrated database (`app/db/craveAuth.db.test.ts`)
- [x] Owner said yes to the go-live and to the push to `main` (2026-12-14)
- [x] New menu with all prices live since 2026-12-13 (0028, 0029): 82 items and 28 deals on sale, none at Rs. 0
- [ ] Owner has answered the open menu questions (docs/PROGRESS.md, "New menu")
- [ ] Bill or cancel the four old open orders in the new app: takeaway of 12 December (Rs. 0), and of
      14 December a takeaway of Rs. 950 and two of table 1 (Rs. 1,050 and Rs. 1,030)
- [x] Copy of the live data made before starting (schema `golive_backup_20261214`, 30 tables; remove it later with the owner's yes)
- [x] Migrations 0013 to 0027 on the live project, one after the other. After each pair the
      fingerprint (`tests/sql/fingerprint.sql`) must equal the one of the rehearsal and the
      check in `tests/sql/` must say PASS; both Supabase advisors without errors
- [x] Migration 0030 (favourites, structure only) after 0027
- [x] Function `crave-auth` deployed (without it nobody gets in after 0026)
- [x] `app/src/lib/database.types.ts` regenerated, app pushed to `main`, Vercel deployment green
- [ ] Owner signs in with username and password; the password is long and nobody else has it
- [ ] Test sale of Rs. 1 item: order, kitchen, bill, refund, shift closed
- [ ] Every till opened once with internet; printers tested (M1, M2, M4)
- [ ] A manager marks the favourites with ★ (☰ More → Menu); until then the best sellers are shown first
- [ ] 10-minute test of the order screen: [SHOP-TEST.md](SHOP-TEST.md) (M11)

**If it goes wrong:** Vercel → Deployments → the previous one → "Instant Rollback" brings back
the old screens. The old screens do not know the new database: after 0013 they cannot bill,
and after 0026 the owner cannot sign in with them. So stop and repair **before 0013** if
anything is unclear; after that go forward, or restore the copy into a new project.

## 2. GitHub repository

- [x] Private repository, fresh history; all files of the history scanned, no key found
- [ ] Decide who owns it: client or reseller
- [ ] If the client: Settings → General → Transfer ownership → the client's account accepts by e-mail
- [ ] Afterwards: the six `BACKUP_…` secrets are there (check; add again if not), Vercel still connected
      (Settings → Git), the reseller is collaborator only if both want it
- [ ] Old GitHub repository of the other client is **not** part of this and stays untouched

## 3. Supabase

Project `erldcdaxnhxasrudbiyi` ("Crave Station", Mumbai).

- [x] The project is in the organisation the client's account owns (seen through the connector)
- [ ] The **client** has the password of that account and its e-mail, and two-step sign-in is on
- [ ] Organization → Team: only people who should be there
- [ ] "Allow new users to sign up" off; SSL enforced; TOTP on ([SECURITY.md](SECURITY.md))
- [ ] New database password, known only to the client; then `BACKUP_DB_URL` changed too
- [ ] Decision on the unused second project in the same organisation (keep, or delete: only the owner)
- [ ] Decision on the plan: free projects pause after about a week without use; Pro is $25 a month

## 4. Vercel

- [x] Site runs: https://crave-station.vercel.app
- [ ] Account: whose is it? If not the client's: Project → Settings → Transfer Project
- [ ] Both `CRAVE_…` variables still set after the transfer (Production and Preview)
- [ ] The plan fits: Vercel's free plan is for private, non-commercial use; check the terms

## 5. Domain

- [ ] Decide: stay with `crave-station.vercel.app` (free) or an own domain
- [ ] If own: bought in the **client's** name, renewal automatic, Vercel → Settings → Domains.
      Afterwards install the app again on every device (the old address keeps its own waiting entries:
      first let every device reach "waiting 0")

## 6. Credentials

Only **where** each one is kept. Never write a value here, in chat or in an e-mail.

| What | Kept where | Client has it | Two-step on |
|---|---|---|---|
| E-mail account that owns everything | password manager of the client | [ ] | [ ] |
| GitHub account | password manager | [ ] | [ ] |
| Supabase account | password manager | [ ] | [ ] |
| Supabase database password | password manager; inside `BACKUP_DB_URL` | [ ] | – |
| Vercel account | password manager | [ ] | [ ] |
| Storage account (e.g. Backblaze) | password manager | [ ] | [ ] |
| Storage key: `BACKUP_S3_KEY_ID`, `BACKUP_S3_SECRET` | GitHub secrets | [ ] | – |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET` | GitHub secrets | [ ] | – |
| `BACKUP_PASSPHRASE` | **paper, in two places**; GitHub secret | [ ] | – |
| `CRAVE_SUPABASE_URL`, `CRAVE_SUPABASE_PUBLISHABLE_KEY` (not secret) | Vercel | [ ] | – |
| `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, `PUSH_HOOK_SECRET`, `PUSH_CONTACT` (optional) | Supabase function secrets | [ ] | – |
| Owner's sign-in of the app | password manager | [ ] | [ ] |
| Owner's 10 recovery codes (only if two-step sign-in is on) | **paper**, not next to the phone | [ ] | – |
| Owner's and managers' approval PIN | in their heads | [ ] | – |
| Domain registrar (if own domain) | password manager | [ ] | [ ] |

After the handover the client changes every password the reseller ever knew.

## 7. Two-step sign-in, backup, restore

- [x] Two-step sign-in and recovery codes tested automatically
- [x] Backup → encrypt → restore tested automatically, every row compared
- [ ] Optional since 2026-12-14: owner switches on two-step sign-in on the live system (M10)
- [ ] First real backup on GitHub is green (M8)
- [ ] Restore into a real blank Supabase project done (M9). A new project in the organisation was
      quoted at $0 a month; the owner has to say yes, and deletes it afterwards

## 8. People

- [ ] Cashier session done · [ ] Kitchen session done · [ ] Owner session done ([TRAINING-PLAN.md](TRAINING-PLAN.md))
- [ ] Manual printed for till and kitchen
- [ ] Who to call is agreed: name, phone, hours, and what support costs after the handover

## 9. Final sign-off

We have gone through this list and the acceptance checklist. The system is handed over;
the client owns the accounts of part 6.

Open points agreed for later:

\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_

| | Name | Date | Signature |
|---|---|---|---|
| Client (Crave Station) | | | |
| Reseller | | | |
