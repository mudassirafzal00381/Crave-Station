# New client setup (about two hours)

A new restaurant gets its own copy of everything: GitHub repository, Supabase project,
Vercel project, storage for the backup. Never reuse another client's project, keys or
`.env`. Keep the order.

**From the client:** business name, tagline, address, phone, logo (PNG without background),
tax % and service charge %, number of tables, menu with sizes and prices, names of the
staff, the owner's e-mail.

**Accounts:** GitHub, Supabase, Vercel, Backblaze B2 (or another S3 storage). Best opened
with the **client's** e-mail, so nothing has to be transferred later. Switch on two-step
sign-in for each.

**On your computer:** Git and Node.js 22 or newer.

## 1. Code (10 min)

1. Make a new **private** repository for the client and push a copy of this code into it.
2. In the folder: `cd app`, `npm ci`, then `npm run demo` to see that everything runs.

## 2. Brand (15 min)

1. `brand.config.json`: name, productName, appId (unique, like `com.otherpizza.pos`),
   tagline, address, phone, tax, service charge, receipt footer, number of tables, colours.
2. Logo: `app/public/logo.png` (without background, for the dark screens), `app/public/icon.png`
   (512×512), `app/public/icon-phone.png` (512×512 with a background and a wide margin, phones cut
   it round) and `app/src/assets/logo-print.png` (black, 480 px wide, for receipts). The first two
   also in `renderer/assets/brand/` (the tests look at them).
3. In the main folder: `npm run config`. In `tests/brand.test.js` put the new values into
   the test "brand config for this client". Then `npm test` must be green; one test looks
   for another client's name in the code.

Later the owner can change name, address, tax, colours and tables in **Business**.

## 3. Database (30 min)

1. supabase.com → New project. Region **Mumbai**, Postgres 17, strong database password
   into the password manager.
2. Authentication → Sign In / Providers: "Allow new users to sign up" **off**.
   Multi-Factor: TOTP **on**. Database → Settings: enforce SSL **on**.
3. Run the SQL files **in this order**, each one completely. With Claude and the Supabase
   connector: "apply these to project …"; by hand: SQL Editor, one file at a time, wait for
   "Success".
   - `supabase_schema.sql`
   - `supabase/migrations/0001` to `0027`, **without `0006`, `0008` and `0009`** (nor `0028`, `0029` and `0033`): those are
     the menu and brand of Crave Station.
4. Advisors → Security: no errors.

This way (all files but those three, first-time setup, own menu, first sale) is tested in
`app/db/migrations.db.test.ts`.

## 4. Sign-in function (5 min)

Supabase command line tool: <https://supabase.com/docs/guides/cli>. Then:

```powershell
supabase login
```

```powershell
supabase functions deploy crave-auth --project-ref <new-project-ref> --no-verify-jwt
```

No secret has to be set for it. Messages on the owner's phone (optional):
[OWNER-DASHBOARD.md](OWNER-DASHBOARD.md).

## 5. Web address (15 min)

1. `vercel.json`: replace the project ref in `connect-src` **twice** (`https://` and
   `wss://`). Otherwise the browser blocks the connection. Commit and push.
2. vercel.com/new → import the repository. Framework "Other"; leave the build settings,
   `vercel.json` has them.
3. Settings → Environment Variables, Production and Preview:
   - `CRAVE_SUPABASE_URL` = Project URL
   - `CRAVE_SUPABASE_PUBLISHABLE_KEY` = the key that begins with `sb_publishable_`.
     Never the secret or `service_role` key.
4. Deploy. Own domain: Vercel → Settings → Domains, and the DNS entry shown there.

## 6. First-time setup — at once

Until an owner exists, anybody who opens the address could become the owner.

1. Open the address: "First-time setup". The **client** types name, e-mail, password (10+
   characters) and the business data.
2. Sign in with the username `owner` and the password. Recommended: Security → Switch on (code of an
   authenticator app) and **write the 10 recovery codes on paper**.
3. **Business:** check everything, set the approval PIN and the discount limit.

## 7. Menu, stock, people (30 min and more)

1. **Menu:** categories, sizes, items, extras, deals. No orange PRICE_TBD may be left.
2. **Stock:** templates in `docs/templates/`, or Stock → import. Ingredients first, then recipes.
   Then a first stocktake, so that the numbers are true.
3. **Staff:** one account per person, never a shared one. Managers need a PIN to approve.
4. **Kitchen** → stations, if pizza and burgers are cooked at different places.
5. **Shift** → tills, if there is more than one drawer.
6. Printers: [desktop/README.md](../desktop/README.md).

## 8. Backup (20 min)

Follow "Set it up once" in [RESTORE.md](RESTORE.md): storage, passphrase on paper, six
secrets in GitHub, first run by hand. Then practise a restore into a blank project.

## 9. Before the first real customer

Go through [UAT-CHECKLIST.md](UAT-CHECKLIST.md) (all manual items) and
[HANDOVER.md](HANDOVER.md), and train the staff ([TRAINING-PLAN.md](TRAINING-PLAN.md)).
