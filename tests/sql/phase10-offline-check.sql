-- Phase 10 done-criteria inside the real database, with nothing kept.
-- (The full rule set is tested by app/db/offline.db.test.ts on an empty
-- Postgres; this proves the live project has the same rules.)
--
-- Needs migrations 0014 to 0025. Runs as throw-away users on a made-up device
-- and till. At the end it raises an exception carrying the results, so
-- everything is rolled back.
--
-- Run through the connector's execute_sql or the SQL editor.
-- Expected: ERROR "PHASE10 RESULT: PASS | ..." (the ERROR is how it rolls back).
do $$
declare
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_dev     uuid := gen_random_uuid();
  v_tag     text := 'p10' || substr(md5(random()::text), 1, 6);
  v_item    bigint := 990000003;
  v_ing bigint; v_till bigint; v_series text; v_reg jsonb; v_bill jsonb; v_entry jsonb;
  v_orders jsonb[] := '{}'; v_bills jsonb[] := '{}'; v_ids uuid[] := '{}';
  v_ms bigint := floor(extract(epoch from now()) * 1000);
  v_at timestamptz := date_trunc('second', now() - interval '3 minutes');
  i int; r int; v_n int; v_got text;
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
  update public.business_settings set tax_percent = 0, service_charge_percent = 0 where id = 1;
  update public.role_permissions set allowed = true where role = 'manager' and permission in ('cash_review', 'costs', 'ingredients', 'recipes') and not allowed;
  insert into public.menu_items (id, name, cat, price, discount, available, variants, updated_at)
  values (v_item, 'Phase 10 check', v_tag, 500, 0, true, '[]', null);
  insert into public.tills (name) values (v_tag || ' till') returning id into v_till;
  insert into public.device_tills (device, till_id) values (v_tag, v_till);

  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_manager, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
  v_ing := public.save_ingredient(jsonb_build_object('name', v_tag || ' bun', 'unit', 'pcs', 'category', '', 'min_level', 0, 'avg_cost', 10, 'active', true), v_tag);
  perform public.save_recipe('item', v_item, '', jsonb_build_array(jsonb_build_object('ingredient_id', v_ing, 'qty', 1)), v_tag);

  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated', 'session_id', v_cashier, 'aal', 'aal1')::text, true);
  v_reg := public.register_device(v_dev, v_tag);
  v_series := v_reg ->> 'series';
  if v_series !~ '^[A-Z]+$' or (v_reg ->> 'last_no')::int <> 0 then v_fail := v_fail || 'the device got no series'::text; end if;

  v_entry := jsonb_build_object('device_id', v_dev, 'device', v_tag, 'offline', true, 'made_at', v_at, 'made_by', v_cashier);
  perform public.sync_push(v_entry || jsonb_build_object('key', gen_random_uuid(), 'kind', 'shift', 'data', jsonb_build_object('opening', 0, 'note', '')));
  for i in 1..20 loop
    v_orders := v_orders || (v_entry || jsonb_build_object('key', gen_random_uuid(), 'kind', 'order', 'data', jsonb_build_object('id', 'ORD' || (v_ms + i) || v_series,
      'order_type', 'Takeaway', 'printed', true, 'paper_no', v_series || i, 'lines', jsonb_build_array(jsonb_build_object('itemId', v_item, 'name', 'Phase 10 check', 'qty', i, 'price', 500)))));
    v_ids := v_ids || gen_random_uuid();
    v_bills := v_bills || (v_entry || jsonb_build_object('key', v_ids[i], 'kind', 'bill', 'data', jsonb_build_object('order_ids', jsonb_build_array('ORD' || (v_ms + i) || v_series),
      'device_no', v_series || '-' || lpad(i::text, 4, '0'), 'tax_percent', 0, 'service_charge_percent', 0, 'expected_total', 500 * i,
      'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 500 * i)))));
  end loop;
  -- Everything is sent three times, as after a connection that keeps breaking.
  for r in 1..3 loop
    for i in 1..20 loop
      perform public.sync_push(v_orders[i]);
      v_bill := public.sync_push(v_bills[i]);
    end loop;
  end loop;
  if v_bill ->> 'device_no' <> v_series || '-0020' or (v_bill ->> 'created_at')::timestamptz <> v_at or v_bill ->> 'cashier_name' <> 'Test Cashier' then
    v_fail := v_fail || ('the bill is not as it was made: ' || v_bill::text);
  end if;
  begin
    perform public.remove_offline_entry(v_bills[1], 'x', 0, 'x');
    v_fail := v_fail || 'a cashier can remove an entry'::text;
  exception when others then v_out := v_out || 'removing refused'::text;
  end;
  execute 'reset role';

  select format('%s bills, %s numbers, %s payments, %s stock rows, %s pieces, %s bill_created, %s offline_entry, %s waiting papers',
      (select count(*) from public.bills b where b.id = any (v_ids)), (select count(distinct b.device_no) from public.bills b where b.id = any (v_ids)),
      (select count(*) from public.payments p where p.bill_id = any (v_ids)), (select count(*) from public.stock_ledger l where l.ingredient_id = v_ing),
      (select sum(l.qty_delta)::int from public.stock_ledger l where l.ingredient_id = v_ing),
      (select count(*) from public.audit_log a where a.action = 'bill_created' and a.record_id in (select x::text from unnest(v_ids) x)),
      (select count(*) from public.audit_log a where a.action = 'offline_entry' and a.record_id in (select x::text from unnest(v_ids) x)),
      (select count(*) from public.kitchen_prints q join public.kitchen_tickets t on t.id = q.ticket_id
        where q.printed_at is null and t.order_id in (select 'ORD' || (v_ms + g) || v_series from generate_series(1, 20) g))) into v_got;
  v_out := v_out || v_got;
  if v_got <> '20 bills, 20 numbers, 20 payments, 20 stock rows, -210 pieces, 20 bill_created, 20 offline_entry, 0 waiting papers' then v_fail := v_fail || 'the counts are wrong'::text; end if;

  select count(*) into v_n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('devices', 'device_users', 'sync_log') and c.relrowsecurity;
  if v_n <> 3 then v_fail := v_fail || 'row level security is off'::text; end if;

  raise exception 'PHASE10 RESULT: % | %', case when v_fail = '{}' then 'PASS' else 'FAIL: ' || array_to_string(v_fail, '; ') end, array_to_string(v_out, ' | ');
end $$;
