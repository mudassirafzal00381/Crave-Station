# Daily backup and restore

Every night at about 06:23 (Pakistan) GitHub runs `.github/workflows/backup.yml`:

1. `pg_dump` reads the whole database in one moment: tables, rights, functions, accounts with their password and PIN hashes.
2. The file is encrypted (AES-256-GCM, key made from your passphrase) **before** it leaves GitHub.
3. It is uploaded and read back.
4. That same file is restored into an empty Postgres and compared: every table, row, rule and right must be equal.
5. Files older than 30 days are deleted. The newest 7 always stay, however old, and files with other names are never touched.
6. The owner dashboard gets the time. It turns red when the newest good backup is older than 26 hours.

**Not in the backup:** authenticator apps and open sign-ins (everybody signs in again, two steps are off until switched on again), Edge Functions (they are in GitHub), and the secrets of Supabase, Vercel and GitHub. A sale made after the last backup is not in it either.

## Set it up once

1. **Storage.** For example Backblaze B2 (10 GB free; one backup is far below 100 MB): create a **private** bucket. Bucket → Lifecycle Settings → "Keep only the last version". Application Keys → Add: only this bucket, Read and Write. Note the endpoint (`s3.<region>.backblazeb2.com`), key ID and key. Amazon S3 and Cloudflare R2 work too. Google Drive was not used: it needs a Google sign-in that can expire, and then the backup stops.
2. **Passphrase.** At least 20 characters, for example six random words. **Write it on paper and keep it outside GitHub. Without it no backup can ever be opened, by anybody.**
3. **Database address.** Supabase → Connect → **Session pooler** (port 5432, not 6543), with the database password in it. Characters such as `@ : / #` in the password must be URL-encoded.
4. **Secrets.** GitHub → repository `Crave-Station` → Settings → Secrets and variables → Actions → New repository secret:

| Name | Value |
|---|---|
| `BACKUP_DB_URL` | `postgresql://postgres.<project-ref>:<password>@aws-<n>-ap-south-1.pooler.supabase.com:5432/postgres` |
| `BACKUP_PASSPHRASE` | the passphrase from step 2 |
| `BACKUP_S3_ENDPOINT` | `https://s3.<region>.backblazeb2.com` |
| `BACKUP_S3_BUCKET` | name of the bucket |
| `BACKUP_S3_KEY_ID` | key ID |
| `BACKUP_S3_SECRET` | the key |

5. The workflow must be on `main`; GitHub runs schedules only from there. Then Actions → "Daily backup" → Run workflow. Expected: green, and the log says "every table, row, rule and right is the same".

Never put these values into chat, e-mail or git. A changed database password must also be changed in `BACKUP_DB_URL`. A changed passphrase counts only for new files: keep the old one for 30 days.

## Restore

Needs a computer with Node 22 or newer and this repository. Only a **new, blank** Supabase project works as target. The script refuses a project that has tables or accounts, and the project the backup came from. If one thing differs at the end, nothing is kept.

1. Create a new Supabase project (Mumbai, Postgres 17). Do not run any migration in it.
2. In the folder `backup`: `npm ci`. Copy `.env.example` to `.env` and fill it in; `RESTORE_DB_URL` is the Session pooler address of the **new** project.
3. `node restore.mjs list` shows the backups.
4. `node restore.mjs check latest` opens the newest one and counts its rows. Changes nothing.
5. `node restore.mjs restore latest` (or a name from the list). Expected last lines: "RESTORED. Every table, row, rule and right was compared with the original: all the same."
6. **Edge Functions:** deploy `crave-auth` and `push-alerts` to the new project, both with `--no-verify-jwt`. For phone messages also the four `PUSH_…` secrets and the database webhook (docs/OWNER-DASHBOARD.md).
7. **Auth settings:** Authentication → Sign In / Providers: switch off "Allow new users to sign up"; Multi-Factor: TOTP enabled (enroll and verify).
8. **Address in the app:** in `vercel.json` replace the old project ref in `connect-src` (twice: `https` and `wss`); in Vercel → Settings → Environment Variables set `CRAVE_SUPABASE_URL` and `CRAVE_SUPABASE_PUBLISHABLE_KEY` to the new project. Then redeploy.
9. **Sign in** as owner and set up two steps. Compare yesterday's sales with your last report. Staff sign in with their old PIN.
10. **Every till:** open the app once with internet. Entries still waiting on a device are sent after the next sign-in on it.
11. Change the secret `BACKUP_DB_URL` to the new project and run the workflow once.
12. Delete `backup/.env` from the computer.

Practise this twice a year with a project that you delete afterwards.

## When the dashboard is red

Actions → "Daily backup" → the newest run shows the reason.

| Message | What to do |
|---|---|
| The secret … is missing | add it (table above) |
| password authentication failed | the database password was changed: correct `BACKUP_DB_URL` |
| uses port 6543 | take the Session pooler address, port 5432 |
| The storage refused to …: 403 | key expired or without write permission |
| not the same as the original | the file is in the storage, but the test restore failed: call support, do not delete anything |
| no new run at all | Actions switched off, or a paused Supabase project (free projects pause after about a week without use) |

## Optional: point-in-time recovery (Supabase, paid)

The daily backup can lose up to one day. Point-in-time recovery goes back to any moment of the last days and loses at most about two minutes. **It is off; the owner decides.** Prices as of December 2026, please check them on supabase.com/pricing before ordering:

| | Per month |
|---|---|
| Pro plan (needed; has its own daily backups, kept 7 days) | $25 |
| Small compute (needed), after the $10 credit of the plan | about $5 |
| Point-in-time recovery, 7 days | about $100 |
| **Together, one project** | **about $130** |

14 days cost about $200 and 28 days about $400 instead of the $100. It is billed by the hour, can be switched off again, and the spend cap does not cover it. Recommendation: begin with the free daily backup. The Pro plan alone ($25) is the next useful step, because its projects are not paused.
