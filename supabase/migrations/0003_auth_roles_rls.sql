-- 0003 Security and login (Phase 2)
--
-- * Supabase Auth replaces the legacy app_users table (plain-text passwords).
--   The 3 default rows (admin/order1/order2, password 1234) are deleted and the
--   password column dropped — approved by the owner on 2026-12-11.
-- * public.profiles: one row per auth user (owner, manager, cashier, kitchen).
--   Users are deactivated (active = false), never deleted.
-- * Staff PIN login: PIN hashed with bcrypt (pgcrypto crypt/gen_salt('bf')).
--   public.staff_pin_check() does the lockout (5 wrong PINs → 5 minutes) and
--   logs every attempt; only the service role (Edge Functions) may call it.
-- * public.audit_log: append-only (no UPDATE/DELETE, enforced by trigger).
-- * Every "Public Full Access" USING (true) policy is replaced by role-based
--   policies for the authenticated role. anon gets no table access at all.
--   No DELETE policy (and no DELETE grant) on any app table.

-- ── Helper schema (not exposed through the API) ────────────────────────────
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- ── Profiles ────────────────────────────────────────────────────────────────
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users (id) on delete restrict,
  username   text not null,
  name       text not null default '',
  role       text not null check (role in ('owner', 'manager', 'cashier', 'kitchen')),
  active     boolean not null default true,
  pin_hash   text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_username_format check (username ~ '^[a-z0-9._-]{3,32}$'),
  constraint profiles_pin_hash_is_bcrypt check (pin_hash is null or pin_hash like '$2%')
);
create unique index if not exists profiles_username_key on public.profiles (lower(username));
alter table public.profiles enable row level security;

-- Current user's role, or NULL when not signed in / no profile / deactivated.
create or replace function private.app_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.role from public.profiles p
  where p.user_id = auth.uid() and p.active
$$;
revoke all on function private.app_role() from public, anon;
grant execute on function private.app_role() to authenticated, service_role;

-- ── Audit log (append-only) ────────────────────────────────────────────────
create table if not exists public.audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor_id    uuid,
  actor_role  text,
  action      text not null,
  entity      text not null default '',
  entity_id   text not null default '',
  details     jsonb not null default '{}'::jsonb,
  ip          text not null default ''
);
create index if not exists audit_log_at_idx on public.audit_log (at desc);
alter table public.audit_log enable row level security;

create or replace function private.audit_log_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log is append-only (% refused)', tg_op;
end;
$$;
drop trigger if exists audit_log_append_only on public.audit_log;
create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function private.audit_log_append_only();
drop trigger if exists audit_log_no_truncate on public.audit_log;
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function private.audit_log_append_only();

-- ── Login attempts and lockout state ───────────────────────────────────────
create table if not exists public.login_attempts (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  username  text not null default '',
  user_id   uuid,
  success   boolean not null,
  reason    text not null default '',
  ip        text not null default ''
);
create index if not exists login_attempts_at_idx on public.login_attempts (at desc);
alter table public.login_attempts enable row level security;

create table if not exists private.login_throttle (
  username        text primary key,
  failed_count    int not null default 0,
  last_failed_at  timestamptz,
  locked_until    timestamptz
);

create table if not exists private.app_setup (
  id            int primary key default 1 check (id = 1),
  completed_at  timestamptz not null default now(),
  owner_id      uuid not null
);

-- ── Service-role-only functions (called by Edge Functions) ─────────────────

-- Checks a staff PIN with lockout. Returns status 'ok' | 'invalid' | 'locked'.
-- 5 wrong PINs within 5 minutes lock the username for 5 minutes; while locked
-- the PIN is not even checked. Unknown usernames are throttled the same way,
-- so the answer never reveals whether a username exists.
create or replace function public.staff_pin_check(p_username text, p_pin text, p_ip text default '')
returns table (status text, user_id uuid, locked_until timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text := lower(trim(coalesce(p_username, '')));
  v_profile  public.profiles%rowtype;
  v_throttle private.login_throttle%rowtype;
  v_ok       boolean := false;
  c_max_failures constant int := 5;
  c_window       constant interval := interval '5 minutes';
  c_lock         constant interval := interval '5 minutes';
begin
  insert into private.login_throttle (username) values (v_username)
    on conflict (username) do nothing;
  select * into v_throttle from private.login_throttle t
    where t.username = v_username for update;

  select * into v_profile from public.profiles p where lower(p.username) = v_username;

  if v_throttle.locked_until is not null and v_throttle.locked_until > now() then
    insert into public.login_attempts (username, user_id, success, reason, ip)
      values (v_username, v_profile.user_id, false, 'locked', coalesce(p_ip, ''));
    return query select 'locked'::text, null::uuid, v_throttle.locked_until;
    return;
  end if;

  if v_profile.user_id is not null and v_profile.active and v_profile.pin_hash is not null
     and v_profile.role <> 'owner'
     and extensions.crypt(coalesce(p_pin, ''), v_profile.pin_hash) = v_profile.pin_hash then
    v_ok := true;
  end if;

  if v_ok then
    update private.login_throttle t
      set failed_count = 0, last_failed_at = null, locked_until = null
      where t.username = v_username;
    insert into public.login_attempts (username, user_id, success, reason, ip)
      values (v_username, v_profile.user_id, true, 'pin', coalesce(p_ip, ''));
    return query select 'ok'::text, v_profile.user_id, null::timestamptz;
    return;
  end if;

  -- Wrong PIN (or unknown / inactive user).
  if v_throttle.last_failed_at is null or v_throttle.last_failed_at < now() - c_window then
    v_throttle.failed_count := 0;
  end if;
  v_throttle.failed_count := v_throttle.failed_count + 1;
  v_throttle.locked_until := case when v_throttle.failed_count >= c_max_failures
                                  then now() + c_lock else null end;
  update private.login_throttle t
    set failed_count  = case when v_throttle.locked_until is not null then 0 else v_throttle.failed_count end,
        last_failed_at = now(),
        locked_until   = v_throttle.locked_until
    where t.username = v_username;
  insert into public.login_attempts (username, user_id, success, reason, ip)
    values (v_username, v_profile.user_id, false,
            case when v_profile.user_id is null then 'unknown_user'
                 when not v_profile.active then 'inactive'
                 else 'wrong_pin' end,
            coalesce(p_ip, ''));
  if v_throttle.locked_until is not null then
    insert into public.audit_log (actor_id, actor_role, action, entity, entity_id, details, ip)
      values (v_profile.user_id, v_profile.role, 'login_locked', 'profiles', v_username,
              jsonb_build_object('locked_until', v_throttle.locked_until), coalesce(p_ip, ''));
    return query select 'locked'::text, null::uuid, v_throttle.locked_until;
  else
    return query select 'invalid'::text, null::uuid, null::timestamptz;
  end if;
end;
$$;

-- Hash a PIN (4–8 digits) with bcrypt.
create or replace function public.hash_pin(p_pin text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    raise exception 'PIN must be 4 to 8 digits' using errcode = '22023';
  end if;
  return extensions.crypt(p_pin, extensions.gen_salt('bf', 10));
end;
$$;

-- Append one audit row; actor_role is looked up from the actor's profile.
create or replace function public.write_audit(
  p_actor_id uuid, p_action text, p_entity text, p_entity_id text,
  p_details jsonb default '{}'::jsonb, p_ip text default '')
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_log (actor_id, actor_role, action, entity, entity_id, details, ip)
  values (p_actor_id,
          (select p.role from public.profiles p where p.user_id = p_actor_id),
          p_action, coalesce(p_entity, ''), coalesce(p_entity_id, ''),
          coalesce(p_details, '{}'::jsonb), coalesce(p_ip, ''));
$$;

-- First-run setup: records the owner profile and business info exactly once.
create or replace function public.complete_setup(
  p_owner_id uuid, p_owner_name text, p_username text, p_business jsonb, p_ip text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from private.app_setup) then
    raise exception 'setup already completed' using errcode = '23505';
  end if;
  insert into private.app_setup (owner_id) values (p_owner_id);
  insert into public.profiles (user_id, username, name, role, active)
    values (p_owner_id, lower(p_username), coalesce(p_owner_name, ''), 'owner', true);
  insert into public.settings (key, value) values ('business', coalesce(p_business, '{}'::jsonb))
    on conflict (key) do update set value = excluded.value, updated_at = public.settings.updated_at;
  perform public.write_audit(p_owner_id, 'setup_completed', 'profiles', p_owner_id::text,
                             jsonb_build_object('business', p_business), p_ip);
end;
$$;

create or replace function public.setup_needed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from private.app_setup)
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.staff_pin_check(text, text, text)',
    'public.hash_pin(text)',
    'public.write_audit(uuid, text, text, text, jsonb, text)',
    'public.complete_setup(uuid, text, text, jsonb, text)',
    'public.setup_needed()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- ── Remove the legacy app_users (plain-text passwords) ─────────────────────
delete from public.app_users;
alter table public.app_users drop column if exists password;
do $$
begin
  if exists (select 1 from pg_publication_tables
             where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'app_users') then
    alter publication supabase_realtime drop table public.app_users;
  end if;
end $$;

-- ── Table privileges ───────────────────────────────────────────────────────
-- anon: nothing. authenticated: SELECT/INSERT/UPDATE only (no DELETE, no
-- TRUNCATE — TRUNCATE would bypass RLS). RLS policies below decide rows.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke all on functions from anon;

grant select, insert, update on
  public.menu_categories, public.menu_items, public.deals, public.tables,
  public.orders, public.unpaid_bills, public.inventory, public.employees,
  public.petty_cash, public.sales_ledger, public.expense_ledger,
  public.settings, public.cancelled_orders, public.daily_closeouts
  to authenticated;
grant select on public.profiles, public.audit_log, public.login_attempts to authenticated;
grant usage, select on all sequences in schema public to authenticated;

revoke execute on function public.sync_table_versions() from public, anon;
grant execute on function public.sync_table_versions() to authenticated;

-- ── Policies ───────────────────────────────────────────────────────────────
-- Drop every existing policy on the app tables (the open "Public Full Access").
do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- Readable and writable by role groups. Roles: owner, manager, cashier, kitchen.
create or replace function private.role_in(variadic roles text[])
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((select private.app_role()) = any (roles), false)
$$;
revoke all on function private.role_in(text[]) from public, anon;
grant execute on function private.role_in(text[]) to authenticated, service_role;

-- Menu, deals, categories, settings: every active staff member reads;
-- only manager/owner write (cashier cannot change prices).
do $$
declare t text;
begin
  foreach t in array array['menu_categories', 'menu_items', 'deals', 'settings'] loop
    execute format($p$create policy staff_read on public.%I for select to authenticated
      using ((select private.role_in('owner','manager','cashier','kitchen')))$p$, t);
    execute format($p$create policy managers_insert on public.%I for insert to authenticated
      with check ((select private.role_in('owner','manager')))$p$, t);
    execute format($p$create policy managers_update on public.%I for update to authenticated
      using ((select private.role_in('owner','manager')))
      with check ((select private.role_in('owner','manager')))$p$, t);
  end loop;
end $$;

-- Dine-in tables and unpaid bills: front of house (cashier and up).
create policy staff_read on public.tables for select to authenticated
  using ((select private.role_in('owner','manager','cashier','kitchen')));
do $$
declare t text;
begin
  foreach t in array array['tables', 'unpaid_bills'] loop
    if t = 'unpaid_bills' then
      execute format($p$create policy foh_read on public.%I for select to authenticated
        using ((select private.role_in('owner','manager','cashier')))$p$, t);
    end if;
    execute format($p$create policy foh_insert on public.%I for insert to authenticated
      with check ((select private.role_in('owner','manager','cashier')))$p$, t);
    execute format($p$create policy foh_update on public.%I for update to authenticated
      using ((select private.role_in('owner','manager','cashier')))
      with check ((select private.role_in('owner','manager','cashier')))$p$, t);
  end loop;
end $$;

-- Orders: everyone reads; cashier and up create/update; kitchen updates too,
-- but the orders_kitchen_guard trigger lets kitchen change the status only.
create policy staff_read on public.orders for select to authenticated
  using ((select private.role_in('owner','manager','cashier','kitchen')));
create policy foh_insert on public.orders for insert to authenticated
  with check ((select private.role_in('owner','manager','cashier')));
create policy staff_update on public.orders for update to authenticated
  using ((select private.role_in('owner','manager','cashier','kitchen')))
  with check ((select private.role_in('owner','manager','cashier','kitchen')));

create or replace function private.orders_kitchen_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select private.app_role()) = 'kitchen'
     and (to_jsonb(new) - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
    raise exception 'kitchen may only change the order status' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists orders_kitchen_guard on public.orders;
create trigger orders_kitchen_guard before update on public.orders
  for each row execute function private.orders_kitchen_guard();

-- Sales and cancellations: cashier records them and sees the last day only;
-- manager/owner see all and may update (closeouts mark rows closed).
do $$
declare t text;
begin
  foreach t in array array['sales_ledger', 'cancelled_orders'] loop
    execute format($p$create policy staff_read on public.%I for select to authenticated
      using ((select private.role_in('owner','manager'))
             or ((select private.role_in('cashier')) and created_at > now() - interval '1 day'))$p$, t);
    execute format($p$create policy foh_insert on public.%I for insert to authenticated
      with check ((select private.role_in('owner','manager','cashier')))$p$, t);
    execute format($p$create policy managers_update on public.%I for update to authenticated
      using ((select private.role_in('owner','manager')))
      with check ((select private.role_in('owner','manager')))$p$, t);
  end loop;
end $$;

-- Back office: stock, staff records, petty cash, expenses, closeouts.
do $$
declare t text;
begin
  foreach t in array array['inventory', 'employees', 'petty_cash', 'expense_ledger', 'daily_closeouts'] loop
    execute format($p$create policy managers_read on public.%I for select to authenticated
      using ((select private.role_in('owner','manager')))$p$, t);
    execute format($p$create policy managers_insert on public.%I for insert to authenticated
      with check ((select private.role_in('owner','manager')))$p$, t);
    execute format($p$create policy managers_update on public.%I for update to authenticated
      using ((select private.role_in('owner','manager')))
      with check ((select private.role_in('owner','manager')))$p$, t);
  end loop;
end $$;

-- app_users: no access for anyone (kept only so old installs fail closed).
alter table public.app_users enable row level security;

-- Profiles: own row; manager/owner see everyone. Writes only via Edge Functions.
create policy self_or_managers_read on public.profiles for select to authenticated
  using (user_id = (select auth.uid()) or (select private.role_in('owner','manager')));

-- Audit and login history: owner only.
create policy owner_read on public.audit_log for select to authenticated
  using ((select private.role_in('owner')));
create policy owner_read on public.login_attempts for select to authenticated
  using ((select private.role_in('owner')));

-- The PIN hash is never readable through the API.
revoke select on public.profiles from authenticated;
grant select (user_id, username, name, role, active, created_at, updated_at) on public.profiles to authenticated;

-- ── sync_table_versions without app_users ─────────────────────────────────
create or replace function public.sync_table_versions()
returns table (table_name text, max_updated_at timestamptz, row_count bigint)
language sql
stable
set search_path = ''
as $$
  select 'menu_categories', max(updated_at), count(*) from public.menu_categories
  union all select 'menu_items',       max(updated_at), count(*) from public.menu_items
  union all select 'deals',            max(updated_at), count(*) from public.deals
  union all select 'tables',           max(updated_at), count(*) from public.tables
  union all select 'orders',           max(updated_at), count(*) from public.orders
  union all select 'unpaid_bills',     max(updated_at), count(*) from public.unpaid_bills
  union all select 'inventory',        max(updated_at), count(*) from public.inventory
  union all select 'employees',        max(updated_at), count(*) from public.employees
  union all select 'petty_cash',       max(updated_at), count(*) from public.petty_cash
  union all select 'sales_ledger',     max(updated_at), count(*) from public.sales_ledger
  union all select 'expense_ledger',   max(updated_at), count(*) from public.expense_ledger
  union all select 'settings',         max(updated_at), count(*) from public.settings
  union all select 'cancelled_orders', max(updated_at), count(*) from public.cancelled_orders
  union all select 'daily_closeouts',  max(updated_at), count(*) from public.daily_closeouts
$$;
revoke execute on function public.sync_table_versions() from public, anon;
grant execute on function public.sync_table_versions() to authenticated;
