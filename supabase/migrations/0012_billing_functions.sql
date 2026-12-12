-- 0012 — Tamper-proof billing core: the only way to write orders and bills (Phase 5)
--
-- The work is done by private.* functions (not reachable through the API);
-- public.* are thin wrappers the app calls. Every function checks the role of
-- the signed-in user, takes prices, names, tax and totals from the database
-- (never from the request), and is safe to repeat with the same idempotency key.

-- ── Helpers ────────────────────────────────────────────────────────────────
-- The signed-in, active user, if their role is allowed.
create or replace function private.caller(variadic p_roles text[])
returns public.profiles language plpgsql stable security definer set search_path = '' as $$
declare v public.profiles;
begin
  select * into v from public.profiles p where p.user_id = auth.uid() and p.active;
  if v.user_id is null or not (v.role = any (p_roles)) then
    raise exception 'Not allowed for your role' using errcode = '42501';
  end if;
  return v;
end;
$$;

create or replace function private.display_name(p public.profiles)
returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(p.name, ''), p.username)
$$;

-- One billing change at a time: numbers stay gapless and repeated requests wait
-- for the first one. Also remembers the device for the audit log.
create or replace function private.begin_billing(p_device text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('app.device', left(coalesce(p_device, ''), 200), true);
  perform pg_advisory_xact_lock(5005001);
end;
$$;

-- The day new money rows belong to. A closed day never gets new rows: after a
-- close the rest of the evening counts for the next day.
create or replace function private.current_business_date()
returns date language sql stable security definer set search_path = '' as $$
  select greatest(private.business_date(now()), (select max(d.business_date) + 1 from public.day_closes d))
$$;

create or replace function private.need_reason(p_code text, p_text text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if btrim(coalesce(p_code, '')) = '' then raise exception 'Choose a reason'; end if;
  if p_code = 'other' and btrim(coalesce(p_text, '')) = '' then raise exception 'Write the reason'; end if;
end;
$$;

-- What is left of an order's items after cancellations.
create or replace function private.remaining_items(p_order_ids text[])
returns table (order_item_id bigint, order_id text, line_no int, qty numeric, unit_price numeric, line jsonb)
language sql stable security definer set search_path = '' as $$
  select i.id, i.order_id, i.line_no, r.qty, i.unit_price,
         jsonb_strip_nulls(jsonb_build_object(
           'name', i.name, 'qty', trim_scale(r.qty), 'price', trim_scale(i.unit_price), 'desc', i.description,
           'itemId', i.menu_item_id, 'dealId', i.deal_id, 'size', nullif(i.size, ''),
           'modifiers', case when jsonb_array_length(i.modifiers) > 0 then i.modifiers end))
  from public.order_items i
  cross join lateral (select i.qty - coalesce(sum(c.qty), 0) as qty
                        from public.order_cancellations c where c.order_item_id = i.id) r
  where i.order_id = any (p_order_ids) and r.qty > 0
$$;

create or replace function private.free_table(p_table_id bigint)
returns void language sql security definer set search_path = '' as $$
  update public.tables t set status = 'available', persons = 0, reserved_for = '', reserved_time = ''
   where t.id = p_table_id
     and not exists (select 1 from public.orders o where o.table_id = p_table_id and o.deleted_at is null
                       and o.status not in ('completed', 'cancelled', 'rejected'))
$$;

-- ── Manager approval ───────────────────────────────────────────────────────
create or replace function private.list_approvers()
returns table (user_id uuid, name text, role text, needs_pin boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.caller('owner', 'manager', 'cashier');
  return query
    select p.user_id, coalesce(nullif(p.name, ''), p.username), p.role, p.pin_hash is not null
    from public.profiles p
    where p.active and p.role in ('owner', 'manager')
      -- An owner without an approval PIN can only approve on their own sign-in.
      and (p.pin_hash is not null or (p.role = 'owner' and p.user_id = auth.uid()))
    order by (p.user_id = auth.uid()) desc, p.role, 2;
end;
$$;

-- 'ok' | 'wrong_pin' | 'locked'. Same limits as sign-in (5 wrong → 5 minutes).
-- Never raises, so a wrong PIN stays counted.
create or replace function private.check_approval_pin(p public.profiles, p_pin text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_key text := 'approval:' || lower(p.username);
  t private.login_throttle;
  v_result text;
begin
  insert into private.login_throttle (username) values (v_key) on conflict (username) do nothing;
  select * into t from private.login_throttle x where x.username = v_key for update;
  if t.locked_until > now() then
    v_result := 'locked';
  elsif p.pin_hash is not null and extensions.crypt(coalesce(p_pin, ''), p.pin_hash) = p.pin_hash then
    v_result := 'ok';
    update private.login_throttle x set failed_count = 0, last_failed_at = null, locked_until = null where x.username = v_key;
  else
    v_result := 'wrong_pin';
    if t.last_failed_at is null or t.last_failed_at < now() - interval '5 minutes' then t.failed_count := 0; end if;
    update private.login_throttle x
       set failed_count = case when t.failed_count + 1 >= 5 then 0 else t.failed_count + 1 end,
           last_failed_at = now(),
           locked_until = case when t.failed_count + 1 >= 5 then now() + interval '5 minutes' end
     where x.username = v_key;
    if t.failed_count + 1 >= 5 then
      v_result := 'locked';
      perform public.write_audit(auth.uid(), 'approval_locked', 'profiles', p.user_id::text,
                                 jsonb_build_object('approver', p.username), private.request_ip());
    end if;
  end if;
  insert into public.login_attempts (username, user_id, success, reason, ip)
  values (p.username, p.user_id, v_result = 'ok', 'approval_' || v_result, private.request_ip());
  return v_result;
end;
$$;

create or replace function private.request_approval(
  p_approver uuid, p_pin text, p_action text, p_target text, p_max_amount numeric, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier');
  v_boss public.profiles;
  v_status text;
  v_id uuid;
begin
  perform set_config('app.device', left(coalesce(p_device, ''), 200), true);
  select * into v_boss from public.profiles p where p.user_id = p_approver and p.active and p.role in ('owner', 'manager');
  if v_boss.user_id is null then return jsonb_build_object('status', 'not_allowed'); end if;
  if v_boss.pin_hash is null then
    -- No approval PIN: only the owner, on their own password sign-in.
    v_status := case when v_boss.role = 'owner' and v_boss.user_id = v_me.user_id then 'ok' else 'not_allowed' end;
  else
    v_status := private.check_approval_pin(v_boss, p_pin);
  end if;
  if v_status <> 'ok' then return jsonb_build_object('status', v_status); end if;
  insert into private.approvals (action, target, max_amount, requested_by, approver_id)
  values (p_action, p_target, p_max_amount, v_me.user_id, v_boss.user_id) returning id into v_id;
  return jsonb_build_object('status', 'ok', 'approval_id', v_id);
end;
$$;

-- Takes an approval (once) and returns the approver; raises without a valid one.
create or replace function private.use_approval(p_id uuid, p_action text, p_target text, p_amount numeric)
returns public.profiles language plpgsql security definer set search_path = '' as $$
declare v_boss public.profiles; v_approver uuid;
begin
  update private.approvals a set consumed_at = now()
   where a.id = p_id and a.consumed_at is null and a.action = p_action and a.target = p_target
     and a.requested_by = auth.uid() and a.created_at > now() - interval '3 minutes' and p_amount <= a.max_amount
  returning a.approver_id into v_approver;
  select * into v_boss from public.profiles p where p.user_id = v_approver and p.active and p.role in ('owner', 'manager');
  if v_boss.user_id is null then
    raise exception 'Manager approval is needed' using errcode = '42501', hint = 'approval_required';
  end if;
  return v_boss;
end;
$$;

-- The owner's PIN for approvals on a cashier's screen (not for signing in).
create or replace function private.set_approval_pin(p_new text, p_current text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner'); v_status text;
begin
  if v_me.pin_hash is not null then
    v_status := private.check_approval_pin(v_me, p_current);
    if v_status <> 'ok' then return jsonb_build_object('status', v_status); end if;
  end if;
  update public.profiles p set pin_hash = public.hash_pin(p_new), updated_at = now() where p.user_id = v_me.user_id;
  perform public.write_audit(v_me.user_id, 'approval_pin_set', 'profiles', v_me.user_id::text, '{}'::jsonb, private.request_ip());
  return jsonb_build_object('status', 'ok');
end;
$$;

-- ── Orders ─────────────────────────────────────────────────────────────────
-- One requested line → stored line with the name and price of the menu.
create or replace function private.price_line(p jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_item public.menu_items; v_deal public.deals;
  v_variant jsonb; v_size text := ''; v_base numeric; v_name text;
  v_qty numeric := (p ->> 'qty')::numeric;
  v_mods jsonb := '[]'::jsonb; m jsonb; v_option bigint; v_mod_price numeric; v_line jsonb;
begin
  if v_qty is null or v_qty <= 0 or v_qty > 999 or v_qty <> trunc(v_qty) then raise exception 'Check the quantities'; end if;
  if p ->> 'dealId' is not null then
    select * into v_deal from public.deals d where d.id = (p ->> 'dealId')::bigint and d.deleted_at is null and d.available is not false;
    if v_deal.id is null then raise exception '% is not on the menu any more. Remove it and try again.', coalesce(p ->> 'name', 'A deal'); end if;
    v_base := v_deal.price;
    v_line := jsonb_build_object('name', 'Deal: ' || v_deal.name, 'qty', v_qty, 'desc', left(coalesce(p ->> 'desc', ''), 500), 'dealId', v_deal.id);
  else
    select * into v_item from public.menu_items i where i.id = (p ->> 'itemId')::bigint and i.deleted_at is null and i.available is not false;
    if v_item.id is null then raise exception '% is not on the menu any more. Remove it and try again.', coalesce(p ->> 'name', 'An item'); end if;
    v_name := v_item.name;
    v_base := case when coalesce(v_item.discount, 0) > 0 then v_item.discount else v_item.price end;
    if jsonb_array_length(coalesce(v_item.variants, '[]'::jsonb)) > 0 then
      select x into v_variant from jsonb_array_elements(v_item.variants) x where x ->> 'label' = p ->> 'size' limit 1;
      if v_variant is null then raise exception 'Choose a size for %', v_item.name; end if;
      v_size := coalesce(v_variant ->> 'code', '');
      v_base := (v_variant ->> 'price')::numeric;
      v_name := v_name || ' (' || (v_variant ->> 'label') || ')';
    end if;
    for m in select * from jsonb_array_elements(coalesce(p -> 'modifiers', '[]'::jsonb)) loop
      select o.id into v_option from public.modifier_options o join public.modifier_groups g on g.id = o.group_id
       where o.name = m ->> 'name' and g.name = m ->> 'group' and o.active and g.active limit 1;
      if v_option is null then raise exception 'Extra "%" is not available', m ->> 'name'; end if;
      select coalesce((select q.price from public.modifier_option_prices q where q.option_id = v_option and q.size_code = v_size),
                      (select q.price from public.modifier_option_prices q where q.option_id = v_option and q.size_code = ''), 0)
        into v_mod_price;
      v_base := v_base + v_mod_price;
      v_mods := v_mods || jsonb_build_object('group', m ->> 'group', 'name', m ->> 'name', 'price', v_mod_price);
    end loop;
    v_line := jsonb_build_object('name', v_name, 'qty', v_qty, 'desc', left(coalesce(p ->> 'desc', ''), 500), 'itemId', v_item.id);
    if v_variant is not null then v_line := v_line || jsonb_build_object('size', v_variant ->> 'label'); end if;
    if jsonb_array_length(v_mods) > 0 then v_line := v_line || jsonb_build_object('modifiers', v_mods); end if;
  end if;
  v_base := round(coalesce(v_base, 0), 2);
  -- The price on the screen was old: stop, so the customer is told the right one.
  if p ->> 'price' is not null and (p ->> 'price')::numeric <> v_base then
    raise exception 'The price of % changed to %. Remove it and add it again.', v_line ->> 'name', v_base;
  end if;
  return v_line || jsonb_build_object('price', v_base);
end;
$$;

create or replace function private.create_order(p_key uuid, p_order jsonb, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier');
  v_row public.orders;
  v_type text := p_order ->> 'order_type';
  v_table bigint; v_lines jsonb; v_ms bigint; v_tz text;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  select * into v_row from public.orders o where o.idempotency_key = p_key;
  if v_row.id is not null then return to_jsonb(v_row); end if;

  if v_type is null or v_type not in ('Dine-in', 'Takeaway', 'Delivery') then raise exception 'Choose the order type'; end if;
  if v_type = 'Dine-in' then
    select t.id into v_table from public.tables t where t.id = (p_order ->> 'table_id')::bigint and t.deleted_at is null;
    if v_table is null then raise exception 'Select a table first'; end if;
  elsif v_type = 'Delivery' and btrim(coalesce(p_order ->> 'customer_phone', '')) = '' then
    raise exception 'Enter the customer phone number';
  end if;
  if jsonb_typeof(p_order -> 'lines') is distinct from 'array' or jsonb_array_length(p_order -> 'lines') = 0 then
    raise exception 'Add items first';
  end if;
  select jsonb_agg(private.price_line(l.j) order by l.n) into v_lines from jsonb_array_elements(p_order -> 'lines') with ordinality l(j, n);

  v_ms := floor(extract(epoch from clock_timestamp()) * 1000);
  while exists (select 1 from public.orders o where o.id = 'ORD' || v_ms) loop v_ms := v_ms + 1; end loop;
  select b.timezone into v_tz from public.business_settings b where b.id = 1;
  insert into public.orders (id, table_id, items, status, note, time, waiter, is_add_on, total, order_type,
                             customer_phone, customer_address, created_by, idempotency_key, updated_at)
  values ('ORD' || v_ms, v_table, v_lines, 'pending', left(coalesce(p_order ->> 'note', ''), 300),
          to_char(now() at time zone v_tz, 'HH12:MI am'), private.display_name(v_me),
          v_table is not null and exists (select 1 from public.orders o where o.table_id = v_table and o.deleted_at is null
                                            and o.bill_id is null and o.status not in ('completed', 'cancelled', 'rejected')),
          (select sum(round((x ->> 'price')::numeric * (x ->> 'qty')::numeric, 2)) from jsonb_array_elements(v_lines) x),
          v_type,
          case when v_type = 'Delivery' then left(btrim(coalesce(p_order ->> 'customer_phone', '')), 40) else '' end,
          case when v_type = 'Delivery' then left(btrim(coalesce(p_order ->> 'customer_address', '')), 300) else '' end,
          v_me.user_id, p_key, null)
  returning * into v_row;
  if v_table is not null then update public.tables t set status = 'occupied' where t.id = v_table; end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function private.set_order_status(p_order_id text, p_status text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.caller('owner', 'manager', 'cashier', 'kitchen');
  perform set_config('app.device', left(coalesce(p_device, ''), 200), true);
  update public.orders o set status = p_status
   where o.id = p_order_id and o.deleted_at is null
     and ((p_status = 'preparing' and o.status in ('pending', 'confirmed')) or (p_status = 'ready' and o.status = 'preparing'));
  if not found then raise exception 'This ticket was already changed or closed'; end if;
end;
$$;

-- Cancels what is left of some lines, or of the whole order (p_items null).
-- p_items: [{ "order_item_id": 1, "qty": 2 }]
create or replace function private.record_cancellation(
  p_key uuid, p_order public.orders, p_items jsonb, p_code text, p_text text,
  p_me public.profiles, p_boss public.profiles, p_device text)
returns numeric language plpgsql security definer set search_path = '' as $$
declare r record; v_qty numeric; v_sum numeric := 0; v_left int;
begin
  for r in select x.* from private.remaining_items(array[p_order.id]) x order by x.line_no loop
    if p_items is null then v_qty := r.qty;
    else
      select sum((j ->> 'qty')::numeric) into v_qty from jsonb_array_elements(p_items) j where (j ->> 'order_item_id')::bigint = r.order_item_id;
      continue when v_qty is null;
      if v_qty <= 0 or v_qty > r.qty then raise exception 'Only % × % is left to cancel', trim_scale(r.qty), r.line ->> 'name'; end if;
    end if;
    insert into public.order_cancellations (order_id, order_item_id, item_name, qty, amount, whole_order, kitchen_started, order_status,
      bill_id, reason_code, reason_text, cancelled_by, cancelled_by_name, approved_by, approved_by_name, business_date, idempotency_key, device)
    values (p_order.id, r.order_item_id, r.line ->> 'name', v_qty, round(v_qty * r.unit_price, 2), p_items is null,
      p_order.kitchen_started_at is not null, p_order.status, p_order.bill_id, p_code, left(coalesce(p_text, ''), 300),
      p_me.user_id, private.display_name(p_me), p_boss.user_id, private.display_name(p_boss),
      private.current_business_date(), p_key, left(coalesce(p_device, ''), 200));
    v_sum := v_sum + round(v_qty * r.unit_price, 2);
  end loop;
  select count(*) into v_left from private.remaining_items(array[p_order.id]);
  if v_left = 0 then
    update public.orders o set status = 'cancelled', deleted_at = now() where o.id = p_order.id;
  else
    update public.orders o set
      items = (select jsonb_agg(x.line order by x.line_no) from private.remaining_items(array[p_order.id]) x),
      total = (select sum(round(x.qty * x.unit_price, 2)) from private.remaining_items(array[p_order.id]) x)
    where o.id = p_order.id;
  end if;
  if p_order.table_id is not null then perform private.free_table(p_order.table_id); end if;
  return v_sum;
end;
$$;

create or replace function private.cancel_order_items(
  p_key uuid, p_order_id text, p_items jsonb, p_code text, p_text text, p_approval uuid, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier');
  v_boss public.profiles; v_order public.orders; v_sum numeric;
begin
  perform private.begin_billing(p_device);
  if exists (select 1 from public.order_cancellations c where c.idempotency_key = p_key) then return; end if;
  select * into v_order from public.orders o where o.id = p_order_id for update;
  if v_order.id is null then raise exception 'Order not found'; end if;
  if v_order.bill_id is not null then raise exception 'This order is already on a bill. Void or refund the bill instead.'; end if;
  if v_order.deleted_at is not null or v_order.status in ('completed', 'cancelled', 'rejected') then raise exception 'This order is already closed'; end if;
  perform private.need_reason(p_code, p_text);
  v_boss := private.use_approval(p_approval, 'cancel', p_order_id, 0);
  v_sum := private.record_cancellation(p_key, v_order, p_items, p_code, p_text, v_me, v_boss, p_device);
  if not exists (select 1 from public.order_cancellations c where c.idempotency_key = p_key) then raise exception 'Choose what to cancel'; end if;
end;
$$;

-- ── Bills ──────────────────────────────────────────────────────────────────
create or replace function private.bill_json(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(b) from public.bill_list b where b.id = p_id
$$;

-- Records the payment parts of a bill; together they must be the exact total.
-- p_payments: [{ "method": "cash", "amount": 500, "tendered": 1000, "reference": "" }]
create or replace function private.record_payments(
  p_key uuid, p_bill public.bills, p_payments jsonb, p_me public.profiles, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_sum numeric;
begin
  select coalesce(sum((j ->> 'amount')::numeric), 0) into v_sum from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) j;
  if v_sum <> p_bill.total then raise exception 'Payments (%) do not match the bill total (%)', v_sum, p_bill.total; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) j where (j ->> 'amount')::numeric <= 0) and p_bill.total > 0 then
    raise exception 'Check the payment amounts';
  end if;
  insert into public.payments (bill_id, method, amount, tendered, reference, received_by, received_by_name, business_date, idempotency_key, line_no, device)
  select p_bill.id, l.j ->> 'method', (l.j ->> 'amount')::numeric, nullif((l.j ->> 'tendered')::numeric, 0), left(coalesce(l.j ->> 'reference', ''), 100),
         p_me.user_id, private.display_name(p_me), private.current_business_date(), p_key, l.n, left(coalesce(p_device, ''), 200)
  from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) with ordinality l(j, n)
  where (l.j ->> 'amount')::numeric > 0;
  update public.orders o set status = 'completed', deleted_at = now() where o.bill_id = p_bill.id and o.deleted_at is null;
  if p_bill.table_id is not null then perform private.free_table(p_bill.table_id); end if;
end;
$$;

-- p_bill: { order_ids, discount, discount_reason_code, discount_reason_text,
--           delivery_charge, per_head, expected_total }
-- p_payments null = print the bill now, take the money later (status open).
create or replace function private.create_bill(p_key uuid, p_bill jsonb, p_payments jsonb, p_approval uuid, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier');
  v_boss public.profiles; v_set public.business_settings; v_bill public.bills;
  v_ids text[]; v_first public.orders; v_n int; v_groups int;
  v_items jsonb; v_sub numeric; v_disc numeric; v_base numeric; v_service numeric; v_tax numeric; v_head numeric; v_del numeric;
  v_date date; v_seq int;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  -- A repeated request gets the bill that already exists.
  select * into v_bill from public.bills b where b.idempotency_key = p_key;
  if v_bill.id is not null then
    if v_bill.cashier_id <> v_me.user_id then raise exception 'Request key already used' using errcode = '42501'; end if;
    return private.bill_json(v_bill.id);
  end if;

  select array_agg(distinct x) into v_ids from jsonb_array_elements_text(coalesce(p_bill -> 'order_ids', '[]'::jsonb)) x;
  if v_ids is null then raise exception 'This bill has no items'; end if;
  perform 1 from public.orders o where o.id = any (v_ids) for update;
  select count(*), count(distinct (o.order_type, coalesce(o.table_id, 0), case when o.order_type = 'Dine-in' then '' else o.id end))
    into v_n, v_groups from public.orders o
   where o.id = any (v_ids) and o.bill_id is null and o.deleted_at is null and o.status not in ('completed', 'cancelled', 'rejected');
  if v_n <> cardinality(v_ids) then raise exception 'An order on this bill was changed or already billed. Please reload.'; end if;
  if v_groups <> 1 then raise exception 'These orders cannot be on one bill'; end if;
  select * into v_first from public.orders o where o.id = any (v_ids) order by o.created_at limit 1;

  select jsonb_agg(x.line order by o.created_at, x.line_no), sum(round(x.qty * x.unit_price, 2)) into v_items, v_sub
    from private.remaining_items(v_ids) x join public.orders o on o.id = x.order_id;
  if v_items is null then raise exception 'This bill has no items'; end if;

  select * into v_set from public.business_settings b where b.id = 1;
  v_disc := round(coalesce((p_bill ->> 'discount')::numeric, 0), 2);
  v_head := round(coalesce((p_bill ->> 'per_head')::numeric, 0), 2);
  v_del  := round(coalesce((p_bill ->> 'delivery_charge')::numeric, 0), 2);
  if v_disc < 0 or v_disc > v_sub then raise exception 'Discount is more than the subtotal'; end if;
  if v_head < 0 or v_del < 0 then raise exception 'Charges cannot be negative'; end if;
  if v_disc > 0 then
    perform private.need_reason(p_bill ->> 'discount_reason_code', p_bill ->> 'discount_reason_text');
    if v_disc * 100 > v_set.discount_approval_percent * v_sub then
      v_boss := private.use_approval(p_approval, 'discount', p_key::text, v_disc);
    end if;
  end if;
  v_base := v_sub - v_disc;
  v_service := round(v_base * v_set.service_charge_percent / 100, 2);
  v_tax := round((v_base + v_service) * v_set.tax_percent / 100, 2);
  if p_bill ->> 'expected_total' is not null
     and (p_bill ->> 'expected_total')::numeric <> v_base + v_service + v_tax + v_head + v_del then
    raise exception 'The bill changed on another device. Please check it again.';
  end if;

  v_date := private.current_business_date();
  insert into private.invoice_counters as c (business_date, last_seq) values (v_date, 1)
    on conflict (business_date) do update set last_seq = c.last_seq + 1 returning c.last_seq into v_seq;
  insert into public.bills (invoice_no, business_date, day_seq, order_type, table_id, order_ids, items, subtotal, discount,
    service_charge_percent, service_charge, tax_percent, tax, per_head, delivery_charge, total, customer_phone, customer_address,
    cashier_id, cashier_name, idempotency_key, device)
  values (to_char(v_date, 'YYYYMMDD') || '-' || lpad(v_seq::text, greatest(4, length(v_seq::text)), '0'), v_date, v_seq,
    v_first.order_type, v_first.table_id, v_ids, v_items, v_sub, v_disc,
    v_set.service_charge_percent, v_service, v_set.tax_percent, v_tax, v_head, v_del, v_base + v_service + v_tax + v_head + v_del,
    coalesce(v_first.customer_phone, ''), coalesce(v_first.customer_address, ''),
    v_me.user_id, private.display_name(v_me), p_key, left(coalesce(p_device, ''), 200))
  returning * into v_bill;
  update public.orders o set bill_id = v_bill.id where o.id = any (v_ids);
  if v_disc > 0 then
    insert into public.bill_adjustments (bill_id, type, amount, percent, reason_code, reason_text, requested_by, requested_by_name,
                                         approved_by, approved_by_name, business_date, device)
    values (v_bill.id, 'discount', v_disc, round(v_disc * 100 / v_sub, 2), p_bill ->> 'discount_reason_code',
            left(coalesce(p_bill ->> 'discount_reason_text', ''), 300), v_me.user_id, private.display_name(v_me),
            v_boss.user_id, coalesce(private.display_name(v_boss), ''), v_date, left(coalesce(p_device, ''), 200));
  end if;
  -- A zero bill has nothing to collect: it is paid at once.
  if p_payments is not null or v_bill.total = 0 then
    perform private.record_payments(p_key, v_bill, p_payments, v_me, p_device);
  end if;
  return private.bill_json(v_bill.id);
end;
$$;

create or replace function private.pay_bill(p_key uuid, p_bill_id uuid, p_payments jsonb, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager', 'cashier'); v_bill public.bills; v_status text;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  if exists (select 1 from public.payments p where p.idempotency_key = p_key and p.bill_id = p_bill_id) then return private.bill_json(p_bill_id); end if;
  select * into v_bill from public.bills b where b.id = p_bill_id;
  if v_bill.id is null then raise exception 'Bill not found'; end if;
  select b.status into v_status from public.bill_list b where b.id = p_bill_id;
  if v_status <> 'open' then raise exception 'This bill is already %', replace(v_status, '_', ' '); end if;
  perform private.record_payments(p_key, v_bill, p_payments, v_me, p_device);
  return private.bill_json(p_bill_id);
end;
$$;

-- Before payment only. p_reopen: the orders go back to "not billed" so a
-- corrected bill can be made; otherwise they are cancelled with the bill.
create or replace function private.void_bill(
  p_key uuid, p_bill_id uuid, p_reopen boolean, p_code text, p_text text, p_approval uuid, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier');
  v_boss public.profiles; v_bill public.bills; v_status text; o public.orders;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  if exists (select 1 from public.bill_adjustments a where a.idempotency_key = p_key and a.bill_id = p_bill_id) then return private.bill_json(p_bill_id); end if;
  select * into v_bill from public.bills b where b.id = p_bill_id;
  if v_bill.id is null then raise exception 'Bill not found'; end if;
  select b.status into v_status from public.bill_list b where b.id = p_bill_id;
  if v_status = 'void' then raise exception 'This bill is already void'; end if;
  if v_status <> 'open' then raise exception 'A paid bill cannot be voided. Make a refund.'; end if;
  perform private.need_reason(p_code, p_text);
  v_boss := private.use_approval(p_approval, 'void', p_bill_id::text, v_bill.total);
  insert into public.bill_adjustments (bill_id, type, amount, percent, reason_code, reason_text, requested_by, requested_by_name,
                                       approved_by, approved_by_name, business_date, idempotency_key, device)
  values (p_bill_id, 'void', v_bill.total, 100, p_code, left(coalesce(p_text, ''), 300), v_me.user_id, private.display_name(v_me),
          v_boss.user_id, private.display_name(v_boss), private.current_business_date(), p_key, left(coalesce(p_device, ''), 200));
  if p_reopen then
    update public.orders x set bill_id = null where x.bill_id = p_bill_id;
  else
    for o in select * from public.orders x where x.bill_id = p_bill_id and x.deleted_at is null loop
      perform private.record_cancellation(p_key, o, null, p_code, p_text, v_me, v_boss, p_device);
    end loop;
  end if;
  return private.bill_json(p_bill_id);
end;
$$;

create or replace function private.refund_bill(
  p_key uuid, p_bill_id uuid, p_amount numeric, p_method text, p_code text, p_text text, p_approval uuid, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier');
  v_boss public.profiles; b public.bill_list; v_adj uuid; v_amount numeric := round(p_amount, 2);
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  if exists (select 1 from public.bill_adjustments a where a.idempotency_key = p_key and a.bill_id = p_bill_id) then return private.bill_json(p_bill_id); end if;
  select * into b from public.bill_list x where x.id = p_bill_id;
  if b.id is null then raise exception 'Bill not found'; end if;
  if b.status = 'open' then raise exception 'This bill is not paid yet. Void it instead.'; end if;
  if b.status not in ('paid', 'partially_refunded') then raise exception 'This bill is already %', b.status; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Enter the refund amount'; end if;
  if v_amount > b.paid_total - b.refunded_total then raise exception 'Only % is left to refund', b.paid_total - b.refunded_total; end if;
  perform private.need_reason(p_code, p_text);
  v_boss := private.use_approval(p_approval, 'refund', p_bill_id::text, v_amount);
  insert into public.bill_adjustments (bill_id, type, amount, percent, reason_code, reason_text, requested_by, requested_by_name,
                                       approved_by, approved_by_name, business_date, idempotency_key, device)
  values (p_bill_id, 'refund', v_amount, round(v_amount * 100 / b.total, 2), p_code, left(coalesce(p_text, ''), 300),
          v_me.user_id, private.display_name(v_me), v_boss.user_id, private.display_name(v_boss),
          private.current_business_date(), p_key, left(coalesce(p_device, ''), 200))
  returning id into v_adj;
  insert into public.payments (bill_id, adjustment_id, method, amount, received_by, received_by_name, business_date, idempotency_key, device)
  values (p_bill_id, v_adj, p_method, -v_amount, v_me.user_id, private.display_name(v_me), private.current_business_date(), p_key, left(coalesce(p_device, ''), 200));
  return private.bill_json(p_bill_id);
end;
$$;

-- ── Day close ──────────────────────────────────────────────────────────────
create or replace function private.day_figures(p_date date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with b as (select * from public.bill_list x where x.business_date = p_date and x.status <> 'void'),
       a as (select * from public.bill_adjustments x where x.business_date = p_date),
       c as (select * from public.order_cancellations x where x.business_date = p_date),
       m as (select method, sum(amount) as amount from public.payments x where x.business_date = p_date group by method)
  select jsonb_build_object(
    'business_date', p_date,
    'bills_count', (select count(*) from b),
    'open_bills', (select count(*) from public.bill_list x where x.business_date <= p_date and x.status = 'open'),
    'subtotal', (select coalesce(sum(subtotal), 0) from b), 'discounts', (select coalesce(sum(discount), 0) from b),
    'service_charge', (select coalesce(sum(service_charge), 0) from b), 'tax', (select coalesce(sum(tax), 0) from b),
    'other_charges', (select coalesce(sum(per_head + delivery_charge), 0) from b), 'net_sales', (select coalesce(sum(total), 0) from b),
    'refunds_count', (select count(*) from a where type = 'refund'), 'refunds_total', (select coalesce(sum(amount), 0) from a where type = 'refund'),
    'voids_count', (select count(*) from a where type = 'void'), 'voids_total', (select coalesce(sum(amount), 0) from a where type = 'void'),
    'cancelled_count', (select count(*) from c), 'cancelled_total', (select coalesce(sum(amount), 0) from c),
    'payments', (select coalesce(jsonb_object_agg(method, amount), '{}') from m),
    'expected_cash', (select coalesce(sum(amount), 0) from m where method = 'cash'),
    'closed', exists (select 1 from public.day_closes d where d.business_date = p_date))
$$;

-- p_date null = the current business day.
create or replace function private.day_summary(p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.caller('owner', 'manager');
  return private.day_figures(coalesce(p_date, private.current_business_date()));
end;
$$;

create or replace function private.close_day(p_date date, p_note text, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager'); f jsonb; v_row public.day_closes;
begin
  perform private.begin_billing(p_device);
  if p_date is null then raise exception 'Choose the day'; end if;
  if exists (select 1 from public.day_closes d where d.business_date = p_date) then raise exception 'This day is already closed'; end if;
  if p_date > private.business_date(now()) then raise exception 'This day has not started yet'; end if;
  f := private.day_figures(p_date);
  if (f ->> 'open_bills')::int > 0 then raise exception '% unpaid bill(s): take the payment or void them first', f ->> 'open_bills'; end if;
  insert into public.day_closes (business_date, bills_count, subtotal, discounts, service_charge, tax, other_charges, net_sales,
    refunds_count, refunds_total, voids_count, voids_total, cancelled_count, cancelled_total, payments, expected_cash,
    note, closed_by, closed_by_name, device)
  select p_date, x.bills_count, x.subtotal, x.discounts, x.service_charge, x.tax, x.other_charges, x.net_sales,
    x.refunds_count, x.refunds_total, x.voids_count, x.voids_total, x.cancelled_count, x.cancelled_total, x.payments, x.expected_cash,
    left(coalesce(p_note, ''), 500), v_me.user_id, private.display_name(v_me), left(coalesce(p_device, ''), 200)
  from jsonb_populate_record(null::public.day_closes, f) x
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

-- ── What the app may call ──────────────────────────────────────────────────
create or replace function public.list_approvers()
returns table (user_id uuid, name text, role text, needs_pin boolean) language sql stable set search_path = '' as $$
  select * from private.list_approvers() $$;
create or replace function public.request_approval(p_approver uuid, p_pin text, p_action text, p_target text, p_max_amount numeric, p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.request_approval(p_approver, p_pin, p_action, p_target, p_max_amount, p_device) $$;
create or replace function public.set_approval_pin(p_new text, p_current text default '')
returns jsonb language sql set search_path = '' as $$ select private.set_approval_pin(p_new, p_current) $$;
create or replace function public.create_order(p_key uuid, p_order jsonb, p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.create_order(p_key, p_order, p_device) $$;
create or replace function public.set_order_status(p_order_id text, p_status text, p_device text default '')
returns void language sql set search_path = '' as $$ select private.set_order_status(p_order_id, p_status, p_device) $$;
create or replace function public.cancel_order_items(p_key uuid, p_order_id text, p_reason_code text, p_reason_text text, p_approval uuid, p_items jsonb default null, p_device text default '')
returns void language sql set search_path = '' as $$ select private.cancel_order_items(p_key, p_order_id, p_items, p_reason_code, p_reason_text, p_approval, p_device) $$;
create or replace function public.create_bill(p_key uuid, p_bill jsonb, p_payments jsonb default null, p_approval uuid default null, p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.create_bill(p_key, p_bill, p_payments, p_approval, p_device) $$;
create or replace function public.pay_bill(p_key uuid, p_bill_id uuid, p_payments jsonb, p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.pay_bill(p_key, p_bill_id, p_payments, p_device) $$;
create or replace function public.void_bill(p_key uuid, p_bill_id uuid, p_reopen boolean, p_reason_code text, p_reason_text text, p_approval uuid, p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.void_bill(p_key, p_bill_id, p_reopen, p_reason_code, p_reason_text, p_approval, p_device) $$;
create or replace function public.refund_bill(p_key uuid, p_bill_id uuid, p_amount numeric, p_method text, p_reason_code text, p_reason_text text, p_approval uuid, p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.refund_bill(p_key, p_bill_id, p_amount, p_method, p_reason_code, p_reason_text, p_approval, p_device) $$;
create or replace function public.day_summary(p_date date default null)
returns jsonb language sql stable set search_path = '' as $$ select private.day_summary(p_date) $$;
create or replace function public.close_day(p_date date, p_note text default '', p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.close_day(p_date, p_note, p_device) $$;

-- Nobody by default; signed-in staff get the wrappers and the checked
-- functions behind them, not the internal helpers.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname, p.proname
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'private' and p.proname in ('caller','display_name','begin_billing','current_business_date','need_reason',
                     'remaining_items','free_table','list_approvers','check_approval_pin','request_approval','use_approval','set_approval_pin',
                     'price_line','create_order','set_order_status','record_cancellation','cancel_order_items','bill_json','record_payments',
                     'create_bill','pay_bill','void_bill','refund_bill','day_figures','day_summary','close_day'))
               or (n.nspname = 'public' and p.proname in ('list_approvers','request_approval','set_approval_pin','create_order','set_order_status',
                     'cancel_order_items','create_bill','pay_bill','void_bill','refund_bill','day_summary','close_day')) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname in ('list_approvers','request_approval','set_approval_pin','create_order','set_order_status','cancel_order_items',
                     'create_bill','pay_bill','void_bill','refund_bill','day_summary','close_day') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
