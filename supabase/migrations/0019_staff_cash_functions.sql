-- 0019 — Permissions, cash shifts and staff records: the only way to write them (Phase 7)
--
-- Same rules as 0012 and 0017: private.* does the work and checks the
-- permission, public.* are the wrappers the app calls, and a repeated request
-- (same key) changes nothing.

-- ── 1. Permissions in the functions that exist already ─────────────────────
create or replace function private.caller_can(p_permission text)
returns public.profiles language plpgsql stable security definer set search_path = '' as $$
declare v public.profiles;
begin
  select * into v from public.profiles p where p.user_id = auth.uid() and p.active;
  if v.user_id is null or not private.can(p_permission) then
    raise exception 'Not allowed for your role' using errcode = '42501';
  end if;
  return v;
end;
$$;

-- Their bodies stay as 0012, 0015 and 0017 wrote them; only the first check
-- changes from a fixed list of roles to role_permissions.
do $$
declare x record; f record; v_def text; v_new text; v_n int;
begin
  for x in select * from (values
      ('create_order', $q$'orders'$q$), ('cancel_order_items', $q$'orders'$q$), ('create_bill', $q$'orders'$q$), ('pay_bill', $q$'orders'$q$),
      ('void_bill', $q$'orders'$q$), ('refund_bill', $q$'orders'$q$),
      ('day_summary', $q$'reports'$q$), ('close_day', $q$'reports'$q$),
      ('save_ingredient', $q$'stock'$q$), ('save_recipe', $q$'recipes'$q$),
      ('import_stock_file', $q$case when p_kind = 'recipes' then 'recipes' else 'stock' end$q$),
      ('save_supplier', $q$'purchases'$q$), ('create_purchase_order', $q$'purchases'$q$), ('finish_purchase_order', $q$'purchases'$q$),
      ('receive_goods', $q$'purchases'$q$), ('cancel_goods_receipt', $q$'purchases'$q$),
      ('list_loss_items', $q$'losses'$q$), ('record_stock_loss', $q$'losses'$q$),
      ('start_stocktake', $q$'stock'$q$), ('save_stock_counts', $q$'stock'$q$), ('close_stocktake', $q$'stock'$q$), ('cancel_stocktake', $q$'stock'$q$),
      ('stock_report', $q$'costs'$q$)) v(fn, perm) loop
    v_n := 0;
    for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = x.fn loop
      v_def := pg_get_functiondef(f.oid);
      v_new := regexp_replace(v_def, 'private\.caller\([^)]*\)', 'private.caller_can(' || x.perm || ')');
      if v_new = v_def then raise exception 'private.% has no role check to replace', x.fn; end if;
      execute v_new;
      v_n := v_n + 1;
    end loop;
    if v_n <> 1 then raise exception 'private.%: % functions found, 1 expected', x.fn, v_n; end if;
  end loop;
end $$;

create or replace function private.set_role_permission(p_role text, p_permission text, p_allowed boolean, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.caller('owner');
  perform set_config('app.device', left(coalesce(p_device, ''), 200), true);
  update public.role_permissions r set allowed = coalesce(p_allowed, false)
   where r.role = p_role and r.permission = p_permission and r.allowed is distinct from coalesce(p_allowed, false);
  if not found and not exists (select 1 from public.role_permissions r where r.role = p_role and r.permission = p_permission) then
    raise exception 'Permission not found';
  end if;
end;
$$;

-- ── 2. Tills and the open shift ────────────────────────────────────────────
create or replace function private.till_of(p_device text)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select d.till_id from public.device_tills d join public.tills t on t.id = d.till_id and t.active where d.device = btrim(p_device)),
                  (select min(t.id) from public.tills t where t.active))
$$;

-- The open shift of the till this request comes from (app.device is set by begin_billing).
create or replace function private.need_shift()
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare v_till bigint := private.till_of(current_setting('app.device', true)); v_id bigint;
begin
  select s.id into v_id from public.cash_sessions s where s.till_id = v_till and s.status = 'open';
  if v_id is null then
    raise exception 'No shift is open on %. Open the shift first.', coalesce((select t.name from public.tills t where t.id = v_till), 'this till')
      using hint = 'shift_required';
  end if;
  return v_id;
end;
$$;

-- No order and no payment without an open shift. (A row written without a
-- signed-in user, for example by a migration, belongs to no shift.)
create or replace function private.order_needs_shift()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then perform private.need_shift(); end if;
  return new;
end;
$$;
create trigger needs_shift before insert on public.orders for each row execute function private.order_needs_shift();

create or replace function private.payment_to_shift()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.cash_session_id := case when auth.uid() is null then null else private.need_shift() end;
  return new;
end;
$$;
create trigger to_shift before insert on public.payments for each row execute function private.payment_to_shift();

-- The day is closed only when every shift of it has been counted.
create or replace function private.day_needs_counts()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  select string_agg(t.name || ' (' || s.opened_by_name || ')', ', ') into v
    from public.cash_sessions s join public.tills t on t.id = s.till_id where s.status = 'open' and s.business_date <= new.business_date;
  if v is not null then raise exception 'Close the open shift first: %', v; end if;
  return new;
end;
$$;
create trigger needs_counts before insert on public.day_closes for each row execute function private.day_needs_counts();

-- expected = opening + cash sales - cash refunds - expenses - cash to suppliers - withdrawals
create or replace function private.shift_figures(p_id bigint)
returns table (cash_sales numeric, cash_refunds numeric, card_sales numeric, online_sales numeric, expenses numeric, supplier_paid numeric,
               withdrawals numeric, expected_cash numeric)
language sql stable security definer set search_path = '' as $$
  select f.*, s.opening_cash + f.cash_sales - f.cash_refunds - f.expenses - f.supplier_paid - f.withdrawals
    from public.cash_sessions s
    cross join lateral (
      select p.cash_sales, p.cash_refunds, p.card_sales, p.online_sales, m.expenses, m.supplier_paid, m.withdrawals
        from (select coalesce(sum(x.amount) filter (where x.method = 'cash' and x.amount > 0), 0) as cash_sales,
                     coalesce(-sum(x.amount) filter (where x.method = 'cash' and x.amount < 0), 0) as cash_refunds,
                     coalesce(sum(x.amount) filter (where x.method = 'card'), 0) as card_sales,
                     coalesce(sum(x.amount) filter (where x.method not in ('cash', 'card')), 0) as online_sales
                from public.payments x where x.cash_session_id = s.id) p,
             (select coalesce(sum(x.amount) filter (where x.kind = 'expense'), 0) as expenses,
                     coalesce(sum(x.amount) filter (where x.kind = 'supplier'), 0) as supplier_paid,
                     coalesce(sum(x.amount) filter (where x.kind in ('withdrawal', 'drop')), 0) as withdrawals
                from public.cash_movements x where x.cash_session_id = s.id) m
    ) f
   where s.id = p_id
$$;

-- What the till screen may show. Expected cash is not part of it: whoever
-- counts must not know it before.
create or replace function private.current_shift(p_device text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager', 'cashier'); v_till bigint := private.till_of(p_device);
begin
  return jsonb_build_object(
    'till_id', v_till, 'till', (select t.name from public.tills t where t.id = v_till),
    'shift', (select jsonb_build_object('id', s.id, 'opened_by', s.opened_by, 'opened_by_name', s.opened_by_name, 'opened_at', s.opened_at,
                       'opening_cash', s.opening_cash, 'business_date', s.business_date,
                       'can_close', s.opened_by = v_me.user_id or private.can('cash_review'))
                from public.cash_sessions s where s.till_id = v_till and s.status = 'open'),
    -- The own shift left open on another till.
    'elsewhere', (select t.name from public.cash_sessions s join public.tills t on t.id = s.till_id
                   where s.opened_by = v_me.user_id and s.status = 'open' and s.till_id <> v_till));
end;
$$;

create or replace function private.open_shift(p_key uuid, p_opening numeric, p_note text, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller_can('cash'); v_till bigint; v_id bigint; v_who text;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  select s.id into v_id from public.cash_sessions s where s.idempotency_key = p_key;
  if v_id is not null then return v_id; end if;
  if p_opening is null or p_opening < 0 then raise exception 'Enter the opening cash (0 if the drawer is empty)'; end if;
  v_till := private.till_of(p_device);
  if v_till is null then raise exception 'There is no till yet'; end if;
  select s.opened_by_name into v_who from public.cash_sessions s where s.till_id = v_till and s.status = 'open';
  if v_who is not null then raise exception 'This till already has an open shift (%)', v_who; end if;
  select t.name into v_who from public.cash_sessions s join public.tills t on t.id = s.till_id where s.opened_by = v_me.user_id and s.status = 'open';
  if v_who is not null then raise exception 'You still have an open shift on %. Close it first.', v_who; end if;
  insert into public.cash_sessions (till_id, business_date, opened_by, opened_by_name, opening_cash, opening_note, device, idempotency_key)
  values (v_till, private.current_business_date(), v_me.user_id, private.display_name(v_me), round(p_opening, 2),
          left(btrim(coalesce(p_note, '')), 300), left(coalesce(p_device, ''), 200), p_key) returning id into v_id;
  return v_id;
end;
$$;

-- ── 3. Cash that leaves the drawer ─────────────────────────────────────────
create or replace function private.add_expense(p_category text, p_amount numeric, p_text text, p_meta jsonb)
returns bigint language sql security definer set search_path = '' as $$
  insert into public.expense_ledger (date, category, amount, description, meta, updated_at)
  values (private.current_business_date()::text, p_category, p_amount, p_text, p_meta, null) returning id
$$;

-- One row in the open shift of this till; returns its id.
create or replace function private.take_cash(
  p_key uuid, p_me public.profiles, p_kind text, p_amount numeric, p_category text, p_text text, p_boss public.profiles,
  p_expense bigint, p_supplier_payment bigint, p_reversal_of bigint)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_shift bigint := private.need_shift(); v_id bigint;
begin
  if p_amount > 0 and p_amount > (select f.expected_cash from private.shift_figures(v_shift) f) then
    raise exception 'There is not that much cash in the till';
  end if;
  insert into public.cash_movements (cash_session_id, kind, amount, category, reason_text, approved_by, approved_by_name, expense_id, supplier_payment_id,
                                     reversal_of, created_by, created_by_name, business_date, device, idempotency_key)
  values (v_shift, p_kind, p_amount, coalesce(p_category, ''), left(p_text, 300), p_boss.user_id, coalesce(private.display_name(p_boss), ''), p_expense,
          p_supplier_payment, p_reversal_of, p_me.user_id, private.display_name(p_me), private.current_business_date(),
          left(coalesce(current_setting('app.device', true), ''), 200), p_key) returning id into v_id;
  return v_id;
end;
$$;

-- p: { kind: expense | withdrawal | drop, amount, category (expense), reason }
-- A withdrawal (owner takes cash) and a drop (safe or bank) need an approval of
-- action 'withdrawal' for the shift id.
create or replace function private.add_cash_movement(p_key uuid, p jsonb, p_approval uuid, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller_can('cash');
  v_boss public.profiles; v_id bigint; v_expense bigint; v_kind text := p ->> 'kind'; v_amount numeric := round((p ->> 'amount')::numeric, 2);
  v_text text; v_category text := btrim(coalesce(p ->> 'category', ''));
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  select m.id into v_id from public.cash_movements m where m.idempotency_key = p_key;
  if v_id is not null then return v_id; end if;
  if v_kind is null or v_kind not in ('expense', 'withdrawal', 'drop') then raise exception 'Choose what the cash is for'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Enter the amount'; end if;
  v_text := private.need_text(p ->> 'reason', 'Write the reason');
  if v_kind = 'expense' then
    v_category := left(private.need_text(v_category, 'Choose the category'), 60);
    v_expense := private.add_expense(v_category, v_amount, v_text, jsonb_build_object('source', 'till', 'shift', private.need_shift()));
  else
    v_category := '';
    v_boss := private.use_approval(p_approval, 'withdrawal', private.need_shift()::text, v_amount);
  end if;
  return private.take_cash(p_key, v_me, v_kind, v_amount, v_category, v_text, v_boss, v_expense, null, null);
end;
$$;

-- Entered by mistake: the same amount comes back as a minus row, while the shift is open.
create or replace function private.reverse_cash_movement(p_id bigint, p_reason text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller_can('cash_review'); m public.cash_movements; v_text text; v_expense bigint;
begin
  perform private.begin_billing(p_device);
  select * into m from public.cash_movements x where x.id = p_id and x.reversal_of is null;
  if m.id is null then raise exception 'Entry not found'; end if;
  if exists (select 1 from public.cash_movements x where x.reversal_of = p_id) then return; end if;
  if m.kind = 'supplier' then raise exception 'Cancel this payment on the supplier''s page'; end if;
  if exists (select 1 from public.staff_payments s where s.expense_id = m.expense_id) then raise exception 'Cancel this payment on the Staff page'; end if;
  if m.cash_session_id <> private.need_shift() then raise exception 'This shift is closed and cannot change'; end if;
  v_text := private.need_text(p_reason, 'Write the reason');
  if m.expense_id is not null then
    v_expense := private.add_expense(m.category, -m.amount, v_text, jsonb_build_object('source', 'till', 'reversal_of', m.expense_id));
  end if;
  perform private.take_cash(gen_random_uuid(), v_me, m.kind, -m.amount, m.category, v_text, v_me, v_expense, null, m.id);
end;
$$;

-- From 0017; new: from_till, which takes the cash out of the open shift.
create or replace function private.pay_supplier(p_key uuid, p jsonb, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller_can('purchases');
  v_id bigint; v_amount numeric := round((p ->> 'amount')::numeric, 2); v_supplier bigint := (p ->> 'supplier_id')::bigint;
  v_receipt bigint := (p ->> 'receipt_id')::bigint; r public.goods_receipt_list; v_till boolean := coalesce((p ->> 'from_till')::boolean, false);
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  select x.id into v_id from public.supplier_payments x where x.idempotency_key = p_key;
  if v_id is not null then return v_id; end if;
  if not exists (select 1 from public.suppliers s where s.id = v_supplier) then raise exception 'Choose the supplier'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Enter the amount'; end if;
  if coalesce(p ->> 'method', '') not in ('cash', 'bank', 'easypaisa', 'jazzcash', 'cheque') then raise exception 'Choose how it was paid'; end if;
  if v_till and p ->> 'method' <> 'cash' then raise exception 'Only cash can be paid from the till'; end if;
  if v_receipt is not null then
    select * into r from public.goods_receipt_list x where x.id = v_receipt and x.supplier_id = v_supplier;
    if r.id is null then raise exception 'Receipt not found'; end if;
    if r.cancelled then raise exception 'This receipt is cancelled'; end if;
    if v_amount > r.due then raise exception 'Only % is due on this receipt', r.due; end if;
  end if;
  insert into public.supplier_payments (supplier_id, goods_receipt_id, amount, method, reference, reason_text, from_till, paid_by, paid_by_name, business_date, idempotency_key, device)
  values (v_supplier, v_receipt, v_amount, p ->> 'method', left(btrim(coalesce(p ->> 'reference', '')), 100), left(btrim(coalesce(p ->> 'note', '')), 300), v_till,
          v_me.user_id, private.display_name(v_me), private.current_business_date(), p_key, left(coalesce(p_device, ''), 200)) returning id into v_id;
  if v_till then
    perform private.take_cash(gen_random_uuid(), v_me, 'supplier', v_amount, '', 'Paid to ' || (select s.name from public.suppliers s where s.id = v_supplier),
                              null, null, v_id, null);
  end if;
  return v_id;
end;
$$;

create or replace function private.reverse_supplier_payment(p_id bigint, p_reason text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller_can('purchases'); x public.supplier_payments; v_reason text; v_id bigint;
begin
  perform private.begin_billing(p_device);
  select * into x from public.supplier_payments q where q.id = p_id and q.reversal_of is null;
  if x.id is null then raise exception 'Payment not found'; end if;
  if exists (select 1 from public.supplier_payments q where q.reversal_of = p_id) then return; end if;
  v_reason := private.need_text(p_reason, 'Write the reason');
  insert into public.supplier_payments (supplier_id, goods_receipt_id, amount, method, reference, reason_text, from_till, reversal_of, paid_by, paid_by_name, business_date, idempotency_key, device)
  values (x.supplier_id, x.goods_receipt_id, -x.amount, x.method, x.reference, v_reason, x.from_till, x.id, v_me.user_id, private.display_name(v_me),
          private.current_business_date(), gen_random_uuid(), left(coalesce(p_device, ''), 200)) returning id into v_id;
  -- The cash goes back into the shift that is open now.
  if x.from_till then
    perform private.take_cash(gen_random_uuid(), v_me, 'supplier', -x.amount, '', v_reason, null, null, v_id,
                              (select m.id from public.cash_movements m where m.supplier_payment_id = x.id));
  end if;
end;
$$;

-- ── 4. Closing, sign-off, owner alerts, daily summary ──────────────────────
-- One shift as the screens show it. Nothing about expected cash while it runs,
-- except for who may review (p_live).
create or replace function private.shift_json(p_id bigint, p_live boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select (to_jsonb(s) - 'idempotency_key') || jsonb_build_object('till', t.name)
         || case when s.status = 'open' and p_live then (select to_jsonb(f) from private.shift_figures(s.id) f) else '{}'::jsonb end
         || jsonb_build_object('reviewed_by_name', r.reviewed_by_name, 'reviewed_at', r.reviewed_at, 'review_note', coalesce(r.reason_text, ''))
    from public.cash_sessions s join public.tills t on t.id = s.till_id left join public.cash_session_reviews r on r.cash_session_id = s.id
   where s.id = p_id
$$;

-- p_counts (optional): { "5000": 2, "1000": 3, ... } notes and coins; must add up to p_counted.
create or replace function private.close_shift(p_id bigint, p_counted numeric, p_counts jsonb, p_note text, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller('owner', 'manager', 'cashier');
  s public.cash_sessions; f record; v_diff numeric; v_limit numeric; v_sum numeric; v_counted numeric := round(p_counted, 2);
begin
  perform private.begin_billing(p_device);
  select * into s from public.cash_sessions x where x.id = p_id;
  if s.id is null or not (s.opened_by = v_me.user_id or private.can('cash_review')) then
    raise exception 'Only % or a manager can close this shift', coalesce(s.opened_by_name, 'its cashier') using errcode = '42501';
  end if;
  if s.status = 'closed' then
    -- The same request again (its answer got lost).
    if s.closed_by = v_me.user_id and s.counted_cash = v_counted then return private.shift_json(p_id, false); end if;
    raise exception 'This shift is already closed';
  end if;
  if v_counted is null or v_counted < 0 then raise exception 'Count the cash and enter the amount'; end if;
  if p_counts is not null and p_counts <> '{}'::jsonb then
    if jsonb_typeof(p_counts) <> 'object' or exists (select 1 from jsonb_each_text(p_counts) e where e.key !~ '^[1-9][0-9]{0,3}$' or e.value !~ '^[0-9]{1,6}$') then
      raise exception 'Check the number of notes';
    end if;
    select sum(e.key::numeric * e.value::numeric) into v_sum from jsonb_each_text(p_counts) e;
    if v_sum <> v_counted then raise exception 'The notes add up to %, not %', v_sum, v_counted; end if;
  end if;
  select * into f from private.shift_figures(p_id);
  v_diff := v_counted - f.expected_cash;
  select b.cash_shortage_limit into v_limit from public.business_settings b where b.id = 1;
  update public.cash_sessions x
     set status = 'closed', cash_sales = f.cash_sales, cash_refunds = f.cash_refunds, card_sales = f.card_sales, online_sales = f.online_sales,
         expenses = f.expenses, supplier_paid = f.supplier_paid, withdrawals = f.withdrawals, expected_cash = f.expected_cash,
         counted_cash = v_counted, difference = v_diff, denominations = nullif(p_counts, '{}'::jsonb), closing_note = left(btrim(coalesce(p_note, '')), 300),
         flagged = -v_diff > v_limit, closed_by = v_me.user_id, closed_by_name = private.display_name(v_me), closed_at = now()
   where x.id = p_id;
  if -v_diff > v_limit then
    insert into public.owner_alerts (kind, cash_session_id, amount, message)
    values ('cash_shortage', p_id, -v_diff,
            format('%s closed short by %s on %s: expected %s, counted %s', s.opened_by_name, -v_diff, s.business_date, f.expected_cash, v_counted));
  end if;
  return private.shift_json(p_id, false);
end;
$$;

create or replace function private.review_shift(p_id bigint, p_note text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller_can('cash_review'); s public.cash_sessions;
begin
  perform private.begin_billing(p_device);
  select * into s from public.cash_sessions x where x.id = p_id;
  if s.id is null then raise exception 'Shift not found'; end if;
  if s.status <> 'closed' then raise exception 'The shift has to be closed first'; end if;
  if exists (select 1 from public.cash_session_reviews r where r.cash_session_id = p_id) then return; end if;
  if v_me.role <> 'owner' and v_me.user_id in (s.opened_by, s.closed_by) then
    raise exception 'Somebody else has to sign off this shift: you ran or closed it' using errcode = '42501';
  end if;
  if s.flagged and btrim(coalesce(p_note, '')) = '' then raise exception 'Write what was found out about the shortage'; end if;
  insert into public.cash_session_reviews (cash_session_id, reason_text, reviewed_by, reviewed_by_name)
  values (p_id, left(btrim(coalesce(p_note, '')), 300), v_me.user_id, private.display_name(v_me));
end;
$$;

create or replace function private.seen_alert(p_id bigint, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner');
begin
  perform set_config('app.device', left(coalesce(p_device, ''), 200), true);
  update public.owner_alerts a set seen_by = v_me.user_id, seen_at = now() where a.id = p_id and a.seen_at is null;
end;
$$;

-- All shifts of one business day with their totals. p_date null = the current day.
create or replace function private.cash_report(p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_day date; v_list jsonb;
begin
  perform private.caller_can('cash_review');
  v_day := coalesce(p_date, private.current_business_date());
  select coalesce(jsonb_agg(private.shift_json(s.id, true) order by s.id), '[]') into v_list from public.cash_sessions s where s.business_date = v_day;
  return jsonb_build_object(
    'business_date', v_day, 'shifts', v_list,
    'totals', (select jsonb_build_object(
        'opening_cash', coalesce(sum(x.opening_cash), 0), 'cash_sales', coalesce(sum(x.cash_sales), 0), 'cash_refunds', coalesce(sum(x.cash_refunds), 0),
        'card_sales', coalesce(sum(x.card_sales), 0), 'online_sales', coalesce(sum(x.online_sales), 0), 'expenses', coalesce(sum(x.expenses), 0),
        'supplier_paid', coalesce(sum(x.supplier_paid), 0), 'withdrawals', coalesce(sum(x.withdrawals), 0),
        -- Expected, counted and difference compare the counted shifts only.
        'expected_cash', coalesce(sum(x.expected_cash) filter (where x.status = 'closed'), 0),
        'counted_cash', coalesce(sum(x.counted_cash), 0), 'difference', coalesce(sum(x.difference), 0),
        'open_shifts', count(*) filter (where x.status = 'open'))
      from jsonb_populate_recordset(null::public.cash_sessions, v_list) x),
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object('business_date', w.business_date, 'count', w.n) order by w.business_date), '[]')
                  from (select s.business_date, count(*) as n from public.cash_sessions s
                         where s.status = 'closed' and not exists (select 1 from public.cash_session_reviews r where r.cash_session_id = s.id)
                         group by s.business_date) w));
end;
$$;

create or replace function private.save_till(p_id bigint, p_name text, p_active boolean, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint := p_id; v_name text;
begin
  perform private.caller_can('settings');
  perform private.begin_billing(p_device);
  v_name := left(private.need_text(p_name, 'Enter the name of the till'), 60);
  if exists (select 1 from public.tills t where lower(t.name) = lower(v_name) and t.id is distinct from p_id) then raise exception 'There is already a till with this name'; end if;
  if p_id is null then
    insert into public.tills (name) values (v_name) returning id into v_id;
    return v_id;
  end if;
  if not coalesce(p_active, true) then
    if exists (select 1 from public.cash_sessions s where s.till_id = p_id and s.status = 'open') then raise exception 'Close the open shift of this till first'; end if;
    if not exists (select 1 from public.tills t where t.active and t.id <> p_id) then raise exception 'At least one till is needed'; end if;
  end if;
  update public.tills t set name = v_name, active = coalesce(p_active, true) where t.id = p_id;
  if not found then raise exception 'Till not found'; end if;
  return v_id;
end;
$$;

create or replace function private.set_device_till(p_till_id bigint, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.caller_can('cash');
  perform private.begin_billing(p_device);
  if btrim(coalesce(p_device, '')) = '' then raise exception 'This device has no name yet'; end if;
  if not exists (select 1 from public.tills t where t.id = p_till_id and t.active) then raise exception 'Choose the till'; end if;
  insert into public.device_tills (device, till_id) values (left(btrim(p_device), 200), p_till_id)
  on conflict (device) do update set till_id = excluded.till_id, updated_at = now();
end;
$$;

-- ── 5. Employees: attendance, salary, advances ─────────────────────────────
create or replace function private.save_employee(p jsonb, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint := (p ->> 'id')::bigint; v_name text; v_salary numeric := round(coalesce((p ->> 'salary')::numeric, 0), 2);
begin
  perform private.caller_can('payroll');
  perform private.begin_billing(p_device);
  v_name := left(private.need_text(p ->> 'name', 'Enter the name'), 120);
  if v_salary < 0 then raise exception 'Check the salary'; end if;
  if v_id is null then
    v_id := floor(extract(epoch from clock_timestamp()) * 1000);
    while exists (select 1 from public.employees e where e.id = v_id) loop v_id := v_id + 1; end loop;
    insert into public.employees (id, name, updated_at) values (v_id, v_name, null);
  elsif not exists (select 1 from public.employees e where e.id = v_id and e.deleted_at is null) then
    raise exception 'Employee not found';
  end if;
  update public.employees e
     set name = v_name, phone = left(btrim(coalesce(p ->> 'phone', '')), 40), cnic = left(btrim(coalesce(p ->> 'cnic', '')), 20),
         designation = left(btrim(coalesce(p ->> 'designation', '')), 60), address = left(btrim(coalesce(p ->> 'address', '')), 300),
         salary = v_salary, active = coalesce((p ->> 'active')::boolean, true)
   where e.id = v_id;
  return v_id;
end;
$$;

create or replace function private.mark_attendance(p_employee_id bigint, p_date date, p_status text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller_can('payroll');
begin
  perform private.begin_billing(p_device);
  if not exists (select 1 from public.employees e where e.id = p_employee_id and e.deleted_at is null) then raise exception 'Employee not found'; end if;
  if p_status is null or p_status not in ('present', 'late', 'absent') then raise exception 'Choose present, late or absent'; end if;
  if p_date is null or p_date > private.current_business_date() then raise exception 'This day has not started yet'; end if;
  insert into public.staff_attendance as a (employee_id, work_date, status, marked_by, marked_by_name)
  values (p_employee_id, p_date, p_status, v_me.user_id, private.display_name(v_me))
  on conflict (employee_id, work_date) do update
    set status = excluded.status, marked_by = excluded.marked_by, marked_by_name = excluded.marked_by_name, updated_at = now()
  where a.status <> excluded.status;
end;
$$;

-- p: { employee_id, kind: salary | advance | settlement, amount, month 'YYYY-MM' (salary), deduct (advance), method, from_till, note }
-- Every rupee paid is one row in the expense ledger; from_till also takes it out
-- of the open shift. A deducted advance is not an expense again.
create or replace function private.pay_staff(p_key uuid, p jsonb, p_device text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles := private.caller_can('payroll');
  e public.employees; v_id bigint; v_expense bigint; v_kind text := p ->> 'kind';
  v_amount numeric := round(coalesce((p ->> 'amount')::numeric, 0), 2); v_deduct numeric := round(coalesce((p ->> 'deduct')::numeric, 0), 2);
  v_method text := coalesce(p ->> 'method', ''); v_till boolean := coalesce((p ->> 'from_till')::boolean, false);
  v_note text := left(btrim(coalesce(p ->> 'note', '')), 300); v_month date; v_owed numeric; v_paid numeric; v_category text; v_text text;
begin
  if p_key is null then raise exception 'Request key is missing'; end if;
  perform private.begin_billing(p_device);
  select s.id into v_id from public.staff_payments s where s.idempotency_key = p_key;
  if v_id is not null then return v_id; end if;
  select * into e from public.employees x where x.id = (p ->> 'employee_id')::bigint and x.deleted_at is null;
  if e.id is null then raise exception 'Choose the employee'; end if;
  if v_kind is null or v_kind not in ('salary', 'advance', 'settlement') then raise exception 'Choose salary or advance'; end if;
  if v_amount < 0 or v_deduct < 0 then raise exception 'Check the amount'; end if;
  select l.advance_balance into v_owed from public.employee_list l where l.id = e.id;
  if v_kind = 'advance' then v_deduct := 0; v_note := private.need_text(v_note, 'Write the reason of the advance'); end if;
  if v_kind = 'settlement' then v_deduct := v_amount; v_amount := 0; v_note := private.need_text(v_note, 'Write why the advance is settled'); end if;
  if v_amount + v_deduct <= 0 then raise exception 'Enter the amount'; end if;
  if v_deduct > v_owed then raise exception 'Only % of advances is left', v_owed; end if;
  if v_kind = 'salary' then
    if coalesce(p ->> 'month', '') !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Choose the month'; end if;
    v_month := ((p ->> 'month') || '-01')::date;
    select coalesce(sum(s.amount + s.advance_deducted), 0) into v_paid from public.staff_payments s where s.employee_id = e.id and s.salary_month = v_month;
    if v_paid + v_amount + v_deduct > coalesce(e.salary, 0) and v_note = '' then
      raise exception 'This is more than the salary of the month. Write a note (for example: bonus).';
    end if;
  end if;
  if v_amount > 0 then
    if v_method not in ('cash', 'bank', 'cheque') then raise exception 'Choose how it was paid'; end if;
    if v_till and v_method <> 'cash' then raise exception 'Only cash can be paid from the till'; end if;
    v_category := case v_kind when 'salary' then 'Salary' else 'Salary advance' end;
    v_text := concat_ws(' ', e.name, to_char(v_month, 'YYYY-MM'), nullif(v_note, ''));
    v_expense := private.add_expense(v_category, v_amount, v_text, jsonb_build_object('source', 'staff', 'employee_id', e.id, 'method', v_method, 'from_till', v_till));
    if v_till then perform private.take_cash(gen_random_uuid(), v_me, 'expense', v_amount, v_category, v_text, null, v_expense, null, null); end if;
  else
    v_method := ''; v_till := false;
  end if;
  insert into public.staff_payments (employee_id, kind, salary_month, amount, advance_deducted, method, from_till, reason_text, expense_id, paid_by, paid_by_name,
                                     business_date, device, idempotency_key)
  values (e.id, v_kind, v_month, v_amount, v_deduct, v_method, v_till, v_note, v_expense, v_me.user_id, private.display_name(v_me),
          private.current_business_date(), left(coalesce(p_device, ''), 200), p_key) returning id into v_id;
  return v_id;
end;
$$;

create or replace function private.reverse_staff_payment(p_id bigint, p_reason text, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller_can('payroll'); x public.staff_payments; v_text text; v_expense bigint; v_category text;
begin
  perform private.begin_billing(p_device);
  select * into x from public.staff_payments s where s.id = p_id and s.reversal_of is null;
  if x.id is null then raise exception 'Payment not found'; end if;
  if exists (select 1 from public.staff_payments s where s.reversal_of = p_id) then return; end if;
  v_text := private.need_text(p_reason, 'Write the reason');
  if x.kind = 'advance' and x.amount > (select l.advance_balance from public.employee_list l where l.id = x.employee_id) then
    raise exception 'A part of this advance was already deducted. Cancel that salary first.';
  end if;
  if x.expense_id is not null then
    v_category := case x.kind when 'salary' then 'Salary' else 'Salary advance' end;
    v_expense := private.add_expense(v_category, -x.amount, v_text, jsonb_build_object('source', 'staff', 'employee_id', x.employee_id, 'reversal_of', x.expense_id));
    if x.from_till then
      perform private.take_cash(gen_random_uuid(), v_me, 'expense', -x.amount, v_category, v_text, null, v_expense, null,
                                (select m.id from public.cash_movements m where m.expense_id = x.expense_id));
    end if;
  end if;
  insert into public.staff_payments (employee_id, kind, salary_month, amount, advance_deducted, method, from_till, reason_text, expense_id, reversal_of,
                                     paid_by, paid_by_name, business_date, device, idempotency_key)
  values (x.employee_id, x.kind, x.salary_month, -x.amount, -x.advance_deducted, x.method, x.from_till, v_text, v_expense, x.id,
          v_me.user_id, private.display_name(v_me), private.current_business_date(), left(coalesce(p_device, ''), 200), gen_random_uuid());
end;
$$;

-- ── 6. What the app may call ───────────────────────────────────────────────
create or replace function public.set_role_permission(p_role text, p_permission text, p_allowed boolean, p_device text default '')
returns void language sql set search_path = '' as $$ select private.set_role_permission(p_role, p_permission, p_allowed, p_device) $$;
create or replace function public.current_shift(p_device text default '')
returns jsonb language sql stable set search_path = '' as $$ select private.current_shift(p_device) $$;
create or replace function public.open_shift(p_key uuid, p_opening numeric, p_note text default '', p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.open_shift(p_key, p_opening, p_note, p_device) $$;
create or replace function public.add_cash_movement(p_key uuid, p_movement jsonb, p_approval uuid default null, p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.add_cash_movement(p_key, p_movement, p_approval, p_device) $$;
create or replace function public.reverse_cash_movement(p_id bigint, p_reason text, p_device text default '')
returns void language sql set search_path = '' as $$ select private.reverse_cash_movement(p_id, p_reason, p_device) $$;
create or replace function public.close_shift(p_id bigint, p_counted numeric, p_counts jsonb default null, p_note text default '', p_device text default '')
returns jsonb language sql set search_path = '' as $$ select private.close_shift(p_id, p_counted, p_counts, p_note, p_device) $$;
create or replace function public.review_shift(p_id bigint, p_note text default '', p_device text default '')
returns void language sql set search_path = '' as $$ select private.review_shift(p_id, p_note, p_device) $$;
create or replace function public.seen_alert(p_id bigint, p_device text default '')
returns void language sql set search_path = '' as $$ select private.seen_alert(p_id, p_device) $$;
create or replace function public.cash_report(p_date date default null)
returns jsonb language sql stable set search_path = '' as $$ select private.cash_report(p_date) $$;
create or replace function public.save_till(p_id bigint, p_name text, p_active boolean default true, p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.save_till(p_id, p_name, p_active, p_device) $$;
create or replace function public.set_device_till(p_till_id bigint, p_device text)
returns void language sql set search_path = '' as $$ select private.set_device_till(p_till_id, p_device) $$;
create or replace function public.save_employee(p_employee jsonb, p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.save_employee(p_employee, p_device) $$;
create or replace function public.mark_attendance(p_employee_id bigint, p_date date, p_status text, p_device text default '')
returns void language sql set search_path = '' as $$ select private.mark_attendance(p_employee_id, p_date, p_status, p_device) $$;
create or replace function public.pay_staff(p_key uuid, p_payment jsonb, p_device text default '')
returns bigint language sql set search_path = '' as $$ select private.pay_staff(p_key, p_payment, p_device) $$;
create or replace function public.reverse_staff_payment(p_id bigint, p_reason text, p_device text default '')
returns void language sql set search_path = '' as $$ select private.reverse_staff_payment(p_id, p_reason, p_device) $$;

do $$
declare
  f record;
  v_app text[] := array['set_role_permission','current_shift','open_shift','add_cash_movement','reverse_cash_movement','close_shift','review_shift','seen_alert',
    'cash_report','save_till','set_device_till','save_employee','mark_attendance','pay_staff','reverse_staff_payment'];
begin
  for f in select p.oid::regprocedure as sig, p.proname
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('private', 'public')
              and p.proname = any (v_app || array['caller_can','till_of','need_shift','order_needs_shift','payment_to_shift','day_needs_counts','shift_figures',
                                                  'add_expense','take_cash','shift_json']) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname = any (v_app) then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
