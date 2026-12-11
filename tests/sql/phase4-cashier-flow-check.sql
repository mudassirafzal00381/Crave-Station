-- Phase 4 done-criteria inside the real database, with nothing kept.
--
-- Runs the exact writes the new app (app/src/data/api.ts) makes, as a
-- throw-away cashier and kitchen user, through the same path as a PostgREST
-- call with their access token (role "authenticated" + JWT claims):
--   dine-in order + open bill + table occupied, takeaway order + open bill,
--   kitchen moves both to preparing → ready (and may not change items),
--   cashier settles both (one with a discount), orders/bills tombstoned,
--   table freed, discount written to audit_log by trigger (0007),
--   a later order on the same table re-opens the tombstoned bill row.
-- At the end it raises an exception carrying the results, so the whole
-- transaction (users, orders, sales, audit rows) is rolled back.
--
-- Run through the connector's execute_sql or the SQL editor.
-- Expected: ERROR "PHASE4 RESULT: PASS | ..." (the ERROR is how it rolls back).
do $$
declare
  v_cashier uuid := gen_random_uuid();
  v_kitchen uuid := gen_random_uuid();
  v_tag     text := 'p4' || substr(md5(random()::text), 1, 6);
  v_table   bigint;
  v_dine    text := 'ORD9900000000001';
  v_take    text := 'ORD9900000000002';
  v_dine2   text := 'ORD9900000000003';
  v_sale1   text := 'SL9900000000001001';
  v_sale2   text := 'SL9900000000002002';
  v_n       int;
  v_err     text;
  v_txt     text;
  v_upd     timestamptz;
  v_out     text[] := '{}';
  v_fail    text[] := '{}';
  v_items   jsonb := '[{"name":"Fajita Pizza (Large 12\")","qty":2,"price":1500,"desc":"","itemId":102,"size":"Large 12\"","modifiers":[{"group":"Crust","name":"Stuffed","price":200}]}]';
begin
  select id into v_table from public.tables where deleted_at is null and status = 'available' order by id limit 1;
  if v_table is null then raise exception 'PHASE4 RESULT: no free table to test with'; end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
                          raw_app_meta_data, raw_user_meta_data)
  values ('00000000-0000-0000-0000-000000000000', v_cashier, 'authenticated', 'authenticated', v_tag || '.c@test.invalid', '', now(), now(), now(), '{}', '{}'),
         ('00000000-0000-0000-0000-000000000000', v_kitchen, 'authenticated', 'authenticated', v_tag || '.k@test.invalid', '', now(), now(), now(), '{}', '{}');
  insert into public.profiles (user_id, username, name, role, pin_hash)
  values (v_cashier, v_tag || '-c', 'Test Cashier', 'cashier', public.hash_pin('4321')),
         (v_kitchen, v_tag || '-k', 'Test Kitchen', 'kitchen', public.hash_pin('8765'));

  ---------------------------------------------------------------------------
  -- Cashier takes a dine-in and a takeaway order (submitOrder()).
  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  select count(*) into v_n from public.menu_items where deleted_at is null;
  v_out := v_out || ('cashier reads menu: ' || v_n);
  if v_n = 0 then v_fail := v_fail || 'cashier cannot read the menu'::text; end if;

  insert into public.orders (id, table_id, items, status, note, time, waiter, is_add_on, total, order_type,
                             customer_phone, customer_address, updated_at)
  values (v_dine, v_table, v_items, 'pending', 'less spicy', '02:00 pm', 'Test Cashier', false, 3400, 'Dine-in', '', '', null),
         (v_take, null, v_items, 'pending', '', '02:01 pm', 'Test Cashier', false, 3400, 'Takeaway', '', '', null);
  get diagnostics v_n = row_count;
  if v_n <> 2 then v_fail := v_fail || ('orders inserted: ' || v_n); end if;

  -- Open bill for the table: insert, or revive a tombstoned row with its updated_at.
  select updated_at into v_upd from public.unpaid_bills where bill_key = v_table::text;
  if v_upd is null then
    insert into public.unpaid_bills (bill_key, order_id, items, time, add_on_tickets, updated_at)
    values (v_table::text, v_dine, v_items, '02:00 pm', 0, null);
  else
    update public.unpaid_bills set items = v_items, order_id = v_dine, time = '02:00 pm', add_on_tickets = 0,
           deleted_at = null, updated_at = v_upd where bill_key = v_table::text;
  end if;
  get diagnostics v_n = row_count;
  if v_n <> 1 then v_fail := v_fail || 'dine-in bill not opened'::text; end if;
  insert into public.unpaid_bills (bill_key, order_id, items, time, add_on_tickets, updated_at)
  values (v_take, v_take, v_items, '02:01 pm', 0, null);
  update public.tables set status = 'occupied' where id = v_table;
  get diagnostics v_n = row_count;
  if v_n <> 1 then v_fail := v_fail || 'table not marked occupied'::text; end if;
  v_out := v_out || 'cashier: 2 orders + 2 open bills + table occupied'::text;

  ---------------------------------------------------------------------------
  -- Kitchen sees both and moves them (setOrderStatus()).
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', v_kitchen, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  select count(*) into v_n from public.orders where id in (v_dine, v_take) and deleted_at is null and status <> 'completed';
  if v_n <> 2 then v_fail := v_fail || ('kitchen sees tickets: ' || v_n); end if;
  update public.orders set status = 'preparing' where id in (v_dine, v_take) and deleted_at is null;
  update public.orders set status = 'ready' where id in (v_dine, v_take) and deleted_at is null;
  get diagnostics v_n = row_count;
  if v_n <> 2 then v_fail := v_fail || ('kitchen status rows: ' || v_n); end if;
  begin
    update public.orders set items = '[]'::jsonb where id = v_dine;
    v_fail := v_fail || 'kitchen changed order items'::text;
  exception when others then v_out := v_out || 'kitchen item change refused'::text;
  end;
  select count(*) into v_n from public.sales_ledger;
  if v_n <> 0 then v_fail := v_fail || 'kitchen can read sales'::text; end if;

  ---------------------------------------------------------------------------
  -- Cashier settles both (settleBill()); the dine-in one with a Rs 100 discount.
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  insert into public.sales_ledger (id, invoice_no, date, table_id, order_type, items, total, payment, waiter, discount,
                                   per_head, delivery_charge, tax, service_charge, customer_phone, customer_address,
                                   closed, closeout_id, updated_at)
  values (v_sale1, v_sale1, '2026-12-12', v_table, 'Dine-in', v_items, 3300, 'Cash', 'Test Cashier', 100, 0, 0, 0, 0, '', '', 0, '', null),
         (v_sale2, v_sale2, '2026-12-12', null, 'Takeaway', v_items, 3400, 'Online Payment', 'Test Cashier', 0, 0, 0, 0, 0, '', '', 0, '', null);
  get diagnostics v_n = row_count;
  if v_n <> 2 then v_fail := v_fail || ('sales inserted: ' || v_n); end if;

  begin
    insert into public.sales_ledger (id, total, updated_at) values (v_sale1, 1, null);
    v_fail := v_fail || 'second settle of the same sale id was accepted'::text;
  exception when unique_violation then v_out := v_out || 'double settle refused (23505)'::text;
  end;

  update public.orders set status = 'completed', deleted_at = now() where id in (v_dine, v_take);
  get diagnostics v_n = row_count;
  if v_n <> 2 then v_fail := v_fail || ('orders closed: ' || v_n); end if;
  update public.unpaid_bills set deleted_at = now() where bill_key in (v_table::text, v_take) and deleted_at is null;
  get diagnostics v_n = row_count;
  if v_n <> 2 then v_fail := v_fail || ('bills closed: ' || v_n); end if;
  update public.tables set status = 'available', persons = 0, reserved_for = '', reserved_time = '' where id = v_table;

  select count(*) into v_n from public.sales_ledger where id in (v_sale1, v_sale2);
  if v_n <> 2 then v_fail := v_fail || ('cashier reads own sales (receipt): ' || v_n); end if;
  select count(*) into v_n from public.audit_log;
  if v_n <> 0 then v_fail := v_fail || 'cashier can read audit_log'::text; end if;
  begin
    insert into public.audit_log (action) values ('fake');
    v_fail := v_fail || 'cashier wrote audit_log directly'::text;
  exception when others then null;
  end;

  -- Next guest on the same table: the tombstoned bill row is revived.
  insert into public.orders (id, table_id, items, status, order_type, updated_at)
  values (v_dine2, v_table, v_items, 'pending', 'Dine-in', null);
  select updated_at into v_upd from public.unpaid_bills where bill_key = v_table::text;
  update public.unpaid_bills set items = v_items, order_id = v_dine2, add_on_tickets = 0, deleted_at = null, updated_at = v_upd
   where bill_key = v_table::text;
  get diagnostics v_n = row_count;
  if v_n <> 1 then v_fail := v_fail || 'tombstoned bill not revived'::text; end if;
  -- A stale write (old updated_at) is skipped by sync_guard.
  update public.unpaid_bills set items = '[]'::jsonb, updated_at = v_upd - interval '1 hour' where bill_key = v_table::text;
  get diagnostics v_n = row_count;
  if v_n <> 0 then v_fail := v_fail || 'stale bill write accepted'::text; end if;

  ---------------------------------------------------------------------------
  execute 'reset role';
  select count(*), max(details ->> 'discount') into v_n, v_txt from public.audit_log
   where action = 'discount' and entity_id = v_sale1 and actor_id = v_cashier and actor_role = 'cashier';
  v_out := v_out || ('discount audit rows: ' || v_n || ' (discount ' || coalesce(v_txt, '-') || ')');
  if v_n <> 1 then v_fail := v_fail || 'discount not audited'::text; end if;
  select count(*) into v_n from public.audit_log where action = 'discount' and entity_id = v_sale2;
  if v_n <> 0 then v_fail := v_fail || 'sale without discount audited'::text; end if;

  if array_length(v_fail, 1) is null then
    raise exception 'PHASE4 RESULT: PASS | %', array_to_string(v_out, ' | ');
  else
    raise exception 'PHASE4 RESULT: FAIL | % || %', array_to_string(v_fail, ' | '), array_to_string(v_out, ' | ');
  end if;
end $$;
