# New client setup (about one hour)

This guide sets up the POS for a new restaurant from scratch: a new Supabase
project, the database, the brand, the web app on Vercel and the Windows
installer. Follow the steps in order. Never reuse another client's Supabase
project, keys or `.env` file.

What you need before you start:

- A GitHub account with access to this repository.
- A Supabase account (free plan is enough to start).
- A Vercel account.
- On the PC that builds the installer: Windows, Git and Node.js 20 or newer.
- From the client: business name, tagline, address, phone, logo file (PNG or
  SVG, square), tax % and service charge %, number of dine-in tables, the menu
  with prices.

---

## 1. Get the code (5 min)

```powershell
git clone <repository-url> client-pos
cd client-pos
git checkout crave-station
npm install
```

## 2. Create the Supabase project (5 min)

1. Open <https://supabase.com/dashboard> and click **New project**.
2. Name it after the client (for example `pizza-hub-pos`). Choose region
   **South Asia (Mumbai)**. Use a strong database password and save it in a
   password manager.
3. Wait until the project shows **Healthy**.
4. **Authentication → Sign In / Providers → Email**: keep Email enabled.
   Then switch **off** "Allow new users to sign up". Staff accounts are
   created by the owner inside the app; nobody may sign up alone.
5. **Project Settings → API**: copy the **Project URL** and the
   **Publishable key** (`sb_publishable_…`). Never copy the `service_role` /
   secret key anywhere.

## 3. Create the database (10 min)

Open **SQL Editor → New query** in the new project and run these files from
this repository, one at a time, in this order. Paste the whole file, click
**Run**, and check that it says "Success" before the next one.

| Order | File | What it does |
|---|---|---|
| 1 | `supabase_schema.sql` | The app's base tables and 10 dine-in tables. No users, no menu. |
| 2 | `supabase/migrations/0001_sync_versioning.sql` | Safe multi-device sync. |
| 3 | `supabase/migrations/0002_sync_table_versions.sql` | Change detection for sync. |
| 4 | `supabase/migrations/0003_auth_roles_rls.sql` | Login, roles, security rules, audit log. |
| 5 | `supabase/migrations/0004_app_users_deny_all.sql` | Closes the old users table. |
| 6 | `supabase/migrations/0005_white_label_menu_modifiers.sql` | Brand settings, sizes, modifiers, deals, tax fields. |
| 7 | **Skip** `0006_seed_crave_station_starter.sql` | That file is Crave Station's own brand and menu. |

Optional starter menu: if the new client is also a pizza shop, copy
`0006_seed_crave_station_starter.sql` to a new file, change the brand lines
at the top (name, tagline, address, receipt footer, colours) and the menu
items, then run your copy. Every price stays 0 and is flagged PRICE_TBD; the
app warns until the owner sets real prices.

Then check: **Advisors → Security Advisor** must show no errors.

## 4. Deploy the login function (5 min)

The staff PIN login runs in a Supabase Edge Function.

1. Install the Supabase CLI: <https://supabase.com/docs/guides/cli>.
2. In the repository folder:

```powershell
supabase login
```

```powershell
supabase functions deploy crave-auth --project-ref <new-project-ref> --no-verify-jwt
```

`<new-project-ref>` is the part before `.supabase.co` in the Project URL.
The function uses only the keys Supabase gives it automatically; you do not
set any secret.

## 5. Set the brand (5 min)

1. Put the client's logo in `renderer/assets/brand/` as `logo.svg` (or
   `logo.png` and change `"logo"` below). Put a square 512×512 PNG icon at
   `renderer/assets/brand/icon.png` and copy it to `build/icon.png` (the
   Windows installer icon).
2. Edit `brand.config.json`:
   - `appId`: unique per client, for example `com.pizzahub.pos`
   - `productName` and `name`: the business name
   - `tagline`, `address`, `phone`, `currency`, `currencySymbol`,
     `taxPercent`, `serviceChargePercent`, `receiptFooter`, `timezone`,
     `businessDayCutoffHour` (default 5 = the day ends at 05:00),
     `tableCount`, `theme` colours (`#rrggbb`).
3. Create `.env` from the example and fill the two values from step 2.5:

```powershell
Copy-Item .env.example .env
```

```
CRAVE_SUPABASE_URL=https://<new-project-ref>.supabase.co
CRAVE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

4. Apply and test:

```powershell
npm run config
```

```powershell
npm test
```

All tests must pass. The brand test fails if `package.json` or
`renderer/brand-defaults.js` do not match `brand.config.json`, or if another
client's name is left in the code.

5. Commit on a branch for this client (never push one client's `.env`).

## 6. Deploy the web app to Vercel (10 min)

1. <https://vercel.com/new> → import the repository → choose the client
   branch.
2. Framework preset: **Other**. Leave Build Command and Output Directory as
   they are: `vercel.json` already sets them (`renderer`).
3. **Settings → Environment Variables**, for Production and Preview:
   - `CRAVE_SUPABASE_URL` = the Project URL
   - `CRAVE_SUPABASE_PUBLISHABLE_KEY` = the publishable key
4. In `vercel.json`, change the two Supabase addresses in the
   `Content-Security-Policy` `connect-src` to the new project ref, commit and
   push. Otherwise the browser blocks the connection.
5. Deploy. Open the site.

## 7. First run (5 min) — do this immediately after deploying

Until an owner exists, anyone who opens the site could create one.

1. Open the deployed site. It shows **First-time setup**.
2. Enter the business name, address, phone, the owner's name, email and a
   password of at least 10 characters. This creates the Owner account and
   writes the business details into Settings.
3. Sign in as the owner.
4. Top bar → **🏷 Business**: check name, tagline, address, phone, tax %,
   service charge %, receipt footer, colours and the number of tables. Save.
5. **Menu**: add or edit items and their sizes and prices. Then
   **💲 Deals & Modifier Prices** for deals and extras. The orange
   **PRICE_TBD** banner disappears when every price is set.
6. Top bar → **👥 Staff**: add managers, cashiers and kitchen users with a
   PIN each.

## 8. Build the Windows installer (10 min)

On the shop's Windows PC (or any build PC) with `.env` filled in:

```powershell
npm run dist
```

The installer is written to `dist\`. Install it on the counter PC.
Printers: in the app, **🖨 Printer** → choose the bill printer and the kitchen
printer, then print a test page on each.

## 9. Final checks

- [ ] Security Advisor: no errors.
- [ ] "Allow new users to sign up" is off.
- [ ] The owner account exists (setup screen no longer shows).
- [ ] A test order prints a correct KOT in the kitchen and a receipt at the
      counter; a reprint shows **DUPLICATE**.
- [ ] No PRICE_TBD banner.
- [ ] The client name appears on the sign-in screen, the top bar, receipts,
      KOTs and the browser tab.

## Where things live

| What | Where |
|---|---|
| Brand defaults for the build | `brand.config.json` → `npm run config` |
| Live brand settings | Supabase table `business_settings` (app: 🏷 Business) |
| Logo and icon | `renderer/assets/brand/` (+ `build/icon.png`) |
| Sizes | table `menu_sizes` |
| Modifiers and their price per size | `modifier_groups`, `modifier_options`, `modifier_option_prices` |
| Deal contents | `deal_components` |
| Receipt and KOT layout | `renderer/receipt.js` |
| Keys | `.env` (local) and Vercel environment variables — never in git |
