-- 0018 — Permissions, cash shifts and staff records: tables, rules, access (Phase 7)
--
-- Apply after 0017. The functions that write these tables are in 0019.
--   * role_permissions says what a manager, cashier or kitchen account may do.
--     The owner may always do everything. Locked rows can never be changed: a
--     cashier never gets prices, recipes, purchases, stock or costs, and a
--     manager never gets the owner's settings.
--   * A cash session (shift) belongs to a till. Closed shifts are permanent.
--   * Attendance, salary payments and advances move out of the JSON columns of
--     employees into their own tables; the old columns stay as they were.

-- ── 1. Permissions ─────────────────────────────────────────────────────────
create table public.role_permissions (
  role       text not null check (role in ('manager', 'cashier', 'kitchen')),
  permission text not null check (permission in ('orders', 'cash', 'losses', 'menu', 'recipes', 'purchases', 'stock', 'costs',
                                                 'reports', 'cash_review', 'payroll', 'staff', 'settings', 'owner_settings')),
  allowed    boolean not null,
  locked     boolean not null default false,
  id         text not null generated always as (role || ':' || permission) stored,
  updated_at timestamptz not null default now(),
  primary key (role, permission)
);
comment on table public.role_permissions is 'What each role may do; checked by RLS and by every function. The owner is not listed: always everything.';

insert into public.role_permissions (role, permission, allowed, locked)
select r.role, p.permission,
       case r.role when 'manager' then p.permission <> 'owner_settings'
                   when 'cashier' then p.permission in ('orders', 'cash', 'losses')
                   else p.permission = 'losses' end,
       case r.role when 'manager' then p.permission in ('owner_settings', 'staff')
                   when 'cashier' then p.permission not in ('orders', 'cash', 'losses')
                   else p.permission <> 'losses' end
  from (values ('manager'), ('cashier'), ('kitchen')) r(role)
 cross join (values ('orders'), ('cash'), ('losses'), ('menu'), ('recipes'), ('purchases'), ('stock'), ('costs'),
                    ('reports'), ('cash_review'), ('payroll'), ('staff'), ('settings'), ('owner_settings')) p(permission);

create or replace function private.guard_permission()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.locked or new.locked is distinct from old.locked or new.role <> old.role or new.permission <> old.permission then
    raise exception 'This permission is fixed and cannot be changed' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger guard_permission before update on public.role_permissions for each row execute function private.guard_permission();
create trigger no_delete before delete on public.role_permissions for each row execute function private.refuse_change();
create trigger no_truncate before truncate on public.role_permissions for each statement execute function private.refuse_change();
create trigger audit_row after update on public.role_permissions for each row execute function private.audit_change('permission_changed');

-- May the signed-in, active user do this?
create or replace function private.can(p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
     where p.user_id = auth.uid() and p.active
       and (p.role = 'owner' or exists (select 1 from public.role_permissions r
                                         where r.role = p.role and r.permission = p_permission and r.allowed)))
$$;
revoke all on function private.can(text), private.guard_permission() from public, anon, authenticated, service_role;
grant execute on function private.can(text) to authenticated;

-- ── 2. Settings only the owner may change ──────────────────────────────────
alter table public.business_settings
  add column cash_shortage_limit numeric(12,2) not null default 500 check (cash_shortage_limit >= 0);
comment on column public.business_settings.cash_shortage_limit is
  'A shift that closes short by more than this creates an owner alert. Only the owner may change it.';

create or replace function private.guard_discount_limit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.discount_approval_percent, new.loss_approval_value, new.cash_shortage_limit, new.tax_percent, new.service_charge_percent,
      new.business_day_cutoff_hour, new.timezone, new.currency)
     is distinct from
     (old.discount_approval_percent, old.loss_approval_value, old.cash_shortage_limit, old.tax_percent, old.service_charge_percent,
      old.business_day_cutoff_hour, old.timezone, old.currency)
     and (select auth.uid()) is not null and (select private.app_role()) is distinct from 'owner' then
    raise exception 'Only the owner may change the limits, tax, service charge, business day and currency' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ── 3. Tills and shifts ────────────────────────────────────────────────────
create table public.tills (
  id         bigint generated always as identity primary key,
  name       text not null check (btrim(name) <> '' and length(name) <= 60),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index tills_name_key on public.tills (lower(name));
insert into public.tills (name) values ('Main counter');

-- Which drawer a tablet or PC works with. Not listed = the first till.
create table public.device_tills (
  device     text primary key check (btrim(device) <> '' and length(device) <= 200),
  till_id    bigint not null references public.tills (id),
  updated_at timestamptz not null default now()
);
create index device_tills_till_idx on public.device_tills (till_id);

create table public.cash_sessions (
  id              bigint generated always as identity primary key,
  till_id         bigint not null references public.tills (id),
  business_date   date not null,
  status          text not null default 'open' check (status in ('open', 'closed')),
  opened_by       uuid not null references public.profiles (user_id),
  opened_by_name  text not null,
  opened_at       timestamptz not null default now(),
  opening_cash    numeric(12,2) not null check (opening_cash >= 0),
  opening_note    text not null default '' check (length(opening_note) <= 300),
  -- Filled once, by closing:
  cash_sales      numeric(12,2),
  cash_refunds    numeric(12,2),
  card_sales      numeric(12,2),
  online_sales    numeric(12,2),
  expenses        numeric(12,2),
  supplier_paid   numeric(12,2),
  withdrawals     numeric(12,2),
  expected_cash   numeric(12,2),
  counted_cash    numeric(12,2) check (counted_cash >= 0),
  difference      numeric(12,2),
  denominations   jsonb,
  closing_note    text not null default '' check (length(closing_note) <= 300),
  flagged         boolean not null default false,
  closed_by       uuid references public.profiles (user_id),
  closed_by_name  text,
  closed_at       timestamptz,
  device          text not null default '',
  idempotency_key uuid not null unique,
  -- A shift cannot be closed without a count.
  check (status = 'open' or (counted_cash is not null and expected_cash is not null and difference is not null and closed_by is not null and closed_at is not null)),
  check (difference is null or difference = counted_cash - expected_cash),
  check (expected_cash is null or expected_cash = opening_cash + cash_sales - cash_refunds - expenses - supplier_paid - withdrawals)
);
-- One open shift per till and per person.
create unique index cash_sessions_open_till on public.cash_sessions (till_id) where status = 'open';
create unique index cash_sessions_open_user on public.cash_sessions (opened_by) where status = 'open';
create index cash_sessions_day_idx on public.cash_sessions (business_date, id);
create index cash_sessions_till_idx on public.cash_sessions (till_id);
create index cash_sessions_opened_by_idx on public.cash_sessions (opened_by);
create index cash_sessions_closed_by_idx on public.cash_sessions (closed_by);

-- Cash that leaves the drawer other than as a refund. A correction is a minus row.
create table public.cash_movements (
  id                  bigint generated always as identity primary key,
  cash_session_id     bigint not null references public.cash_sessions (id),
  kind                text not null check (kind in ('expense', 'supplier', 'withdrawal', 'drop')),
  amount              numeric(12,2) not null,
  category            text not null default '' check (length(category) <= 60),
  reason_text         text not null check (btrim(reason_text) <> '' and length(reason_text) <= 300),
  approved_by         uuid references public.profiles (user_id),
  approved_by_name    text not null default '',
  expense_id          bigint references public.expense_ledger (id),
  supplier_payment_id bigint references public.supplier_payments (id),
  reversal_of         bigint unique references public.cash_movements (id),
  created_by          uuid not null references public.profiles (user_id),
  created_by_name     text not null,
  business_date       date not null,
  created_at          timestamptz not null default now(),
  device              text not null default '',
  idempotency_key     uuid not null unique,
  check (case when reversal_of is null then amount > 0 else amount < 0 end),
  check (kind not in ('withdrawal', 'drop') or approved_by is not null),
  check (kind <> 'expense' or (category <> '' and expense_id is not null))
);
create index cash_movements_session_idx on public.cash_movements (cash_session_id, id);
create index cash_movements_approved_by_idx on public.cash_movements (approved_by);
create index cash_movements_created_by_idx on public.cash_movements (created_by);
create index cash_movements_expense_idx on public.cash_movements (expense_id);
create index cash_movements_supplier_idx on public.cash_movements (supplier_payment_id);

-- The manager's sign-off is its own row, so the closed shift itself never changes.
create table public.cash_session_reviews (
  id               bigint generated always as identity primary key,
  cash_session_id  bigint not null unique references public.cash_sessions (id),
  reason_text      text not null default '' check (length(reason_text) <= 300),
  reviewed_by      uuid not null references public.profiles (user_id),
  reviewed_by_name text not null,
  reviewed_at      timestamptz not null default now()
);
create index cash_session_reviews_user_idx on public.cash_session_reviews (reviewed_by);

create table public.owner_alerts (
  id              bigint generated always as identity primary key,
  kind            text not null check (kind in ('cash_shortage')),
  cash_session_id bigint references public.cash_sessions (id),
  amount          numeric(12,2) not null,
  message         text not null,
  created_at      timestamptz not null default now(),
  seen_by         uuid references public.profiles (user_id),
  seen_at         timestamptz,
  unique (kind, cash_session_id)
);
create index owner_alerts_session_idx on public.owner_alerts (cash_session_id);
create index owner_alerts_seen_by_idx on public.owner_alerts (seen_by);

alter table public.payments add column cash_session_id bigint references public.cash_sessions (id);
create index payments_session_idx on public.payments (cash_session_id);
alter table public.supplier_payments add column from_till boolean not null default false check (not from_till or method = 'cash');

alter table private.approvals drop constraint approvals_action_check;
alter table private.approvals add constraint approvals_action_check check (action in ('void', 'refund', 'discount', 'cancel', 'stock_loss', 'stocktake', 'withdrawal'));

-- ── 4. Employees ───────────────────────────────────────────────────────────
alter table public.employees add column active boolean not null default true;

create table public.staff_attendance (
  id             bigint generated always as identity primary key,
  employee_id    bigint not null references public.employees (id),
  work_date      date not null,
  status         text not null check (status in ('present', 'late', 'absent')),
  marked_by      uuid references public.profiles (user_id),
  marked_by_name text not null default '',
  updated_at     timestamptz not null default now(),
  unique (employee_id, work_date)
);
create index staff_attendance_day_idx on public.staff_attendance (work_date);
create index staff_attendance_marked_by_idx on public.staff_attendance (marked_by);

-- salary: amount paid out + advance_deducted, for one month.
-- advance: money given before the salary. settlement: an advance given back or let go.
-- A correction is a row with the opposite sign.
create table public.staff_payments (
  id               bigint generated always as identity primary key,
  employee_id      bigint not null references public.employees (id),
  kind             text not null check (kind in ('salary', 'advance', 'settlement')),
  salary_month     date check (extract(day from salary_month) = 1),
  amount           numeric(12,2) not null,
  advance_deducted numeric(12,2) not null default 0,
  method           text not null default '' check (method in ('', 'cash', 'bank', 'cheque')),
  from_till        boolean not null default false check (not from_till or method = 'cash'),
  reason_text      text not null default '' check (length(reason_text) <= 300),
  expense_id       bigint references public.expense_ledger (id),
  reversal_of      bigint unique references public.staff_payments (id),
  paid_by          uuid references public.profiles (user_id),
  paid_by_name     text not null default '',
  business_date    date not null,
  created_at       timestamptz not null default now(),
  device           text not null default '',
  idempotency_key  uuid not null unique default gen_random_uuid(),
  check ((kind = 'salary') = (salary_month is not null)),
  check (kind <> 'advance' or advance_deducted = 0),
  check (kind <> 'settlement' or amount = 0),
  check (case when reversal_of is null then amount >= 0 and advance_deducted >= 0 and amount + advance_deducted > 0
              else amount <= 0 and advance_deducted <= 0 and amount + advance_deducted < 0 end)
);
create index staff_payments_employee_idx on public.staff_payments (employee_id, id);
create index staff_payments_month_idx on public.staff_payments (salary_month);
create index staff_payments_expense_idx on public.staff_payments (expense_id);
create index staff_payments_paid_by_idx on public.staff_payments (paid_by);

-- What the old app kept in JSON. These payments were never in the expense
-- ledger and stay out of it. Entries without a readable date are left behind.
insert into public.staff_attendance (employee_id, work_date, status, marked_by_name)
select distinct on (e.id, x.j ->> 'date') e.id, (x.j ->> 'date')::date, lower(x.j ->> 'status'), 'Old app'
  from public.employees e cross join lateral jsonb_array_elements(case when jsonb_typeof(e.attendance_log) = 'array' then e.attendance_log else '[]' end) with ordinality x(j, n)
 where x.j ->> 'date' ~ '^\d{4}-\d{2}-\d{2}$' and lower(x.j ->> 'status') in ('present', 'late', 'absent')
 order by e.id, x.j ->> 'date', x.n desc;

insert into public.staff_payments (employee_id, kind, salary_month, amount, method, reason_text, paid_by_name, business_date)
select e.id, 'salary', date_trunc('month', (x.j ->> 'date')::date)::date, round((x.j ->> 'amount')::numeric, 2),
       case when x.j ->> 'method' ilike 'bank%' then 'bank' when x.j ->> 'method' ilike 'cheque%' then 'cheque' else 'cash' end,
       left(concat_ws(', ', nullif(x.j ->> 'month', ''), nullif(x.j ->> 'note', '')), 300), 'Old app', (x.j ->> 'date')::date
  from public.employees e cross join lateral jsonb_array_elements(case when jsonb_typeof(e.salary_payments) = 'array' then e.salary_payments else '[]' end) x(j)
 where x.j ->> 'date' ~ '^\d{4}-\d{2}-\d{2}$' and jsonb_typeof(x.j -> 'amount') = 'number' and (x.j ->> 'amount')::numeric > 0;

-- Only what is still owed counts, so the old balance carries over exactly.
insert into public.staff_payments (employee_id, kind, amount, method, reason_text, paid_by_name, business_date)
select e.id, 'advance', round((x.j ->> 'remaining')::numeric, 2), 'cash', left(concat_ws(' ', nullif(x.j ->> 'reason', ''), '(of Rs ' || (x.j ->> 'amount') || ')'), 300), 'Old app', (x.j ->> 'date')::date
  from public.employees e cross join lateral jsonb_array_elements(case when jsonb_typeof(e.advances) = 'array' then e.advances else '[]' end) x(j)
 where x.j ->> 'date' ~ '^\d{4}-\d{2}-\d{2}$' and jsonb_typeof(x.j -> 'remaining') = 'number' and (x.j ->> 'remaining')::numeric > 0;

-- ── 5. Permanent rows and audit ────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['cash_movements', 'cash_session_reviews', 'staff_payments', 'expense_ledger'] loop
    execute format('create trigger permanent_rows before update or delete on public.%I for each row execute function private.refuse_change()', t);
  end loop;
  foreach t in array array['tills', 'cash_sessions', 'owner_alerts', 'employees', 'staff_attendance', 'petty_cash'] loop
    execute format('create trigger no_delete before delete on public.%I for each row execute function private.refuse_change()', t);
  end loop;
  foreach t in array array['cash_movements', 'cash_session_reviews', 'staff_payments', 'expense_ledger', 'tills', 'cash_sessions', 'owner_alerts',
                           'employees', 'staff_attendance', 'petty_cash'] loop
    execute format('create trigger permanent_table before truncate on public.%I for each statement execute function private.refuse_change()', t);
  end loop;
end $$;

create trigger closed_rows before update on public.cash_sessions
  for each row when (old.status = 'closed') execute function private.refuse_change();
create trigger closed_rows before update on public.owner_alerts
  for each row when (old.seen_at is not null) execute function private.refuse_change();

create trigger audit_row after insert or update on public.tills for each row execute function private.audit_change('till_added', 'till_changed');
create trigger audit_row after insert or update on public.cash_sessions for each row execute function private.audit_change('shift_opened', 'shift_closed');
create trigger audit_row after insert on public.cash_movements for each row execute function private.audit_change('cash_out');
create trigger audit_row after insert on public.cash_session_reviews for each row execute function private.audit_change('shift_signed_off');
create trigger audit_row after insert or update on public.owner_alerts for each row execute function private.audit_change('owner_alert', 'owner_alert_seen');
create trigger audit_row after insert or update on public.employees for each row execute function private.audit_change('employee_added', 'employee_changed');
create trigger audit_row after insert or update on public.staff_attendance for each row execute function private.audit_change('attendance_marked', 'attendance_changed');
create trigger audit_row after insert on public.staff_payments for each row execute function private.audit_change('staff_payment');
create trigger audit_row after insert on public.expense_ledger for each row execute function private.audit_change('expense');

-- ── 6. Row level security ──────────────────────────────────────────────────
do $$
declare t text; x record;
begin
  -- New tables: read only, written by the functions of 0019.
  foreach t in array array['role_permissions', 'tills', 'device_tills', 'cash_sessions', 'cash_movements', 'cash_session_reviews', 'owner_alerts',
                           'staff_attendance', 'staff_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;

  -- Existing tables: the same policies, now decided by role_permissions.
  for x in select * from (values
      ('menu_categories', 'menu'), ('menu_items', 'menu'), ('deals', 'menu'), ('menu_sizes', 'menu'), ('modifier_groups', 'menu'),
      ('modifier_options', 'menu'), ('modifier_option_prices', 'menu'), ('deal_components', 'menu'), ('settings', 'settings')) v(tbl, perm) loop
    execute format('drop policy managers_insert on public.%I', x.tbl);
    execute format('drop policy managers_update on public.%I', x.tbl);
    execute format('create policy managers_insert on public.%I for insert to authenticated with check ((select private.can(%L)))', x.tbl, x.perm);
    execute format('create policy managers_update on public.%I for update to authenticated using ((select private.can(%L))) with check ((select private.can(%L)))',
                   x.tbl, x.perm, x.perm);
  end loop;
  foreach t in array array['units', 'ingredients', 'recipes', 'modifier_recipes', 'stock_ledger', 'stock_gaps', 'suppliers', 'purchase_orders',
                           'purchase_order_items', 'goods_receipts', 'goods_receipt_items', 'goods_receipt_cancellations', 'supplier_payments',
                           'stock_losses', 'stock_loss_items', 'stocktakes', 'stocktake_lines', 'inventory'] loop
    execute format('drop policy managers_read on public.%I', t);
    execute format($p$create policy managers_read on public.%I for select to authenticated using ((select private.can('costs')))$p$, t);
  end loop;

  -- Employees and expenses: no direct writes any more.
  foreach t in array array['employees', 'expense_ledger', 'petty_cash'] loop
    execute format('drop policy managers_read on public.%I', t);
    execute format('drop policy managers_insert on public.%I', t);
    execute format('drop policy managers_update on public.%I', t);
    execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated, service_role', t);
  end loop;
end $$;

drop policy managers_update on public.business_settings;
create policy managers_update on public.business_settings for update to authenticated
  using ((select private.can('settings'))) with check ((select private.can('settings')));
drop policy managers_read on public.day_closes;
create policy managers_read on public.day_closes for select to authenticated using ((select private.can('reports')));

create policy managers_read on public.employees for select to authenticated using ((select private.can('payroll')));
create policy managers_read on public.staff_attendance for select to authenticated using ((select private.can('payroll')));
create policy managers_read on public.staff_payments for select to authenticated using ((select private.can('payroll')));
create policy managers_read on public.expense_ledger for select to authenticated using ((select private.can('reports')));
create policy managers_read on public.petty_cash for select to authenticated using ((select private.can('reports')));

create policy staff_read on public.role_permissions for select to authenticated
  using ((select private.role_in('owner', 'manager', 'cashier', 'kitchen')));
create policy staff_read on public.tills for select to authenticated
  using ((select private.role_in('owner', 'manager', 'cashier')));
create policy staff_read on public.device_tills for select to authenticated
  using ((select private.role_in('owner', 'manager', 'cashier')));
-- A cashier sees the own shifts (the running one has no expected cash yet).
create policy own_or_review_read on public.cash_sessions for select to authenticated
  using (opened_by = (select auth.uid()) or (select private.can('cash_review')));
create policy own_or_review_read on public.cash_movements for select to authenticated
  using (created_by = (select auth.uid()) or (select private.can('cash_review'))
         or exists (select 1 from public.cash_sessions s where s.id = cash_session_id and s.opened_by = (select auth.uid())));
create policy own_or_review_read on public.cash_session_reviews for select to authenticated
  using ((select private.can('cash_review'))
         or exists (select 1 from public.cash_sessions s where s.id = cash_session_id and s.opened_by = (select auth.uid())));
create policy owner_read on public.owner_alerts for select to authenticated using ((select private.role_in('owner')));

-- ── 7. Views ───────────────────────────────────────────────────────────────
create view public.employee_list with (security_invoker = true) as
select e.id, e.name, coalesce(e.phone, '') as phone, coalesce(e.cnic, '') as cnic, coalesce(e.designation, '') as designation,
       coalesce(e.address, '') as address, coalesce(e.salary, 0)::numeric(12,2) as salary, e.active,
       coalesce((select sum(case when p.kind = 'advance' then p.amount else 0 end - p.advance_deducted)
                   from public.staff_payments p where p.employee_id = e.id), 0)::numeric(12,2) as advance_balance
  from public.employees e where e.deleted_at is null;
revoke all on public.employee_list from public, anon, authenticated, service_role;
grant select on public.employee_list to authenticated;
