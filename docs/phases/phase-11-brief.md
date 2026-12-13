# Phase 11 brief (owner, 2026-12-13, verbatim)

PHASE 11: BACKUP, 2FA AND HARDENING.

1. Owner 2FA with TOTP (Supabase MFA) is mandatory; optional for managers. Add recovery codes. Show active sessions and devices with remote sign-out.
2. Automatic daily backup: a scheduled job (GitHub Action or Edge Function) runs pg_dump, encrypts the file and uploads it to external storage (Google Drive, S3 or Backblaze). Keep 30 days. Tell me the exact secret names I must add. Provide a tested restore script and docs/RESTORE.md.
3. The owner dashboard shows the last backup time and turns red if the newest backup is older than 26 hours. The owner can also download CSV and Excel exports of key data.
4. Hardening: HTTPS only, secure headers, dependency audit with fixes, no secrets in git history, rate limits on auth, failed-login alerts to the owner.
5. Explain Supabase paid-plan point-in-time recovery as an optional extra and what it costs me to turn on (I decide).

Done when: a backup restores into a blank Supabase project and the app runs on it (tell me if this part needs a second project and ask first), and logging in as owner without a valid 2FA code is impossible.
