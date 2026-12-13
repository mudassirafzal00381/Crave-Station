-- 0026 — Two-step sign-in, signed-in devices, sign-in alerts and the backup log: tables (Phase 11)
--
-- Apply after 0025, together with 0027 and the Phase 11 app: from 0027 on the
-- owner has no rights at all without a code from the authenticator app, and
-- older versions of the app have no screen for that code.
--
-- * private.recovery_codes: only hashes; each code works once.
-- * private.session_devices: what a Supabase session is in plain words (device
--   name, address, last use). A session started with a PIN is made by the Edge
--   Function, so auth.sessions itself does not know the real device.
-- * public.backup_log: one row per run of the daily backup, written by the
--   backup job over its own database connection, never through the API.
-- * owner_alerts also covers wrong sign-ins, used recovery codes and failed
--   backups.

-- ── 1. Recovery codes and devices ──────────────────────────────────────────
create table private.recovery_codes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (user_id),
  code_hash text not null unique,
  created_at timestamptz not null default now(),
  used_at timestamptz
);
create index recovery_codes_user_idx on private.recovery_codes (user_id);

create table private.session_devices (
  session_id uuid primary key,
  user_id uuid not null references public.profiles (user_id),
  device text not null default '',
  user_agent text not null default '',
  ip text not null default '',
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index session_devices_user_idx on private.session_devices (user_id);

alter table private.recovery_codes enable row level security;
alter table private.session_devices enable row level security;
revoke all on private.recovery_codes, private.session_devices from public, anon, authenticated, service_role;

-- ── 2. Backups ─────────────────────────────────────────────────────────────
create table public.backup_log (
  id bigint generated always as identity primary key,
  finished_at timestamptz not null default now(),
  ok boolean not null,
  file_name text not null default '' check (length(file_name) <= 200),
  size_bytes bigint check (size_bytes >= 0),
  sha256 text not null default '',
  tables_count int,
  rows_count bigint,
  kept int,
  -- The file was decrypted and restored into an empty database in the same run.
  restore_tested boolean not null default false,
  note text not null default '' check (length(note) <= 500)
);
create index backup_log_time_idx on public.backup_log (finished_at desc);
alter table public.backup_log enable row level security;
revoke all on public.backup_log from public, anon, authenticated, service_role;
grant select on public.backup_log to authenticated;
create policy owner_read on public.backup_log for select to authenticated using ((select private.role_in('owner')));
create trigger permanent_rows before update or delete on public.backup_log for each row execute function private.refuse_change();
create trigger permanent_table before truncate on public.backup_log for each statement execute function private.refuse_change();

-- ── 3. Alerts ──────────────────────────────────────────────────────────────
alter table public.owner_alerts drop constraint owner_alerts_kind_check;
alter table public.owner_alerts add constraint owner_alerts_kind_check
  check (kind in ('cash_shortage', 'void', 'refund', 'large_discount', 'offline_price', 'offline_removed', 'failed_login', 'recovery_code', 'backup_failed'));
-- Whose sign-in it is about (as typed).
alter table public.owner_alerts add column login_name text;
-- These alerts are not about an amount.
alter table public.owner_alerts alter column amount set default 0;
create index owner_alerts_login_idx on public.owner_alerts (login_name, created_at) where login_name is not null;
alter table public.owner_alerts drop constraint owner_alerts_source;
alter table public.owner_alerts add constraint owner_alerts_source check (
  (kind = 'cash_shortage') = (cash_session_id is not null)
  and (kind in ('void', 'refund', 'large_discount')) = (adjustment_id is not null)
  and (kind in ('offline_price', 'offline_removed')) = (device_id is not null)
  and (kind in ('failed_login', 'recovery_code')) = (login_name is not null));

create index if not exists login_attempts_name_idx on public.login_attempts (username, at desc);
