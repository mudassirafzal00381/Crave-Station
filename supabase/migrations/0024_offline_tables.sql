-- 0024 — Offline billing: devices, sync log, numbers made by a device (Phase 10)
--
-- Apply after 0023, together with 0025, before the Phase 10 app goes live.
--
-- * Every tablet or PC is a row in devices and has its own series (A, B, ... AA).
--   It numbers its bills itself (A-0001, A-0002, ...), also without internet.
--   The server still gives every bill its own number of the day (invoice_no).
-- * Every entry the app sends (order, bill, payment, expense, shift) leaves one
--   row in sync_log. Its key is unique: the same entry can arrive many times and
--   is carried out once.
-- * Rows of an entry made offline carry the time it was made, not the time it
--   arrived (private.record_time).

-- ── 1. Devices ─────────────────────────────────────────────────────────────
create table public.devices (
  id           uuid primary key,                     -- made by the device itself
  series       text not null unique check (series ~ '^[A-Z]{1,3}$'),
  name         text not null default '' check (length(name) <= 200),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
comment on table public.devices is 'Tablets and PCs that work with the app. The series is the letter of their own bill numbers.';

-- Who has signed in on which device. An offline entry can only be in the name
-- of somebody who has really worked on that device.
create table public.device_users (
  device_id    uuid not null references public.devices (id),
  user_id      uuid not null references public.profiles (user_id),
  last_sign_in timestamptz not null default now(),
  primary key (device_id, user_id)
);
create index device_users_user_idx on public.device_users (user_id);

create table public.sync_log (
  idempotency_key uuid primary key,
  kind            text not null check (kind in ('order', 'bill', 'payment', 'cash', 'shift')),
  device_id       uuid not null references public.devices (id),
  made_by         uuid not null references public.profiles (user_id),
  made_at         timestamptz not null,
  offline         boolean not null,
  synced_by       uuid not null references public.profiles (user_id),
  synced_at       timestamptz not null default now()
);
create index sync_log_device_idx on public.sync_log (device_id, synced_at);
create index sync_log_made_by_idx on public.sync_log (made_by);
create index sync_log_synced_by_idx on public.sync_log (synced_by);

-- ── 2. The device's own number on a bill ───────────────────────────────────
alter table public.bills add column device_no text unique check (device_no ~ '^[A-Z]{1,3}-[0-9]{4,9}$');
alter table public.bills add column synced_at timestamptz;
comment on column public.bills.device_no is 'Number given by the device that made the bill, e.g. A-0001. It is on receipts printed without internet.';
comment on column public.bills.synced_at is 'Only for bills made without internet: when they reached the server. created_at is when they were made.';

do $$
declare v_def text := pg_get_viewdef('public.bill_list'::regclass, true); v_new text;
begin
  v_new := regexp_replace(v_def, '\s+AS status\s+FROM', ' AS status, b.device_no, b.synced_at FROM');
  if v_new = v_def then raise exception 'bill_list: status column not found'; end if;
  execute 'create or replace view public.bill_list with (security_invoker = true) as ' || v_new;
end $$;

-- ── 3. The time an entry was made ──────────────────────────────────────────
create or replace function private.record_time()
returns timestamptz language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('app.record_time', true), '')::timestamptz, now())
$$;
alter table public.orders           alter column created_at set default private.record_time();
alter table public.bills            alter column created_at set default private.record_time();
alter table public.payments         alter column created_at set default private.record_time();
alter table public.bill_adjustments alter column created_at set default private.record_time();
alter table public.cash_movements   alter column created_at set default private.record_time();
alter table public.cash_sessions    alter column opened_at  set default private.record_time();
alter table public.kitchen_tickets  alter column created_at set default private.record_time();
alter table public.kitchen_prints   alter column created_at set default private.record_time();

-- From 0012; a bill made offline belongs to the day it was made, unless that
-- day is closed already: then to the first day that is still open.
create or replace function private.current_business_date()
returns date language sql stable security definer set search_path = '' as $$
  select greatest(private.business_date(private.record_time()), (select max(d.business_date) + 1 from public.day_closes d))
$$;

-- ── 4. Owner alerts ────────────────────────────────────────────────────────
alter table public.owner_alerts drop constraint owner_alerts_kind_check;
alter table public.owner_alerts add constraint owner_alerts_kind_check
  check (kind in ('cash_shortage', 'void', 'refund', 'large_discount', 'offline_price', 'offline_removed'));
alter table public.owner_alerts add column device_id uuid references public.devices (id);
create index owner_alerts_device_idx on public.owner_alerts (device_id);
alter table public.owner_alerts drop constraint owner_alerts_source;
alter table public.owner_alerts add constraint owner_alerts_source check (
  (kind = 'cash_shortage') = (cash_session_id is not null)
  and (kind in ('void', 'refund', 'large_discount')) = (adjustment_id is not null)
  and (kind in ('offline_price', 'offline_removed')) = (device_id is not null));

-- ── 5. Rules and access ────────────────────────────────────────────────────
create trigger permanent_rows before update or delete on public.sync_log for each row execute function private.refuse_change();
create trigger no_delete before delete on public.devices for each row execute function private.refuse_change();
create trigger audit_row after insert on public.devices for each row execute function private.audit_change('device_added');
do $$
declare t text;
begin
  foreach t in array array['devices', 'device_users', 'sync_log'] loop
    execute format('create trigger permanent_table before truncate on public.%I for each statement execute function private.refuse_change()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy managers_read on public.%I for select to authenticated using ((select private.can(''cash_review'')))', t);
  end loop;
end $$;
revoke all on function private.record_time() from public, anon;
grant execute on function private.record_time() to authenticated, service_role;
