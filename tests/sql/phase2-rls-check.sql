-- Phase 2 done-criteria (a) and (c) inside the real database, with nothing kept.
--
-- Creates a throw-away cashier and manager (auth.users + profiles), then runs
-- as each of them exactly like a PostgREST API call with their access token
-- (role "authenticated" + JWT claims). At the end it raises an exception
-- carrying the results, so the whole transaction - the test users, any change
-- and any audit row - is rolled back.
--
-- Run it in the Supabase SQL editor or through the connector's execute_sql.
-- Expected: ERROR "PHASE2 RESULT: PASS | ..." (the ERROR is how it rolls back).
do $$
declare
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_tag     text := 'p2rls' || substr(md5(random()::text), 1, 6);
  v_item    bigint;
  v_price   numeric;
  v_n       int;
  v_err     text;
  v_status  text;
  v_out     text[] := '{}';
  v_fail    text[] := '{}';
  v_opt     bigint;
begin
  -- Pick a real menu item.
  select id, price into v_item, v_price from public.menu_items where deleted_at is null order by id limit 1;
  if v_item is null then raise exception 'PHASE2 RESULT: no menu item to test with'; end if;
  select id into v_opt from public.modifier_options order by id limit 1;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
                          raw_app_meta_data, raw_user_meta_data)
  values ('00000000-0000-0000-0000-000000000000', v_cashier, 'authenticated', 'authenticated', v_tag || '.c@test.invalid', '', now(), now(), now(), '{}', '{}'),
         ('00000000-0000-0000-0000-000000000000', v_manager, 'authenticated', 'authenticated', v_tag || '.m@test.invalid', '', now(), now(), now(), '{}', '{}');
  insert into public.profiles (user_id, username, name, role, pin_hash)
  values (v_cashier, v_tag || '-c', 'Test Cashier', 'cashier', public.hash_pin('4321')),
         (v_manager, v_tag || '-m', 'Test Manager', 'manager', public.hash_pin('8765'));
  -- Since 0027 every sign-in needs its session (here: one per test user, same id).
  insert into auth.sessions (id, user_id, created_at, updated_at, aal)
  select p.user_id, p.user_id, now(), now(), 'aal1' from public.profiles p where p.username like v_tag || '-%';

  ---------------------------------------------------------------------------
  -- (a) As the cashier, through the same path as a direct API call.
  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated', 'session_id', v_cashier, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';

  select count(*) into v_n from public.menu_items;
  v_out := v_out || ('cashier reads menu: ' || v_n || ' items');
  if v_n = 0 then v_fail := v_fail || 'cashier cannot read the menu'::text; end if;

  update public.menu_items set price = 99999 where id = v_item;
  get diagnostics v_n = row_count;
  v_out := v_out || ('cashier price update rows: ' || v_n);
  if v_n <> 0 then v_fail := v_fail || 'cashier changed a menu price'::text; end if;

  update public.menu_items set variants = '[{"code":"L","label":"Large","price":1}]'::jsonb where id = v_item;
  get diagnostics v_n = row_count;
  if v_n <> 0 then v_fail := v_fail || 'cashier changed size prices'::text; end if;

  update public.deals set price = 1;
  get diagnostics v_n = row_count;
  if v_n <> 0 then v_fail := v_fail || 'cashier changed a deal price'::text; end if;

  update public.business_settings set tax_percent = 0.5;
  get diagnostics v_n = row_count;
  if v_n <> 0 then v_fail := v_fail || 'cashier changed tax %'::text; end if;

  begin
    insert into public.menu_items (id, name, cat, price, updated_at) values (9900000001, 'x', 'Pizzas', 1, null);
    v_fail := v_fail || 'cashier inserted a menu item'::text;
  exception when insufficient_privilege then v_out := v_out || 'cashier insert menu item: refused'::text;
  end;

  if v_opt is not null then
    begin
      insert into public.modifier_option_prices (option_id, size_code, price) values (v_opt, 'L', 1)
        on conflict (option_id, size_code) do update set price = excluded.price;
      v_fail := v_fail || 'cashier changed a modifier price'::text;
    exception when insufficient_privilege then v_out := v_out || 'cashier modifier price: refused'::text;
    end;
  end if;

  begin
    delete from public.menu_items where id = v_item;
    get diagnostics v_n = row_count;
    if v_n <> 0 then v_fail := v_fail || 'cashier deleted a menu item'::text; end if;
  exception when insufficient_privilege then null;
  end;

  begin
    update public.profiles set role = 'owner' where user_id = v_cashier;
    get diagnostics v_n = row_count;
    if v_n <> 0 then v_fail := v_fail || 'cashier promoted itself'::text; end if;
  exception when insufficient_privilege then null;
  end;

  begin
    select count(*) into v_n from public.profiles where pin_hash is not null;
    v_fail := v_fail || 'cashier can read PIN hashes'::text;
  exception when insufficient_privilege then null;
  end;

  execute 'reset role';
  select price into v_price from public.menu_items where id = v_item;

  ---------------------------------------------------------------------------
  -- Positive control: a manager CAN change the price, and it is audited.
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_manager, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
  update public.menu_items set price = v_price + 1 where id = v_item;
  get diagnostics v_n = row_count;
  execute 'reset role';
  v_out := v_out || ('manager price update rows: ' || v_n);
  if v_n <> 1 then v_fail := v_fail || 'manager could not change a price (control)'::text; end if;
  select count(*) into v_n from public.audit_log
    where action = 'price_change' and user_id = v_manager and record_id = v_item::text;
  v_out := v_out || ('audit rows for it: ' || v_n);
  if v_n < 1 then v_fail := v_fail || 'price change not audited'::text; end if;

  ---------------------------------------------------------------------------
  -- (c) A real staff PIN: right PIN works, 5 wrong lock it, and then even the
  -- RIGHT PIN is refused on the 6th try.
  select status into v_status from public.staff_pin_check(v_tag || '-c', '4321', 'test');
  v_out := v_out || ('right PIN: ' || v_status);
  if v_status <> 'ok' then v_fail := v_fail || 'right PIN refused'::text; end if;
  for i in 1..5 loop
    select status into v_status from public.staff_pin_check(v_tag || '-c', '0000', 'test');
    v_out := v_out || ('wrong PIN ' || i || ': ' || v_status);
  end loop;
  select status into v_status from public.staff_pin_check(v_tag || '-c', '4321', 'test');
  v_out := v_out || ('6th try with RIGHT PIN: ' || v_status);
  if v_status <> 'locked' then v_fail := v_fail || '6th try not locked'::text; end if;

  raise exception 'PHASE2 RESULT: % | %',
    case when cardinality(v_fail) = 0 then 'PASS' else 'FAIL: ' || array_to_string(v_fail, '; ') end,
    array_to_string(v_out, ' | ');
end $$;
