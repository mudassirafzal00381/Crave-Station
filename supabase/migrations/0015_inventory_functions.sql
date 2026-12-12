-- 0015 — Recipes and inventory: automatic deduction, stock entries, recipes
-- and the CSV import (Phase 6A)
--
-- Stock moves in the same transaction as the money:
-- * bill paid (record_payments, used by create_bill and pay_bill): type sale;
-- * bill fully refunded: sale_reversal, plus wastage if the food was made.
--   A part refund gives money back only: it does not say which item came back;
-- * item or order cancelled, or bill voided, after the kitchen started: wastage.
--   (A void is only possible before payment, so nothing was deducted yet.)
-- A missing recipe never stops a sale: it is written to stock_gaps instead.
-- The functions taken over from 0011/0012 are unchanged except where noted.

-- ── 1. What was ordered: size, extras and the items inside a deal ──────────
-- The parts of one deal. p_choices: [{ "componentId": 5, "itemId": 117 }], one
-- per piece for parts like "any Large pizza"; without a choice item_id is null.
create or replace function private.deal_parts(p_deal_id bigint, p_choices jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; v_item public.menu_items; v_choice bigint; v_out jsonb := '[]'::jsonb;
begin
  for c in select x.*, m.name as item_name from public.deal_components x left join public.menu_items m on m.id = x.menu_item_id
            where x.deal_id = p_deal_id and x.active order by x.sort, x.id loop
    if c.menu_item_id is not null then
      v_out := v_out || jsonb_build_object('item_id', c.menu_item_id, 'size', coalesce(c.size_code, ''), 'qty', c.qty, 'label', c.item_name);
      continue;
    end if;
    for n in 1 .. c.qty loop
      v_choice := null;
      select (y.j ->> 'itemId')::bigint into v_choice
        from (select e.j, row_number() over (order by e.o) as rn
                from jsonb_array_elements(coalesce(p_choices, '[]'::jsonb)) with ordinality e(j, o)
               where (e.j ->> 'componentId')::bigint = c.id) y where y.rn = n;
      v_item := null;
      if v_choice is not null then
        select * into v_item from public.menu_items m
         where m.id = v_choice and m.cat = c.category and m.deleted_at is null and m.available is not false
           and (c.size_code is null
                or exists (select 1 from jsonb_array_elements(coalesce(m.variants, '[]'::jsonb)) v where v ->> 'code' = c.size_code));
        if v_item.id is null then raise exception 'That choice is not possible for "%". Remove the deal and add it again.', c.label; end if;
      end if;
      v_out := v_out || jsonb_build_object('item_id', v_item.id, 'size', coalesce(c.size_code, ''), 'qty', 1, 'label', coalesce(v_item.name, c.label));
    end loop;
  end loop;
  return v_out;
end;
$$;

-- From 0012; new: size code, id of each extra and the parts of a deal.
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
    v_line := jsonb_build_object('name', 'Deal: ' || v_deal.name, 'qty', v_qty, 'desc', left(coalesce(p ->> 'desc', ''), 500), 'dealId', v_deal.id,
                                 'parts', private.deal_parts(v_deal.id, p -> 'choices'));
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
      v_mods := v_mods || jsonb_build_object('id', v_option, 'group', m ->> 'group', 'name', m ->> 'name', 'price', v_mod_price);
    end loop;
    v_line := jsonb_build_object('name', v_name, 'qty', v_qty, 'desc', left(coalesce(p ->> 'desc', ''), 500), 'itemId', v_item.id);
    if v_variant is not null then v_line := v_line || jsonb_build_object('size', v_variant ->> 'label', 'sizeCode', v_size); end if;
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

-- From 0011; new: size_code and components.
create or replace function private.orders_expand_items()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.order_items (order_id, line_no, menu_item_id, deal_id, name, size, qty, unit_price, modifiers, description, size_code, components)
  select new.id, l.n, (l.j ->> 'itemId')::numeric::bigint, (l.j ->> 'dealId')::numeric::bigint, l.j ->> 'name',
         coalesce(l.j ->> 'size', ''), coalesce(nullif((l.j ->> 'qty')::numeric, 0), 1), coalesce((l.j ->> 'price')::numeric, 0),
         coalesce(l.j -> 'modifiers', '[]'::jsonb), coalesce(l.j ->> 'desc', ''),
         l.j ->> 'sizeCode', l.j -> 'parts'
  from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) with ordinality l(j, n)
  where coalesce(l.j ->> 'name', '') <> '';
  return null;
end;
$$;

-- ── 2. Ingredients one order line uses ─────────────────────────────────────
-- One row per recipe line; rows with gap set = sold, but no recipe to use.
create or replace function private.recipe_use(p_order_item_id bigint, p_qty numeric)
returns table (ingredient_id bigint, qty numeric, gap text, gap_name text, gap_size text, gap_qty numeric)
language sql stable security definer set search_path = '' as $$
  with line as (
    select o.*, coalesce(o.size_code,   -- orders from before 0014 only have the size label
             (select v ->> 'code' from public.menu_items m cross join lateral jsonb_array_elements(coalesce(m.variants, '[]'::jsonb)) v
               where m.id = o.menu_item_id and v ->> 'label' = o.size limit 1), '') as code
      from public.order_items o where o.id = p_order_item_id
  ), parts as (
    select l.menu_item_id as item_id, l.code as size, p_qty as n, l.name as label from line l where l.deal_id is null
    union all
    select (c ->> 'item_id')::bigint, coalesce(c ->> 'size', ''), p_qty * (c ->> 'qty')::numeric, l.name || ': ' || coalesce(c ->> 'label', '')
      from line l cross join lateral jsonb_array_elements(coalesce(l.components, private.deal_parts(l.deal_id, null))) c
     where l.deal_id is not null
  ), extras as (
    select e.option_id, e.label, e.price, l.code,
           case when exists (select 1 from public.modifier_recipes r where r.option_id = e.option_id and r.size_code = l.code)
                then l.code else '' end as size
      from line l cross join lateral (
        select coalesce((m ->> 'id')::bigint,
                        (select o.id from public.modifier_options o join public.modifier_groups g on g.id = o.group_id
                          where o.name = m ->> 'name' and g.name = m ->> 'group')) as option_id,
               m ->> 'name' as label, coalesce((m ->> 'price')::numeric, 0) as price
          from jsonb_array_elements(l.modifiers) m) e
  )
  select r.ingredient_id, r.qty * p.n, null::text, null::text, null::text, null::numeric
    from parts p join public.recipes r on r.menu_item_id = p.item_id and r.size_code = p.size
  union all
  select r.ingredient_id, r.qty * p_qty, null, null, null, null
    from extras e join public.modifier_recipes r on r.option_id = e.option_id and r.size_code = e.size
  union all
  select null, null, case when p.item_id is null then 'not_chosen' else 'no_recipe' end, p.label, p.size, p.n
    from parts p where not exists (select 1 from public.recipes r where r.menu_item_id = p.item_id and r.size_code = p.size)
  union all
  -- A free extra without a recipe (such as "Regular Crust") is normal.
  select null, null, 'no_recipe', 'Extra: ' || e.label, e.code, p_qty
    from extras e
   where e.price > 0 and not exists (select 1 from public.modifier_recipes r where r.option_id = e.option_id and r.size_code = e.size)
$$;

-- ── 3. Stock follows the bill ──────────────────────────────────────────────
-- Called when a bill gets paid, in the same transaction. A second call finds
-- the first one's rows and does nothing; the UNIQUE rule of the ledger is the
-- second lock. Lines using the same ingredient become one row (the sum).
create or replace function private.deduct_stock_for_bill(p_bill_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_bill public.bill_list; v_me public.profiles;
begin
  select * into v_bill from public.bill_list b where b.id = p_bill_id;
  if v_bill.id is null then raise exception 'Bill not found'; end if;
  if exists (select 1 from public.stock_ledger l where l.ref_type = 'bill' and l.ref_id = p_bill_id::text)
     or exists (select 1 from public.stock_gaps g where g.bill_id = p_bill_id) then return; end if;
  if v_bill.status <> 'paid' then raise exception 'Stock is deducted when the bill is paid'; end if;
  select * into v_me from public.profiles p where p.user_id = auth.uid();

  insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_id, user_name, business_date)
  select i.id, -u.qty, 'sale', 'bill', p_bill_id::text, 'Bill ' || v_bill.invoice_no, i.avg_cost,
         v_me.user_id, coalesce(private.display_name(v_me), ''), private.current_business_date()
    from (select x.ingredient_id, sum(x.qty) as qty
            from private.remaining_items(v_bill.order_ids) r cross join lateral private.recipe_use(r.order_item_id, r.qty) x
           where x.gap is null group by x.ingredient_id) u
    join public.ingredients i on i.id = u.ingredient_id
  on conflict (ref_type, ref_id, ingredient_id, type) do nothing;

  insert into public.stock_gaps (bill_id, order_item_id, item_name, size_code, qty, reason)
  select p_bill_id, r.order_item_id, x.gap_name, x.gap_size, x.gap_qty, x.gap
    from private.remaining_items(v_bill.order_ids) r cross join lateral private.recipe_use(r.order_item_id, r.qty) x
   where x.gap is not null;
end;
$$;

-- Puts back exactly what the bill took (not what the recipe says today).
create or replace function private.reverse_stock_for_bill(p_bill_id uuid, p_food_prepared boolean, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles;
begin
  select * into v_me from public.profiles p where p.user_id = auth.uid();
  insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_id, user_name, business_date)
  select l.ingredient_id, case when t.type = 'wastage' then l.qty_delta else -l.qty_delta end, t.type, 'bill', l.ref_id, left(p_reason, 400),
         l.unit_cost, v_me.user_id, coalesce(private.display_name(v_me), ''), private.current_business_date()
    from public.stock_ledger l
    cross join (values ('sale_reversal'), ('wastage')) t(type)
   where l.ref_type = 'bill' and l.ref_id = p_bill_id::text and l.type = 'sale' and (t.type = 'sale_reversal' or p_food_prepared)
  on conflict (ref_type, ref_id, ingredient_id, type) do nothing;
end;
$$;

-- Runs inside void_bill and refund_bill, for every void and refund there is.
create or replace function private.stock_on_adjustment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.type = 'void'
     or (select sum(a.amount) from public.bill_adjustments a where a.bill_id = new.bill_id and a.type = 'refund')
        >= (select b.total from public.bills b where b.id = new.bill_id) then
    perform private.reverse_stock_for_bill(new.bill_id, coalesce(new.food_prepared, false),
      case new.type when 'void' then 'Void' else 'Refund' end || ': ' || concat_ws(' ', new.reason_code, nullif(new.reason_text, '')));
  end if;
  return null;
end;
$$;
create trigger stock_reversal after insert on public.bill_adjustments
  for each row when (new.type in ('void', 'refund')) execute function private.stock_on_adjustment();

-- Cancelled after the kitchen started: made, never sold. Also covers a void
-- that cancels its orders; a void that keeps them open wastes nothing.
create or replace function private.stock_on_cancellation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_id, user_name, business_date)
  select i.id, -u.qty, 'wastage', 'order_cancellation', new.id::text,
         left(concat_ws(' ', 'Cancelled', new.item_name || ':', new.reason_code, nullif(new.reason_text, '')), 400),
         i.avg_cost, new.cancelled_by, new.cancelled_by_name, new.business_date
    from (select x.ingredient_id, sum(x.qty) as qty from private.recipe_use(new.order_item_id, new.qty) x
           where x.gap is null group by x.ingredient_id) u
    join public.ingredients i on i.id = u.ingredient_id
  on conflict (ref_type, ref_id, ingredient_id, type) do nothing;
  return null;
end;
$$;
create trigger stock_wastage after insert on public.order_cancellations
  for each row when (new.kitchen_started) execute function private.stock_on_cancellation();

-- From 0012; new: the deduction at the end.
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
  perform private.deduct_stock_for_bill(p_bill.id);
end;
$$;

-- From 0012; new: p_food_prepared, kept on the adjustment.
drop function public.refund_bill(uuid, uuid, numeric, text, text, text, uuid, text);
drop function private.refund_bill(uuid, uuid, numeric, text, text, text, uuid, text);
create or replace function private.refund_bill(
  p_key uuid, p_bill_id uuid, p_amount numeric, p_method text, p_code text, p_text text, p_approval uuid, p_device text,
  p_food_prepared boolean)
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
                                       approved_by, approved_by_name, business_date, idempotency_key, device, food_prepared)
  values (p_bill_id, 'refund', v_amount, round(v_amount * 100 / b.total, 2), p_code, left(coalesce(p_text, ''), 300),
          v_me.user_id, private.display_name(v_me), v_boss.user_id, private.display_name(v_boss),
          private.current_business_date(), p_key, left(coalesce(p_device, ''), 200),
          -- The kitchen's own record counts; whoever refunds can only add to it.
          coalesce(p_food_prepared, false)
            or exists (select 1 from public.orders o where o.id = any (b.order_ids) and o.kitchen_started_at is not null))
  returning id into v_adj;
  insert into public.payments (bill_id, adjustment_id, method, amount, received_by, received_by_name, business_date, idempotency_key, device)
  values (p_bill_id, v_adj, p_method, -v_amount, v_me.user_id, private.display_name(v_me), private.current_business_date(), p_key, left(coalesce(p_device, ''), 200));
  return private.bill_json(p_bill_id);
end;
$$;

-- ── 4. Ingredients and recipes (owner, manager) ────────────────────────────
create or replace function private.ingredient_stock(p_id bigint)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.qty_delta), 0) from public.stock_ledger l where l.ingredient_id = p_id
$$;

-- p: { id?, name, unit, category, min_level, avg_cost, active }, all in the base unit.
create or replace function private.save_ingredient(p jsonb, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_old public.ingredients; v_id bigint;
  v_name text := btrim(coalesce(p ->> 'name', ''));
begin
  perform private.caller('owner', 'manager');
  perform private.begin_billing(p_device);
  if v_name = '' then raise exception 'Enter the name'; end if;
  if not exists (select 1 from public.units u where u.code = p ->> 'unit') then raise exception 'Choose the unit'; end if;
  if exists (select 1 from public.ingredients i where lower(i.name) = lower(v_name) and i.id is distinct from (p ->> 'id')::bigint) then
    raise exception 'There is already an ingredient called %', v_name;
  end if;
  if p ->> 'id' is null then
    insert into public.ingredients (name, unit, category, min_level, avg_cost, active)
    values (v_name, p ->> 'unit', btrim(coalesce(p ->> 'category', '')), coalesce((p ->> 'min_level')::numeric, 0),
            coalesce((p ->> 'avg_cost')::numeric, 0), coalesce((p ->> 'active')::boolean, true)) returning id into v_id;
    return v_id;
  end if;
  select * into v_old from public.ingredients i where i.id = (p ->> 'id')::bigint for update;
  if v_old.id is null then raise exception 'Ingredient not found'; end if;
  if v_old.unit <> p ->> 'unit' and (exists (select 1 from public.stock_ledger l where l.ingredient_id = v_old.id)
     or exists (select 1 from public.recipes r where r.ingredient_id = v_old.id)
     or exists (select 1 from public.modifier_recipes r where r.ingredient_id = v_old.id)) then
    raise exception 'The unit of % cannot change: it already has stock or recipes', v_old.name;
  end if;
  update public.ingredients i set name = v_name, unit = p ->> 'unit', category = btrim(coalesce(p ->> 'category', i.category)),
    min_level = coalesce((p ->> 'min_level')::numeric, i.min_level), avg_cost = coalesce((p ->> 'avg_cost')::numeric, i.avg_cost),
    active = coalesce((p ->> 'active')::boolean, i.active)
  where i.id = v_old.id;
  return v_old.id;
end;
$$;

create or replace function private.recipe_json(p_kind text, p_target bigint, p_size text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(i.name, trim_scale(x.qty))
    from (select r.ingredient_id, r.qty from public.recipes r where p_kind = 'item' and r.menu_item_id = p_target and r.size_code = p_size
          union all
          select r.ingredient_id, r.qty from public.modifier_recipes r where p_kind = 'extra' and r.option_id = p_target and r.size_code = p_size) x
    join public.ingredients i on i.id = x.ingredient_id
$$;

-- Replaces one recipe. The audit log keeps the recipe before and after.
-- p_kind: item | extra. p_lines: [{ "ingredient_id": 1, "qty": 120 }]; [] = no recipe.
create or replace function private.save_recipe(p_kind text, p_target bigint, p_size text, p_lines jsonb, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager');
  v_size text := coalesce(p_size, ''); v_old jsonb; v_new jsonb; v_variants jsonb;
begin
  perform private.begin_billing(p_device);
  if p_kind = 'item' then
    select coalesce(m.variants, '[]'::jsonb) into v_variants from public.menu_items m where m.id = p_target and m.deleted_at is null;
    if v_variants is null then raise exception 'Menu item not found'; end if;
    if not (case when jsonb_array_length(v_variants) = 0 then v_size = ''
                 else exists (select 1 from jsonb_array_elements(v_variants) v where coalesce(v ->> 'code', '') = v_size) end) then
      raise exception 'This item does not have that size';
    end if;
  elsif p_kind = 'extra' then
    if not exists (select 1 from public.modifier_options o where o.id = p_target) then raise exception 'Extra not found'; end if;
    if v_size <> '' and not exists (select 1 from public.menu_sizes s where s.code = v_size) then raise exception 'Size not found'; end if;
  else
    raise exception 'Choose an item or an extra';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'The recipe is missing'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
              where not exists (select 1 from public.ingredients i where i.id = (l ->> 'ingredient_id')::bigint)) then
    raise exception 'Choose the ingredient';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where round(coalesce((l ->> 'qty')::numeric, 0), 3) <= 0) then
    raise exception 'Every ingredient needs a quantity';
  end if;
  if (select count(*) <> count(distinct l ->> 'ingredient_id') from jsonb_array_elements(p_lines) l) then
    raise exception 'An ingredient is in the recipe twice';
  end if;

  v_old := private.recipe_json(p_kind, p_target, v_size);
  if p_kind = 'item' then
    delete from public.recipes r where r.menu_item_id = p_target and r.size_code = v_size;
    insert into public.recipes (menu_item_id, size_code, ingredient_id, qty)
    select p_target, v_size, (l ->> 'ingredient_id')::bigint, (l ->> 'qty')::numeric from jsonb_array_elements(p_lines) l;
  else
    delete from public.modifier_recipes r where r.option_id = p_target and r.size_code = v_size;
    insert into public.modifier_recipes (option_id, size_code, ingredient_id, qty)
    select p_target, v_size, (l ->> 'ingredient_id')::bigint, (l ->> 'qty')::numeric from jsonb_array_elements(p_lines) l;
  end if;
  v_new := private.recipe_json(p_kind, p_target, v_size);
  if v_old is distinct from v_new then
    insert into public.audit_log (user_id, role, action, table_name, record_id, old_data, new_data, device, ip)
    values (v_me.user_id, v_me.role, 'recipe_change', case p_kind when 'item' then 'recipes' else 'modifier_recipes' end,
            p_target || case when v_size = '' then '' else '/' || v_size end, v_old, v_new, private.request_device(), private.request_ip());
  end if;
end;
$$;

-- ── 5. Stock entries (owner, manager) ──────────────────────────────────────
-- p_qty in the base unit. count_correction: what was counted. adjustment: + or −.
-- All others: how much came in (purchase) or went out.
-- p_total_cost (purchase): money paid for this quantity; moves the average cost.
-- Returns the stock afterwards.
create or replace function private.record_stock(
  p_key uuid, p_ingredient_id bigint, p_type text, p_qty numeric, p_reason text, p_total_cost numeric, p_device text)
returns numeric language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager');
  v_ing public.ingredients; v_stock numeric; v_delta numeric; v_qty numeric := round(p_qty, 3); v_cost numeric;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);   -- no sale can slip in between count and correction
  select * into v_ing from public.ingredients i where i.id = p_ingredient_id for update;
  if v_ing.id is null then raise exception 'Choose the ingredient'; end if;
  if exists (select 1 from public.stock_ledger l where l.ref_type = 'stock_entry' and l.ref_id = p_key::text) then
    return private.ingredient_stock(p_ingredient_id);
  end if;
  if p_type is null or p_type not in ('purchase', 'wastage', 'expired', 'damaged', 'staff_meal', 'complimentary', 'adjustment', 'count_correction') then
    raise exception 'Choose what happened';
  end if;
  if v_qty is null or (p_type = 'count_correction' and v_qty < 0) or (p_type = 'adjustment' and v_qty = 0)
     or (p_type not in ('count_correction', 'adjustment') and v_qty <= 0) then raise exception 'Enter the quantity'; end if;
  if p_type <> 'purchase' and btrim(coalesce(p_reason, '')) = '' then raise exception 'Write the reason'; end if;
  if p_total_cost is not null and (p_type <> 'purchase' or round(p_total_cost, 2) <= 0) then raise exception 'Check the price'; end if;

  v_stock := private.ingredient_stock(p_ingredient_id);
  v_delta := case when p_type = 'count_correction' then v_qty - v_stock when p_type in ('purchase', 'adjustment') then v_qty else -v_qty end;
  v_cost := v_ing.avg_cost;
  if p_total_cost is not null then
    v_cost := round(round(p_total_cost, 2) / v_qty, 6);
    -- Weighted average with what is left; nothing left or no cost known: the new price.
    update public.ingredients i set avg_cost = case when v_stock <= 0 or i.avg_cost = 0 then v_cost
                                                    else round((v_stock * i.avg_cost + round(p_total_cost, 2)) / (v_stock + v_qty), 6) end
     where i.id = p_ingredient_id;
  end if;
  insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_id, user_name, business_date)
  values (p_ingredient_id, v_delta, p_type, 'stock_entry', p_key::text, left(btrim(coalesce(p_reason, '')), 400), v_cost,
          v_me.user_id, private.display_name(v_me), private.current_business_date());
  return v_stock + v_delta;
end;
$$;

-- ── 6. CSV import (owner, manager) ─────────────────────────────────────────
create or replace function private.csv_number(p text)
returns numeric language sql immutable set search_path = '' as $$
  select case when replace(btrim(p), ',', '') ~ '^\d{1,7}(\.\d{1,6})?$' then replace(btrim(p), ',', '')::numeric end
$$;
-- 'kg' → g and 1000: the file may use the units people buy in.
create or replace function private.csv_unit(p text, out code text, out factor numeric)
language sql stable security definer set search_path = '' as $$
  select u.code, case when a.big then u.big_factor else 1 end
    from (values ('g','g',false), ('gm','g',false), ('gram','g',false), ('grams','g',false), ('kg','g',true), ('kgs','g',true), ('kilo','g',true),
                 ('ml','ml',false), ('l','ml',true), ('ltr','ml',true), ('litre','ml',true), ('liter','ml',true), ('litres','ml',true), ('liters','ml',true),
                 ('pcs','pcs',false), ('pc','pcs',false), ('piece','pcs',false), ('pieces','pcs',false)) a(alias, unit, big)
    join public.units u on u.code = a.unit
   where a.alias = lower(btrim(p))
$$;

-- All or nothing. p_rows: one object per file line, values as text, "row" = the
-- line number. p_apply false = only check.
-- Returns { errors: [{ row, message }], created, updated, recipes }.
-- Ingredients: name, unit, category, min_level, average_cost, opening_stock
--   (numbers in the unit of the line; an empty cell keeps what is there;
--   opening_stock only counts for an ingredient that never had stock).
-- Recipes: type (item | extra), name, size, ingredient, quantity, unit. Each
--   recipe in the file replaces the old one; recipes not in the file stay.
create or replace function private.import_stock_file(p_kind text, p_rows jsonb, p_apply boolean, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager');
  r record; u record; v_ing public.ingredients; v_err text; v_errors jsonb := '[]'::jsonb;
  v_min numeric; v_cost numeric; v_open numeric; v_qty numeric; v_id bigint; v_size text; v_n int; v_seen text[] := '{}'; v_key text;
  v_created int := 0; v_updated int := 0; v_recipes int := 0; v_parsed jsonb := '[]'::jsonb; v_variants jsonb;
begin
  perform private.begin_billing(p_device);
  if p_kind is null or p_kind not in ('ingredients', 'recipes') then raise exception 'Choose the file type'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The file has no rows'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'The file is too long (at most 5000 rows)'; end if;

  for r in select (e.j ->> 'row')::int as line_no, e.j, btrim(coalesce(e.j ->> 'name', '')) as name, btrim(coalesce(e.j ->> 'unit', '')) as unit,
                  lower(btrim(coalesce(e.j ->> 'type', ''))) as kind, btrim(coalesce(e.j ->> 'size', '')) as size,
                  btrim(coalesce(e.j ->> 'ingredient', '')) as ingredient
             from jsonb_array_elements(p_rows) with ordinality e(j, n) order by e.n loop
    v_err := null;
    select * into u from private.csv_unit(r.unit);
    if p_kind = 'ingredients' then
      select * into v_ing from public.ingredients i where lower(i.name) = lower(r.name);
      v_min := round(private.csv_number(r.j ->> 'min_level') * u.factor, 3);
      v_cost := round(private.csv_number(r.j ->> 'average_cost') / u.factor, 6);
      v_open := round(private.csv_number(r.j ->> 'opening_stock') * u.factor, 3);
      v_err := case
        when r.name = '' then 'The name is missing'
        when length(r.name) > 80 then 'The name is too long'
        when lower(r.name) = any (v_seen) then format('"%s" is in the file twice', r.name)
        when u.code is null then format('Unit "%s" is not known: use g, kg, ml, litre or pcs', r.unit)
        when v_ing.id is not null and v_ing.unit <> u.code then format('"%s" is already saved in %s', r.name, v_ing.unit)
        when length(btrim(coalesce(r.j ->> 'category', ''))) > 60 then 'The category is too long'
        when btrim(coalesce(r.j ->> 'min_level', '')) <> '' and v_min is null then 'min_level is not a number'
        when btrim(coalesce(r.j ->> 'average_cost', '')) <> '' and v_cost is null then 'average_cost is not a number'
        when btrim(coalesce(r.j ->> 'opening_stock', '')) <> '' and v_open is null then 'opening_stock is not a number' end;
      v_seen := v_seen || lower(r.name);
      if v_err is null then
        if v_ing.id is null then v_created := v_created + 1; else v_updated := v_updated + 1; end if;
        v_parsed := v_parsed || jsonb_build_object('id', v_ing.id, 'name', r.name, 'unit', u.code,
                      'category', nullif(btrim(coalesce(r.j ->> 'category', '')), ''), 'min', v_min, 'cost', v_cost, 'open', v_open);
      end if;
    else
      v_id := null; v_n := 0; v_size := upper(r.size); v_variants := null;
      if r.kind = 'item' then
        select count(*), min(m.id) into v_n, v_id from public.menu_items m where m.deleted_at is null and lower(m.name) = lower(r.name);
        select coalesce(m.variants, '[]'::jsonb) into v_variants from public.menu_items m where m.id = v_id;
        if v_n = 1 and (v_size <> '' or jsonb_array_length(v_variants) > 0) then
          select (select coalesce(v ->> 'code', '') from jsonb_array_elements(v_variants) v
                   where upper(r.size) in (upper(v ->> 'code'), upper(v ->> 'label'), upper(split_part(v ->> 'label', ' ', 1))) limit 1) into v_size;
        end if;
      elsif r.kind = 'extra' then
        select count(*), min(o.id) into v_n, v_id from public.modifier_options o join public.modifier_groups m on m.id = o.group_id
         where o.active and lower(r.name) in (lower(o.name), lower(m.name || ': ' || o.name));
        if v_size <> '' then
          select (select s.code from public.menu_sizes s
                   where upper(r.size) in (s.code, upper(s.label), upper(split_part(s.label, ' ', 1))) limit 1) into v_size;
        end if;
      end if;
      select * into v_ing from public.ingredients i where lower(i.name) = lower(r.ingredient);
      v_qty := round(private.csv_number(r.j ->> 'quantity') * u.factor, 3);
      v_key := concat_ws('|', r.kind, v_id, coalesce(v_size, '?'), v_ing.id);
      v_err := case
        when r.kind not in ('item', 'extra') then 'type must be item or extra'
        when v_n = 0 then format('"%s" is not on the menu', r.name)
        when v_n > 1 then format('There are %s called "%s"', v_n, r.name) || case when r.kind = 'extra' then ': write "Group: Name"' else ': give them different names first' end
        when v_size is null and r.size = '' then format('"%s" has sizes: fill in the size', r.name)
        when v_size is null then format('"%s" does not have the size "%s"', r.name, r.size)
        when v_ing.id is null then format('Ingredient "%s" is not saved yet: import the ingredients first', r.ingredient)
        when u.code is null then format('Unit "%s" is not known: use g, kg, ml, litre or pcs', r.unit)
        when u.code <> v_ing.unit then format('"%s" is kept in %s, not %s', v_ing.name, v_ing.unit, u.code)
        when v_qty is null or v_qty <= 0 then 'The quantity is missing or not a number'
        when v_qty > 99999999 then 'The quantity is too large'
        when v_key = any (v_seen) then format('"%s" is in this recipe twice', v_ing.name) end;
      v_seen := v_seen || v_key;
      if v_err is null then
        v_parsed := v_parsed || jsonb_build_object('kind', r.kind, 'target', v_id, 'size', v_size, 'ingredient_id', v_ing.id, 'qty', v_qty);
      end if;
    end if;
    if v_err is not null then v_errors := v_errors || jsonb_build_object('row', r.line_no, 'message', v_err); end if;
  end loop;

  if p_kind = 'recipes' then
    select count(*) into v_recipes from (select distinct x ->> 'kind', x ->> 'target', x ->> 'size' from jsonb_array_elements(v_parsed) x) y;
  end if;
  if p_apply and v_errors = '[]'::jsonb then
    if p_kind = 'ingredients' then
      for r in select x as j, (x ->> 'id')::bigint as id from jsonb_array_elements(v_parsed) x loop
        v_id := r.id;
        if v_id is null then
          insert into public.ingredients (name, unit, category, min_level, avg_cost)
          values (r.j ->> 'name', r.j ->> 'unit', coalesce(r.j ->> 'category', ''), coalesce((r.j ->> 'min')::numeric, 0), coalesce((r.j ->> 'cost')::numeric, 0))
          returning id into v_id;
        else
          update public.ingredients i set category = coalesce(r.j ->> 'category', i.category), min_level = coalesce((r.j ->> 'min')::numeric, i.min_level),
                 avg_cost = coalesce((r.j ->> 'cost')::numeric, i.avg_cost) where i.id = v_id;
        end if;
        if (r.j ->> 'open')::numeric > 0 and not exists (select 1 from public.stock_ledger l where l.ingredient_id = v_id) then
          insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_id, user_name, business_date)
          select v_id, (r.j ->> 'open')::numeric, 'adjustment', 'opening', v_id::text, 'Opening stock', i.avg_cost, v_me.user_id,
                 private.display_name(v_me), private.current_business_date() from public.ingredients i where i.id = v_id;
        end if;
      end loop;
    else
      for r in select x ->> 'kind' as kind, (x ->> 'target')::bigint as target, x ->> 'size' as size,
                      jsonb_agg(jsonb_build_object('ingredient_id', x -> 'ingredient_id', 'qty', x -> 'qty')) as lines
                 from jsonb_array_elements(v_parsed) x group by 1, 2, 3 loop
        perform private.save_recipe(r.kind, r.target, r.size, r.lines, p_device);
      end loop;
    end if;
  end if;
  return jsonb_build_object('errors', v_errors, 'created', v_created, 'updated', v_updated, 'recipes', v_recipes);
end;
$$;

-- ── 7. What the app may call ───────────────────────────────────────────────
create or replace function public.refund_bill(p_key uuid, p_bill_id uuid, p_amount numeric, p_method text, p_reason_code text, p_reason_text text,
  p_approval uuid, p_device text default '', p_food_prepared boolean default null)
returns jsonb language sql set search_path = '' as $$
  select private.refund_bill(p_key, p_bill_id, p_amount, p_method, p_reason_code, p_reason_text, p_approval, p_device, p_food_prepared) $$;
create or replace function public.save_ingredient(p_ingredient jsonb, p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.save_ingredient(p_ingredient, p_device) $$;
create or replace function public.save_recipe(p_kind text, p_target bigint, p_size text, p_lines jsonb, p_device text default '')
returns void language sql set search_path = '' as $$ select private.save_recipe(p_kind, p_target, p_size, p_lines, p_device) $$;
create or replace function public.record_stock(p_key uuid, p_ingredient_id bigint, p_type text, p_qty numeric, p_reason text default '',
  p_total_cost numeric default null, p_device text default '')
returns numeric language sql set search_path = '' as $$
  select private.record_stock(p_key, p_ingredient_id, p_type, p_qty, p_reason, p_total_cost, p_device) $$;
create or replace function public.import_stock_file(p_kind text, p_rows jsonb, p_apply boolean, p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.import_stock_file(p_kind, p_rows, p_apply, p_device) $$;

-- Nobody by default; signed-in staff get the wrappers and the checked functions
-- behind them (the role is checked inside), not the internal helpers.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'private' and p.proname in ('deal_parts','recipe_use','deduct_stock_for_bill','reverse_stock_for_bill',
                     'stock_on_adjustment','stock_on_cancellation','refund_bill','ingredient_stock','save_ingredient','recipe_json','save_recipe',
                     'record_stock','csv_number','csv_unit','import_stock_file'))
               or (n.nspname = 'public' and p.proname in ('refund_bill','save_ingredient','save_recipe','record_stock','import_stock_file')) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname in ('refund_bill','save_ingredient','save_recipe','record_stock','import_stock_file') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
