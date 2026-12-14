# Owner dashboard

Address: `https://<the app>/owner`. Only owner and manager can open it, and only
with the "reports" permission (Staff → Permissions). It shows; it changes
nothing (except "Mark as seen" on an alert).

## Put it on the phone

1. Open the address and sign in (owner: username and password; manager: username and PIN).
2. Android: browser menu → "Install app". iPhone: Safari → Share → "Add to Home Screen".
3. Open it from the home screen. A green dot and "Live" at the top mean that new
   sales appear by themselves.

After 30 minutes without a touch it signs out, like the rest of the app
(setting `security.idleMinutes`).

## How the figures are counted

- **Total sales**: every bill of the day that is not void, paid or not. Refunds are shown separately, on the day the money was given back.
- **Food cost**: what the recipes used, at the average purchase price on that day. An item without a recipe costs nothing here; the dashboard warns about it.
- **Expenses**: the expense list, salaries included. Supplier payments are not in it, because that food counts when it is sold.
- **Estimated profit** = sales − refunds − tax − food cost − expenses. Wasted food is shown next to it but not taken off.
- **Cash in drawer**: opening cash + cash sales − cash refunds − cash taken out, of the shifts open now.
- A day ends at the cutoff hour (05:00), not at midnight. A week starts on Monday.

To check the totals by hand: tests/sql/phase9-manual-totals.sql in the Supabase
SQL editor (change the two days in its second line).

## Messages on the phone (optional)

The alerts in the dashboard work without this. To also get a message when the
app is closed, after migrations 0022 and 0023 are live:

1. On your own computer, in the project folder: `node scripts/make-push-keys.js`.
   It prints four lines. They are secret: not into chat, e-mail or git.
2. Supabase → Edge Functions → Secrets: add the four lines, names as printed
   (`PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, `PUSH_HOOK_SECRET`,
   `PUSH_CONTACT` = `mailto:` and an address of the business).
3. Deploy the function (Claude can do it):
   `supabase functions deploy push-alerts --project-ref <project-ref> --no-verify-jwt`
4. Supabase → Integrations → Database Webhooks → Create: table `owner_alerts`,
   event Insert, type "Supabase Edge Functions", function `push-alerts`, method
   POST, and one more HTTP header: `x-push-secret` with the value of
   `PUSH_HOOK_SECRET`.
5. On the phone: dashboard → "This phone" → Switch messages on → Send a test.

New keys make all phones unknown: switch messages off and on again on each.
