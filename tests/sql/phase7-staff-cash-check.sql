-- Phase 7 done-criteria inside the real database, with nothing kept.
-- (The full rule set is tested by app/db/staffcash.db.test.ts on an empty
-- Postgres; this proves the live project has the same rules.)
--
-- Needs migrations 0014 to 0019. Runs as throw-away users through the same
-- path as an API call, on a made-up till, so a real open shift is not touched.
-- At the end it raises an exception carrying the results, so everything is
-- rolled back.
--
-- Run through the connector's execute_sql or the SQL editor.
-- Expected: ERROR "PHASE7 RESULT: PASS | ..." (the ERROR is how it rolls back).
do $$
declare
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_tag     text := 'p7' || substr(md5(random()::text), 1, 6);
  v_item    bigint := 990000001;
  v_till    bigint; v_shift bigint;
  v_order   jsonb; v_bill jsonb; v_ok jsonb; v_r jsonb;
  v_n       int; s text; v_got text; v_limit numeric;
  v_lines   jsonb;
  v_out     text[] := '{}';
  v_fail    text[] := '{}';
begin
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
  values (v_item, 'Phase 7 check', 'Burgers', 500, 0, true, '[]', null);
  insert into public.tills (name) values (v_tag || ' till') returning id into v_till;
  insert into public.device_tills (device, till_id) values (v_tag, v_till);
  select cash_shortage_limit into v_limit from public.business_settings where id = 1;
  v_lines := jsonb_build_object('order_type', 'Takeaway', 'lines', jsonb_build_array(jsonb_build_object('itemId', v_item, 'qty', 2)));

  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated', 'session_id', v_cashier, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';

  -- No order without a shift.
  begin
    perform public.create_order(gen_random_uuid(), v_lines, v_tag);
    v_fail := v_fail || 'order without a shift went through'::text;
  exception when others then
    if sqlerrm like 'No shift is open%' then v_out := v_out || 'order without a shift refused'::text;
    else v_fail := v_fail || ('order without a shift: ' || sqlerrm); end if;
  end;

  -- Opening 2,000 + cash 1,000 - refund 200 - expense 300 - withdrawal 400 = 2,100.
  v_shift := public.open_shift(gen_random_uuid(), 2000, '', v_tag);
  v_order := public.create_order(gen_random_uuid(), v_lines, v_tag);
  v_bill  := public.create_bill(gen_random_uuid(), jsonb_build_object('order_ids', jsonb_build_array(v_order ->> 'id')), '[{"method":"cash","amount":1000}]', null, v_tag);
  v_ok    := public.request_approval(v_manager, '8765', 'refund', v_bill ->> 'id', 200);
  perform public.refund_bill(gen_random_uuid(), (v_bill ->> 'id')::uuid, 200, 'cash', 'wrong_items', 'live check', (v_ok ->> 'approval_id')::uuid, v_tag);
  perform public.add_cash_movement(gen_random_uuid(), '{"kind":"expense","amount":300,"category":"Gas","reason":"live check"}', null, v_tag);
  begin
    perform public.add_cash_movement(gen_random_uuid(), '{"kind":"withdrawal","amount":400,"category":"","reason":"live check"}', null, v_tag);
    v_fail := v_fail || 'withdrawal without approval went through'::text;
  exception when insufficient_privilege then v_out := v_out || 'withdrawal without approval refused'::text;
  end;
  v_ok := public.request_approval(v_manager, '8765', 'withdrawal', v_shift::text, 400);
  perform public.add_cash_movement(gen_random_uuid(), '{"kind":"withdrawal","amount":400,"category":"","reason":"live check"}', (v_ok ->> 'approval_id')::uuid, v_tag);

  begin
    perform public.close_shift(v_shift, null, null, '', v_tag);
    v_fail := v_fail || 'closed without a count'::text;
  exception when others then v_out := v_out || 'closing without a count refused'::text;
  end;
  -- One rupee more than the limit is missing (the limit is at most 2,099 here).
  v_limit := least(v_limit, 2099);
  v_r := public.close_shift(v_shift, 2100 - v_limit - 1, null, '', v_tag);
  v_got := format('%s/%s', (v_r ->> 'expected_cash')::float, (v_r ->> 'difference')::float);
  v_out := v_out || format('expected/difference (2100/%s): %s', (-v_limit - 1)::float, v_got);
  if v_got <> format('2100/%s', (-v_limit - 1)::float) then v_fail := v_fail || 'wrong expected cash'::text; end if;

  -- What a cashier's own sign-in may not do, called directly.
  v_n := 0;
  foreach s in array array[
    'update public.menu_items set price = 1',
    'insert into public.recipes (menu_item_id, size_code, ingredient_id, qty) values (990000001, '''', 1, 1)',
    'insert into public.cash_movements default values', 'update public.cash_sessions set counted_cash = 0', 'delete from public.cash_sessions',
    'update public.role_permissions set allowed = true', 'update public.business_settings set cash_shortage_limit = 999999',
    'select public.save_ingredient(''{"name":"x","unit":"g"}'')', 'select public.save_supplier(''{"name":"x"}'')',
    'select public.set_role_permission(''cashier'', ''menu'', true)', 'select public.save_employee(''{"name":"x"}'')', 'select public.cash_report()'] loop
    begin
      execute s;
      get diagnostics v_n = row_count;
      if v_n <> 0 then v_fail := v_fail || ('cashier could run: ' || s); end if;
    exception when insufficient_privilege then null;
    end;
  end loop;
  foreach s in array array['ingredients', 'recipes', 'suppliers', 'goods_receipts', 'menu_costs', 'employee_list', 'staff_payments', 'owner_alerts'] loop
    v_n := 0;
    begin
      execute format('select count(*) from public.%I', s) into v_n;
    exception when insufficient_privilege then null;
    end;
    if v_n <> 0 then v_fail := v_fail || ('cashier can read ' || s); end if;
  end loop;
  v_out := v_out || 'cashier calls checked'::text;

  -- The manager signs off (a note is needed) and cannot change the owner's limits.
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_manager, 'aal', 'aal1')::text, true);
  begin
    update public.business_settings set cash_shortage_limit = cash_shortage_limit + 1 where id = 1;
    v_fail := v_fail || 'manager could change the shortage limit'::text;
  exception when insufficient_privilege then v_out := v_out || 'manager cannot change the owner settings'::text;
  end;
  perform public.review_shift(v_shift, 'live check', v_tag);
  execute 'reset role';

  select count(*) into v_n from public.owner_alerts where cash_session_id = v_shift;
  v_out := v_out || format('owner alerts: %s', v_n);
  if v_n <> 1 then v_fail := v_fail || 'no owner alert'::text; end if;
  begin
    update public.cash_sessions set counted_cash = 2100 where id = v_shift;
    v_fail := v_fail || 'table owner could change a closed shift'::text;
  exception when others then v_out := v_out || 'closed shift cannot change'::text;
  end;

  raise exception 'PHASE7 RESULT: % | %', case when v_fail = '{}' then 'PASS' else 'FAIL: ' || array_to_string(v_fail, '; ') end, array_to_string(v_out, ' | ');
end $$;
