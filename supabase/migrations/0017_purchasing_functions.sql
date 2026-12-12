-- 0017 — Purchases, stock losses and stocktakes: the only way to write them (Phase 6B)
--
-- Same rules as 0012: private.* does the work and checks the role, public.* are
-- the wrappers the app calls, and a repeated request (same key) changes nothing.
-- record_stock of 0015 is removed: every movement now has its own record
-- (goods receipt, loss or stocktake), so no entry gets round the approvals.

drop function public.record_stock(uuid, bigint, text, numeric, text, numeric, text);
drop function private.record_stock(uuid, bigint, text, numeric, text, numeric, text);

-- ── 1. Helpers ─────────────────────────────────────────────────────────────
-- Weighted average with what is left. Nothing left or no cost known yet: the new
-- price, unless the goods were free. Call it before the ledger row.
create or replace function private.add_to_average(p_ingredient_id bigint, p_qty numeric, p_amount numeric)
returns void language sql security definer set search_path = '' as $$
  update public.ingredients i
     set avg_cost = case when (s.stock <= 0 or i.avg_cost = 0) then case when p_amount > 0 then round(p_amount / p_qty, 6) else i.avg_cost end
                         else round((s.stock * i.avg_cost + p_amount) / (s.stock + p_qty), 6) end
    from (select private.ingredient_stock(p_ingredient_id) as stock) s
   where i.id = p_ingredient_id
$$;

create or replace function private.need_text(p text, p_message text)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if btrim(coalesce(p, '')) = '' then raise exception '%', p_message; end if;
  return left(btrim(p), 300);
end;
$$;

-- [{ ingredient_id, qty, price, expiry_date? }] checked; price = rupees per base unit.
create or replace function private.purchase_lines(p_lines jsonb)
returns table (line_no int, ingredient_id bigint, qty numeric, unit_price numeric, amount numeric, expiry_date date)
language plpgsql stable security definer set search_path = '' as $$
begin
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one ingredient'; end if;
  if jsonb_array_length(p_lines) > 200 then raise exception 'At most 200 lines'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
              where not exists (select 1 from public.ingredients i where i.id = (l ->> 'ingredient_id')::bigint)) then
    raise exception 'Choose the ingredient in every line';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where round(coalesce((l ->> 'qty')::numeric, 0), 3) <= 0) then raise exception 'Enter every quantity'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where coalesce((l ->> 'price')::numeric, -1) < 0) then raise exception 'Enter every price'; end if;
  return query
    select n::int, (l ->> 'ingredient_id')::bigint, round((l ->> 'qty')::numeric, 3), round((l ->> 'price')::numeric, 6),
           round(round((l ->> 'qty')::numeric, 3) * round((l ->> 'price')::numeric, 6), 2), nullif(l ->> 'expiry_date', '')::date
      from jsonb_array_elements(p_lines) with ordinality x(l, n);
end;
$$;

-- ── 2. Suppliers and purchases (owner, manager) ────────────────────────────
create or replace function private.save_supplier(p jsonb, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint := (p ->> 'id')::bigint; v_name text := btrim(coalesce(p ->> 'name', ''));
begin
  perform private.caller('owner', 'manager');
  perform private.begin_billing(p_device);
  if v_name = '' then raise exception 'Enter the name'; end if;
  if exists (select 1 from public.suppliers s where lower(s.name) = lower(v_name) and s.id is distinct from v_id) then
    raise exception 'There is already a supplier called %', v_name;
  end if;
  if v_id is null then
    insert into public.suppliers (name, phone, address, note, opening_balance)
    values (v_name, btrim(coalesce(p ->> 'phone', '')), btrim(coalesce(p ->> 'address', '')), btrim(coalesce(p ->> 'note', '')),
            round(coalesce((p ->> 'opening_balance')::numeric, 0), 2)) returning id into v_id;
    return v_id;
  end if;
  -- The opening balance is not changed here: it is money, set once.
  update public.suppliers s set name = v_name, phone = btrim(coalesce(p ->> 'phone', s.phone)), address = btrim(coalesce(p ->> 'address', s.address)),
         note = btrim(coalesce(p ->> 'note', s.note)), active = coalesce((p ->> 'active')::boolean, s.active) where s.id = v_id;
  if not found then raise exception 'Supplier not found'; end if;
  return v_id;
end;
$$;

-- p: { supplier_id, expected_date, note, lines: [{ ingredient_id, qty, price }] }
create or replace function private.create_purchase_order(p_key uuid, p jsonb, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager'); v_id bigint; v_supplier bigint := (p ->> 'supplier_id')::bigint;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  select o.id into v_id from public.purchase_orders o where o.idempotency_key = p_key;
  if v_id is not null then return v_id; end if;
  if not exists (select 1 from public.suppliers s where s.id = v_supplier and s.active) then raise exception 'Choose the supplier'; end if;
  if (select count(*) <> count(distinct l.ingredient_id) from private.purchase_lines(p -> 'lines') l) then raise exception 'An ingredient is in the order twice'; end if;
  insert into public.purchase_orders (supplier_id, expected_date, note, total, created_by, created_by_name, business_date, idempotency_key, device)
  select v_supplier, nullif(p ->> 'expected_date', '')::date, left(btrim(coalesce(p ->> 'note', '')), 300), sum(l.amount),
         v_me.user_id, private.display_name(v_me), private.current_business_date(), p_key, left(coalesce(p_device, ''), 200)
    from private.purchase_lines(p -> 'lines') l returning id into v_id;
  insert into public.purchase_order_items (purchase_order_id, line_no, ingredient_id, qty, unit_price, amount)
  select v_id, l.line_no, l.ingredient_id, l.qty, l.unit_price, l.amount from private.purchase_lines(p -> 'lines') l;
  return v_id;
end;
$$;

-- closed = nothing more will come (the short delivery is accepted).
create or replace function private.finish_purchase_order(p_id bigint, p_status text, p_reason text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_status text; v_reason text;
begin
  perform private.caller('owner', 'manager');
  perform private.begin_billing(p_device);
  if p_status is null or p_status not in ('closed', 'cancelled') then raise exception 'Choose closed or cancelled'; end if;
  select o.status into v_status from public.purchase_orders o where o.id = p_id for update;
  if v_status is null then raise exception 'Order not found'; end if;
  if v_status = p_status then return; end if;
  if v_status <> 'open' then raise exception 'This order is already %', v_status; end if;
  v_reason := private.need_text(p_reason, 'Write the reason');
  if p_status = 'cancelled' and exists (select 1 from public.purchase_order_lines l where l.purchase_order_id = p_id and l.received > 0) then
    raise exception 'Goods were received on this order: close it instead';
  end if;
  update public.purchase_orders o set status = p_status, reason_text = v_reason where o.id = p_id;
end;
$$;

-- p: { supplier_id, receipt_id?, amount, method, reference, note }
create or replace function private.pay_supplier(p_key uuid, p jsonb, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager');
  v_id bigint; v_amount numeric := round((p ->> 'amount')::numeric, 2); v_supplier bigint := (p ->> 'supplier_id')::bigint;
  v_receipt bigint := (p ->> 'receipt_id')::bigint; r public.goods_receipt_list;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  select x.id into v_id from public.supplier_payments x where x.idempotency_key = p_key;
  if v_id is not null then return v_id; end if;
  if not exists (select 1 from public.suppliers s where s.id = v_supplier) then raise exception 'Choose the supplier'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Enter the amount'; end if;
  if coalesce(p ->> 'method', '') not in ('cash', 'bank', 'easypaisa', 'jazzcash', 'cheque') then raise exception 'Choose how it was paid'; end if;
  if v_receipt is not null then
    select * into r from public.goods_receipt_list x where x.id = v_receipt and x.supplier_id = v_supplier;
    if r.id is null then raise exception 'Receipt not found'; end if;
    if r.cancelled then raise exception 'This receipt is cancelled'; end if;
    if v_amount > r.due then raise exception 'Only % is due on this receipt', r.due; end if;
  end if;
  insert into public.supplier_payments (supplier_id, goods_receipt_id, amount, method, reference, reason_text, paid_by, paid_by_name, business_date, idempotency_key, device)
  values (v_supplier, v_receipt, v_amount, p ->> 'method', left(btrim(coalesce(p ->> 'reference', '')), 100), left(btrim(coalesce(p ->> 'note', '')), 300),
          v_me.user_id, private.display_name(v_me), private.current_business_date(), p_key, left(coalesce(p_device, ''), 200)) returning id into v_id;
  return v_id;
end;
$$;

-- A payment entered by mistake: the same amount comes back as a minus row.
create or replace function private.reverse_supplier_payment(p_id bigint, p_reason text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager'); x public.supplier_payments; v_reason text;
begin
  perform private.begin_billing(p_device);
  select * into x from public.supplier_payments q where q.id = p_id and q.reversal_of is null;
  if x.id is null then raise exception 'Payment not found'; end if;
  if exists (select 1 from public.supplier_payments q where q.reversal_of = p_id) then return; end if;
  v_reason := private.need_text(p_reason, 'Write the reason');
  insert into public.supplier_payments (supplier_id, goods_receipt_id, amount, method, reference, reason_text, reversal_of, paid_by, paid_by_name, business_date, idempotency_key, device)
  values (x.supplier_id, x.goods_receipt_id, -x.amount, x.method, x.reference, v_reason, x.id, v_me.user_id, private.display_name(v_me),
          private.current_business_date(), gen_random_uuid(), left(coalesce(p_device, ''), 200));
end;
$$;

-- p: { order_id? | supplier_id, invoice_no, note, lines: [{ ingredient_id, qty, price, expiry_date? }], payment?: { amount, method, reference } }
-- Stock, average cost and what we owe all move in this one transaction.
create or replace function private.receive_goods(p_key uuid, p jsonb, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager');
  o public.purchase_orders; l record; v_id bigint; v_supplier bigint := (p ->> 'supplier_id')::bigint;
  v_invoice text := btrim(coalesce(p ->> 'invoice_no', '')); v_day date;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  select r.id into v_id from public.goods_receipts r where r.idempotency_key = p_key;
  if v_id is not null then return v_id; end if;
  if p ->> 'order_id' is not null then
    select * into o from public.purchase_orders x where x.id = (p ->> 'order_id')::bigint;
    if o.id is null then raise exception 'Order not found'; end if;
    if o.status <> 'open' then raise exception 'This order is already %', o.status; end if;
    v_supplier := o.supplier_id;
  elsif not exists (select 1 from public.suppliers s where s.id = v_supplier and s.active) then
    raise exception 'Choose the supplier';
  end if;
  if v_invoice <> '' and exists (select 1 from public.goods_receipt_list r where r.supplier_id = v_supplier and not r.cancelled and lower(r.invoice_no) = lower(v_invoice)) then
    raise exception 'Invoice % of this supplier is already entered', v_invoice;
  end if;
  v_day := private.current_business_date();
  insert into public.goods_receipts (purchase_order_id, supplier_id, invoice_no, note, total, received_by, received_by_name, business_date, idempotency_key, device)
  select o.id, v_supplier, v_invoice, left(btrim(coalesce(p ->> 'note', '')), 300), sum(x.amount), v_me.user_id, private.display_name(v_me), v_day, p_key, left(coalesce(p_device, ''), 200)
    from private.purchase_lines(p -> 'lines') x returning id into v_id;
  for l in select * from private.purchase_lines(p -> 'lines') x order by x.line_no loop
    insert into public.goods_receipt_items (goods_receipt_id, line_no, ingredient_id, qty, unit_price, amount, expiry_date)
    values (v_id, l.line_no, l.ingredient_id, l.qty, l.unit_price, l.amount, l.expiry_date);
    perform private.add_to_average(l.ingredient_id, l.qty, l.amount);
    insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_id, user_name, business_date)
    values (l.ingredient_id, l.qty, 'purchase', 'goods_receipt', v_id || '/' || l.line_no,
            concat_ws(' ', 'Receipt', v_id || ':', (select s.name from public.suppliers s where s.id = v_supplier), nullif(v_invoice, '')),
            l.unit_price, v_me.user_id, private.display_name(v_me), v_day);
  end loop;
  if jsonb_typeof(p -> 'payment') = 'object' then
    perform private.pay_supplier(p_key, (p -> 'payment') || jsonb_build_object('supplier_id', v_supplier, 'receipt_id', v_id), p_device);
  end if;
  return v_id;
end;
$$;

-- A receipt entered by mistake or goods sent back: stock, cost and debt go back.
-- Money already paid for it stays with the supplier as credit.
create or replace function private.cancel_goods_receipt(p_id bigint, p_reason text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager'); l record; v_reason text; v_stock numeric; v_day date;
begin
  perform private.begin_billing(p_device);
  if not exists (select 1 from public.goods_receipts r where r.id = p_id) then raise exception 'Receipt not found'; end if;
  if exists (select 1 from public.goods_receipt_cancellations c where c.goods_receipt_id = p_id) then return; end if;
  v_reason := private.need_text(p_reason, 'Write the reason');
  v_day := private.current_business_date();
  insert into public.goods_receipt_cancellations (goods_receipt_id, reason_text, cancelled_by, cancelled_by_name, business_date, device)
  values (p_id, v_reason, v_me.user_id, private.display_name(v_me), v_day, left(coalesce(p_device, ''), 200));
  for l in select * from public.goods_receipt_items x where x.goods_receipt_id = p_id order by x.line_no loop
    v_stock := private.ingredient_stock(l.ingredient_id);
    -- Take the delivery out of the average again, as far as that still makes sense.
    update public.ingredients i set avg_cost = round((v_stock * i.avg_cost - l.amount) / (v_stock - l.qty), 6)
     where i.id = l.ingredient_id and v_stock > l.qty and v_stock * i.avg_cost > l.amount;
    insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_id, user_name, business_date)
    values (l.ingredient_id, -l.qty, 'purchase_reversal', 'goods_receipt', p_id || '/' || l.line_no, 'Receipt ' || p_id || ' cancelled: ' || v_reason,
            l.unit_price, v_me.user_id, private.display_name(v_me), v_day);
  end loop;
end;
$$;

-- ── 3. Stock losses (everybody who handles food) ───────────────────────────
-- From 0012; new: the kitchen may ask for an approval too.
create or replace function private.list_approvers()
returns table (user_id uuid, name text, role text, needs_pin boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.caller('owner', 'manager', 'cashier', 'kitchen');
  return query
    select p.user_id, coalesce(nullif(p.name, ''), p.username), p.role, p.pin_hash is not null
    from public.profiles p
    where p.active and p.role in ('owner', 'manager')
      and (p.pin_hash is not null or (p.role = 'owner' and p.user_id = auth.uid()))
    order by (p.user_id = auth.uid()) desc, p.role, 2;
end;
$$;

create or replace function private.request_approval(
  p_approver uuid, p_pin text, p_action text, p_target text, p_max_amount numeric, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier', 'kitchen');
  v_boss public.profiles;
  v_status text;
  v_id uuid;
begin
  if v_me.role = 'kitchen' and p_action is distinct from 'stock_loss' then raise exception 'Not allowed for your role' using errcode = '42501'; end if;
  perform set_config('app.device', left(coalesce(p_device, ''), 200), true);
  select * into v_boss from public.profiles p where p.user_id = p_approver and p.active and p.role in ('owner', 'manager');
  if v_boss.user_id is null then return jsonb_build_object('status', 'not_allowed'); end if;
  if v_boss.pin_hash is null then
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

-- Names and units only: a cashier or the kitchen has to pick what was thrown
-- away, but sees no stock and no cost.
create or replace function private.list_loss_items()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.caller('owner', 'manager', 'cashier', 'kitchen');
  return (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'unit', i.unit, 'category', i.category) order by i.name), '[]'::jsonb)
            from public.ingredients i where i.active);
end;
$$;

-- p: { kind, reason_code, reason_text, person, lines: [{ ingredient_id, qty } | { menu_item_id, size, qty }] }
-- Returns { status: 'saved' } or { status: 'approval_required', target }. The
-- target stands for exactly this request: an approval for it fits nothing else.
-- The value is never told (a cashier must not see costs).
create or replace function private.record_stock_loss(p_key uuid, p jsonb, p_approval uuid, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier', 'kitchen');
  v_boss public.profiles; v_id bigint; l record; v_name text; v_lines jsonb := '[]'::jsonb; v_use jsonb := '{}'::jsonb; r record;
  v_kind text := p ->> 'kind'; v_cost numeric; v_unknown boolean; v_target text := md5(p::text); v_day date;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  if exists (select 1 from public.stock_losses x where x.idempotency_key = p_key) then return jsonb_build_object('status', 'saved'); end if;
  if v_kind is null or v_kind not in ('wastage', 'expired', 'damaged', 'staff_meal', 'complimentary') then raise exception 'Choose what happened'; end if;
  perform private.need_reason(p ->> 'reason_code', p ->> 'reason_text');
  if jsonb_typeof(p -> 'lines') is distinct from 'array' or jsonb_array_length(p -> 'lines') = 0 then raise exception 'Add at least one item'; end if;
  if jsonb_array_length(p -> 'lines') > 100 then raise exception 'At most 100 lines'; end if;

  for l in select n::int as line_no, (x ->> 'ingredient_id')::bigint as ingredient_id, (x ->> 'menu_item_id')::bigint as menu_item_id,
                  coalesce(x ->> 'size', '') as size, round((x ->> 'qty')::numeric, 3) as qty
             from jsonb_array_elements(p -> 'lines') with ordinality e(x, n) order by n loop
    if l.qty is null or l.qty <= 0 then raise exception 'Enter every quantity'; end if;
    if (l.ingredient_id is null) = (l.menu_item_id is null) then raise exception 'Choose the item in every line'; end if;
    if l.ingredient_id is not null then
      select i.name, i.unit into r from public.ingredients i where i.id = l.ingredient_id;
      if r.name is null then raise exception 'Choose the item in every line'; end if;
      v_lines := v_lines || jsonb_build_object('n', l.line_no, 'ing', l.ingredient_id, 'size', '', 'name', r.name, 'unit', r.unit, 'qty', l.qty);
      v_use := v_use || jsonb_build_object(l.ingredient_id::text, coalesce((v_use ->> l.ingredient_id::text)::numeric, 0) + l.qty);
    else
      select m.name || case when l.size = '' then '' else ' (' || l.size || ')' end into v_name from public.menu_items m where m.id = l.menu_item_id and m.deleted_at is null;
      if v_name is null then raise exception 'Choose the item in every line'; end if;
      if not exists (select 1 from public.recipes q where q.menu_item_id = l.menu_item_id and q.size_code = l.size) then
        raise exception '% has no recipe yet, so its stock is not known. Enter the ingredients instead.', v_name;
      end if;
      v_lines := v_lines || jsonb_build_object('n', l.line_no, 'item', l.menu_item_id, 'size', l.size, 'name', v_name, 'unit', '', 'qty', l.qty);
      for r in select q.ingredient_id, round(q.qty * l.qty, 3) as qty from public.recipes q where q.menu_item_id = l.menu_item_id and q.size_code = l.size loop
        v_use := v_use || jsonb_build_object(r.ingredient_id::text, coalesce((v_use ->> r.ingredient_id::text)::numeric, 0) + r.qty);
      end loop;
    end if;
  end loop;

  select round(coalesce(sum(u.value::numeric * i.avg_cost), 0), 2), bool_or(i.avg_cost = 0) into v_cost, v_unknown
    from jsonb_each_text(v_use) u join public.ingredients i on i.id = u.key::bigint;
  -- A cost that is not known yet could be anything: a manager looks at it.
  if v_unknown or v_cost > (select b.loss_approval_value from public.business_settings b where b.id = 1) then
    if p_approval is null then return jsonb_build_object('status', 'approval_required', 'target', v_target); end if;
    v_boss := private.use_approval(p_approval, 'stock_loss', v_target, 0);
  end if;

  v_day := private.current_business_date();
  insert into public.stock_losses (kind, reason_code, reason_text, person, total_cost, recorded_by, recorded_by_name, approved_by, approved_by_name, business_date, idempotency_key, device)
  values (v_kind, p ->> 'reason_code', left(btrim(coalesce(p ->> 'reason_text', '')), 300), left(btrim(coalesce(p ->> 'person', '')), 80), v_cost,
          v_me.user_id, private.display_name(v_me), v_boss.user_id, coalesce(private.display_name(v_boss), ''), v_day, p_key, left(coalesce(p_device, ''), 200))
  returning id into v_id;
  insert into public.stock_loss_items (stock_loss_id, line_no, ingredient_id, menu_item_id, size_code, name, unit, qty)
  select v_id, (x ->> 'n')::int, (x ->> 'ing')::bigint, (x ->> 'item')::bigint, x ->> 'size', x ->> 'name', x ->> 'unit', (x ->> 'qty')::numeric
    from jsonb_array_elements(v_lines) x;
  insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_id, user_name, business_date)
  select i.id, -u.value::numeric, v_kind, 'stock_loss', v_id::text,
         left(concat_ws(' ', p ->> 'reason_code', nullif(btrim(coalesce(p ->> 'reason_text', '')), ''), nullif(btrim(coalesce(p ->> 'person', '')), '')), 400),
         i.avg_cost, v_me.user_id, private.display_name(v_me), v_day
    from jsonb_each_text(v_use) u join public.ingredients i on i.id = u.key::bigint;
  return jsonb_build_object('status', 'saved');
end;
$$;

-- ── 4. Stocktake (owner, manager) ──────────────────────────────────────────
-- p_ingredient_ids null = everything in use.
create or replace function private.start_stocktake(p_key uuid, p_ingredient_ids jsonb, p_note text, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager'); v_id bigint; v_n int;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  select s.id into v_id from public.stocktakes s where s.idempotency_key = p_key;
  if v_id is not null then return v_id; end if;
  if exists (select 1 from public.stocktakes s where s.status = 'open') then raise exception 'A stocktake is already open: finish that one first'; end if;
  insert into public.stocktakes (note, started_by, started_by_name, idempotency_key, device)
  values (left(btrim(coalesce(p_note, '')), 300), v_me.user_id, private.display_name(v_me), p_key, left(coalesce(p_device, ''), 200)) returning id into v_id;
  insert into public.stocktake_lines (stocktake_id, ingredient_id)
  select v_id, i.id from public.ingredients i
   where case when jsonb_typeof(p_ingredient_ids) = 'array' then i.id in (select x::bigint from jsonb_array_elements_text(p_ingredient_ids) x) else i.active end;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'There is nothing to count'; end if;
  return v_id;
end;
$$;

-- p_counts: [{ ingredient_id, counted }]; counted null = not counted after all.
create or replace function private.save_stock_counts(p_id bigint, p_counts jsonb, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager'); v_status text; c record;
begin
  perform private.begin_billing(p_device);   -- no sale can slip in between
  select s.status into v_status from public.stocktakes s where s.id = p_id;
  if v_status is null then raise exception 'Stocktake not found'; end if;
  if v_status <> 'open' then raise exception 'This stocktake is already %', v_status; end if;
  for c in select (x ->> 'ingredient_id')::bigint as ingredient_id, round((x ->> 'counted')::numeric, 3) as counted from jsonb_array_elements(p_counts) x loop
    if c.counted < 0 then raise exception 'A count cannot be below zero'; end if;
    update public.stocktake_lines l
       set counted_qty = c.counted, system_qty = case when c.counted is not null then private.ingredient_stock(c.ingredient_id) end,
           unit_cost = case when c.counted is not null then i.avg_cost end, counted_at = case when c.counted is not null then now() end,
           counted_by_name = case when c.counted is not null then private.display_name(v_me) else '' end
      from public.ingredients i
     where l.stocktake_id = p_id and l.ingredient_id = c.ingredient_id and i.id = c.ingredient_id;
    if not found then raise exception 'This ingredient is not part of the stocktake'; end if;
  end loop;
end;
$$;

-- Closing corrects the ledger: one row for each ingredient with a difference.
-- Lines that were not counted stay as they are.
create or replace function private.close_stocktake(p_id bigint, p_reason_code text, p_reason_text text, p_approval uuid, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager'); v_boss public.profiles; s public.stocktakes; t record; v_day date;
begin
  perform private.begin_billing(p_device);
  select * into s from public.stocktakes x where x.id = p_id for update;
  if s.id is null then raise exception 'Stocktake not found'; end if;
  if s.status = 'closed' then return; end if;
  if s.status <> 'open' then raise exception 'This stocktake is already %', s.status; end if;
  perform private.need_reason(p_reason_code, p_reason_text);
  select count(l.counted_qty) as counted, coalesce(-sum(l.value) filter (where l.value < 0), 0) as missing, coalesce(sum(l.value) filter (where l.value > 0), 0) as extra
    into t from public.stocktake_lines l where l.stocktake_id = p_id;
  if t.counted = 0 then raise exception 'Nothing has been counted yet'; end if;
  v_boss := private.use_approval(p_approval, 'stocktake', p_id::text, t.missing + t.extra);
  v_day := private.current_business_date();
  insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_id, user_name, business_date)
  select l.ingredient_id, l.difference, 'count_correction', 'stocktake', p_id::text,
         left('Stocktake ' || p_id || ': ' || concat_ws(' ', p_reason_code, nullif(btrim(coalesce(p_reason_text, '')), '')), 400),
         l.unit_cost, v_me.user_id, private.display_name(v_me), v_day
    from public.stocktake_lines l where l.stocktake_id = p_id and l.difference <> 0;
  update public.stocktakes x set status = 'closed', reason_code = p_reason_code, reason_text = left(btrim(coalesce(p_reason_text, '')), 300),
         missing_value = t.missing, extra_value = t.extra, closed_by = v_me.user_id, closed_by_name = private.display_name(v_me),
         approved_by = v_boss.user_id, approved_by_name = private.display_name(v_boss), business_date = v_day, closed_at = now()
   where x.id = p_id;
end;
$$;

create or replace function private.cancel_stocktake(p_id bigint, p_reason text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager'); v_reason text;
begin
  perform private.begin_billing(p_device);
  v_reason := private.need_text(p_reason, 'Write the reason');
  update public.stocktakes x set status = 'cancelled', reason_text = v_reason, closed_by = v_me.user_id, closed_by_name = private.display_name(v_me), closed_at = now()
   where x.id = p_id and x.status = 'open';
  if not found then raise exception 'This stocktake is not open'; end if;
end;
$$;

-- ── 5. Reports (owner, manager) ────────────────────────────────────────────
create or replace function private.stock_report(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.caller('owner', 'manager');
  if p_from is null or p_to is null then raise exception 'Choose the days'; end if;
  return jsonb_build_object(
    'purchases', (select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc, x.name), '[]'::jsonb) from (
        select s.name, coalesce(r.receipts, 0) as receipts, coalesce(r.total, 0) as total, coalesce(p.paid, 0) as paid
          from public.suppliers s
          left join (select g.supplier_id, count(*) as receipts, sum(g.total) as total from public.goods_receipt_list g
                      where not g.cancelled and g.business_date between p_from and p_to group by 1) r on r.supplier_id = s.id
          left join (select q.supplier_id, sum(q.amount) as paid from public.supplier_payments q
                      where q.business_date between p_from and p_to group by 1) p on p.supplier_id = s.id
         where r.supplier_id is not null or p.supplier_id is not null) x),
    -- As of now, not of the chosen days. Below zero = we paid in advance.
    'dues', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'phone', a.phone, 'balance', a.balance, 'last_paid', a.last_paid) order by a.balance desc), '[]'::jsonb)
               from public.supplier_accounts a where a.balance <> 0),
    -- Also the food wasted by cancelled orders and refunds (Phase 6A).
    'losses', (select coalesce(jsonb_agg(to_jsonb(x) order by x.kind, x.value desc), '[]'::jsonb) from (
        select l.type as kind, case l.ref_type when 'stock_loss' then s.reason_code when 'bill' then 'refunded_food' when 'order_cancellation' then 'order_cancelled' else 'other' end as reason,
               count(distinct l.ref_type || l.ref_id) as records, round(sum(-l.qty_delta * l.unit_cost), 2) as value
          from public.stock_ledger l left join public.stock_losses s on l.ref_type = 'stock_loss' and s.id::text = l.ref_id
         where l.type in ('wastage', 'expired', 'damaged', 'staff_meal', 'complimentary') and l.business_date between p_from and p_to
         group by 1, 2) x),
    'stocktakes', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]'::jsonb) from (
        select t.id, t.business_date, t.closed_by_name, t.approved_by_name, t.missing_value, t.extra_value from public.stocktakes t
         where t.status = 'closed' and t.business_date between p_from and p_to) x),
    'differences', (select coalesce(jsonb_agg(to_jsonb(x) order by x.value, x.name), '[]'::jsonb) from (
        select i.name, i.unit, sum(l.difference) as qty, sum(l.value) as value
          from public.stocktake_lines l join public.stocktakes t on t.id = l.stocktake_id join public.ingredients i on i.id = l.ingredient_id
         where t.status = 'closed' and t.business_date between p_from and p_to and l.difference <> 0 group by i.name, i.unit) x));
end;
$$;

-- ── 6. What the app may call ───────────────────────────────────────────────
create or replace function public.save_supplier(p_supplier jsonb, p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.save_supplier(p_supplier, p_device) $$;
create or replace function public.create_purchase_order(p_key uuid, p_order jsonb, p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.create_purchase_order(p_key, p_order, p_device) $$;
create or replace function public.finish_purchase_order(p_id bigint, p_status text, p_reason text, p_device text default '')
returns void language sql set search_path = '' as $$ select private.finish_purchase_order(p_id, p_status, p_reason, p_device) $$;
create or replace function public.receive_goods(p_key uuid, p_receipt jsonb, p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.receive_goods(p_key, p_receipt, p_device) $$;
create or replace function public.cancel_goods_receipt(p_id bigint, p_reason text, p_device text default '')
returns void language sql set search_path = '' as $$ select private.cancel_goods_receipt(p_id, p_reason, p_device) $$;
create or replace function public.pay_supplier(p_key uuid, p_payment jsonb, p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.pay_supplier(p_key, p_payment, p_device) $$;
create or replace function public.reverse_supplier_payment(p_id bigint, p_reason text, p_device text default '')
returns void language sql set search_path = '' as $$ select private.reverse_supplier_payment(p_id, p_reason, p_device) $$;
create or replace function public.list_loss_items()
returns jsonb language sql stable set search_path = '' as $$ select private.list_loss_items() $$;
create or replace function public.record_stock_loss(p_key uuid, p_loss jsonb, p_approval uuid default null, p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.record_stock_loss(p_key, p_loss, p_approval, p_device) $$;
create or replace function public.start_stocktake(p_key uuid, p_ingredient_ids jsonb default null, p_note text default '', p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.start_stocktake(p_key, p_ingredient_ids, p_note, p_device) $$;
create or replace function public.save_stock_counts(p_id bigint, p_counts jsonb, p_device text default '')
returns void language sql set search_path = '' as $$ select private.save_stock_counts(p_id, p_counts, p_device) $$;
create or replace function public.close_stocktake(p_id bigint, p_reason_code text, p_reason_text text, p_approval uuid, p_device text default '')
returns void language sql set search_path = '' as $$ select private.close_stocktake(p_id, p_reason_code, p_reason_text, p_approval, p_device) $$;
create or replace function public.cancel_stocktake(p_id bigint, p_reason text, p_device text default '')
returns void language sql set search_path = '' as $$ select private.cancel_stocktake(p_id, p_reason, p_device) $$;
create or replace function public.stock_report(p_from date, p_to date)
returns jsonb language sql stable set search_path = '' as $$ select private.stock_report(p_from, p_to) $$;

do $$
declare
  f record;
  v_app text[] := array['save_supplier','create_purchase_order','finish_purchase_order','receive_goods','cancel_goods_receipt','pay_supplier',
    'reverse_supplier_payment','list_loss_items','record_stock_loss','start_stocktake','save_stock_counts','close_stocktake','cancel_stocktake','stock_report'];
begin
  for f in select p.oid::regprocedure as sig, p.proname
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('private', 'public') and p.proname = any (v_app || array['add_to_average','need_text','purchase_lines']) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname = any (v_app) then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
