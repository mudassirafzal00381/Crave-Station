-- 0025 — Offline billing: the one door for everything a device sends (Phase 10)
--
-- sync_push carries out one entry of a device. Online entries use it too, so
-- there is one way in. The work itself is still done by the functions of 0012,
-- 0019 and 0021, with all their checks.
--
-- For an entry made WITHOUT internet (offline = true):
--   * it is written with the time and in the name of the person who made it,
--     who must have signed in on that device (device_users). sync_log and the
--     audit log also say who was signed in when it arrived;
--   * the customer has already paid: a price, tax or menu item that changed in
--     the meantime does not stop it. The difference goes to the audit log and
--     the owner gets an alert;
--   * everything that needs a manager still needs a manager.

-- ── 1. Helpers ─────────────────────────────────────────────────────────────
create or replace function private.is_offline()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(current_setting('app.record_time', true), '') <> ''
$$;

-- A, B, ... Z, AA, AB, ...
create or replace function private.series_code(p_n int)
returns text language plpgsql immutable set search_path = '' as $$
declare n int := p_n; v text := '';
begin
  while n > 0 loop
    v := chr(65 + (n - 1) % 26) || v;
    n := (n - 1) / 26;
  end loop;
  return v;
end;
$$;

-- Remembers what was sold differently from today's menu; sync_push reports it.
create or replace function private.note_difference(p_text text, p_amount numeric)
returns void language plpgsql set search_path = '' as $$
begin
  perform set_config('app.sync_notes', (coalesce(nullif(current_setting('app.sync_notes', true), ''), '[]')::jsonb
                                        || jsonb_build_object('text', p_text, 'amount', p_amount))::text, true);
end;
$$;

-- One order line. Online: exactly price_line. Offline: what was sold is
-- recorded as it was sold, with the recipe data of today's menu where it fits.
create or replace function private.sold_line(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_price numeric := round((p ->> 'price')::numeric, 2); v_qty numeric := (p ->> 'qty')::numeric; v_name text := btrim(coalesce(p ->> 'name', ''));
begin
  if not private.is_offline() then return private.price_line(p); end if;
  if v_qty is null or v_qty <= 0 or v_qty > 999 or v_qty <> trunc(v_qty) or v_price is null or v_price < 0 or v_price > 1000000 or v_name = '' then
    raise exception 'Check the quantities and prices';
  end if;
  begin
    v := private.price_line(p - 'price');
    if (v ->> 'price')::numeric <> v_price then
      perform private.note_difference(format('%s × %s sold at %s, the menu says %s', v_qty, v ->> 'name', trim_scale(v_price), trim_scale((v ->> 'price')::numeric)),
                                      v_qty * (v_price - (v ->> 'price')::numeric));
    end if;
  exception when raise_exception then
    if not exists (select 1 from public.menu_items i where i.id = (p ->> 'itemId')::bigint)
       and not exists (select 1 from public.deals d where d.id = (p ->> 'dealId')::bigint) then raise; end if;
    perform private.note_difference(format('%s × %s sold at %s, not on the menu like this any more', v_qty, left(v_name, 120), trim_scale(v_price)), 0);
    v := jsonb_strip_nulls(jsonb_build_object('name', left(v_name, 200), 'desc', left(coalesce(p ->> 'desc', ''), 500), 'itemId', (p ->> 'itemId')::bigint,
           'dealId', (p ->> 'dealId')::bigint, 'size', left(p ->> 'size', 60),
           'modifiers', case when jsonb_typeof(p -> 'modifiers') = 'array' and jsonb_array_length(p -> 'modifiers') > 0 then p -> 'modifiers' end));
  end;
  return v || jsonb_build_object('qty', v_qty, 'price', v_price);
end;
$$;

-- The order number chosen by the device (bills made without internet name it
-- before the server knows the order), or a new one.
create or replace function private.new_order_id(p_id text, p_ms bigint)
returns text language sql immutable set search_path = '' as $$
  select case when p_id ~ '^ORD[0-9]{13}[A-Z]{1,3}$' then p_id else 'ORD' || p_ms end
$$;

-- The bill number of the device, only with the series of the device that sends it.
create or replace function private.checked_device_no(p_no text)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if p_no is null then return null; end if;
  if p_no !~ '^[A-Z]{1,3}-[0-9]{4,9}$' or split_part(p_no, '-', 1) is distinct from
     (select d.series from public.devices d where d.id = nullif(current_setting('app.device_id', true), '')::uuid) then
    raise exception 'This bill number does not belong to this device';
  end if;
  return p_no;
end;
$$;

-- The kitchen tickets of an order made offline. Already on paper: the queue does
-- not print it again. Older than an hour: the food is long gone from the kitchen.
-- (Also called when the order had arrived after all, but the device did not know.)
create or replace function private.paper_tickets(p_order_id text, p_at timestamptz, p_printed boolean, p_paper_no text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old boolean := p_at < now() - interval '1 hour';
begin
  if p_printed or v_old then
    update public.kitchen_prints q set printed_at = p_at, claimed_at = p_at, printer_device = case when p_printed then p_device else 'Not printed (no internet)' end
     where q.printed_at is null and q.kind = 'kot' and q.ticket_id in (select t.id from public.kitchen_tickets t where t.order_id = p_order_id);
  end if;
  update public.kitchen_tickets t
     set note = left(concat_ws(' · ', nullif(t.note, ''), case when p_printed then 'sent without internet as ' || left(p_paper_no, 20) end), 400)
   where t.order_id = p_order_id and p_printed;
  if v_old then
    update public.kitchen_tickets t set status = 'served', started_at = p_at, ready_at = p_at, served_at = p_at
     where t.order_id = p_order_id and t.status = 'new';
    perform private.order_follows_tickets(p_order_id);
  end if;
end;
$$;

-- ── 2. The functions of 0012 and 0019, with these helpers ──────────────────
do $$
declare x record; v_oid oid; v_def text; v_new text;
begin
  for x in select * from (values
    ('create_order', 'private.price_line(l.j)', 'private.sold_line(l.j)'),
    ('create_order', $q$values ('ORD' || v_ms,$q$, $q$values (private.new_order_id(p_order ->> 'id', v_ms),$q$),
    ('create_order', $q$to_char(now() at time zone v_tz$q$, $q$to_char(private.record_time() at time zone v_tz$q$),
    ('create_bill', 'insert into public.bills (invoice_no,', 'insert into public.bills (id, device_no, synced_at, invoice_no,'),
    -- The key is also the id of the bill: the device can print and open it at once.
    ('create_bill', $q$values (to_char(v_date, 'YYYYMMDD')$q$,
      $q$values (p_key, private.checked_device_no(p_bill ->> 'device_no'), case when private.is_offline() then now() end, to_char(v_date, 'YYYYMMDD')$q$),
    ('create_bill', 'select * into v_set from public.business_settings b where b.id = 1;',
      $q$select * into v_set from public.business_settings b where b.id = 1;
  -- The receipt is already printed with the rates of that moment.
  if private.is_offline() and p_bill ->> 'tax_percent' is not null and p_bill ->> 'service_charge_percent' is not null then
    if (p_bill ->> 'tax_percent')::numeric not between 0 and 100 or (p_bill ->> 'service_charge_percent')::numeric not between 0 and 100 then raise exception 'Check the tax'; end if;
    if (v_set.tax_percent, v_set.service_charge_percent) is distinct from ((p_bill ->> 'tax_percent')::numeric(5,2), (p_bill ->> 'service_charge_percent')::numeric(5,2)) then
      perform private.note_difference(format('tax %s%% and service charge %s%% on the receipt, now %s%% and %s%%', p_bill ->> 'tax_percent', p_bill ->> 'service_charge_percent',
                                             trim_scale(v_set.tax_percent), trim_scale(v_set.service_charge_percent)), 0);
    end if;
    v_set.tax_percent := (p_bill ->> 'tax_percent')::numeric;
    v_set.service_charge_percent := (p_bill ->> 'service_charge_percent')::numeric;
  end if;$q$),
    -- An approval belongs to whoever is signed in, also for an entry of somebody else.
    ('use_approval', 'a.requested_by = auth.uid()', $q$a.requested_by = coalesce(nullif(current_setting('app.synced_by', true), '')::uuid, auth.uid())$q$)
  ) v(fn, old_text, new_text) loop
    select p.oid into strict v_oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = x.fn;
    v_def := pg_get_functiondef(v_oid);
    v_new := replace(v_def, x.old_text, x.new_text);
    if v_new = v_def then raise exception 'private.%: "%" not found', x.fn, x.old_text; end if;
    execute v_new;
  end loop;
end $$;

-- ── 3. Devices ─────────────────────────────────────────────────────────────
-- Called after every sign-in and start with internet. last_no: the highest bill
-- number of this device, in case the device has lost its own counter.
create or replace function private.register_device(p_device_id uuid, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager', 'cashier', 'kitchen'); d public.devices; v_name text := left(btrim(coalesce(p_name, '')), 200);
begin
  if p_device_id is null then raise exception 'Device number is missing'; end if;
  perform private.begin_billing(v_name);
  insert into public.devices (id, series, name)
  select p_device_id, private.series_code((select count(*)::int + 1 from public.devices)), v_name
   where not exists (select 1 from public.devices x where x.id = p_device_id);
  update public.devices x set name = v_name, last_seen_at = now() where x.id = p_device_id returning * into d;
  insert into public.device_users (device_id, user_id) values (p_device_id, v_me.user_id)
    on conflict (device_id, user_id) do update set last_sign_in = now();
  return jsonb_build_object('series', d.series, 'now', now(),
    'last_no', (select coalesce(max(split_part(b.device_no, '-', 2)::bigint), 0) from public.bills b where b.device_no like d.series || '-%'));
end;
$$;

-- For the manager: every device, its last bill number and numbers that never
-- arrived (a lost or removed offline bill, or one that still waits on the device).
create or replace function private.list_devices()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.caller_can('cash_review');
  return (select coalesce(jsonb_agg(jsonb_build_object('series', d.series, 'name', d.name, 'last_seen_at', d.last_seen_at, 'last_no', n.last, 'bills', n.bills,
                                                       'missing', n.missing) order by length(d.series), d.series), '[]'::jsonb)
            from public.devices d
            cross join lateral (
              with x as (select split_part(b.device_no, '-', 2)::bigint as no from public.bills b where b.device_no like d.series || '-%')
              select (select coalesce(max(x.no), 0) from x) as last, (select count(*) from x) as bills,
                     (select coalesce(jsonb_agg(d.series || '-' || lpad(m.g::text, greatest(4, length(m.g::text)), '0') order by m.g), '[]'::jsonb)
                        from (select g from generate_series(1, (select coalesce(max(x.no), 0) from x)) g
                               where not exists (select 1 from x where x.no = g) order by g limit 50) m) as missing) n);
end;
$$;

-- ── 4. One entry of a device ───────────────────────────────────────────────
-- p: { key, kind, device_id, device, offline, made_at, made_by, approval, data }
-- data: order   → create_order's p_order, with id and printed (the kitchen has
--                 its paper ticket), paper_no (the number on it)
--       bill    → create_bill's p_bill, with device_no, tax_percent,
--                 service_charge_percent and payments (null = pay later)
--       payment → { bill_id, payments }
--       cash    → add_cash_movement's p_movement
--       shift   → { opening, note }
-- Returns the order, the bill, or { id }. The same key again changes nothing
-- and returns the same thing.
create or replace function private.sync_push(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier');
  v_key uuid := (p ->> 'key')::uuid; v_kind text := p ->> 'kind'; v_data jsonb := coalesce(p -> 'data', '{}'::jsonb);
  v_dev uuid := (p ->> 'device_id')::uuid; v_name text := left(coalesce(p ->> 'device', ''), 200);
  v_offline boolean := coalesce((p ->> 'offline')::boolean, false); v_approval uuid := (p ->> 'approval')::uuid;
  v_by uuid := coalesce((p ->> 'made_by')::uuid, v_me.user_id); v_at timestamptz := now();
  v_claims text := current_setting('request.jwt.claims', true); v_sub text := current_setting('request.jwt.claim.sub', true);
  v_log public.sync_log; v_new boolean; v_out jsonb; v_notes jsonb; v_number text; v_diff numeric;
begin
  if v_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(v_name);
  if not exists (select 1 from public.devices d where d.id = v_dev) then raise exception 'This device is not known yet. Sign in again.'; end if;
  if v_offline then v_at := least(greatest(coalesce((p ->> 'made_at')::timestamptz, now()), now() - interval '30 days'), now()); end if;
  if v_by <> v_me.user_id then
    if not exists (select 1 from public.device_users u where u.device_id = v_dev and u.user_id = v_by) then
      raise exception 'This person has never signed in on this device' using errcode = '42501';
    end if;
    -- An account that was switched off in the meantime cannot write any more.
    if not exists (select 1 from public.profiles q where q.user_id = v_by and q.active) then
      perform private.note_difference('made by ' || (select private.display_name(q) from public.profiles q where q.user_id = v_by) || ', whose account is switched off', 0);
      v_by := v_me.user_id;
    end if;
  end if;

  insert into public.sync_log (idempotency_key, kind, device_id, made_by, made_at, offline, synced_by)
  values (v_key, v_kind, v_dev, v_by, v_at, v_offline, v_me.user_id)
  on conflict (idempotency_key) do nothing;
  v_new := found;

  if v_new then
    -- From here on as the person who made it, at the time it was made.
    perform set_config('app.device_id', v_dev::text, true), set_config('app.synced_by', v_me.user_id::text, true);
    if v_offline then perform set_config('app.record_time', v_at::text, true); end if;
    if v_by <> v_me.user_id then
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_by, 'role', 'authenticated')::text, true);
      if coalesce(v_sub, '') <> '' then perform set_config('request.jwt.claim.sub', v_by::text, true); end if;
      if auth.uid() is distinct from v_by then raise exception 'Could not write in the name of this person'; end if;
    end if;

    case v_kind
      when 'order' then
        v_out := private.create_order(v_key, v_data, v_name);
        if v_offline then perform private.paper_tickets(v_out ->> 'id', v_at, coalesce((v_data ->> 'printed')::boolean, false), v_data ->> 'paper_no', v_name); end if;
      when 'bill' then
        v_out := private.create_bill(v_key, v_data, case when jsonb_typeof(v_data -> 'payments') = 'array' then v_data -> 'payments' end, v_approval, v_name);
      when 'payment' then
        v_out := private.pay_bill(v_key, (v_data ->> 'bill_id')::uuid, v_data -> 'payments', v_name);
      when 'cash' then
        perform private.add_cash_movement(v_key, v_data, v_approval, v_name);
      when 'shift' then
        perform private.open_shift(v_key, (v_data ->> 'opening')::numeric, v_data ->> 'note', v_name);
      else raise exception 'Unknown entry';
    end case;

    if v_by <> v_me.user_id then
      perform set_config('request.jwt.claims', v_claims, true);
      if coalesce(v_sub, '') <> '' then perform set_config('request.jwt.claim.sub', v_sub, true); end if;
    end if;
    v_notes := coalesce(nullif(current_setting('app.sync_notes', true), ''), '[]')::jsonb;
    perform set_config('app.record_time', '', true), set_config('app.device_id', '', true), set_config('app.synced_by', '', true), set_config('app.sync_notes', '', true);

    if v_offline then
      v_number := coalesce(v_out ->> 'device_no', v_out ->> 'id', v_kind);
      perform public.write_audit(v_me.user_id, 'offline_entry', case v_kind when 'order' then 'orders' when 'cash' then 'cash_movements' when 'shift' then 'cash_sessions' else 'bills' end,
        coalesce(v_out ->> 'id', v_key::text),
        jsonb_build_object('name', v_number, 'key', v_key, 'made_at', v_at, 'made_by', v_by, 'device_id', v_dev, 'differences', v_notes), private.request_ip());
      if jsonb_array_length(v_notes) > 0 then
        select coalesce(sum((n ->> 'amount')::numeric), 0) into v_diff from jsonb_array_elements(v_notes) n;
        insert into public.owner_alerts (kind, device_id, amount, message)
        values ('offline_price', v_dev, v_diff, left('Made without internet (' || v_number || '): '
                || (select string_agg(n ->> 'text', '; ') from jsonb_array_elements(v_notes) n), 1000));
      end if;
    end if;
  else
    -- Already here: the answer got lost on the way. Nothing is done again.
    select * into v_log from public.sync_log l where l.idempotency_key = v_key;
    if v_log.kind is distinct from v_kind or v_log.device_id <> v_dev then raise exception 'Request key already used' using errcode = '42501'; end if;
    if v_kind = 'order' and not v_log.offline and coalesce((v_data ->> 'printed')::boolean, false) then
      perform private.paper_tickets(o.id, now(), true, v_data ->> 'paper_no', v_name) from public.orders o where o.idempotency_key = v_key;
    end if;
    v_out := case v_kind when 'order' then (select to_jsonb(o) from public.orders o where o.idempotency_key = v_key)
                         when 'bill' then private.bill_json(v_key)
                         when 'payment' then private.bill_json((v_data ->> 'bill_id')::uuid) end;
  end if;
  return coalesce(v_out, jsonb_build_object('id', v_key));
end;
$$;

-- An offline entry the server refuses and that really must not be sent: only a
-- manager, with a reason. Everything that was in it stays in the audit log and
-- the owner gets an alert.
create or replace function private.remove_offline_entry(p jsonb, p_number text, p_amount numeric, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller_can('cash_review'); v_text text; v_dev uuid := (p ->> 'device_id')::uuid; v_key text := (p ->> 'key')::uuid::text; v_by text;
begin
  if v_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p ->> 'device');
  if exists (select 1 from public.sync_log l where l.idempotency_key = v_key::uuid) then raise exception 'This entry has already arrived. Send it again instead.'; end if;
  if not exists (select 1 from public.devices d where d.id = v_dev) then raise exception 'This device is not known yet. Sign in again.'; end if;
  -- The same request again.
  if exists (select 1 from public.audit_log a where a.table_name = 'sync_log' and a.record_id = v_key and a.action = 'offline_entry_removed') then return; end if;
  v_text := btrim(coalesce(p_reason, ''));
  if v_text = '' or length(v_text) > 300 then raise exception 'Write the reason'; end if;
  select private.display_name(q) into v_by from public.profiles q where q.user_id = (p ->> 'made_by')::uuid;
  perform public.write_audit(v_me.user_id, 'offline_entry_removed', 'sync_log', v_key,
    jsonb_build_object('name', left(p_number, 60), 'reason', v_text, 'entry', p), private.request_ip());
  insert into public.owner_alerts (kind, device_id, amount, message)
  values ('offline_removed', v_dev, round(coalesce(p_amount, 0), 2),
          left(format('%s removed an entry that was never sent: %s, %s, made by %s. Reason: %s', private.display_name(v_me), left(p_number, 60), trim_scale(round(coalesce(p_amount, 0), 2)),
                      coalesce(v_by, 'unknown'), v_text), 1000));
end;
$$;

-- ── 5. What the app may call ───────────────────────────────────────────────
create or replace function public.register_device(p_device_id uuid, p_name text default '')
returns jsonb language sql set search_path = '' as $$ select private.register_device(p_device_id, p_name) $$;
create or replace function public.list_devices()
returns jsonb language sql stable set search_path = '' as $$ select private.list_devices() $$;
create or replace function public.sync_push(p_entry jsonb)
returns jsonb language sql set search_path = '' as $$ select private.sync_push(p_entry) $$;
create or replace function public.remove_offline_entry(p_entry jsonb, p_number text, p_amount numeric, p_reason text)
returns void language sql set search_path = '' as $$ select private.remove_offline_entry(p_entry, p_number, p_amount, p_reason) $$;

do $$
declare
  f record;
  v_app text[] := array['register_device', 'list_devices', 'sync_push', 'remove_offline_entry'];
begin
  for f in select p.oid::regprocedure as sig, p.proname
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('private', 'public')
              and p.proname = any (v_app || array['is_offline', 'series_code', 'note_difference', 'sold_line', 'new_order_id', 'checked_device_no', 'paper_tickets']) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname = any (v_app) then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
