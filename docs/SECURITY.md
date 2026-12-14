# Sign-in and security

## Two-step sign-in

**Owner: username and password; the code is optional** (owner's decision of 2026-12-14, migration 0031). Without the code, whoever knows the owner's username and password sees and changes everything, from any device. So: a long password that is used nowhere else, told to nobody. Five wrong tries lock the sign-in for 15 minutes and raise an alert.

**Safer: Security → Switch on.** Then the app also asks for the 6-digit code of an authenticator app, and before that the database gives nothing: no table, no report, no function. How to switch it on:

1. Install Google Authenticator, Microsoft Authenticator or a similar app on the phone.
2. Security → Switch on, scan the picture, type the 6 digits.
3. Write down or print the 10 recovery codes. They are shown only once. Keep them away from the phone.

**Manager: if wanted.** Security → Switch on. After that the PIN alone is not enough, and this person cannot sign in without internet.

**Phone lost?**

- Owner: "I do not have my phone" → one recovery code. All other devices are signed out, the old authenticator stops working, and the password alone is enough until a new one is switched on. Each code works once.
- Manager: the owner opens Security → Managers → "Phone lost".
- Owner without phone **and** without codes: only somebody with access to the Supabase account can remove the authenticator (Authentication → Users → the owner → remove factor).

## Devices

Security shows every open sign-in with person, device, address and last use. "Sign out" ends it at once in the database; the screen on that device follows within a minute. The owner sees all, a manager only their own. The last wrong sign-ins are listed there too.

## Limits and alerts

| What | Limit |
|---|---|
| Wrong PIN | 5 within 5 minutes, then 5 minutes locked |
| Wrong owner password or recovery code | 5 in a row, then 15 minutes locked |
| Codes of the authenticator app | 15 tries per minute and address (Supabase) |
| Sign-ins and renewals per address | Supabase's own limits |
| Alert to the owner | after 5 wrong tries in 15 minutes, for every used recovery code, and for a failed backup |

Known limit: somebody who skips the app and asks Supabase directly with the owner's password is not in our list of wrong sign-ins, and only Supabase's limits count. Even with the right password they get nothing without the code.

## Data exports

Owner only: `/owner` → Reports → Download data. Bills, payments, stock and more as CSV or Excel, for the chosen days. Every download is in the audit log. These files are **not encrypted**; keep them like cash.

## Settings only the account owner can switch on

1. Supabase → Authentication → Sign In / Providers: "Allow new users to sign up" **off**.
2. Supabase → Authentication → Multi-Factor: TOTP enroll and verify **on** (the default).
3. Supabase → Database → Settings → "Enforce SSL on incoming connections" **on**.
4. Two-step sign-in on the accounts of **Supabase, GitHub, Vercel, Backblaze and the e-mail**. Whoever has one of them does not need the app.
5. Leaked-password protection (Supabase Auth) needs the Pro plan.
