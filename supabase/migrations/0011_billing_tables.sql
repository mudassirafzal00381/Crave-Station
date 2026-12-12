-- 0011 — Tamper-proof billing core: tables, audit log, append-only rules (Phase 5)
--
-- Additive: the app that is live today keeps working on the old tables until
-- 0013 closes them. Nobody gets INSERT/UPDATE/DELETE on the new tables; rows
-- are written only by the functions of 0012.
--
-- * bills, payments, bill_adjustments, order_items, order_cancellations and
--   day_closes are permanent: a trigger refuses UPDATE, DELETE and TRUNCATE for
--   every role, the table owner included. A bill's status is not stored, it is
--   worked out from its payments and adjustments (view bill_list).
-- * audit_log gets the column names of the owner's brief (renamed, no row is
--   changed) plus old_data, new_data, reason and device.

-- ── 1. audit_log ───────────────────────────────────────────────────────────
alter table public.audit_log rename column at to created_at;
alter table public.audit_log rename column actor_id to user_id;
alter table public.audit_log rename column actor_role to role;
alter table public.audit_log rename column entity to table_name;
alter table public.audit_log rename column entity_id to record_id;
alter table public.audit_log add column old_data jsonb;
alter table public.audit_log add column new_data jsonb;
alter table public.audit_log add column reason text not null default '';
alter table public.audit_log add column device text not null default '';
create index audit_log_record_idx on public.audit_log (table_name, record_id);
-- "for every role": the table owner loses them too (the triggers of 0003 stay).
revoke update, delete, truncate on public.audit_log from public, anon, authenticated, service_role, postgres;

-- Device: what the app sent with the request, else the browser name.
create or replace function private.request_header(p_name text)
returns text language plpgsql stable set search_path = '' as $$
begin
  return coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> p_name, '');
exception when others then
  return '';
end;
$$;
create or replace function private.request_device()
returns text language sql stable set search_path = '' as $$
  select left(coalesce(nullif(current_setting('app.device', true), ''), private.request_header('user-agent')), 200)
$$;
create or replace function private.request_ip()
returns text language sql stable set search_path = '' as $$
  select left(btrim(split_part(private.request_header('x-forwarded-for'), ',', 1)), 64)
$$;

-- The functions of 0003 that write audit_log, with the new column names.
create or replace function public.write_audit(
  p_actor_id uuid, p_action text, p_entity text, p_entity_id text,
  p_details jsonb default '{}'::jsonb, p_ip text default '')
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log (user_id, role, action, table_name, record_id, details, ip, device)
  values (p_actor_id,
          (select p.role from public.profiles p where p.user_id = p_actor_id),
          p_action, coalesce(p_entity, ''), coalesce(p_entity_id, ''),
          coalesce(p_details, '{}'::jsonb), coalesce(p_ip, ''), private.request_device());
$$;

-- Same checks as 0003; only the audit_log column names changed.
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
    insert into public.audit_log (user_id, role, action, table_name, record_id, details, ip)
      values (v_profile.user_id, v_profile.role, 'login_locked', 'profiles', v_username,
              jsonb_build_object('locked_until', v_throttle.locked_until), coalesce(p_ip, ''));
    return query select 'locked'::text, null::uuid, v_throttle.locked_until;
  else
    return query select 'invalid'::text, null::uuid, null::timestamptz;
  end if;
end;
$$;

-- Generic audit trigger. Arguments: action on insert, action on update.
-- Insert: new_data = the whole row. Update: only the changed columns.
create or replace function private.audit_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  v_new jsonb := to_jsonb(new);
  v_before jsonb;
  v_after jsonb;
  v_action text := case when tg_op = 'INSERT' then tg_argv[0] else coalesce(tg_argv[1], tg_argv[0]) end;
begin
  if tg_op = 'INSERT' then
    v_after := v_new;
  else
    select jsonb_object_agg(k, v_old -> k), jsonb_object_agg(k, v_new -> k) into v_before, v_after
      from jsonb_object_keys(v_new) k
     where k <> 'updated_at' and (v_old -> k) is distinct from (v_new -> k);
    if v_after is null then return new; end if;
  end if;
  if tg_table_name = 'bill_adjustments' then v_action := v_new ->> 'type'; end if;
  insert into public.audit_log (user_id, role, action, table_name, record_id, old_data, new_data, reason, device, ip)
  values (auth.uid(), (select p.role from public.profiles p where p.user_id = auth.uid()),
          v_action, tg_table_name,
          coalesce(v_new ->> 'id', v_new ->> 'option_id', v_new ->> 'code', ''),
          v_before, v_after,
          left(concat_ws(': ', nullif(v_new ->> 'reason_code', ''), nullif(v_new ->> 'reason_text', '')), 400),
          private.request_device(), private.request_ip());
  return new;
end;
$$;

-- Discounts on the old sales_ledger (0007), until 0013 closes that table.
create or replace function private.audit_sale_discount()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (tg_op = 'INSERT' and coalesce(new.discount, 0) > 0)
     or (tg_op = 'UPDATE' and new.discount is distinct from old.discount) then
    insert into public.audit_log (user_id, role, action, table_name, record_id, old_data, new_data, device, ip)
    values (auth.uid(), (select p.role from public.profiles p where p.user_id = auth.uid()),
            case when tg_op = 'INSERT' then 'discount' else 'discount_change' end, 'sales_ledger', new.id,
            case when tg_op = 'UPDATE' then jsonb_build_object('discount', old.discount) end,
            jsonb_build_object('discount', new.discount, 'total', new.total, 'order_type', new.order_type,
                               'table_id', new.table_id, 'waiter', new.waiter, 'payment', new.payment),
            private.request_device(), private.request_ip());
  end if;
  return new;
end;
$$;

-- ── 2. Permanent rows ──────────────────────────────────────────────────────
create or replace function private.refuse_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception '% rows are permanent (% refused)', tg_table_name, tg_op using errcode = '42501';
end;
$$;

-- ── 3. Business day and discount limit ─────────────────────────────────────
create or replace function private.business_date(p_at timestamptz)
returns date language sql stable security definer set search_path = '' as $$
  select ((p_at at time zone b.timezone) - make_interval(hours => b.business_day_cutoff_hour))::date
  from public.business_settings b where b.id = 1
$$;

alter table public.business_settings add column discount_approval_percent numeric(5,2) not null default 10
  check (discount_approval_percent between 0 and 100);
comment on column public.business_settings.discount_approval_percent is
  'Discounts above this percent of the subtotal need manager approval. Only the owner may change it.';
create or replace function private.guard_discount_limit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.discount_approval_percent is distinct from old.discount_approval_percent
     and (select auth.uid()) is not null and (select private.app_role()) is distinct from 'owner' then
    raise exception 'Only the owner may change the discount approval limit' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_discount_limit before update on public.business_settings
  for each row execute function private.guard_discount_limit();

-- ── 4. Tables ──────────────────────────────────────────────────────────────
create table public.bills (
  id                     uuid primary key default gen_random_uuid(),
  invoice_no             text not null unique,
  business_date          date not null,
  day_seq                int check (day_seq > 0),
  order_type             text not null check (order_type in ('Dine-in', 'Takeaway', 'Delivery')),
  table_id               bigint,
  order_ids              text[] not null default '{}',
  items                  jsonb not null,
  subtotal               numeric(12,2) not null check (subtotal >= 0),
  discount               numeric(12,2) not null default 0 check (discount >= 0 and discount <= subtotal),
  service_charge_percent numeric(5,2) not null default 0,
  service_charge         numeric(12,2) not null default 0 check (service_charge >= 0),
  tax_percent            numeric(5,2) not null default 0,
  tax                    numeric(12,2) not null default 0 check (tax >= 0),
  per_head               numeric(12,2) not null default 0 check (per_head >= 0),
  delivery_charge        numeric(12,2) not null default 0 check (delivery_charge >= 0),
  total                  numeric(12,2) not null check (total >= 0),
  customer_phone         text not null default '',
  customer_address       text not null default '',
  cashier_id             uuid references public.profiles (user_id),
  cashier_name           text not null default '',
  idempotency_key        uuid unique,
  legacy_sale_id         text unique,          -- imported from sales_ledger (0013)
  device                 text not null default '',
  created_at             timestamptz not null default now(),
  unique (business_date, day_seq),
  -- Only an imported sale may lack the number, the key or the cashier account.
  check (legacy_sale_id is not null or (day_seq is not null and idempotency_key is not null and cashier_id is not null)),
  check (total = subtotal - discount + service_charge + tax + per_head + delivery_charge)
);
create index bills_created_at_idx on public.bills (created_at desc);
create index bills_cashier_idx on public.bills (cashier_id);

create table public.bill_adjustments (
  id                uuid primary key default gen_random_uuid(),
  bill_id           uuid not null references public.bills (id),
  type              text not null check (type in ('void', 'refund', 'discount')),
  amount            numeric(12,2) not null check (amount > 0),
  percent           numeric(5,2) not null default 0,
  reason_code       text not null check (btrim(reason_code) <> ''),
  reason_text       text not null default '',
  requested_by      uuid references public.profiles (user_id),
  requested_by_name text not null default '',
  approved_by       uuid references public.profiles (user_id),
  approved_by_name  text not null default '',
  business_date     date not null,
  idempotency_key   uuid unique,
  device            text not null default '',
  created_at        timestamptz not null default now(),
  constraint void_and_refund_need_approval check (type = 'discount' or approved_by is not null),
  constraint other_needs_text check (reason_code <> 'other' or btrim(reason_text) <> '')
);
create index bill_adjustments_bill_idx on public.bill_adjustments (bill_id);
create index bill_adjustments_day_idx on public.bill_adjustments (business_date);
create index bill_adjustments_requested_idx on public.bill_adjustments (requested_by);
create index bill_adjustments_approved_idx on public.bill_adjustments (approved_by);
create unique index one_void_per_bill on public.bill_adjustments (bill_id) where type = 'void';
create unique index one_discount_per_bill on public.bill_adjustments (bill_id) where type = 'discount';

-- One row per payment part; a refund is a new negative row.
create table public.payments (
  id               uuid primary key default gen_random_uuid(),
  bill_id          uuid not null references public.bills (id),
  adjustment_id    uuid references public.bill_adjustments (id),
  method           text not null check (method in ('cash', 'card', 'online', 'easypaisa', 'jazzcash')),
  amount           numeric(12,2) not null check (amount <> 0),
  tendered         numeric(12,2),
  reference        text not null default '',
  received_by      uuid references public.profiles (user_id),
  received_by_name text not null default '',
  business_date    date not null,
  idempotency_key  uuid,
  line_no          int not null default 1,
  device           text not null default '',
  created_at       timestamptz not null default now(),
  unique (idempotency_key, line_no),
  check ((amount < 0) = (adjustment_id is not null)),
  check (tendered is null or (method = 'cash' and tendered >= amount))
);
create index payments_bill_idx on public.payments (bill_id);
create index payments_adjustment_idx on public.payments (adjustment_id);
create index payments_received_by_idx on public.payments (received_by);
create index payments_day_idx on public.payments (business_date);

alter table public.orders add column created_by uuid references public.profiles (user_id);
alter table public.orders add column bill_id uuid references public.bills (id);
alter table public.orders add column kitchen_started_at timestamptz;
alter table public.orders add column idempotency_key uuid unique;
create index orders_bill_idx on public.orders (bill_id);
create index orders_created_by_idx on public.orders (created_by);

-- What was ordered. Never changes; a cancelled item is a row in order_cancellations.
create table public.order_items (
  id           bigint generated always as identity primary key,
  order_id     text not null references public.orders (id),
  line_no      int not null,
  menu_item_id bigint,
  deal_id      bigint,
  name         text not null,
  size         text not null default '',
  qty          numeric(10,2) not null check (qty > 0),
  unit_price   numeric(12,2) not null check (unit_price >= 0),
  modifiers    jsonb not null default '[]'::jsonb,
  description  text not null default '',
  created_at   timestamptz not null default now(),
  unique (order_id, line_no)
);

create table public.order_cancellations (
  id                bigint generated always as identity primary key,
  order_id          text not null references public.orders (id),
  order_item_id     bigint not null references public.order_items (id),
  item_name         text not null,
  qty               numeric(10,2) not null check (qty > 0),
  amount            numeric(12,2) not null check (amount >= 0),
  whole_order       boolean not null default false,
  kitchen_started   boolean not null,
  order_status      text not null,
  bill_id           uuid references public.bills (id),
  reason_code       text not null check (btrim(reason_code) <> ''),
  reason_text       text not null default '',
  cancelled_by      uuid not null references public.profiles (user_id),
  cancelled_by_name text not null default '',
  approved_by       uuid not null references public.profiles (user_id),
  approved_by_name  text not null default '',
  business_date     date not null,
  idempotency_key   uuid not null,
  device            text not null default '',
  created_at        timestamptz not null default now(),
  unique (idempotency_key, order_item_id),
  check (reason_code <> 'other' or btrim(reason_text) <> '')
);
create index order_cancellations_order_idx on public.order_cancellations (order_id);
create index order_cancellations_item_idx on public.order_cancellations (order_item_id);
create index order_cancellations_bill_idx on public.order_cancellations (bill_id);
create index order_cancellations_by_idx on public.order_cancellations (cancelled_by);
create index order_cancellations_approved_idx on public.order_cancellations (approved_by);
create index order_cancellations_day_idx on public.order_cancellations (business_date);

create table public.day_closes (
  id               bigint generated always as identity primary key,
  business_date    date not null unique,
  bills_count      int not null,
  subtotal         numeric(12,2) not null,
  discounts        numeric(12,2) not null,
  service_charge   numeric(12,2) not null,
  tax              numeric(12,2) not null,
  other_charges    numeric(12,2) not null,
  net_sales        numeric(12,2) not null,
  refunds_count    int not null,
  refunds_total    numeric(12,2) not null,
  voids_count      int not null,
  voids_total      numeric(12,2) not null,
  cancelled_count  int not null,
  cancelled_total  numeric(12,2) not null,
  payments         jsonb not null,
  expected_cash    numeric(12,2) not null,
  note             text not null default '',
  closed_by        uuid not null references public.profiles (user_id),
  closed_by_name   text not null default '',
  device           text not null default '',
  created_at       timestamptz not null default now()
);
create index day_closes_closed_by_idx on public.day_closes (closed_by);

create table private.invoice_counters (
  business_date date primary key,
  last_seq      int not null
);

-- A manager's "yes" for one action: short-lived, used once, tied to who asked,
-- what for, which record and the largest amount.
create table private.approvals (
  id           uuid primary key default gen_random_uuid(),
  action       text not null check (action in ('void', 'refund', 'discount', 'cancel')),
  target       text not null,
  max_amount   numeric(12,2) not null,
  requested_by uuid not null,
  approver_id  uuid not null,
  created_at   timestamptz not null default now(),
  consumed_at  timestamptz
);

-- ── 5. Triggers ────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['bills','payments','bill_adjustments','order_items','order_cancellations','day_closes'] loop
    execute format('create trigger permanent_rows before update or delete on public.%I
                    for each row execute function private.refuse_change()', t);
    execute format('create trigger permanent_table before truncate on public.%I
                    for each statement execute function private.refuse_change()', t);
  end loop;
end $$;
-- Orders change state but are never removed.
create trigger no_delete before delete on public.orders for each row execute function private.refuse_change();
create trigger no_truncate before truncate on public.orders for each statement execute function private.refuse_change();

create trigger audit_row after insert on public.bills for each row execute function private.audit_change('bill_created');
create trigger audit_row after insert on public.payments for each row execute function private.audit_change('payment');
create trigger audit_row after insert on public.bill_adjustments for each row execute function private.audit_change('adjustment');
create trigger audit_row after insert on public.order_cancellations for each row execute function private.audit_change('item_cancelled');
create trigger audit_row after insert on public.day_closes for each row execute function private.audit_change('day_closed');
create trigger audit_row after insert or update on public.orders for each row execute function private.audit_change('order_created', 'order_changed');

-- When the kitchen first starts an order (runs after orders_kitchen_guard).
create or replace function private.orders_mark_started()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.kitchen_started_at is null and new.status in ('preparing', 'ready') then
    new.kitchen_started_at := now();
  end if;
  return new;
end;
$$;
create trigger orders_mark_started before update on public.orders
  for each row execute function private.orders_mark_started();

-- order_items are always written from the order itself, whoever inserts it.
create or replace function private.orders_expand_items()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.order_items (order_id, line_no, menu_item_id, deal_id, name, size, qty, unit_price, modifiers, description)
  select new.id, l.n, (l.j ->> 'itemId')::numeric::bigint, (l.j ->> 'dealId')::numeric::bigint, l.j ->> 'name',
         coalesce(l.j ->> 'size', ''), coalesce(nullif((l.j ->> 'qty')::numeric, 0), 1), coalesce((l.j ->> 'price')::numeric, 0),
         coalesce(l.j -> 'modifiers', '[]'::jsonb), coalesce(l.j ->> 'desc', '')
  from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) with ordinality l(j, n)
  where coalesce(l.j ->> 'name', '') <> '';
  return null;
end;
$$;
-- Orders taken before this migration.
insert into public.order_items (order_id, line_no, menu_item_id, deal_id, name, size, qty, unit_price, modifiers, description)
select o.id, l.n, (l.j ->> 'itemId')::numeric::bigint, (l.j ->> 'dealId')::numeric::bigint, l.j ->> 'name',
       coalesce(l.j ->> 'size', ''), coalesce(nullif((l.j ->> 'qty')::numeric, 0), 1), coalesce((l.j ->> 'price')::numeric, 0),
       coalesce(l.j -> 'modifiers', '[]'::jsonb), coalesce(l.j ->> 'desc', '')
from public.orders o, jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) with ordinality l(j, n)
where coalesce(l.j ->> 'name', '') <> '';
create trigger orders_expand_items after insert on public.orders
  for each row execute function private.orders_expand_items();

-- ── 6. Views ───────────────────────────────────────────────────────────────
create view public.bill_list with (security_invoker = true) as
select b.*, p.paid_total, p.refunded_total, p.methods,
  case when exists (select 1 from public.bill_adjustments a where a.bill_id = b.id and a.type = 'void') then 'void'
       when p.refunded_total > 0 and p.refunded_total >= p.paid_total then 'refunded'
       when p.refunded_total > 0 then 'partially_refunded'
       when p.paid_total >= b.total then 'paid'
       else 'open' end as status
from public.bills b
cross join lateral (
  select coalesce(sum(x.amount) filter (where x.amount > 0), 0)::numeric(12,2) as paid_total,
         coalesce(-sum(x.amount) filter (where x.amount < 0), 0)::numeric(12,2) as refunded_total,
         coalesce(array_agg(distinct x.method) filter (where x.amount > 0), '{}') as methods
  from public.payments x where x.bill_id = b.id) p;

-- Voids, refunds, discounts and cancelled items per cashier per business day.
create view public.report_cashier_adjustments with (security_invoker = true) as
select business_date, user_id, max(user_name) as user_name,
  count(*) filter (where type = 'void')::int     as voids_count,
  coalesce(sum(amount) filter (where type = 'void'), 0)::numeric(12,2)     as voids_total,
  count(*) filter (where type = 'refund')::int   as refunds_count,
  coalesce(sum(amount) filter (where type = 'refund'), 0)::numeric(12,2)   as refunds_total,
  count(*) filter (where type = 'discount')::int as discounts_count,
  coalesce(sum(amount) filter (where type = 'discount'), 0)::numeric(12,2) as discounts_total,
  count(*) filter (where type = 'cancel')::int   as cancelled_count,
  coalesce(sum(amount) filter (where type = 'cancel'), 0)::numeric(12,2)   as cancelled_total
from (
  select business_date, requested_by as user_id, requested_by_name as user_name, type, amount from public.bill_adjustments
  union all
  select business_date, cancelled_by, cancelled_by_name, 'cancel', amount from public.order_cancellations
) x
group by business_date, user_id;

-- ── 7. Row level security and grants ───────────────────────────────────────
revoke all on public.bills, public.payments, public.bill_adjustments, public.order_items, public.order_cancellations,
              public.day_closes, public.bill_list, public.report_cashier_adjustments from public, anon, authenticated, service_role;
grant select on public.bills, public.payments, public.bill_adjustments, public.order_items, public.order_cancellations,
              public.day_closes, public.bill_list, public.report_cashier_adjustments to authenticated;
-- TRUNCATE skips RLS: no API role keeps it on any table, now or later.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated, service_role;
alter default privileges in schema public revoke all on tables from authenticated, service_role;

do $$
declare t text;
begin
  foreach t in array array['bills','payments','bill_adjustments','order_items','order_cancellations','day_closes'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  -- Cashier: the last day only (as before); manager and owner: everything.
  foreach t in array array['bills','payments','bill_adjustments','order_cancellations'] loop
    execute format($p$create policy staff_read on public.%I for select to authenticated
      using ((select private.role_in('owner','manager'))
             or ((select private.role_in('cashier')) and created_at > now() - interval '1 day'))$p$, t);
  end loop;
end $$;
create policy staff_read on public.order_items for select to authenticated
  using ((select private.role_in('owner','manager','cashier','kitchen')));
create policy managers_read on public.day_closes for select to authenticated
  using ((select private.role_in('owner','manager')));

revoke all on function private.request_header(text), private.request_device(), private.request_ip(), private.refuse_change(),
  private.business_date(timestamptz), private.guard_discount_limit(), private.orders_mark_started(), private.orders_expand_items()
  from public, anon, authenticated;
