-- Phase 9 done-criteria inside the real database, with nothing kept.
-- (The full rule set is tested by app/db/dashboard.db.test.ts on an empty
-- Postgres; this proves the live project has the same rules.)
--
-- Needs migrations 0014 to 0023. Runs as throw-away users on a made-up till. At
-- the end it raises an exception carrying the results, so everything is rolled
-- back (and no phone gets a message).
--
-- Run through the connector's execute_sql or the SQL editor.
-- Expected: ERROR "PHASE9 RESULT: PASS | ..." (the ERROR is how it rolls back).
do $$
declare
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_tag     text := 'p9' || substr(md5(random()::text), 1, 6);
  v_item    bigint := 990000002;
  v_ing bigint; v_till bigint; v_day date;
  v_before jsonb; v_after jsonb; v_order jsonb; v_bill jsonb; v_ok jsonb; v_rep jsonb;
  v_n int; s text; v_num numeric; v_got text;
  v_out text[] := '{}'; v_fail text[] := '{}';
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
  -- For this check only: no tax, and the manager may see costs and the cash.
  update public.business_settings set tax_percent = 0, service_charge_percent = 0 where id = 1;
  update public.role_permissions set allowed = true where role = 'manager' and permission in ('reports', 'costs', 'cash_review', 'ingredients', 'recipes') and not allowed;
  insert into public.menu_items (id, name, cat, price, discount, available, variants, updated_at)
  values (v_item, 'Phase 9 check', v_tag, 500, 0, true, '[]', null);
  insert into public.tills (name) values (v_tag || ' till') returning id into v_till;
  insert into public.device_tills (device, till_id) values (v_tag, v_till);

  -- The manager looks at the dashboard: first as it is, then after one refunded and one good sale.
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_manager, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
  v_ing := public.save_ingredient(jsonb_build_object('name', v_tag || ' dough', 'unit', 'g', 'category', '', 'min_level', 0, 'avg_cost', 0.5, 'active', true), v_tag);
  perform public.save_recipe('item', v_item, '', jsonb_build_array(jsonb_build_object('ingredient_id', v_ing, 'qty', 200)), v_tag);
  v_before := public.owner_dashboard();
  v_day := (v_before ->> 'today')::date;

  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated', 'session_id', v_cashier, 'aal', 'aal1')::text, true);
  perform public.open_shift(gen_random_uuid(), 1000, '', v_tag);
  v_order := public.create_order(gen_random_uuid(), jsonb_build_object('order_type', 'Takeaway', 'lines', jsonb_build_array(jsonb_build_object('itemId', v_item, 'qty', 3))), v_tag);
  v_bill := public.create_bill(gen_random_uuid(), jsonb_build_object('order_ids', jsonb_build_array(v_order ->> 'id')), jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 1500)), null, v_tag);
  v_ok := public.request_approval(v_manager, '8765', 'refund', v_bill ->> 'id', 100);
  perform public.refund_bill(p_key => gen_random_uuid(), p_bill_id => (v_bill ->> 'id')::uuid, p_amount => 100, p_method => 'cash', p_reason_code => 'late', p_reason_text => '',
    p_approval => (v_ok ->> 'approval_id')::uuid, p_device => v_tag, p_food_prepared => true);
  perform public.add_cash_movement(gen_random_uuid(), jsonb_build_object('kind', 'expense', 'category', 'Gas', 'amount', 50, 'reason', 'live check'), null, v_tag);
  begin
    perform public.owner_dashboard();
    v_fail := v_fail || 'a cashier can see the dashboard'::text;
  exception when others then v_out := v_out || 'cashier refused'::text;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_manager, 'aal', 'aal1')::text, true);
  v_after := public.owner_dashboard();
  -- 3 x 500 sold, 100 back, 50 spent, 600 g x 0.50 used: profit 1050; drawer 1000 + 1500 - 100 - 50
  select string_agg(format('%s %s', k, (v_after ->> k)::numeric::float - (v_before ->> k)::numeric::float), ', ' order by n) into v_got
    from unnest(array['sales', 'orders', 'bills', 'refunds', 'expenses', 'food_cost', 'profit', 'drawer_cash']) with ordinality x (k, n);
  v_out := v_out || ('change: ' || v_got);
  if v_got <> 'sales 1500, orders 1, bills 1, refunds 100, expenses 50, food_cost 300, profit 1050, drawer_cash 2350' then v_fail := v_fail || 'the dashboard did not move as it should'::text; end if;
  if not exists (select 1 from jsonb_array_elements(v_after -> 'alerts') a where a ->> 'bill_id' = v_bill ->> 'id' and a ->> 'kind' = 'refund') then v_fail := v_fail || 'no alert for the refund'::text;
  else v_out := v_out || 'refund alert shown'::text; end if;
  if not exists (select 1 from jsonb_array_elements(v_after -> 'activity') a where a ->> 'who' = 'Test Cashier') then v_fail := v_fail || 'the activity list is empty'::text; end if;

  foreach s in array array['sales_daily', 'sales_weekly', 'sales_monthly', 'items', 'categories', 'profit', 'food_cost', 'stock', 'wastage', 'purchases', 'expenses', 'cash', 'staff', 'audit'] loop
    begin
      v_rep := public.owner_report(s, date_trunc('month', v_day)::date, v_day);
      if jsonb_array_length(v_rep -> 'sections') = 0 then v_fail := v_fail || ('empty report: ' || s); end if;
    exception when others then v_fail := v_fail || format('report %s: %s', s, sqlerrm);
    end;
  end loop;
  v_out := v_out || '14 reports made'::text;
  execute 'reset role';

  -- Today's sales, counted on the plain tables (real sales of today included).
  select coalesce(sum(b.total), 0) into v_num from public.bills b
   where b.business_date = v_day and not exists (select 1 from public.bill_adjustments a where a.bill_id = b.id and a.type = 'void');
  v_out := v_out || format('sales today: dashboard %s, plain table %s', v_after ->> 'sales', v_num);
  if v_num <> (v_after ->> 'sales')::numeric then v_fail := v_fail || 'sales do not match the bills'::text; end if;
  select count(*) into v_n from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public'
     and tablename in ('bills', 'payments', 'bill_adjustments', 'cash_sessions', 'cash_movements', 'expense_ledger', 'owner_alerts', 'goods_receipts', 'supplier_payments', 'stock_losses');
  if v_n <> 10 then v_fail := v_fail || format('live updates for %s of 10 tables', v_n); else v_out := v_out || 'live updates are on'::text; end if;

  raise exception 'PHASE9 RESULT: % | %', case when v_fail = '{}' then 'PASS' else 'FAIL: ' || array_to_string(v_fail, '; ') end, array_to_string(v_out, ' | ');
end $$;
