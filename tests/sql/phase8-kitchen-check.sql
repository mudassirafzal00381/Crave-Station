-- Phase 8 done-criteria inside the real database, with nothing kept.
-- (The full rule set is tested by app/db/kitchen.db.test.ts on an empty
-- Postgres; this proves the live project has the same rules.)
--
-- Needs migrations 0014 to 0021. Runs as throw-away users on a made-up till and
-- station. At the end it raises an exception carrying the results, so everything
-- is rolled back (and no screen or printer hears of it).
--
-- Run through the connector's execute_sql or the SQL editor.
-- Expected: ERROR "PHASE8 RESULT: PASS | ..." (the ERROR is how it rolls back).
do $$
declare
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_kitchen uuid := gen_random_uuid();
  v_tag     text := 'p8' || substr(md5(random()::text), 1, 6);
  v_item    bigint := 990000001;
  v_cat     bigint := 990000001;
  v_station bigint; v_till bigint; v_ticket bigint; v_from bigint;
  v_order   jsonb; v_ok jsonb; v_jobs jsonb;
  v_n       int; s text; v_got text;
  v_out     text[] := '{}';
  v_fail    text[] := '{}';
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
                          raw_app_meta_data, raw_user_meta_data)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', v_tag || '.' || u || '@test.invalid', '', now(), now(), now(), '{}', '{}'
    from unnest(array[v_cashier, v_manager, v_kitchen]) u;
  insert into public.profiles (user_id, username, name, role, pin_hash)
  values (v_cashier, v_tag || '-c', 'Test Cashier', 'cashier', public.hash_pin('4321')),
         (v_manager, v_tag || '-m', 'Test Manager', 'manager', public.hash_pin('8765')),
         (v_kitchen, v_tag || '-k', 'Test Kitchen', 'kitchen', public.hash_pin('2468'));
  -- Since 0027 every sign-in needs its session (here: one per test user, same id).
  insert into auth.sessions (id, user_id, created_at, updated_at, aal)
  select p.user_id, p.user_id, now(), now(), 'aal1' from public.profiles p where p.username like v_tag || '-%';
  insert into public.menu_categories (id, name, updated_at) values (v_cat, v_tag, null);
  insert into public.menu_items (id, name, cat, price, discount, available, variants, updated_at)
  values (v_item, 'Phase 8 check', v_tag, 500, 0, true, '[]', null);
  insert into public.kitchen_stations (name) values (v_tag) returning id into v_station;
  insert into public.kitchen_station_categories (category_id, station_id) values (v_cat, v_station);
  insert into public.tills (name) values (v_tag || ' till') returning id into v_till;
  insert into public.device_tills (device, till_id) values (v_tag, v_till);
  select coalesce(max(id), 0) into v_from from public.kitchen_prints;

  -- The cashier sends an order: one ticket at the station, one paper ticket.
  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated', 'session_id', v_cashier, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
  perform public.open_shift(gen_random_uuid(), 0, '', v_tag);
  begin
    perform public.create_order(gen_random_uuid(), jsonb_build_object('order_type', 'Delivery', 'customer_phone', '0300-0000000',
      'lines', jsonb_build_array(jsonb_build_object('itemId', v_item, 'qty', 1))), v_tag);
    v_fail := v_fail || 'delivery without an address went through'::text;
  exception when others then v_out := v_out || 'delivery without an address refused'::text;
  end;
  v_order := public.create_order(gen_random_uuid(), jsonb_build_object('order_type', 'Takeaway',
    'lines', jsonb_build_array(jsonb_build_object('itemId', v_item, 'qty', 2))), v_tag);

  perform set_config('request.jwt.claims', json_build_object('sub', v_kitchen, 'role', 'authenticated', 'session_id', v_kitchen, 'aal', 'aal1')::text, true);
  select count(*), max(id) into v_n, v_ticket from public.kitchen_board
   where order_id = v_order ->> 'id' and station_id = v_station and status = 'new';
  if v_n <> 1 then v_fail := v_fail || format('tickets on the kitchen screen: %s', v_n); else v_out := v_out || 'order is on the kitchen screen'::text; end if;
  perform public.set_ticket_status(v_ticket, 'preparing', v_tag);

  -- What the kitchen's own sign-in may not see or do, called directly.
  foreach s in array array['orders', 'order_items', 'menu_items', 'deals', 'modifier_option_prices', 'bills', 'payments', 'bill_list', 'cash_sessions', 'recipes'] loop
    v_n := 0;
    begin
      execute format('select count(*) from public.%I', s) into v_n;
    exception when insufficient_privilege then null;
    end;
    if v_n <> 0 then v_fail := v_fail || ('kitchen can read ' || s); end if;
  end loop;
  foreach s in array array['update public.kitchen_tickets set status = ''served''', 'update public.kitchen_prints set printed_at = now()',
                           'insert into public.kitchen_stations (name) values (''x'')', 'select public.save_kitchen_station(null, ''x'')'] loop
    begin
      execute s;
      get diagnostics v_n = row_count;
      if v_n <> 0 then v_fail := v_fail || ('kitchen could run: ' || s); end if;
    exception when insufficient_privilege then null;
    end;
  end loop;
  v_out := v_out || 'kitchen reads no price and no sale'::text;

  -- One item is cancelled: CANCEL ticket after the order ticket, each given out once.
  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated', 'session_id', v_cashier, 'aal', 'aal1')::text, true);
  v_ok := public.request_approval(v_manager, '8765', 'cancel', v_order ->> 'id', 0);
  perform public.cancel_order_items(gen_random_uuid(), v_order ->> 'id', 'customer_changed', 'live check', (v_ok ->> 'approval_id')::uuid,
    (select jsonb_build_array(jsonb_build_object('order_item_id', i.id, 'qty', 1)) from public.order_items i where i.order_id = v_order ->> 'id'), v_tag);
  v_jobs := public.claim_kitchen_prints(v_tag, v_from);
  select string_agg(format('%s %s', j ->> 'kind', (j #>> '{lines,0,qty}')::float), ', ' order by (j ->> 'id')::bigint) into v_got from jsonb_array_elements(v_jobs) j;
  v_out := v_out || format('paper (kot 2, cancel 1): %s', v_got);
  if v_got is distinct from 'kot 2, cancel 1' then v_fail := v_fail || 'wrong paper tickets'::text; end if;
  if public.claim_kitchen_prints(v_tag || ' other', v_from) <> '[]'::jsonb then v_fail := v_fail || 'a second PC got the same tickets'::text; end if;
  if (public.reprint_kitchen_ticket(v_ticket, null, true, v_tag) ->> 'duplicate') is distinct from 'true' then v_fail := v_fail || 'a reprint is not marked DUPLICATE'::text; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_kitchen, 'role', 'authenticated', 'session_id', v_kitchen, 'aal', 'aal1')::text, true);
  perform public.set_ticket_status(v_ticket, 'ready', v_tag);
  execute 'reset role';

  select status into v_got from public.orders where id = v_order ->> 'id';
  v_out := v_out || format('order after the kitchen: %s', v_got);
  if v_got <> 'ready' then v_fail := v_fail || 'the status did not come back'::text; end if;
  select count(distinct action) into v_n from public.audit_log where user_id in (v_cashier, v_kitchen) and action in ('item_cancelled', 'cancel_ticket', 'kitchen_reprint');
  if v_n <> 3 then v_fail := v_fail || 'audit log is incomplete'::text; else v_out := v_out || 'cancel and reprint are in the audit log'::text; end if;
  select count(*) into v_n from pg_publication_tables
   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('kitchen_tickets', 'kitchen_prints');
  if v_n <> 2 then v_fail := v_fail || 'live updates are not switched on'::text; else v_out := v_out || 'live updates are on'::text; end if;

  raise exception 'PHASE8 RESULT: % | %', case when v_fail = '{}' then 'PASS' else 'FAIL: ' || array_to_string(v_fail, '; ') end, array_to_string(v_out, ' | ');
end $$;
