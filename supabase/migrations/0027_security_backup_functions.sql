-- 0027 — Two-step sign-in, signed-in devices, sign-in alerts, exports: the rules (Phase 11)
--
-- Apply right after 0026, together with the Phase 11 app and the Edge Function
-- crave-auth of the same version.
--
-- Where the second step is enforced: private.session_state() is asked by every
-- function and policy that decides about rights (app_role, can, caller,
-- caller_can) and by one extra, restrictive policy on every table. Until it
-- says 'ok', the owner's password alone opens nothing but the own name.
--   ok           everything in order
--   code_needed  the account has an authenticator, this session has no code yet
--   setup_needed the owner has no authenticator yet
--   ended        not signed in, switched off, or signed out from another device

-- ── 1. Is this session good enough? ────────────────────────────────────────
create or replace function private.session_state()
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  v_session uuid := nullif(v_claims ->> 'session_id', '')::uuid;
  v_role text; v_aal text; v_factor boolean;
begin
  select p.role into v_role from public.profiles p where p.user_id = v_uid and p.active;
  if v_role is null then return 'ended'; end if;
  -- sync_push (0025) writes an offline entry in the name of the person who made
  -- it, after its sender passed all of this. Every token of Supabase Auth has a
  -- session_id, and app.* settings cannot be set through the API.
  if v_session is null and coalesce(current_setting('app.synced_by', true), '') <> '' then return 'ok'; end if;
  -- Signed out from another device: works at once, not when the token runs out.
  select s.aal::text into v_aal from auth.sessions s
   where s.id = v_session and s.user_id = v_uid and (s.not_after is null or s.not_after > now());
  if not found then return 'ended'; end if;
  v_factor := exists (select 1 from auth.mfa_factors f where f.user_id = v_uid and f.status::text = 'verified');
  if not v_factor then return case when v_role = 'owner' then 'setup_needed' else 'ok' end; end if;
  return case when v_aal = 'aal2' and v_claims ->> 'aal' = 'aal2' then 'ok' else 'code_needed' end;
end;
$$;

create or replace function private.session_ok()
returns boolean language sql stable security definer set search_path = '' as $$ select private.session_state() = 'ok' $$;

-- Says what is wrong, so that the app can show the right screen.
create or replace function private.need_session()
returns void language plpgsql stable security definer set search_path = '' as $$
declare v text := private.session_state();
begin
  if v = 'ended' then raise exception 'You were signed out. Please sign in again.' using errcode = '42501'; end if;
  if v <> 'ok' then raise exception 'The code from your authenticator app is needed' using errcode = '42501'; end if;
end;
$$;

-- ── 2. Everything that decides about rights asks it ────────────────────────
create or replace function private.app_role()
returns text language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p where p.user_id = auth.uid() and p.active and private.session_state() = 'ok'
$$;

create or replace function private.can(p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
     where p.user_id = auth.uid() and p.active and private.session_state() = 'ok'
       and (p.role = 'owner' or exists (select 1 from public.role_permissions r
                                         where r.role = p.role and r.permission = p_permission and r.allowed)))
$$;

create or replace function private.caller(variadic p_roles text[])
returns public.profiles language plpgsql stable security definer set search_path = '' as $$
declare v public.profiles;
begin
  select * into v from public.profiles p where p.user_id = auth.uid() and p.active;
  if v.user_id is null or not (v.role = any (p_roles)) then
    raise exception 'Not allowed for your role' using errcode = '42501';
  end if;
  perform private.need_session();
  return v;
end;
$$;

create or replace function private.caller_can(p_permission text)
returns public.profiles language plpgsql stable security definer set search_path = '' as $$
declare v public.profiles;
begin
  select * into v from public.profiles p where p.user_id = auth.uid() and p.active;
  if v.user_id is not null then perform private.need_session(); end if;
  if v.user_id is null or not private.can(p_permission) then
    raise exception 'Not allowed for your role' using errcode = '42501';
  end if;
  return v;
end;
$$;

-- A second lock on every table, whatever its own policies say (some of them
-- show people their own rows). Only the own profile stays readable: the app
-- needs it to know who is signing in.
-- A table added later needs this policy too.
do $$
declare t text;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
                                              and c.relname <> 'profiles' order by 1 loop
    execute format('create policy full_sign_in on public.%I as restrictive for all to authenticated
                    using ((select private.session_ok())) with check ((select private.session_ok()))', t);
  end loop;
end $$;

-- ── 3. The session of this device ──────────────────────────────────────────
-- Called after sign-in and about once a minute. Never raises: the app decides
-- by 'state' which screen to show.
create or replace function private.my_session(p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid(); v_state text := private.session_state(); v_role text;
  v_session uuid := (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id')::uuid;
begin
  if v_state <> 'ended' then
    insert into private.session_devices as d (session_id, user_id, device, user_agent, ip)
    values (v_session, v_uid, left(btrim(coalesce(p_device, '')), 100), left(private.request_header('user-agent'), 300), private.request_ip())
    on conflict (session_id) do update
      set device = excluded.device, user_agent = excluded.user_agent, ip = excluded.ip, last_seen_at = now();
    delete from private.session_devices d where d.user_id = v_uid and not exists (select 1 from auth.sessions s where s.id = d.session_id);
  end if;
  select p.role into v_role from public.profiles p where p.user_id = v_uid;
  return jsonb_build_object('state', v_state, 'role', v_role,
    'two_factor', exists (select 1 from auth.mfa_factors f where f.user_id = v_uid and f.status::text = 'verified'),
    'codes_left', case when v_state = 'ok' then (select count(*) from private.recovery_codes c where c.user_id = v_uid and c.used_at is null) end);
end;
$$;

-- ── 4. Recovery codes ──────────────────────────────────────────────────────
create or replace function private.recovery_hash(p_user uuid, p_code text)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_user::text || ':' || regexp_replace(upper(coalesce(p_code, '')), '[^0-9A-Z]', '', 'g'), 'UTF8')), 'hex')
$$;

-- Ten new codes, shown once; older ones stop working. Needs a finished
-- two-step sign-in. Each code has 50 random bits.
create or replace function private.new_recovery_codes()
returns text[] language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager');
  c_letters constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_codes text[] := '{}'; v_code text; v_bytes bytea; v_first boolean;
begin
  if not exists (select 1 from auth.mfa_factors f where f.user_id = v_me.user_id and f.status::text = 'verified') then
    raise exception 'Set up the authenticator app first';
  end if;
  v_first := not exists (select 1 from private.recovery_codes c where c.user_id = v_me.user_id);
  delete from private.recovery_codes c where c.user_id = v_me.user_id;
  for i in 1..10 loop
    v_bytes := extensions.gen_random_bytes(10);
    select string_agg(substr(c_letters, (get_byte(v_bytes, n) & 31) + 1, 1), '' order by n) into v_code from generate_series(0, 9) n;
    v_code := left(v_code, 5) || '-' || right(v_code, 5);
    insert into private.recovery_codes (user_id, code_hash) values (v_me.user_id, private.recovery_hash(v_me.user_id, v_code));
    v_codes := v_codes || v_code;
  end loop;
  perform public.write_audit(v_me.user_id, case when v_first then 'two_factor_on' else 'recovery_codes_renewed' end, 'profiles', v_me.user_id::text, '{}', private.request_ip());
  return v_codes;
end;
$$;

-- The phone is lost: the password (or PIN) session plus one code removes the
-- old authenticator. The owner then has to set up a new one before anything
-- opens. Five wrong codes block it for 15 minutes.
create or replace function private.use_recovery_code(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles; v_key text; t private.login_throttle;
  v_session uuid := (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id')::uuid;
begin
  if private.session_state() <> 'code_needed' then raise exception 'A recovery code is not needed now'; end if;
  select * into v_me from public.profiles p where p.user_id = auth.uid();
  v_key := 'recovery|' || v_me.user_id;
  insert into private.login_throttle (username) values (v_key) on conflict (username) do nothing;
  select * into t from private.login_throttle x where x.username = v_key for update;
  if t.locked_until > now() then return jsonb_build_object('result', 'locked', 'until', t.locked_until); end if;

  update private.recovery_codes c set used_at = now()
   where c.user_id = v_me.user_id and c.used_at is null and c.code_hash = private.recovery_hash(v_me.user_id, p_code);
  if not found then
    update private.login_throttle x
       set failed_count = (case when x.last_failed_at > now() - interval '15 minutes' then x.failed_count else 0 end) + 1, last_failed_at = now()
     where x.username = v_key returning * into t;
    if t.failed_count >= 5 then
      update private.login_throttle x set failed_count = 0, locked_until = now() + interval '15 minutes' where x.username = v_key;
    end if;
    insert into public.login_attempts (username, user_id, success, reason, ip) values (v_me.username, v_me.user_id, false, 'wrong_recovery_code', private.request_ip());
    return jsonb_build_object('result', 'wrong');
  end if;

  update private.login_throttle x set failed_count = 0, last_failed_at = null, locked_until = null where x.username = v_key;
  delete from auth.mfa_factors f where f.user_id = v_me.user_id;
  delete from auth.sessions s where s.user_id = v_me.user_id and s.id <> v_session;
  insert into public.login_attempts (username, user_id, success, reason, ip) values (v_me.username, v_me.user_id, true, 'recovery_code', private.request_ip());
  perform public.write_audit(v_me.user_id, 'recovery_code_used', 'profiles', v_me.user_id::text, '{}', private.request_ip());
  insert into public.owner_alerts (kind, login_name, message)
  values ('recovery_code', v_me.username, private.display_name(v_me) || ' used a recovery code instead of the authenticator app. If this was not them, change the password or PIN now.');
  return jsonb_build_object('result', 'ok', 'left', (select count(*) from private.recovery_codes c where c.user_id = v_me.user_id and c.used_at is null));
end;
$$;

-- A manager switches it off for themselves; the owner for a manager who has
-- lost both the phone and the codes. Never for the owner.
create or replace function private.turn_off_two_factor(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager'); v_user uuid := coalesce(p_user, v_me.user_id); u public.profiles;
begin
  select * into u from public.profiles p where p.user_id = v_user;
  if u.user_id is null then raise exception 'User not found'; end if;
  if u.role = 'owner' then raise exception 'The owner always signs in with two steps'; end if;
  if v_user <> v_me.user_id and v_me.role <> 'owner' then raise exception 'Not allowed for your role' using errcode = '42501'; end if;
  delete from auth.mfa_factors f where f.user_id = v_user;
  delete from private.recovery_codes c where c.user_id = v_user;
  perform public.write_audit(v_me.user_id, 'two_factor_off', 'profiles', v_user::text, jsonb_build_object('username', u.username), private.request_ip());
end;
$$;

-- ── 5. Signed-in devices ───────────────────────────────────────────────────
-- The owner sees everybody's devices, the others their own.
create or replace function private.list_sessions()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier', 'kitchen');
  v_session uuid := (current_setting('request.jwt.claims', true)::jsonb ->> 'session_id')::uuid;
begin
  return jsonb_build_object(
    'sessions', (select coalesce(jsonb_agg(to_jsonb(x) order by x.current desc, x.last_seen desc), '[]') from (
       select s.id, s.user_id, private.display_name(p) as name, p.role, coalesce(d.device, '') as device, coalesce(d.user_agent, s.user_agent, '') as user_agent,
              coalesce(nullif(d.ip, ''), host(s.ip), '') as ip, s.created_at as started_at, coalesce(d.last_seen_at, s.refreshed_at at time zone 'UTC', s.created_at) as last_seen,
              s.aal::text = 'aal2' as two_factor, s.id is not distinct from v_session as current
         from auth.sessions s join public.profiles p on p.user_id = s.user_id left join private.session_devices d on d.session_id = s.id
        where (s.not_after is null or s.not_after > now()) and (v_me.role = 'owner' or s.user_id = v_me.user_id)
        order by 11 desc, 9 desc limit 200) x),
    'people', case when v_me.role = 'owner' then (
       select coalesce(jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', private.display_name(p), 'role', p.role,
                'two_factor', exists (select 1 from auth.mfa_factors f where f.user_id = p.user_id and f.status::text = 'verified')) order by p.role desc, p.username), '[]')
         from public.profiles p where p.active and p.role in ('owner', 'manager')) end,
    'failed', case when v_me.role = 'owner' then (
       select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), '[]') from (
         select a.at, a.username, a.reason, a.ip from public.login_attempts a where not a.success and a.at > now() - interval '30 days' order by a.at desc limit 30) x) end);
end;
$$;

-- p_session null: every other device of the caller.
create or replace function private.end_session(p_session uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier', 'kitchen'); v_n int; v_who uuid; v_device text;
  v_session uuid := (current_setting('request.jwt.claims', true)::jsonb ->> 'session_id')::uuid;
begin
  if p_session is null then
    delete from auth.sessions s where s.user_id = v_me.user_id and s.id <> v_session;
    get diagnostics v_n = row_count;
    if v_n > 0 then perform public.write_audit(v_me.user_id, 'signed_out_remotely', 'profiles', v_me.user_id::text, jsonb_build_object('devices', v_n), private.request_ip()); end if;
    return v_n;
  end if;
  if p_session = v_session then raise exception 'This is the device in your hand. Use Sign out.'; end if;
  select s.user_id into v_who from auth.sessions s where s.id = p_session;
  if v_who is null then return 0; end if; -- already gone
  if v_who <> v_me.user_id and v_me.role <> 'owner' then raise exception 'Not allowed for your role' using errcode = '42501'; end if;
  select d.device into v_device from private.session_devices d where d.session_id = p_session;
  delete from auth.sessions s where s.id = p_session;
  perform public.write_audit(v_me.user_id, 'signed_out_remotely', 'profiles', v_who::text, jsonb_build_object('device', coalesce(v_device, '')), private.request_ip());
  return 1;
end;
$$;

-- ── 6. Wrong sign-ins ──────────────────────────────────────────────────────
-- The owner's password is checked by the Edge Function crave-auth, which asks
-- here first and reports the result. Counted per e-mail and internet address,
-- so a stranger cannot lock the owner out from elsewhere. An attempt counts
-- before it is tried, so many at once do not slip through.
-- Returns until when it is locked, or null: go on.
create or replace function public.password_login_start(p_email text, p_ip text default '')
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_email text := left(lower(btrim(coalesce(p_email, ''))), 254); v_key text := 'password|' || v_email || '|' || left(coalesce(p_ip, ''), 64);
  t private.login_throttle; v_user uuid; v_name text;
begin
  insert into private.login_throttle (username) values (v_key) on conflict (username) do nothing;
  select * into t from private.login_throttle x where x.username = v_key for update;
  if t.locked_until > now() then
    select u.id into v_user from auth.users u where lower(u.email) = v_email;
    select p.username into v_name from public.profiles p where p.user_id = v_user;
    insert into public.login_attempts (username, user_id, success, reason, ip) values (coalesce(v_name, v_email), v_user, false, 'locked', coalesce(p_ip, ''));
    return t.locked_until;
  end if;
  t.failed_count := (case when t.last_failed_at > now() - interval '15 minutes' then t.failed_count else 0 end) + 1;
  update private.login_throttle x set last_failed_at = now(), failed_count = case when t.failed_count >= 5 then 0 else t.failed_count end,
         locked_until = case when t.failed_count >= 5 then now() + interval '15 minutes' end
   where x.username = v_key;
  return null;
end;
$$;

create or replace function public.password_login_done(p_email text, p_ok boolean, p_ip text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_email text := left(lower(btrim(coalesce(p_email, ''))), 254); v_key text := 'password|' || v_email || '|' || left(coalesce(p_ip, ''), 64);
  v_user uuid; v_name text;
begin
  if p_ok then delete from private.login_throttle x where x.username = v_key; end if;
  select u.id into v_user from auth.users u where lower(u.email) = v_email;
  select p.username into v_name from public.profiles p where p.user_id = v_user;
  insert into public.login_attempts (username, user_id, success, reason, ip)
  values (coalesce(v_name, v_email), v_user, p_ok, case when p_ok then 'password' else 'wrong_password' end, coalesce(p_ip, ''));
end;
$$;

-- The app reports a wrong code of the authenticator app (Supabase checks it).
create or replace function private.wrong_code()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if private.session_state() <> 'code_needed' then return; end if;
  insert into public.login_attempts (username, user_id, success, reason, ip)
  select p.username, p.user_id, false, 'wrong_code', private.request_ip() from public.profiles p where p.user_id = auth.uid();
end;
$$;

-- Five wrong sign-ins for one name in 15 minutes: the owner is told, at most
-- once an hour per name.
create or replace function private.failed_login_alert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_n int; v_name text := left(new.username, 80);
begin
  select count(*) into v_n from public.login_attempts a where a.username = new.username and not a.success and a.at > now() - interval '15 minutes';
  if v_n >= 5 and not exists (select 1 from public.owner_alerts o where o.kind = 'failed_login' and o.login_name = v_name and o.created_at > now() - interval '1 hour') then
    insert into public.owner_alerts (kind, login_name, message)
    values ('failed_login', v_name, v_n || ' wrong PINs, passwords or codes for "' || v_name || '"' || case when new.user_id is null then ' (no such user)' else '' end
            || case when new.ip <> '' then ' from internet address ' || left(new.ip, 64) else '' end || '.');
  end if;
  return null;
end;
$$;
create trigger failed_login_alert after insert on public.login_attempts for each row when (not new.success) execute function private.failed_login_alert();

-- For crave-auth: the state of the caller's session, from the claims of a token
-- that Supabase Auth has just confirmed.
create or replace function public.session_state_of(p_user uuid, p_session uuid, p_aal text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'session_id', p_session, 'aal', p_aal)::text, true);
  return private.session_state();
end;
$$;

-- ── 7. Backups ─────────────────────────────────────────────────────────────
-- Red when the newest good backup is older than 26 hours (one day and two
-- hours of slack for a late job), or there is none at all.
create or replace function private.backup_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare g public.backup_log; f public.backup_log;
begin
  perform private.caller('owner');
  select * into g from public.backup_log b where b.ok order by b.finished_at desc limit 1;
  select * into f from public.backup_log b where not b.ok order by b.finished_at desc limit 1;
  return jsonb_build_object('last_ok', g.finished_at, 'size_bytes', g.size_bytes, 'restore_tested', coalesce(g.restore_tested, false), 'rows', g.rows_count, 'kept', g.kept,
    'late', g.id is null or g.finished_at < now() - interval '26 hours',
    'failed', case when f.id is not null and (g.id is null or f.finished_at > g.finished_at) then jsonb_build_object('at', f.finished_at, 'note', f.note) end);
end;
$$;

create or replace function private.backup_alert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.owner_alerts (kind, message) values ('backup_failed', 'The backup did not work' || case when new.note <> '' then ': ' || new.note else '.' end);
  return null;
end;
$$;
create trigger backup_alert after insert on public.backup_log for each row when (not new.ok) execute function private.backup_alert();

-- ── 8. Exports of the key data ─────────────────────────────────────────────
-- Same shape as a report (0023), so the same code makes the file. Lists such as
-- the menu are as of now, everything else is of the chosen business days.
-- Nothing is added up; every export is written to the audit log.
create or replace function private.owner_export(p_what text, p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner'); v_title text; v_cols text; v_sql text; v_rows jsonb; v_n int; v_note text;
  c_limit constant int := 50000; c_now constant text := 'This list is as of now, not of the chosen days.';
begin
  perform private.check_report(p_from, p_to);
  case p_what
    when 'bills' then
      v_title := 'Bills'; v_cols := 'no:Bill no:text|device_no:Offline no:text|day:Day:date|at:Time:time|type:Type:text|table:Table:int|status:Status:text|items:Items:money|discount:Discount:money|service:Service charge:money|per_head:Per head:money|delivery:Delivery:money|tax:Tax:money|total:Total:money|paid:Paid:money|refunded:Refunded:money|cashier:Cashier:text|phone:Customer phone:text|address:Customer address:text';
      v_sql := $q$select b.invoice_no as no, b.device_no, b.business_date as day, b.created_at as at, b.order_type as type, b.table_id as "table", b.status, b.subtotal as items, b.discount, b.service_charge as service, b.per_head,
                         b.delivery_charge as delivery, b.tax, b.total, b.paid_total as paid, b.refunded_total as refunded, b.cashier_name as cashier, b.customer_phone as phone, b.customer_address as address
                    from public.bill_list b where b.business_date between $1 and $2 order by b.business_date, b.created_at, b.id$q$;
    when 'bill_items' then
      v_title := 'Sold items'; v_note := 'Void bills are left out.';
      v_cols := 'no:Bill no:text|day:Day:date|item:Item:text|category:Category:text|qty:Quantity:qty|amount:Amount:money|discount:Share of bill discount:money|cost:Food cost:money';
      v_sql := $q$select b.invoice_no as no, b.business_date as day, l.item, l.category, l.qty, l.amount, l.discount, l.cost
                    from private.sold_lines($1, $2) l join public.bills b on b.id = l.bill_id order by b.business_date, b.created_at, b.id$q$;
    when 'payments' then
      v_title := 'Payments'; v_cols := 'no:Bill no:text|day:Day:date|at:Time:time|kind:Kind:text|method:Method:text|amount:Amount:money|reference:Reference:text|by:Received by:text|shift:Shift:int';
      v_sql := $q$select b.invoice_no as no, p.business_date as day, p.created_at as at, case when p.adjustment_id is null then 'payment' else 'given back' end as kind, p.method, p.amount, p.reference, p.received_by_name as by, p.cash_session_id as shift
                    from public.payments p join public.bills b on b.id = p.bill_id where p.business_date between $1 and $2 order by p.created_at, p.id$q$;
    when 'adjustments' then
      v_title := 'Voids, refunds, discounts'; v_cols := 'no:Bill no:text|day:Day:date|at:Time:time|kind:Kind:text|amount:Amount:money|reason:Reason:text|note:Note:text|by:Asked by:text|approved:Approved by:text';
      v_sql := $q$select b.invoice_no as no, a.business_date as day, a.created_at as at, a.type as kind, a.amount, replace(a.reason_code, '_', ' ') as reason, a.reason_text as note, a.requested_by_name as by, a.approved_by_name as approved
                    from public.bill_adjustments a join public.bills b on b.id = a.bill_id where a.business_date between $1 and $2 order by a.created_at, a.id$q$;
    when 'shifts' then
      v_title := 'Cash shifts'; v_cols := 'id:Shift:int|till:Till:text|day:Day:date|status:Status:text|by:Opened by:text|opened:Opened:time|closed:Closed:time|opening:Opening cash:money|cash:Cash sales:money|refunds:Cash refunds:money|card:Card:money|online:Online:money|expenses:Expenses:money|suppliers:To suppliers:money|taken:Withdrawals:money|expected:Expected:money|counted:Counted:money|difference:Difference:money|note:Note:text';
      v_sql := $q$select s.id, t.name as till, s.business_date as day, s.status, s.opened_by_name as by, s.opened_at as opened, s.closed_at as closed, s.opening_cash as opening, s.cash_sales as cash, s.cash_refunds as refunds, s.card_sales as card,
                         s.online_sales as online, s.expenses, s.supplier_paid as suppliers, s.withdrawals as taken, s.expected_cash as expected, s.counted_cash as counted, s.difference, s.closing_note as note
                    from public.cash_sessions s join public.tills t on t.id = s.till_id where s.business_date between $1 and $2 order by s.id$q$;
    when 'expenses' then
      v_title := 'Expenses'; v_cols := 'day:Day:date|category:Category:text|amount:Amount:money|description:Description:text';
      v_sql := $q$select e.date as day, e.category, e.amount, e.description from public.expense_ledger e where e.deleted_at is null and e.date between $1::text and $2::text order by e.date, e.id$q$;
    when 'purchases' then
      v_title := 'Purchases'; v_cols := 'id:Delivery:int|day:Day:date|supplier:Supplier:text|invoice:Invoice:text|item:Ingredient:text|qty:Quantity:qty|unit:Unit:text|price:Price per unit:money|amount:Amount:money|expiry:Expiry:date|cancelled:Cancelled:text';
      v_sql := $q$select g.id, g.business_date as day, g.supplier_name as supplier, g.invoice_no as invoice, n.name as item, i.qty, n.unit, i.unit_price as price, i.amount, i.expiry_date as expiry, case when g.cancelled then 'yes' else '' end as cancelled
                    from public.goods_receipt_list g join public.goods_receipt_items i on i.goods_receipt_id = g.id join public.ingredients n on n.id = i.ingredient_id
                   where g.business_date between $1 and $2 order by g.id, i.line_no$q$;
    when 'stock_movements' then
      v_title := 'Stock movements'; v_cols := 'at:Time:time|day:Day:date|item:Ingredient:text|change:Change:qty|unit:Unit:text|kind:Kind:text|reason:Reason:text|cost:Cost per unit:money|by:By:text';
      v_sql := $q$select l.created_at as at, l.business_date as day, n.name as item, l.qty_delta as change, n.unit, replace(l.type, '_', ' ') as kind, l.reason, l.unit_cost as cost, l.user_name as by
                    from public.stock_ledger l join public.ingredients n on n.id = l.ingredient_id where l.business_date between $1 and $2 order by l.id$q$;
    when 'staff_payments' then
      v_title := 'Salaries and advances'; v_cols := 'day:Day:date|name:Name:text|kind:Kind:text|month:Month:month|amount:Amount:money|deducted:Advance deducted:money|method:Method:text|by:Paid by:text|note:Note:text';
      v_sql := $q$select s.business_date as day, e.name, replace(s.kind, '_', ' ') as kind, s.salary_month as month, s.amount, s.advance_deducted as deducted, s.method, s.paid_by_name as by, s.reason_text as note
                    from public.staff_payments s join public.employees e on e.id = s.employee_id where s.business_date between $1 and $2 order by s.id$q$;
    when 'menu' then
      v_title := 'Menu'; v_note := c_now; v_cols := 'kind:Kind:text|category:Category:text|name:Name:text|size:Size:text|price:Price:money|available:On sale:text';
      v_sql := $q$select 'item' as kind, i.cat as category, i.name, v.value ->> 'label' as size, coalesce((v.value ->> 'price')::numeric, i.price) as price, case when i.available then 'yes' else 'no' end as available
                    from public.menu_items i left join lateral jsonb_array_elements(case when jsonb_typeof(i.variants) = 'array' then i.variants else '[]' end) v on true where i.deleted_at is null and $1 <= $2
                  union all select 'deal', d.category, d.name, null, d.price, case when d.available then 'yes' else 'no' end from public.deals d where d.deleted_at is null
                  order by 1 desc, 2, 3, 5$q$;
    when 'stock' then
      v_title := 'Stock'; v_note := c_now; v_cols := 'name:Ingredient:text|category:Category:text|stock:In stock:qty|unit:Unit:text|min:Minimum:qty|cost:Average cost:money|value:Value:money|status:Status:text';
      v_sql := $q$select s.name, s.category, s.stock, s.unit, s.min_level as min, s.avg_cost as cost, round(s.stock * s.avg_cost, 2) as value, s.status from public.stock_levels s where s.active and $1 <= $2 order by s.name$q$;
    when 'suppliers' then
      v_title := 'Suppliers'; v_note := c_now; v_cols := 'name:Name:text|phone:Phone:text|address:Address:text|purchased:Purchased:money|paid:Paid:money|balance:You owe:money|last:Last payment:date';
      v_sql := $q$select s.name, s.phone, s.address, s.purchased, s.paid, s.balance, s.last_paid as last from public.supplier_accounts s where $1 <= $2 order by s.name$q$;
    else raise exception 'Unknown export';
  end case;

  execute 'select count(*), jsonb_agg(to_jsonb(q) order by q.rn) from (select x.*, row_number() over () as rn from (' || v_sql || ') x limit ' || (c_limit + 1) || ') q' into v_n, v_rows using p_from, p_to;
  if v_n > c_limit then raise exception 'These days have more than % lines. Choose fewer days.', c_limit; end if;
  perform public.write_audit(v_me.user_id, 'data_exported', p_what, '', jsonb_build_object('from', p_from, 'to', p_to, 'rows', v_n), private.request_ip());
  return jsonb_build_object('report', p_what, 'title', v_title, 'from', p_from, 'to', p_to, 'generated_at', now(),
    'notes', case when v_note is null then '[]'::jsonb else jsonb_build_array(v_note) end,
    'sections', jsonb_build_array(private.report_section(v_title, v_cols, v_rows, null)));
end;
$$;

-- ── 9. What the app and the Edge Function may call ─────────────────────────
create or replace function public.my_session(p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.my_session(p_device) $$;
create or replace function public.new_recovery_codes()
returns text[] language sql set search_path = '' as $$ select private.new_recovery_codes() $$;
create or replace function public.use_recovery_code(p_code text)
returns jsonb language sql set search_path = '' as $$ select private.use_recovery_code(p_code) $$;
create or replace function public.turn_off_two_factor(p_user uuid default null)
returns void language sql set search_path = '' as $$ select private.turn_off_two_factor(p_user) $$;
create or replace function public.list_sessions()
returns jsonb language sql stable set search_path = '' as $$ select private.list_sessions() $$;
create or replace function public.end_session(p_session uuid default null)
returns int language sql set search_path = '' as $$ select private.end_session(p_session) $$;
create or replace function public.wrong_code()
returns void language sql set search_path = '' as $$ select private.wrong_code() $$;
create or replace function public.backup_status()
returns jsonb language sql stable set search_path = '' as $$ select private.backup_status() $$;
create or replace function public.owner_export(p_what text, p_from date, p_to date)
returns jsonb language sql set search_path = '' as $$ select private.owner_export(p_what, p_from, p_to) $$;

do $$
declare
  f record;
  v_app text[] := array['my_session', 'new_recovery_codes', 'use_recovery_code', 'turn_off_two_factor', 'list_sessions', 'end_session', 'wrong_code', 'backup_status', 'owner_export'];
  v_policy text[] := array['session_ok'];
  v_server text[] := array['password_login_start', 'password_login_done', 'session_state_of'];
begin
  for f in select p.oid::regprocedure as sig, p.proname
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('private', 'public')
              and p.proname = any (v_app || v_policy || v_server || array['session_state', 'need_session', 'recovery_hash', 'failed_login_alert', 'backup_alert']) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname = any (v_app || v_policy) then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.proname = any (v_server) then execute format('grant execute on function %s to service_role', f.sig); end if;
  end loop;
end $$;
