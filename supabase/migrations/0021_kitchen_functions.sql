-- 0021 — Kitchen flow: the only way to write it (Phase 8)
--
-- Same rules as before: private.* does the work and checks the role, public.*
-- are the wrappers the app calls.
--   * A new order makes its kitchen tickets and their KOTs by itself.
--   * A cancellation marks the items and makes a CANCEL ticket by itself, in
--     the same transaction: neither can be forgotten or skipped.

-- ── 1. From order to kitchen tickets ───────────────────────────────────────
create or replace function private.station_of(p_category text)
returns bigint language sql stable security definer set search_path = '' as $$
  select s.id from public.menu_categories c
    join public.kitchen_station_categories k on k.category_id = c.id
    join public.kitchen_stations s on s.id = k.station_id and s.active
   where c.name = p_category and c.deleted_at is null limit 1
$$;

-- What each station has to make of an order. A deal with parts of several
-- stations appears at each of them, with the parts of that station only.
create or replace function private.kitchen_lines(p_order_id text)
returns table (station_id bigint, order_item_id bigint, name text, qty numeric, modifiers text[], details text)
language sql stable security definer set search_path = '' as $$
  with part as (
    select i.id, i.deal_id is not null as deal,
           case when i.deal_id is null then private.station_of((select m.cat from public.menu_items m where m.id = i.menu_item_id))
                else private.station_of(coalesce((select m.cat from public.menu_items m where m.id = (p.j ->> 'item_id')::bigint),
                                                 (select c.category from public.deal_components c
                                                   where c.deal_id = i.deal_id and c.active and c.label = p.j ->> 'label' limit 1))) end as station,
           p.n, concat_ws(' ', case when (p.j ->> 'qty')::numeric > 1 then (p.j ->> 'qty') || '×' end, p.j ->> 'label',
                          (select '(' || z.label || ')' from public.menu_sizes z where z.code = p.j ->> 'size' and p.j ->> 'size' <> '')) as text
      from public.order_items i
      left join lateral jsonb_array_elements(case when i.deal_id is not null and jsonb_typeof(i.components) = 'array' then i.components else '[]'::jsonb end)
                        with ordinality p(j, n) on true
     where i.order_id = p_order_id
  ), split as (
    select part.id, part.station, string_agg(part.text, ', ' order by part.n) as parts,
           count(*) over (partition by part.id) > 1 as many
      from part group by part.id, part.station
  )
  select s.station, i.id, i.name, i.qty,
         array(select m ->> 'name' from jsonb_array_elements(i.modifiers) m where m ->> 'name' is not null),
         case when s.many then s.parts else i.description end
    from split s join public.order_items i on i.id = s.id
   order by i.line_no
$$;

-- Runs after orders_expand_items (triggers go by name).
create or replace function private.orders_make_tickets()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_day date := private.current_business_date(); v_no int; v_station bigint; v_ticket bigint;
begin
  perform pg_advisory_xact_lock(5005001);
  select coalesce(max(t.day_no), 0) + 1 into v_no from public.kitchen_tickets t where t.business_date = v_day;
  for v_station in select distinct l.station_id from private.kitchen_lines(new.id) l order by 1 loop
    insert into public.kitchen_tickets (order_id, station_id, station_name, business_date, day_no, order_type, table_id, customer_phone,
                                        customer_address, note, waiter, is_add_on)
    values (new.id, v_station, coalesce((select s.name from public.kitchen_stations s where s.id = v_station), ''), v_day, v_no,
            coalesce(new.order_type, 'Dine-in'), new.table_id, coalesce(new.customer_phone, ''), coalesce(new.customer_address, ''),
            coalesce(new.note, ''), coalesce(new.waiter, ''), coalesce(new.is_add_on, false))
    returning id into v_ticket;
    insert into public.kitchen_ticket_items (ticket_id, order_item_id, name, qty, modifiers, details)
    select v_ticket, l.order_item_id, l.name, l.qty, l.modifiers, l.details
      from private.kitchen_lines(new.id) l where l.station_id is not distinct from v_station;
    insert into public.kitchen_prints (ticket_id, kind, lines, created_by_name)
    values (v_ticket, 'kot', private.ticket_lines(v_ticket), coalesce(new.waiter, ''));
  end loop;
  return null;
end;
$$;

-- What is left to make, as the paper shows it.
create or replace function private.ticket_lines(p_ticket_id bigint)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty - i.cancelled_qty, 'modifiers', to_jsonb(i.modifiers),
                                               'details', i.details) order by i.id), '[]'::jsonb)
    from public.kitchen_ticket_items i where i.ticket_id = p_ticket_id and i.qty > i.cancelled_qty
$$;
create trigger orders_make_tickets after insert on public.orders
  for each row execute function private.orders_make_tickets();

-- ── 2. Statuses ────────────────────────────────────────────────────────────
-- The kitchen now also sets when it started, through these functions.
create or replace function private.orders_kitchen_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (select private.app_role()) = 'kitchen'
     and (to_jsonb(new) - 'status' - 'updated_at' - 'kitchen_started_at')
         is distinct from (to_jsonb(old) - 'status' - 'updated_at' - 'kitchen_started_at') then
    raise exception 'kitchen may only change the order status' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- The order follows its tickets: preparing when one station has started, ready
-- when all are. A paid order keeps its status, but still gets the time the
-- kitchen started: a later refund must know that the food was made.
create or replace function private.order_follows_tickets(p_order_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_started timestamptz; v_open boolean; v_done boolean;
begin
  select min(t.started_at), coalesce(bool_or(t.status in ('new', 'preparing')), false), coalesce(bool_or(t.status in ('ready', 'served')), false)
    into v_started, v_open, v_done from public.kitchen_tickets t where t.order_id = p_order_id;
  if v_started is null then return; end if;
  update public.orders o
     set kitchen_started_at = coalesce(o.kitchen_started_at, v_started),
         status = case when o.deleted_at is not null or o.status in ('completed', 'cancelled', 'rejected') then o.status
                       when not v_open and v_done then 'ready'
                       when v_open then 'preparing'
                       else o.status end
   where o.id = p_order_id;
end;
$$;

-- new → preparing → ready → served, one step at a time; 'cleared' takes a
-- cancelled ticket off the screen. Returns how many tickets moved.
create or replace function private.move_tickets(p_order_id text, p_ticket_id bigint, p_status text, p_device text)
returns int language plpgsql security definer set search_path = '' as $$
declare v_from text; v_n int; v_order text;
begin
  perform private.caller('owner', 'manager', 'cashier', 'kitchen');
  perform private.begin_billing(p_device);
  v_from := case p_status when 'preparing' then 'new' when 'ready' then 'preparing' when 'served' then 'ready' when 'cleared' then 'cancelled' end;
  if v_from is null then raise exception 'Unknown kitchen status'; end if;
  update public.kitchen_tickets t
     set status     = case when p_status = 'cleared' then t.status else p_status end,
         started_at = case when p_status = 'preparing' then now() else t.started_at end,
         ready_at   = case when p_status = 'ready' then now() else t.ready_at end,
         served_at  = case when p_status = 'served' then now() else t.served_at end,
         cleared_at = case when p_status = 'cleared' then now() end,
         updated_at = now()
   where (t.id = p_ticket_id or t.order_id = p_order_id) and t.status = v_from and t.cleared_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'This ticket was already changed or closed'; end if;
  v_order := coalesce(p_order_id, (select t.order_id from public.kitchen_tickets t where t.id = p_ticket_id));
  if p_status <> 'cleared' then perform private.order_follows_tickets(v_order); end if;
  return v_n;
end;
$$;

-- From 0012; now moves all tickets of the order.
create or replace function private.set_order_status(p_order_id text, p_status text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.move_tickets(p_order_id, null, p_status, p_device);
end;
$$;

-- ── 3. Cancelled items ─────────────────────────────────────────────────────
create or replace function private.cancel_on_tickets()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t record; v_line jsonb;
begin
  for t in select k.id, i.id as item_id, i.name, i.modifiers, i.details
             from public.kitchen_ticket_items i join public.kitchen_tickets k on k.id = i.ticket_id
            where i.order_item_id = new.order_item_id and k.status in ('new', 'preparing', 'ready')
              and k.created_at > now() - interval '12 hours' loop
    update public.kitchen_ticket_items i set cancelled_qty = least(i.qty, i.cancelled_qty + new.qty) where i.id = t.item_id;
    update public.kitchen_tickets k
       set status = case when private.ticket_lines(k.id) = '[]'::jsonb then 'cancelled' else k.status end, updated_at = now()
     where k.id = t.id;
    v_line := jsonb_build_object('name', t.name, 'qty', new.qty, 'modifiers', to_jsonb(t.modifiers), 'details', t.details);
    insert into public.kitchen_prints (ticket_id, kind, lines, reason, cancel_key, created_by_name)
    values (t.id, 'cancel', jsonb_build_array(v_line), concat_ws(': ', replace(new.reason_code, '_', ' '), nullif(new.reason_text, '')),
            new.idempotency_key, new.cancelled_by_name)
    on conflict (ticket_id, cancel_key) do update set lines = public.kitchen_prints.lines || excluded.lines;
  end loop;
  -- Nothing left at one station can mean that the rest is ready.
  perform private.order_follows_tickets(new.order_id);
  return null;
end;
$$;
create trigger cancel_on_tickets after insert on public.order_cancellations
  for each row execute function private.cancel_on_tickets();

-- ── 4. Printing ────────────────────────────────────────────────────────────
-- The waiting tickets for this PC, each given to one PC only. A PC that took a
-- ticket and never answered may have printed it: after a minute it is given out
-- again and says DUPLICATE.
-- p_after: only tickets after this number (a PC that starts printing today does
-- not print the morning again). p_skip: stations this PC does not print, 0 = none.
create or replace function private.claim_kitchen_prints(p_device text, p_after bigint, p_skip bigint[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ids bigint[];
begin
  perform private.caller('owner', 'manager', 'cashier', 'kitchen');
  with waiting as (
    select p.id from public.kitchen_prints p join public.kitchen_tickets t on t.id = p.ticket_id
     where p.printed_at is null and p.id > coalesce(p_after, 0) and p.created_at > now() - interval '2 hours'
       and (p.claimed_at is null or p.claimed_at < now() - interval '1 minute')
       and coalesce(t.station_id, 0) <> all (coalesce(p_skip, '{}'))
     order by p.id limit 20 for update of p skip locked
  ), taken as (
    update public.kitchen_prints p set claimed_at = now(), attempts = p.attempts + 1, printer_device = left(coalesce(p_device, ''), 200)
      from waiting w where p.id = w.id returning p.id)
  select array_agg(x.id) into v_ids from taken x;
  return (select coalesce(jsonb_agg(to_jsonb(l) || jsonb_build_object('duplicate', l.duplicate or l.attempts > 1) order by l.id), '[]'::jsonb)
            from public.kitchen_print_list l where l.id = any (v_ids));
end;
$$;

-- The answer of the printer. A ticket that failed goes back into the queue.
create or replace function private.finish_kitchen_print(p_id bigint, p_error text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.caller('owner', 'manager', 'cashier', 'kitchen');
  update public.kitchen_prints p
     set printed_at = case when coalesce(p_error, '') = '' then now() end,
         error      = left(coalesce(p_error, ''), 300),
         attempts   = case when coalesce(p_error, '') = '' then p.attempts else greatest(p.attempts - 1, 0) end
   where p.id = p_id and p.printed_at is null and p.claimed_at is not null and p.printer_device = left(coalesce(p_device, ''), 200);
end;
$$;

-- Prints a ticket again: what is left of the order, or one CANCEL ticket. Always
-- marked DUPLICATE and always in the audit log. p_here: this device prints it
-- itself; otherwise it joins the queue of the kitchen printer.
create or replace function private.reprint_kitchen_ticket(p_ticket_id bigint, p_cancel_id bigint, p_here boolean, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier', 'kitchen');
  v_old public.kitchen_prints; v_lines jsonb; v_id bigint;
begin
  perform private.begin_billing(p_device);
  if p_cancel_id is not null then
    select * into v_old from public.kitchen_prints p where p.id = p_cancel_id and p.ticket_id = p_ticket_id and p.kind = 'cancel';
    if v_old.id is null then raise exception 'Ticket not found'; end if;
    v_lines := v_old.lines;
  else
    v_lines := private.ticket_lines(p_ticket_id);
    if v_lines = '[]'::jsonb then raise exception 'Everything on this ticket is cancelled'; end if;
  end if;
  insert into public.kitchen_prints (ticket_id, kind, duplicate, lines, reason, created_by_name, attempts, claimed_at, printer_device)
  values (p_ticket_id, coalesce(v_old.kind, 'kot'), true, v_lines, coalesce(v_old.reason, ''), private.display_name(v_me),
          case when p_here then 1 else 0 end, case when p_here then now() end, case when p_here then left(coalesce(p_device, ''), 200) else '' end)
  returning id into v_id;
  return (select to_jsonb(l) from public.kitchen_print_list l where l.id = v_id);
end;
$$;

-- ── 5. Stations ────────────────────────────────────────────────────────────
-- p_categories: the categories of this station; they leave the one they were at.
create or replace function private.save_kitchen_station(p_id bigint, p_name text, p_active boolean, p_categories bigint[], p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint := p_id; v_name text := btrim(coalesce(p_name, ''));
begin
  perform private.caller_can('settings');
  perform private.begin_billing(p_device);
  if v_name = '' then raise exception 'Enter the name of the station'; end if;
  if exists (select 1 from public.kitchen_stations s where lower(s.name) = lower(v_name) and s.id is distinct from p_id) then
    raise exception 'There is already a station "%"', v_name;
  end if;
  if v_id is null then
    insert into public.kitchen_stations (name, active) values (v_name, coalesce(p_active, true)) returning id into v_id;
  else
    update public.kitchen_stations s set name = v_name, active = coalesce(p_active, true) where s.id = v_id;
    if not found then raise exception 'Station not found'; end if;
  end if;
  delete from public.kitchen_station_categories k where k.station_id = v_id and k.category_id <> all (coalesce(p_categories, '{}'));
  insert into public.kitchen_station_categories (category_id, station_id)
  select distinct c, v_id from unnest(coalesce(p_categories, '{}')) c
  on conflict (category_id) do update set station_id = excluded.station_id;
  return v_id;
end;
$$;

-- ── 6. Customer details ────────────────────────────────────────────────────
-- create_order as it is, except: takeaway may have a phone number, delivery
-- needs the address too.
do $$
declare v_def text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname = 'create_order';
  v_new := replace(v_def, $q$case when v_type = 'Delivery' then left(btrim(coalesce(p_order ->> 'customer_phone'$q$,
                          $q$case when v_type <> 'Dine-in' then left(btrim(coalesce(p_order ->> 'customer_phone'$q$);
  if v_new = v_def then raise exception 'create_order: customer phone not found'; end if;
  v_def := v_new;
  v_new := replace(v_def, $q$raise exception 'Enter the customer phone number';$q$,
    $q$raise exception 'Enter the customer phone number';
  elsif v_type = 'Delivery' and btrim(coalesce(p_order ->> 'customer_address', '')) = '' then
    raise exception 'Enter the delivery address';$q$);
  if v_new = v_def then raise exception 'create_order: phone check not found'; end if;
  execute v_new;
end $$;

-- ── 7. What the app may call ───────────────────────────────────────────────
create or replace function public.set_ticket_status(p_ticket_id bigint, p_status text, p_device text default '')
returns void language plpgsql set search_path = '' as $$ begin perform private.move_tickets(null, p_ticket_id, p_status, p_device); end $$;
create or replace function public.claim_kitchen_prints(p_device text, p_after bigint default 0, p_skip bigint[] default '{}')
returns jsonb language sql set search_path = '' as $$ select private.claim_kitchen_prints(p_device, p_after, p_skip) $$;
create or replace function public.finish_kitchen_print(p_id bigint, p_error text default '', p_device text default '')
returns void language sql set search_path = '' as $$ select private.finish_kitchen_print(p_id, p_error, p_device) $$;
create or replace function public.reprint_kitchen_ticket(p_ticket_id bigint, p_cancel_id bigint default null, p_here boolean default false, p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.reprint_kitchen_ticket(p_ticket_id, p_cancel_id, p_here, p_device) $$;
create or replace function public.save_kitchen_station(p_id bigint, p_name text, p_active boolean default true, p_categories bigint[] default '{}', p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.save_kitchen_station(p_id, p_name, p_active, p_categories, p_device) $$;

do $$
declare
  f record;
  v_app text[] := array['set_ticket_status', 'move_tickets', 'claim_kitchen_prints', 'finish_kitchen_print', 'reprint_kitchen_ticket', 'save_kitchen_station'];
begin
  for f in select p.oid::regprocedure as sig, p.proname
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('private', 'public')
              and p.proname = any (v_app || array['station_of', 'kitchen_lines', 'orders_make_tickets', 'ticket_lines', 'orders_kitchen_guard',
                                                  'order_follows_tickets', 'cancel_on_tickets']) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname = any (v_app) then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
