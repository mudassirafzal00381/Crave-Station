-- 0020 — Kitchen flow: stations, kitchen tickets, print queue (Phase 8)
--
-- Apply after 0019. The functions that write these tables are in 0021.
--   * A kitchen ticket is what the kitchen has to make for one order at one
--     station. It holds no prices and lives on after the order is paid, until
--     the food is served.
--   * kitchen_prints is the queue of paper tickets: the order (KOT), its
--     reprints, and CANCEL tickets. A printing PC takes them from here.
--   * The kitchen account no longer reads orders, prices or bills.

-- ── 1. Stations ────────────────────────────────────────────────────────────
create table public.kitchen_stations (
  id         bigint generated always as identity primary key,
  name       text not null check (btrim(name) <> '' and length(name) <= 40),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index kitchen_stations_name_key on public.kitchen_stations (lower(name));
comment on table public.kitchen_stations is 'Optional: oven, fryer, counter. Without stations the whole order is one ticket.';

-- A category that is not listed belongs to no station ("Kitchen").
create table public.kitchen_station_categories (
  category_id bigint primary key references public.menu_categories (id),
  station_id  bigint not null references public.kitchen_stations (id)
);
create index kitchen_station_categories_station_idx on public.kitchen_station_categories (station_id);

alter table public.business_settings
  add column kitchen_late_minutes int not null default 15 check (kitchen_late_minutes between 1 and 240);
comment on column public.business_settings.kitchen_late_minutes is 'After this many minutes an unfinished kitchen ticket turns red.';

-- ── 2. Tickets ─────────────────────────────────────────────────────────────
create table public.kitchen_tickets (
  id               bigint generated always as identity primary key,
  order_id         text not null references public.orders (id),
  station_id       bigint references public.kitchen_stations (id),
  station_name     text not null default '',
  business_date    date not null,
  day_no           int not null,
  order_type       text not null,
  table_id         bigint,
  customer_phone   text not null default '',
  customer_address text not null default '',
  note             text not null default '',
  waiter           text not null default '',
  is_add_on        boolean not null default false,
  status           text not null default 'new' check (status in ('new', 'preparing', 'ready', 'served', 'cancelled')),
  created_at       timestamptz not null default now(),
  started_at       timestamptz,
  ready_at         timestamptz,
  served_at        timestamptz,
  cleared_at       timestamptz,
  updated_at       timestamptz not null default now(),
  unique nulls not distinct (order_id, station_id)
);
comment on column public.kitchen_tickets.day_no is 'Short order number of the day, to call out. All tickets of one order share it.';
comment on column public.kitchen_tickets.cleared_at is 'A cancelled ticket stays on the screen until the kitchen has seen it.';
create index kitchen_tickets_day_idx on public.kitchen_tickets (business_date, day_no);
create index kitchen_tickets_station_idx on public.kitchen_tickets (station_id);
create index kitchen_tickets_open_idx on public.kitchen_tickets (created_at) where status <> 'served' and cleared_at is null;

create table public.kitchen_ticket_items (
  id            bigint generated always as identity primary key,
  ticket_id     bigint not null references public.kitchen_tickets (id),
  order_item_id bigint not null references public.order_items (id),
  name          text not null,
  qty           numeric(10,2) not null check (qty > 0),
  cancelled_qty numeric(10,2) not null default 0,
  modifiers     text[] not null default '{}',
  details       text not null default '',
  unique (ticket_id, order_item_id),
  check (cancelled_qty between 0 and qty)
);
create index kitchen_ticket_items_item_idx on public.kitchen_ticket_items (order_item_id);

-- ── 3. Print queue ─────────────────────────────────────────────────────────
create table public.kitchen_prints (
  id              bigint generated always as identity primary key,
  ticket_id       bigint not null references public.kitchen_tickets (id),
  kind            text not null check (kind in ('kot', 'cancel')),
  duplicate       boolean not null default false,
  lines           jsonb not null,
  reason          text not null default '',
  cancel_key      uuid,
  created_by_name text not null default '',
  created_at      timestamptz not null default now(),
  attempts        int not null default 0,
  claimed_at      timestamptz,
  printed_at      timestamptz,
  printer_device  text not null default '',
  error           text not null default '',
  unique (ticket_id, cancel_key)
);
comment on column public.kitchen_prints.lines is 'What the paper says, as it was then: [{ name, qty, modifiers, details }]. No prices.';
comment on column public.kitchen_prints.cancel_key is 'One cancellation makes one CANCEL ticket per station, however many items it has.';
create index kitchen_prints_waiting_idx on public.kitchen_prints (id) where printed_at is null;

-- ── 4. Rules and access ────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['kitchen_stations', 'kitchen_station_categories', 'kitchen_tickets', 'kitchen_ticket_items', 'kitchen_prints'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format($p$create policy staff_read on public.%I for select to authenticated
      using ((select private.role_in('owner', 'manager', 'cashier', 'kitchen')))$p$, t);
    if t <> 'kitchen_station_categories' then
      execute format('create trigger no_delete before delete on public.%I for each row execute function private.refuse_change()', t);
      execute format('create trigger permanent_table before truncate on public.%I for each statement execute function private.refuse_change()', t);
    end if;
  end loop;
end $$;

create trigger audit_row after insert or update on public.kitchen_stations
  for each row execute function private.audit_change('station_added', 'station_changed');
create trigger audit_cancel after insert or update of lines on public.kitchen_prints
  for each row when (new.kind = 'cancel' and not new.duplicate) execute function private.audit_change('cancel_ticket');
create trigger audit_reprint after insert on public.kitchen_prints
  for each row when (new.duplicate) execute function private.audit_change('kitchen_reprint');

-- The kitchen works from the tickets above: no orders, no prices.
do $$
declare t text;
begin
  foreach t in array array['orders', 'order_items', 'menu_items', 'deals', 'modifier_option_prices'] loop
    execute format('drop policy staff_read on public.%I', t);
    execute format($p$create policy staff_read on public.%I for select to authenticated
      using ((select private.role_in('owner', 'manager', 'cashier')))$p$, t);
  end loop;
end $$;
-- Only the kitchen screen: entering losses is off now; the owner can allow it again.
update public.role_permissions set allowed = false where role = 'kitchen' and permission = 'losses' and allowed;

-- The open tickets with their items. age_seconds is counted by the database: a
-- tablet with a wrong clock still shows the right time.
create view public.kitchen_board with (security_invoker = true) as
select t.*, extract(epoch from now() - t.created_at)::int as age_seconds,
       (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'cancelled', i.cancelled_qty,
                                                     'modifiers', to_jsonb(i.modifiers), 'details', i.details) order by i.id), '[]'::jsonb)
          from public.kitchen_ticket_items i where i.ticket_id = t.id) as items
  from public.kitchen_tickets t
 where t.status <> 'served' and t.cleared_at is null and t.created_at > now() - interval '12 hours';
revoke all on public.kitchen_board from public, anon, authenticated, service_role;
grant select on public.kitchen_board to authenticated;

-- The paper tickets of the last day.
create view public.kitchen_print_list with (security_invoker = true) as
select p.id, p.ticket_id, p.kind, p.duplicate, p.lines, p.reason, p.created_by_name, p.created_at, p.attempts, p.claimed_at, p.printed_at,
       p.printer_device, p.error, t.order_id, t.station_id, t.station_name, t.day_no, t.order_type, t.table_id, t.customer_phone,
       t.customer_address, t.note, t.waiter, t.is_add_on, t.created_at as ordered_at
  from public.kitchen_prints p join public.kitchen_tickets t on t.id = p.ticket_id
 where p.created_at > now() - interval '24 hours';
revoke all on public.kitchen_print_list from public, anon, authenticated, service_role;
grant select on public.kitchen_print_list to authenticated;

-- Screens are told of every change at once. Row level security applies here too.
alter publication supabase_realtime add table public.kitchen_tickets, public.kitchen_prints;
