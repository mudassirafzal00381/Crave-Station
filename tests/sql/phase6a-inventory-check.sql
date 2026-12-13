-- Phase 6A done-criteria inside the real database, with nothing kept.
-- (The full rule set is tested by app/db/inventory.db.test.ts on an empty
-- Postgres; this proves the live project has the same rules.)
--
-- Needs migrations 0014 and 0015. Runs as throw-away users through the same
-- path as an API call (role "authenticated" + JWT claims), with a made-up item
-- and recipe. At the end it raises an exception carrying the results, so
-- everything is rolled back.
--
-- Run through the connector's execute_sql or the SQL editor.
-- Expected: ERROR "PHASE6A RESULT: PASS | ..." (the ERROR is how it rolls back).
do $$
declare
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_tag     text := 'p6' || substr(md5(random()::text), 1, 6);
  v_item    bigint := 990000001;
  v_group   bigint; v_option bigint; v_dough bigint; v_cheese bigint;
  v_order   jsonb; v_bill jsonb; v_ok jsonb;
  v_key     uuid := gen_random_uuid();
  v_n       int; v_stock text; t text;
  v_out     text[] := '{}';
  v_fail    text[] := '{}';
begin
  -- Since 0019 a sale needs an open shift: the check gets its own till, so a
  -- real open shift is not touched.
  if to_regprocedure('public.open_shift(uuid,numeric,text,text)') is not null then
    with t as (insert into public.tills (name) values (v_tag || ' till') returning id)
    insert into public.device_tills (device, till_id) select 'check', id from t;
  end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
                          raw_app_meta_data, raw_user_meta_data)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', v_tag || '.' || u || '@test.invalid', '', now(), now(), now(), '{}', '{}'
    from unnest(array[v_cashier, v_manager]) u;
  insert into public.profiles (user_id, username, name, role, pin_hash)
  values (v_cashier, v_tag || '-c', 'Test Cashier', 'cashier', public.hash_pin('4321')),
         (v_manager, v_tag || '-m', 'Test Manager', 'manager', public.hash_pin('8765'));
  -- Since 0027 every sign-in needs its session (here: one per test user, same id).
  insert into auth.sessions (id, user_id, created_at, updated_at, aal)
  select p.user_id, p.user_id, now(), now(), 'aal1' from public.profiles p where p.username like v_tag || '-%';
  insert into public.menu_items (id, name, cat, price, discount, available, variants, updated_at)
  values (v_item, v_tag || ' pizza', v_tag, 0, 0, true, '[{"code":"L","label":"Large","price":1000}]', null);
  insert into public.modifier_groups (name, categories) values (v_tag || ' extras', array[v_tag]) returning id into v_group;
  insert into public.modifier_options (group_id, name, price_tbd) values (v_group, v_tag || ' cheese', false) returning id into v_option;
  insert into public.modifier_option_prices (option_id, size_code, price) values (v_option, 'L', 100);

  -- Ingredients and recipes as a manager.
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_manager, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
  v_dough  := public.save_ingredient(jsonb_build_object('name', v_tag || ' dough', 'unit', 'g', 'category', '', 'min_level', 0, 'avg_cost', 0.15, 'active', true), 'check');
  v_cheese := public.save_ingredient(jsonb_build_object('name', v_tag || ' mozzarella', 'unit', 'g', 'category', '', 'min_level', 0, 'avg_cost', 2, 'active', true), 'check');
  perform public.save_recipe('item', v_item, 'L', jsonb_build_array(
    jsonb_build_object('ingredient_id', v_dough, 'qty', 350), jsonb_build_object('ingredient_id', v_cheese, 'qty', 180)), 'check');
  perform public.save_recipe('extra', v_option, 'L', jsonb_build_array(jsonb_build_object('ingredient_id', v_cheese, 'qty', 60)), 'check');
  execute 'reset role';
  insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, business_date)
  select x, 1000, 'adjustment', 'opening', x::text, current_date from unnest(array[v_dough, v_cheese]) x;
  execute 'set local role authenticated';

  -- A cashier sells one Large with extra cheese; the same request is sent twice.
  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated', 'session_id', v_cashier, 'aal', 'aal1')::text, true);
  if to_regprocedure('public.open_shift(uuid,numeric,text,text)') is not null then
    perform public.open_shift(gen_random_uuid(), 0, '', 'check');
  end if;
  v_order := public.create_order(gen_random_uuid(), jsonb_build_object('order_type', 'Takeaway', 'lines', jsonb_build_array(jsonb_build_object(
               'itemId', v_item, 'qty', 1, 'size', 'Large', 'modifiers', jsonb_build_array(jsonb_build_object('group', v_tag || ' extras', 'name', v_tag || ' cheese'))))), 'check');
  v_bill := public.create_bill(v_key, jsonb_build_object('order_ids', jsonb_build_array(v_order ->> 'id')), '[{"method":"cash","amount":1100}]', null, 'check');
  perform public.create_bill(v_key, jsonb_build_object('order_ids', jsonb_build_array(v_order ->> 'id')), '[{"method":"cash","amount":1100}]', null, 'check');

  -- The cashier reads no recipe, cost or stock and cannot change any.
  foreach t in array array['ingredients','recipes','modifier_recipes','stock_ledger','stock_gaps','stock_levels','menu_costs','stock_gap_summary'] loop
    v_n := 0;
    begin
      execute format('select count(*) from public.%I', t) into v_n;
    exception when insufficient_privilege then null;
    end;
    if v_n <> 0 then v_fail := v_fail || ('cashier can read ' || t); end if;
  end loop;
  begin
    perform public.save_ingredient(jsonb_build_object('id', v_dough, 'name', v_tag || ' dough', 'unit', 'g', 'avg_cost', 0), 'check');
    v_fail := v_fail || 'cashier could change an ingredient'::text;
  exception when insufficient_privilege then v_out := v_out || 'cashier sees and changes nothing'::text;
  end;

  v_ok := public.request_approval(v_manager, '8765', 'refund', v_bill ->> 'id', 1100);
  execute 'reset role';
  select string_agg(s::float::text, '/' order by i) into v_stock
    from (select ingredient_id i, sum(qty_delta) s from public.stock_ledger where ingredient_id in (v_dough, v_cheese) group by 1) x;
  v_out := v_out || ('after the sale, sent twice (650/760): ' || coalesce(v_stock, 'none'));
  if v_stock is distinct from '650/760' then v_fail := v_fail || 'wrong deduction'::text; end if;

  -- Full refund, nothing made: the stock is back.
  execute 'set local role authenticated';
  perform public.refund_bill(gen_random_uuid(), (v_bill ->> 'id')::uuid, 1100, 'cash', 'wrong_items', 'live check', (v_ok ->> 'approval_id')::uuid, 'check', false);
  execute 'reset role';
  select string_agg(s::float::text, '/' order by i) into v_stock
    from (select ingredient_id i, sum(qty_delta) s from public.stock_ledger where ingredient_id in (v_dough, v_cheese) group by 1) x;
  v_out := v_out || ('after the refund (1000/1000): ' || coalesce(v_stock, 'none'));
  if v_stock is distinct from '1000/1000' then v_fail := v_fail || 'refund did not restore stock'::text; end if;

  begin
    delete from public.stock_ledger where ingredient_id = v_dough;
    v_fail := v_fail || 'table owner could delete ledger rows'::text;
  exception when others then v_out := v_out || 'ledger cannot be deleted'::text;
  end;

  raise exception 'PHASE6A RESULT: % | %', case when v_fail = '{}' then 'PASS' else 'FAIL: ' || array_to_string(v_fail, '; ') end, array_to_string(v_out, ' | ');
end $$;
