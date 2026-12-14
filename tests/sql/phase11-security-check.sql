-- Phase 11 done-criteria inside the real database, with nothing kept.
-- (The full rule set is tested by app/db/security.db.test.ts on an empty
-- Postgres; this proves the live project has the same rules, with Supabase's
-- own auth tables.)
--
-- Needs migrations 0026, 0027 and 0031. Uses throw-away users only: a manager with a
-- second step and a cashier. There can be only one owner, so for the owner it
-- reads the rule of the real one without a sign-in. At the end it raises an
-- exception carrying the results, so everything is rolled back.
--
-- Run through the connector's execute_sql or the SQL editor.
-- Expected: ERROR "PHASE11 RESULT: PASS | ..." (the ERROR is how it rolls back).
do $$
declare
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_owner   uuid;
  v_low     uuid := gen_random_uuid();  -- the manager with the PIN only
  v_full    uuid := gen_random_uuid();  -- the manager with the code too
  v_own1    uuid := gen_random_uuid();
  v_tag     text := 'p11' || substr(md5(random()::text), 1, 6);
  v_codes text[]; v_got text; v_n int; v_ans jsonb; i int; t text;
  v_out text[] := '{}'; v_fail text[] := '{}';
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
                          raw_app_meta_data, raw_user_meta_data)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', v_tag || '.' || u || '@test.invalid', '', now(), now(), now(), '{}', '{}'
    from unnest(array[v_cashier, v_manager]) u;
  insert into public.profiles (user_id, username, name, role, pin_hash)
  values (v_cashier, v_tag || '-c', 'Test Cashier', 'cashier', public.hash_pin('4321')),
         (v_manager, v_tag || '-m', 'Test Manager', 'manager', public.hash_pin('8765'));
  insert into auth.sessions (id, user_id, created_at, updated_at, aal)
  values (v_cashier, v_cashier, now(), now(), 'aal1'), (v_low, v_manager, now(), now(), 'aal1'), (v_full, v_manager, now(), now(), 'aal2');
  insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
  values (gen_random_uuid(), v_manager, v_tag, 'totp', 'verified', now(), now(), 'x');

  -- 1. The PIN alone, without the code.
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_low, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
  v_got := public.my_session(v_tag) ->> 'state';
  if v_got <> 'code_needed' then v_fail := v_fail || ('without the code the state is ' || v_got); end if;
  select (select count(*) from public.menu_items) + (select count(*) from public.bills) + (select count(*) from public.audit_log) + (select count(*) from public.orders) into v_n;
  if v_n <> 0 then v_fail := v_fail || 'rows can be read without the code'::text; end if;
  begin perform public.owner_dashboard(); v_fail := v_fail || 'the dashboard opens without the code'::text;
  exception when others then v_out := v_out || ('refused: ' || sqlerrm); end;
  -- A token that only claims to have the code.
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_low, 'aal', 'aal2')::text, true);
  if public.my_session(v_tag) ->> 'state' <> 'code_needed' then v_fail := v_fail || 'a false token is believed'::text; end if;

  -- 2. With the code; recovery codes.
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_full, 'aal', 'aal2')::text, true);
  if public.my_session(v_tag) ->> 'state' <> 'ok' then v_fail := v_fail || 'the code does not open it'::text; end if;
  v_codes := public.new_recovery_codes();
  if cardinality(v_codes) <> 10 then v_fail := v_fail || 'not ten recovery codes'::text; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_manager, 'role', 'authenticated', 'session_id', v_low, 'aal', 'aal1')::text, true);
  if public.use_recovery_code('WRONG-WRONG') ->> 'result' <> 'wrong' then v_fail := v_fail || 'a wrong recovery code is taken'::text; end if;
  v_ans := public.use_recovery_code(v_codes[3]);
  if v_ans ->> 'result' <> 'ok' then v_fail := v_fail || ('the recovery code is refused: ' || v_ans::text); end if;
  execute 'reset role';
  select count(*) into v_n from auth.mfa_factors f where f.user_id = v_manager;
  if v_n <> 0 then v_fail := v_fail || 'the old authenticator is still there'::text; end if;
  select count(*) into v_n from auth.sessions s where s.user_id = v_manager;
  if v_n <> 1 then v_fail := v_fail || 'the other devices are still signed in'::text; end if;

  -- 3. Signed out from elsewhere: at once.
  perform set_config('request.jwt.claims', json_build_object('sub', v_cashier, 'role', 'authenticated', 'session_id', v_cashier, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
  if public.my_session(v_tag) ->> 'state' <> 'ok' then v_fail := v_fail || 'a cashier cannot work'::text; end if;
  execute 'reset role';
  delete from auth.sessions s where s.id = v_cashier;
  execute 'set local role authenticated';
  if public.my_session(v_tag) ->> 'state' <> 'ended' then v_fail := v_fail || 'an ended session still works'::text; end if;
  execute 'reset role';

  -- 4. The real owner with a made-up session that has only the password.
  select p.user_id into v_owner from public.profiles p where p.role = 'owner' and p.active limit 1;
  if v_owner is not null then
    insert into auth.sessions (id, user_id, created_at, updated_at, aal) values (v_own1, v_owner, now(), now(), 'aal1');
    v_got := public.session_state_of(v_owner, v_own1, 'aal2');
    -- Since 0031 the code is needed only when the owner has switched it on.
    if v_got <> (case when exists (select 1 from auth.mfa_factors f where f.user_id = v_owner and f.status::text = 'verified') then 'code_needed' else 'ok' end) then v_fail := v_fail || ('the owner with a password only: ' || v_got); end if;
    v_out := v_out || ('owner with a password only: ' || v_got);
  end if;

  -- 5. Wrong sign-ins reach the owner.
  for i in 1..5 loop perform public.password_login_start(v_tag || '@test.invalid', '192.0.2.1'); perform public.password_login_done(v_tag || '@test.invalid', false, '192.0.2.1'); end loop;
  if public.password_login_start(v_tag || '@test.invalid', '192.0.2.1') is null then v_fail := v_fail || 'no lock after five wrong passwords'::text; end if;
  select count(*) into v_n from public.owner_alerts o where o.kind = 'failed_login' and o.login_name = v_tag || '@test.invalid';
  if v_n <> 1 then v_fail := v_fail || 'no alert about wrong sign-ins'::text; end if;

  -- 6. Every table has the second lock.
  select string_agg(c.relname, ', ') into t from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'profiles'
     and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'full_sign_in' and p.permissive = 'RESTRICTIVE');
  if t is not null then v_fail := v_fail || ('tables without the second lock: ' || t); end if;

  raise exception 'PHASE11 RESULT: % | %', case when v_fail = '{}' then 'PASS' else 'FAIL: ' || array_to_string(v_fail, '; ') end, array_to_string(v_out, ' | ');
end $$;
