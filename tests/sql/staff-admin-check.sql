-- Runs the database steps crave-auth takes for staff accounts, as service_role,
-- then always rolls back (the final RAISE). Run through execute_sql.
-- Expected: ERROR "STAFF CHECK PASS (rolled back)".
do $$
declare
  uid uuid := gen_random_uuid();
  h text; r record; n int; blocked boolean;
begin
  insert into auth.users (id, aud, role, email) values (uid, 'authenticated', 'authenticated', uid || '@test.invalid');
  set local role service_role;

  -- requireCaller / username check
  select count(*) into n from public.profiles where role = 'owner' and active;
  if n <> 1 then raise exception 'FAIL owner not readable: %', n; end if;
  -- create_staff
  h := public.hash_pin('738291');
  insert into public.profiles (user_id, username, name, role, active, pin_hash)
  values (uid, 'sqlcheck.cashier', 'SQL Check', 'cashier', true, h);
  perform public.write_audit(null::uuid, 'user_created', 'profiles', uid::text, '{"test":true}'::jsonb, '');
  -- pin_login: right and wrong PIN
  select * into r from public.staff_pin_check('sqlcheck.cashier', '738291', '');
  if r.status <> 'ok' or r.user_id <> uid then raise exception 'FAIL right PIN: %', r.status; end if;
  select * into r from public.staff_pin_check('sqlcheck.cashier', '000000', '');
  if r.status <> 'invalid' then raise exception 'FAIL wrong PIN: %', r.status; end if;
  -- reset_pin, update_staff, set_active
  update public.profiles set pin_hash = public.hash_pin('918273'), updated_at = now() where user_id = uid;
  update public.profiles set name = 'SQL Check 2', role = 'kitchen', updated_at = now() where user_id = uid;
  update public.profiles set active = false, updated_at = now() where user_id = uid;
  select * into r from public.staff_pin_check('sqlcheck.cashier', '918273', '');
  if r.status = 'ok' then raise exception 'FAIL switched-off account can sign in'; end if;

  -- Still not allowed
  blocked := false;
  begin perform pin_hash from public.profiles limit 1; exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'FAIL service_role reads pin_hash'; end if;
  blocked := false;
  begin delete from public.profiles where user_id = uid; exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'FAIL service_role deletes profiles'; end if;

  raise exception 'STAFF CHECK PASS (rolled back)';
end $$;
