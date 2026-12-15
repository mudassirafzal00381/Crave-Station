-- Phase 5 done-criteria inside the real database, with nothing kept.
-- (The full rule set is tested by app/db/*.db.test.ts on an empty Postgres;
-- this proves the live project has the same rules.)
--
-- Runs as throw-away users through the same path as an API call (role
-- "authenticated" + JWT claims). At the end it raises an exception carrying the
-- results, so users, bills, invoice numbers and audit rows are all rolled back.
--
-- Run through the connector's execute_sql or the SQL editor.
-- Expected: ERROR "PHASE5 RESULT: PASS | ..." (the ERROR is how it rolls back).
do $$
declare
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_tag     text := 'p5' || substr(md5(random()::text), 1, 6);
  v_item    bigint := 990000001;
  v_order   jsonb; v_bill jsonb; v_again jsonb; v_ok jsonb;
  v_key     uuid := gen_random_uuid();
  v_n       int; v_rec record; t text; s text;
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
  values (v_item, 'Phase 5 check', 'Burgers', 350, 0, true, '[]', null);

  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated', 'session_id', v_cashier, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';

  if to_regprocedure('public.open_shift(uuid,numeric,text,text)') is not null then
    perform public.open_shift(gen_random_uuid(), 0, '', 'check');
  end if;
  -- A duplicate request creates one bill.
  v_order := public.create_order(gen_random_uuid(), jsonb_build_object('order_type', 'Takeaway',
               'lines', jsonb_build_array(jsonb_build_object('itemId', v_item, 'name', 'x', 'qty', 2, 'price', 350))), 'check');
  v_bill  := public.create_bill(v_key, jsonb_build_object('order_ids', jsonb_build_array(v_order ->> 'id')), '[{"method":"cash","amount":700}]', null, 'check');
  v_again := public.create_bill(v_key, jsonb_build_object('order_ids', jsonb_build_array(v_order ->> 'id')), '[{"method":"cash","amount":700}]', null, 'check');
  select count(*) into v_n from public.bills where cashier_id = v_cashier;
  v_out := v_out || format('same request twice: %s bill, %s, status %s', v_n, v_bill ->> 'invoice_no', v_bill ->> 'status');
  if v_n <> 1 or v_bill ->> 'id' <> v_again ->> 'id' then v_fail := v_fail || 'duplicate bill'::text; end if;

  -- Direct SQL as the app user.
  v_n := 0;
  foreach t in array array['bills','payments','bill_adjustments','order_items','order_cancellations','day_closes','audit_log'] loop
    foreach s in array array['delete from public.%I', 'update public.%I set created_at = now()', 'truncate public.%I', 'insert into public.%I default values'] loop
      begin
        execute format(s, t);
        v_fail := v_fail || ('app user could run: ' || format(s, t));
      exception when insufficient_privilege then v_n := v_n + 1;
      end;
    end loop;
  end loop;
  v_out := v_out || format('direct SQL refused: %s of 28', v_n);

  -- A refund without approval is rejected; a wrong PIN gives no approval.
  begin
    perform public.refund_bill(gen_random_uuid(), (v_bill ->> 'id')::uuid, 100, 'cash', 'wrong_items', '', null);
    v_fail := v_fail || 'refund without approval went through'::text;
  exception when insufficient_privilege then v_out := v_out || 'refund without approval refused'::text;
  end;
  v_ok := public.request_approval(v_manager, '0000', 'refund', v_bill ->> 'id', 100);
  if v_ok ->> 'status' <> 'wrong_pin' then v_fail := v_fail || 'wrong manager PIN accepted'::text; end if;
  v_ok := public.request_approval(v_manager, '8765', 'refund', v_bill ->> 'id', 100);
  v_bill := public.refund_bill(gen_random_uuid(), (v_bill ->> 'id')::uuid, 100, 'cash', 'wrong_items', 'live check', (v_ok ->> 'approval_id')::uuid, 'check');
  v_out := v_out || ('refund with manager PIN: ' || (v_bill ->> 'status'));
  if v_bill ->> 'status' <> 'partially_refunded' then v_fail := v_fail || 'refund failed'::text; end if;

  -- 0032: the next invoice number, paid in two parts.
  if exists (select 1 from pg_proc p where p.proname = 'next_invoice_no') then
    v_order := public.create_order(gen_random_uuid(), jsonb_build_object('order_type', 'Takeaway',
                 'lines', jsonb_build_array(jsonb_build_object('itemId', v_item, 'name', 'x', 'qty', 1, 'price', 350))), 'check');
    v_again := public.create_bill(gen_random_uuid(), jsonb_build_object('order_ids', jsonb_build_array(v_order ->> 'id')), '[{"method":"cash","amount":100,"part":true}]', null, 'check');
    if substr(v_again ->> 'invoice_no', 5)::int <> substr(v_bill ->> 'invoice_no', 5)::int + 1 then v_fail := v_fail || 'invoice number does not run on'::text; end if;
    v_out := v_out || format('next invoice %s, part paid: %s', v_again ->> 'invoice_no', v_again ->> 'status');
    if v_again ->> 'status' <> 'open' or (v_again ->> 'paid_total')::numeric <> 100 then v_fail := v_fail || 'part payment failed'::text; end if;
    v_again := public.pay_bill(gen_random_uuid(), (v_again ->> 'id')::uuid, '[{"method":"online","amount":250}]', 'check');
    if v_again ->> 'status' <> 'paid' then v_fail := v_fail || 'second part failed'::text; end if;
  end if;
  execute 'reset role';

  -- Even the table owner is stopped.
  foreach t in array array['bills','payments','bill_adjustments','order_items','audit_log'] loop
    begin
      execute format('delete from public.%I', t);
      v_fail := v_fail || ('table owner could delete ' || t);
    exception when others then null;
    end;
  end loop;

  -- The audit log has user, time, device, reason, before and after values.
  select * into v_rec from public.audit_log where action = 'refund' and new_data ->> 'bill_id' = v_bill ->> 'id';
  if v_rec.user_id is distinct from v_cashier or v_rec.role <> 'cashier' or v_rec.created_at is null or v_rec.device <> 'check'
     or v_rec.reason <> 'wrong_items: live check' or v_rec.new_data ->> 'approved_by' <> v_manager::text then
    v_fail := v_fail || 'refund audit row incomplete'::text;
  end if;
  select * into v_rec from public.audit_log where action = 'order_changed' and record_id = v_bill #>> '{order_ids,0}' and new_data ? 'status' order by id desc limit 1;
  if v_rec.old_data ->> 'status' is distinct from 'pending' or v_rec.new_data ->> 'status' is distinct from 'completed' then
    v_fail := v_fail || 'before/after values missing'::text;
  end if;
  v_out := v_out || format('audit before/after: %s -> %s', v_rec.old_data ->> 'status', v_rec.new_data ->> 'status');

  raise exception 'PHASE5 RESULT: % | %', case when v_fail = '{}' then 'PASS' else 'FAIL: ' || array_to_string(v_fail, '; ') end, array_to_string(v_out, ' | ');
end $$;
