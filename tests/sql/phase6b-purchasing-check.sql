-- Phase 6B done-criteria inside the real database, with nothing kept.
-- (The full rule set is tested by app/db/purchasing.db.test.ts on an empty
-- Postgres; this proves the live project has the same rules.)
--
-- Needs migrations 0014 to 0017. Runs as throw-away users through the same
-- path as an API call, with a made-up supplier and ingredient. At the end it
-- raises an exception carrying the results, so everything is rolled back.
-- It starts a stocktake of one ingredient, so it fails harmlessly while a real
-- stocktake is open.
--
-- Run through the connector's execute_sql or the SQL editor.
-- Expected: ERROR "PHASE6B RESULT: PASS | ..." (the ERROR is how it rolls back).
do $$
declare
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_tag     text := 'p6b' || substr(md5(random()::text), 1, 6);
  v_flour   bigint; v_sup bigint; v_po bigint; v_gr bigint; v_take bigint;
  v_key     uuid := gen_random_uuid();
  v_r       jsonb; v_ok jsonb;
  v_n       int; v_got text; t text;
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

  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_manager, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';

  -- 50 kg ordered, 45 kg received (entered twice with the same key).
  v_flour := public.save_ingredient(jsonb_build_object('name', v_tag || ' flour', 'unit', 'g', 'category', '', 'min_level', 0, 'avg_cost', 0, 'active', true), 'check');
  v_sup := public.save_supplier(jsonb_build_object('name', v_tag || ' supplier'), 'check');
  v_po := public.create_purchase_order(gen_random_uuid(), jsonb_build_object('supplier_id', v_sup, 'lines',
            jsonb_build_array(jsonb_build_object('ingredient_id', v_flour, 'qty', 50000, 'price', 0.1))), 'check');
  for i in 1..2 loop
    v_gr := public.receive_goods(v_key, jsonb_build_object('order_id', v_po, 'invoice_no', v_tag, 'lines',
              jsonb_build_array(jsonb_build_object('ingredient_id', v_flour, 'qty', 45000, 'price', 0.1))), 'check');
  end loop;
  select format('%s/%s/%s', ordered::float, received::float, difference::float) into v_got from public.purchase_order_lines where purchase_order_id = v_po;
  v_out := v_out || ('short delivery (50000/45000/-5000): ' || coalesce(v_got, 'none'));
  if v_got is distinct from '50000/45000/-5000' then v_fail := v_fail || 'wrong difference'::text; end if;

  -- 4,500 owed, 1,500 paid.
  perform public.pay_supplier(gen_random_uuid(), jsonb_build_object('supplier_id', v_sup, 'receipt_id', v_gr, 'amount', 1500, 'method', 'cash'), 'check');
  select balance::float::text into v_got from public.supplier_accounts where id = v_sup;
  v_out := v_out || ('balance after a payment (3000): ' || coalesce(v_got, 'none'));
  if v_got is distinct from '3000' then v_fail := v_fail || 'wrong balance'::text; end if;

  -- The cashier enters wastage and a staff meal, and reads no purchase or cost.
  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated', 'session_id', v_cashier, 'aal', 'aal1')::text, true);
  foreach t in array array['wastage', 'staff_meal'] loop
    v_r := public.record_stock_loss(gen_random_uuid(), jsonb_build_object('kind', t, 'reason_code', 'other', 'reason_text', 'live check', 'lines',
             jsonb_build_array(jsonb_build_object('ingredient_id', v_flour, 'qty', 1000))), null, 'check');
    if v_r ->> 'status' <> 'saved' then v_fail := v_fail || (t || ' not saved'); end if;
  end loop;
  v_r := public.record_stock_loss(gen_random_uuid(), jsonb_build_object('kind', 'wastage', 'reason_code', 'other', 'reason_text', 'live check', 'lines',
           jsonb_build_array(jsonb_build_object('ingredient_id', v_flour, 'qty', 20000000))), null, 'check');
  if v_r ->> 'status' is distinct from 'approval_required' then v_fail := v_fail || 'big loss saved without approval'::text;
  else v_out := v_out || 'big loss needs approval'::text; end if;
  foreach t in array array['suppliers','purchase_orders','purchase_order_items','goods_receipts','goods_receipt_items','supplier_payments','stock_losses','stock_loss_items',
                           'stocktakes','stocktake_lines','purchase_order_lines','goods_receipt_list','supplier_accounts','supplier_statement','expiring_batches','stocktake_sheet'] loop
    v_n := 0;
    begin
      execute format('select count(*) from public.%I', t) into v_n;
    exception when insufficient_privilege then null;
    end;
    if v_n <> 0 then v_fail := v_fail || ('cashier can read ' || t); end if;
  end loop;
  begin
    perform public.pay_supplier(gen_random_uuid(), jsonb_build_object('supplier_id', v_sup, 'amount', 1, 'method', 'cash'), 'check');
    v_fail := v_fail || 'cashier could pay a supplier'::text;
  exception when insufficient_privilege then v_out := v_out || 'cashier sees and pays nothing'::text;
  end;

  -- Stocktake: 43 kg in the system, 42 counted.
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_manager, 'aal', 'aal1')::text, true);
  v_take := public.start_stocktake(gen_random_uuid(), jsonb_build_array(v_flour), 'live check', 'check');
  perform public.save_stock_counts(v_take, jsonb_build_array(jsonb_build_object('ingredient_id', v_flour, 'counted', 42000)), 'check');
  v_ok := public.request_approval(v_manager, '8765', 'stocktake', v_take::text, 100);
  for i in 1..2 loop
    perform public.close_stocktake(v_take, 'other', 'live check', (v_ok ->> 'approval_id')::uuid, 'check');
  end loop;
  execute 'reset role';
  select string_agg(type || ' ' || qty_delta::float, ', ' order by id) into v_got from public.stock_ledger where ingredient_id = v_flour;
  v_out := v_out || ('ledger: ' || coalesce(v_got, 'none'));
  if v_got is distinct from 'purchase 45000, wastage -1000, staff_meal -1000, count_correction -1000' then v_fail := v_fail || 'wrong ledger'::text; end if;
  begin
    update public.stocktakes set note = 'changed' where id = v_take;
    v_fail := v_fail || 'a closed stocktake could be changed'::text;
  exception when others then v_out := v_out || 'closed stocktake is permanent'::text;
  end;

  raise exception 'PHASE6B RESULT: % | %', case when v_fail = '{}' then 'PASS' else 'FAIL: ' || array_to_string(v_fail, '; ') end, array_to_string(v_out, ' | ');
end $$;
