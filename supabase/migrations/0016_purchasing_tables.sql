-- 0016 — Purchases, stock losses and stocktakes: tables, views, access (Phase 6B)
--
-- * Only the owner and managers read anything here (RLS); nobody writes
--   directly: rows come from the functions of 0017.
-- * Receipts, payments and losses are permanent. A mistake is taken back with a
--   new row (goods_receipt_cancellations, a negative supplier payment).
-- * Quantities are in the base unit (g, ml, pcs). unit_price is rupees per ONE
--   base unit (6 decimals, like ingredients.avg_cost); amounts have 2 decimals.

-- ── 1. Settings ────────────────────────────────────────────────────────────
alter table public.business_settings
  add column loss_approval_value numeric(12,2) not null default 500 check (loss_approval_value >= 0),
  add column expiry_warning_days integer not null default 7 check (expiry_warning_days between 0 and 365);
comment on column public.business_settings.loss_approval_value is
  'Wastage, expired, damaged, staff meals and complimentary above this cost need manager approval. Only the owner may change it.';

create or replace function private.guard_discount_limit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.discount_approval_percent is distinct from old.discount_approval_percent or new.loss_approval_value is distinct from old.loss_approval_value)
     and (select auth.uid()) is not null and (select private.app_role()) is distinct from 'owner' then
    raise exception 'Only the owner may change the approval limits' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ── 2. Suppliers and purchases ─────────────────────────────────────────────
create table public.suppliers (
  id              bigint generated always as identity primary key,
  name            text not null check (name = btrim(name) and length(name) between 1 and 80),
  phone           text not null default '' check (length(phone) <= 60),
  address         text not null default '' check (length(address) <= 200),
  note            text not null default '' check (length(note) <= 300),
  opening_balance numeric(12,2) not null default 0,      -- owed before this system; set once
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index suppliers_name_key on public.suppliers (lower(name));

create table public.purchase_orders (
  id              bigint generated always as identity primary key,
  supplier_id     bigint not null references public.suppliers (id),
  expected_date   date,
  note            text not null default '' check (length(note) <= 300),
  total           numeric(12,2) not null check (total >= 0),
  status          text not null default 'open' check (status in ('open', 'closed', 'cancelled')),
  reason_text     text not null default '',               -- why it was closed short or cancelled
  created_by      uuid not null references public.profiles (user_id),
  created_by_name text not null,
  business_date   date not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  idempotency_key uuid not null unique,
  device          text not null default ''
);
create index purchase_orders_supplier_idx on public.purchase_orders (supplier_id);
create index purchase_orders_user_idx on public.purchase_orders (created_by);

create table public.purchase_order_items (
  id                bigint generated always as identity primary key,
  purchase_order_id bigint not null references public.purchase_orders (id),
  line_no           integer not null,
  ingredient_id     bigint not null references public.ingredients (id),
  qty               numeric(14,3) not null check (qty > 0),
  unit_price        numeric(14,6) not null check (unit_price >= 0),
  amount            numeric(12,2) not null check (amount >= 0),
  unique (purchase_order_id, ingredient_id)
);
create index purchase_order_items_ingredient_idx on public.purchase_order_items (ingredient_id);

create table public.goods_receipts (
  id                bigint generated always as identity primary key,
  purchase_order_id bigint references public.purchase_orders (id),   -- null = bought without an order
  supplier_id       bigint not null references public.suppliers (id),
  invoice_no        text not null default '' check (length(invoice_no) <= 60),
  note              text not null default '' check (length(note) <= 300),
  total             numeric(12,2) not null check (total >= 0),
  received_by       uuid not null references public.profiles (user_id),
  received_by_name  text not null,
  business_date     date not null,
  created_at        timestamptz not null default now(),
  idempotency_key   uuid not null unique,
  device            text not null default ''
);
create index goods_receipts_order_idx on public.goods_receipts (purchase_order_id);
create index goods_receipts_supplier_idx on public.goods_receipts (supplier_id, id);
create index goods_receipts_date_idx on public.goods_receipts (business_date);
create index goods_receipts_user_idx on public.goods_receipts (received_by);

-- One line = one batch; the same ingredient may come with two expiry dates.
create table public.goods_receipt_items (
  id               bigint generated always as identity primary key,
  goods_receipt_id bigint not null references public.goods_receipts (id),
  line_no          integer not null,
  ingredient_id    bigint not null references public.ingredients (id),
  qty              numeric(14,3) not null check (qty > 0),
  unit_price       numeric(14,6) not null check (unit_price >= 0),
  amount           numeric(12,2) not null check (amount >= 0),
  expiry_date      date,
  unique (goods_receipt_id, line_no)
);
create index goods_receipt_items_ingredient_idx on public.goods_receipt_items (ingredient_id, id);

create table public.goods_receipt_cancellations (
  id                bigint generated always as identity primary key,
  goods_receipt_id  bigint not null unique references public.goods_receipts (id),
  reason_text       text not null check (btrim(reason_text) <> ''),
  cancelled_by      uuid not null references public.profiles (user_id),
  cancelled_by_name text not null,
  business_date     date not null,
  created_at        timestamptz not null default now(),
  device            text not null default ''
);
create index goods_receipt_cancellations_user_idx on public.goods_receipt_cancellations (cancelled_by);

-- amount < 0 only for a payment taken back (reversal_of).
create table public.supplier_payments (
  id               bigint generated always as identity primary key,
  supplier_id      bigint not null references public.suppliers (id),
  goods_receipt_id bigint references public.goods_receipts (id),     -- null = on account: oldest dues first
  amount           numeric(12,2) not null,
  method           text not null check (method in ('cash', 'bank', 'easypaisa', 'jazzcash', 'cheque')),
  reference        text not null default '' check (length(reference) <= 100),
  reason_text      text not null default '' check (length(reason_text) <= 300),
  reversal_of      bigint unique references public.supplier_payments (id),
  paid_by          uuid not null references public.profiles (user_id),
  paid_by_name     text not null,
  business_date    date not null,
  created_at       timestamptz not null default now(),
  idempotency_key  uuid not null unique,
  device           text not null default '',
  check (case when reversal_of is null then amount > 0 else amount < 0 end)
);
create index supplier_payments_supplier_idx on public.supplier_payments (supplier_id, id);
create index supplier_payments_receipt_idx on public.supplier_payments (goods_receipt_id);
create index supplier_payments_user_idx on public.supplier_payments (paid_by);

-- ── 3. Stock losses ────────────────────────────────────────────────────────
create table public.stock_losses (
  id               bigint generated always as identity primary key,
  kind             text not null check (kind in ('wastage', 'expired', 'damaged', 'staff_meal', 'complimentary')),
  reason_code      text not null check (reason_code ~ '^[a-z_]{1,40}$'),
  reason_text      text not null default '' check (length(reason_text) <= 300),
  person           text not null default '' check (length(person) <= 80),   -- who ate it / which guest
  total_cost       numeric(12,2) not null check (total_cost >= 0),
  recorded_by      uuid not null references public.profiles (user_id),
  recorded_by_name text not null,
  approved_by      uuid references public.profiles (user_id),               -- null = below the limit
  approved_by_name text not null default '',
  business_date    date not null,
  created_at       timestamptz not null default now(),
  idempotency_key  uuid not null unique,
  device           text not null default ''
);
create index stock_losses_kind_idx on public.stock_losses (kind, id desc);
create index stock_losses_user_idx on public.stock_losses (recorded_by);
create index stock_losses_approver_idx on public.stock_losses (approved_by);

-- What was entered: an ingredient, or a menu item (its recipe was taken).
create table public.stock_loss_items (
  id            bigint generated always as identity primary key,
  stock_loss_id bigint not null references public.stock_losses (id),
  line_no       integer not null,
  ingredient_id bigint references public.ingredients (id),
  menu_item_id  bigint references public.menu_items (id),
  size_code     text not null default '',
  name          text not null,
  unit          text not null,                     -- g, ml, pcs; '' for a menu item
  qty           numeric(14,3) not null check (qty > 0),
  unique (stock_loss_id, line_no),
  check ((ingredient_id is null) <> (menu_item_id is null))
);
create index stock_loss_items_ingredient_idx on public.stock_loss_items (ingredient_id);
create index stock_loss_items_menu_idx on public.stock_loss_items (menu_item_id);

-- ── 4. Stocktakes ──────────────────────────────────────────────────────────
create table public.stocktakes (
  id               bigint generated always as identity primary key,
  status           text not null default 'open' check (status in ('open', 'closed', 'cancelled')),
  note             text not null default '' check (length(note) <= 300),
  started_by       uuid not null references public.profiles (user_id),
  started_by_name  text not null,
  created_at       timestamptz not null default now(),
  reason_code      text not null default '',
  reason_text      text not null default '' check (length(reason_text) <= 300),
  missing_value    numeric(12,2),                   -- filled when closed
  extra_value      numeric(12,2),
  closed_by        uuid references public.profiles (user_id),
  closed_by_name   text not null default '',
  approved_by      uuid references public.profiles (user_id),
  approved_by_name text not null default '',
  business_date    date,                            -- of closing
  closed_at        timestamptz,
  idempotency_key  uuid not null unique,
  device           text not null default '',
  check (status <> 'closed' or (approved_by is not null and reason_code <> '' and closed_at is not null))
);
-- Two counts at the same time would correct the same difference twice.
create unique index stocktakes_one_open on public.stocktakes ((true)) where status = 'open';
create index stocktakes_started_idx on public.stocktakes (started_by);
create index stocktakes_closed_idx on public.stocktakes (closed_by);
create index stocktakes_approved_idx on public.stocktakes (approved_by);

-- system_qty and unit_cost are taken at the moment the count is entered, so
-- sales between counting and closing do not count as a difference.
create table public.stocktake_lines (
  id              bigint generated always as identity primary key,
  stocktake_id    bigint not null references public.stocktakes (id),
  ingredient_id   bigint not null references public.ingredients (id),
  counted_qty     numeric(14,3) check (counted_qty >= 0),
  system_qty      numeric(14,3),
  unit_cost       numeric(14,6),
  difference      numeric(14,3) generated always as (counted_qty - system_qty) stored,
  value           numeric(12,2) generated always as (round((counted_qty - system_qty) * unit_cost, 2)) stored,
  counted_at      timestamptz,
  counted_by_name text not null default '',
  unique (stocktake_id, ingredient_id),
  check ((counted_qty is null) = (system_qty is null) and (counted_qty is null) = (unit_cost is null))
);
create index stocktake_lines_ingredient_idx on public.stocktake_lines (ingredient_id);

-- ── 5. The ledger takes the new sources ────────────────────────────────────
alter table public.stock_ledger drop constraint stock_ledger_type_check;
alter table public.stock_ledger add constraint stock_ledger_type_check check (type in ('purchase', 'purchase_reversal', 'sale', 'sale_reversal',
  'wastage', 'expired', 'damaged', 'staff_meal', 'complimentary', 'adjustment', 'count_correction'));
alter table public.stock_ledger drop constraint stock_ledger_ref_type_check;
alter table public.stock_ledger add constraint stock_ledger_ref_type_check check (ref_type in ('bill', 'order_cancellation', 'stock_entry', 'opening',
  'goods_receipt', 'stock_loss', 'stocktake'));
alter table private.approvals drop constraint approvals_action_check;
alter table private.approvals add constraint approvals_action_check check (action in ('void', 'refund', 'discount', 'cancel', 'stock_loss', 'stocktake'));

-- ── 6. Permanent rows and audit ────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['purchase_order_items', 'goods_receipts', 'goods_receipt_items', 'goods_receipt_cancellations', 'supplier_payments',
                           'stock_losses', 'stock_loss_items'] loop
    execute format('create trigger permanent_rows before update or delete on public.%I for each row execute function private.refuse_change()', t);
  end loop;
  foreach t in array array['suppliers', 'purchase_orders', 'stocktakes', 'stocktake_lines'] loop
    execute format('create trigger no_delete before delete on public.%I for each row execute function private.refuse_change()', t);
  end loop;
  foreach t in array array['suppliers', 'purchase_orders', 'purchase_order_items', 'goods_receipts', 'goods_receipt_items', 'goods_receipt_cancellations',
                           'supplier_payments', 'stock_losses', 'stock_loss_items', 'stocktakes', 'stocktake_lines'] loop
    execute format('create trigger permanent_table before truncate on public.%I for each statement execute function private.refuse_change()', t);
  end loop;
end $$;

-- A closed or cancelled order or stocktake never changes again, for anybody.
create trigger closed_rows before update on public.purchase_orders
  for each row when (old.status <> 'open') execute function private.refuse_change();
create trigger closed_rows before update on public.stocktakes
  for each row when (old.status <> 'open') execute function private.refuse_change();
create or replace function private.refuse_closed_stocktake()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.stocktakes s where s.id in (new.stocktake_id, case when tg_op = 'UPDATE' then old.stocktake_id end) and s.status <> 'open') then
    raise exception 'This stocktake is closed: its rows are permanent' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger closed_rows before insert or update on public.stocktake_lines
  for each row execute function private.refuse_closed_stocktake();
revoke all on function private.refuse_closed_stocktake() from public, anon, authenticated, service_role;

create trigger touch_updated_at before update on public.suppliers for each row execute function private.touch_updated_at();
create trigger touch_updated_at before update on public.purchase_orders for each row execute function private.touch_updated_at();

create trigger audit_row after insert or update on public.suppliers for each row execute function private.audit_change('supplier_created', 'supplier_changed');
create trigger audit_row after insert or update on public.purchase_orders for each row execute function private.audit_change('purchase_ordered', 'purchase_order_changed');
create trigger audit_row after insert on public.goods_receipts for each row execute function private.audit_change('goods_received');
create trigger audit_row after insert on public.goods_receipt_cancellations for each row execute function private.audit_change('goods_receipt_cancelled');
create trigger audit_row after insert on public.supplier_payments for each row execute function private.audit_change('supplier_payment');
create trigger audit_row after insert on public.stock_losses for each row execute function private.audit_change('stock_loss');
create trigger audit_row after insert or update on public.stocktakes for each row execute function private.audit_change('stocktake_started', 'stocktake_changed');
create trigger audit_row after update on public.stocktake_lines for each row execute function private.audit_change('stock_counted');

-- ── 7. Row level security: owner and manager only ──────────────────────────
do $$
declare t text;
begin
  foreach t in array array['suppliers', 'purchase_orders', 'purchase_order_items', 'goods_receipts', 'goods_receipt_items', 'goods_receipt_cancellations',
                           'supplier_payments', 'stock_losses', 'stock_loss_items', 'stocktakes', 'stocktake_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format($p$create policy managers_read on public.%I for select to authenticated
      using ((select private.role_in('owner','manager')))$p$, t);
  end loop;
end $$;

-- ── 8. Views ───────────────────────────────────────────────────────────────
-- Ordered against received, per ingredient. difference < 0 = short delivery.
create view public.purchase_order_lines with (security_invoker = true) as
with got as (
  select r.purchase_order_id, i.ingredient_id, sum(i.qty) as qty, sum(i.amount) as amount
    from public.goods_receipts r join public.goods_receipt_items i on i.goods_receipt_id = r.id
   where r.purchase_order_id is not null
     and not exists (select 1 from public.goods_receipt_cancellations c where c.goods_receipt_id = r.id)
   group by r.purchase_order_id, i.ingredient_id
)
select x.purchase_order_id, x.line_no, x.ingredient_id, n.name, n.unit, x.ordered, x.received, (x.received - x.ordered)::numeric(14,3) as difference,
       x.order_price, x.received_price, x.ordered_amount, x.received_amount
  from (select coalesce(o.purchase_order_id, g.purchase_order_id) as purchase_order_id, coalesce(o.ingredient_id, g.ingredient_id) as ingredient_id,
               coalesce(o.line_no, 1000) as line_no,       -- came without being ordered: at the end
               coalesce(o.qty, 0)::numeric(14,3) as ordered, coalesce(g.qty, 0)::numeric(14,3) as received,
               o.unit_price as order_price, round(g.amount / nullif(g.qty, 0), 6)::numeric(14,6) as received_price,
               coalesce(o.amount, 0)::numeric(12,2) as ordered_amount, coalesce(g.amount, 0)::numeric(12,2) as received_amount
          from public.purchase_order_items o
          full join got g on g.purchase_order_id = o.purchase_order_id and g.ingredient_id = o.ingredient_id) x
  join public.ingredients n on n.id = x.ingredient_id;

-- state: waiting | partial | received | closed (short, accepted) | cancelled
create view public.purchase_order_list with (security_invoker = true) as
select o.id, o.supplier_id, s.name as supplier_name, o.expected_date, o.note, o.total, o.reason_text, o.created_by_name, o.business_date, o.created_at,
       l.received_total, l.short_lines,
       case when o.status <> 'open' then o.status when l.received_total_qty = 0 then 'waiting' when l.short_lines = 0 then 'received' else 'partial' end as state
  from public.purchase_orders o
  join public.suppliers s on s.id = o.supplier_id
  cross join lateral (select coalesce(sum(x.received_amount), 0)::numeric(12,2) as received_total, coalesce(sum(x.received), 0) as received_total_qty,
                             count(*) filter (where x.difference < 0)::int as short_lines
                        from public.purchase_order_lines x where x.purchase_order_id = o.id) l;

-- Payment status: payments made for this receipt, then the money paid on
-- account (after the opening balance), oldest receipt first.
create view public.goods_receipt_list with (security_invoker = true) as
with r as (
  select g.*, c.id is not null as cancelled, coalesce(c.reason_text, '') as cancel_reason,
         case when c.id is null then g.total - coalesce((select sum(p.amount) from public.supplier_payments p where p.goods_receipt_id = g.id), 0) else 0 end as open_amount
    from public.goods_receipts g left join public.goods_receipt_cancellations c on c.goods_receipt_id = g.id
), account as (
  select s.id as supplier_id, s.name, coalesce(sum(p.amount) filter (where p.goods_receipt_id is null
           or exists (select 1 from public.goods_receipt_cancellations c where c.goods_receipt_id = p.goods_receipt_id)), 0) - s.opening_balance as amount
    from public.suppliers s left join public.supplier_payments p on p.supplier_id = s.id
   group by s.id, s.name, s.opening_balance
), a as (
  select r.*, account.name as supplier_name,
         r.open_amount - greatest(0, least(r.open_amount, account.amount
           - coalesce(sum(r.open_amount) over (partition by r.supplier_id order by r.id rows between unbounded preceding and 1 preceding), 0))) as due
    from r join account on account.supplier_id = r.supplier_id
)
select a.id, a.purchase_order_id, a.supplier_id, a.supplier_name, a.invoice_no, a.note, a.total, a.received_by_name, a.business_date, a.created_at,
       a.cancelled, a.cancel_reason, a.due::numeric(12,2) as due,
       case when a.cancelled then 'cancelled' when a.due <= 0 then 'paid' when a.due < a.total then 'partial' else 'unpaid' end as payment_status
  from a;

-- Every movement of a supplier's account with the running balance (what we owe).
create view public.supplier_statement with (security_invoker = true) as
select m.supplier_id, m.at, m.business_date, m.kind, m.ref_id, m.description, m.amount,
       sum(m.amount) over (partition by m.supplier_id order by m.at, m.seq, m.ref_id)::numeric(12,2) as balance,
       row_number() over (partition by m.supplier_id order by m.at, m.seq, m.ref_id)::int as line_no
  from (
    select s.id as supplier_id, s.created_at as at, null::date as business_date, 'opening' as kind, 0::bigint as ref_id, 0 as seq,
           'Owed before this system' as description, s.opening_balance as amount from public.suppliers s where s.opening_balance <> 0
    union all
    select g.supplier_id, g.created_at, g.business_date, 'receipt', g.id, 1, g.invoice_no, g.total from public.goods_receipts g
    union all
    select g.supplier_id, c.created_at, c.business_date, 'receipt_cancelled', g.id, 2, c.reason_text, -g.total
      from public.goods_receipt_cancellations c join public.goods_receipts g on g.id = c.goods_receipt_id
    union all
    select p.supplier_id, p.created_at, p.business_date, case when p.reversal_of is null then 'payment' else 'payment_reversed' end, p.id, 3,
           concat_ws(' ', p.method, nullif(p.reference, ''), nullif(p.reason_text, '')), -p.amount from public.supplier_payments p
  ) m;

create view public.supplier_accounts with (security_invoker = true) as
select s.id, s.name, s.phone, s.address, s.note, s.active, s.opening_balance, g.purchased, p.paid,
       (s.opening_balance + g.purchased - p.paid)::numeric(12,2) as balance, p.last_paid
  from public.suppliers s
  cross join lateral (select coalesce(sum(r.total), 0)::numeric(12,2) as purchased from public.goods_receipts r
                       where r.supplier_id = s.id and not exists (select 1 from public.goods_receipt_cancellations c where c.goods_receipt_id = r.id)) g
  cross join lateral (select coalesce(sum(x.amount), 0)::numeric(12,2) as paid, max(x.business_date) filter (where x.reversal_of is null) as last_paid
                        from public.supplier_payments x where x.supplier_id = s.id) p;

-- Batches that expire soon or already did. The system does not know which batch
-- the kitchen took, so it counts the oldest delivery as used first: what is in
-- stock now is the newest deliveries.
create view public.expiring_batches with (security_invoker = true) as
select b.id, b.ingredient_id, b.name, b.unit, b.goods_receipt_id, b.supplier_name, b.received_on, b.expiry_date, b.qty, b.left_qty,
       (b.expiry_date - b.today) as days_left
  from (
    select i.id, i.ingredient_id, n.name, n.unit, i.goods_receipt_id, s.name as supplier_name, r.business_date as received_on, i.expiry_date, i.qty,
           least(i.qty, n.stock - coalesce((select sum(l.qty) from public.goods_receipt_items l
                     where l.ingredient_id = i.ingredient_id and l.id > i.id
                       and not exists (select 1 from public.goods_receipt_cancellations c where c.goods_receipt_id = l.goods_receipt_id)), 0))::numeric(14,3) as left_qty,
           (now() at time zone b.timezone)::date as today, b.expiry_warning_days
      from public.goods_receipt_items i
      join public.goods_receipts r on r.id = i.goods_receipt_id
      join public.suppliers s on s.id = r.supplier_id
      join public.stock_levels n on n.id = i.ingredient_id
      cross join public.business_settings b
     where i.expiry_date is not null and b.id = 1
       and not exists (select 1 from public.goods_receipt_cancellations c where c.goods_receipt_id = i.goods_receipt_id)
  ) b
 where b.left_qty > 0 and b.expiry_date <= b.today + b.expiry_warning_days;

create view public.stocktake_sheet with (security_invoker = true) as
select l.id, l.stocktake_id, l.ingredient_id, i.name, i.unit, i.category, l.counted_qty, l.system_qty, l.difference, l.value, l.counted_at, l.counted_by_name
  from public.stocktake_lines l join public.ingredients i on i.id = l.ingredient_id;

do $$
declare v text;
begin
  foreach v in array array['purchase_order_lines', 'purchase_order_list', 'goods_receipt_list', 'supplier_statement', 'supplier_accounts',
                           'expiring_batches', 'stocktake_sheet'] loop
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;
