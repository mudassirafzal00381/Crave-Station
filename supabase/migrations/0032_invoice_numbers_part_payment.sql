-- 0032 — The client's wishes for the receipt (2026-12-14):
--   1. Invoice numbers run on for ever (INV-000007, INV-000008 …) instead of
--      starting at 0001 every day. Bills made before keep their number; the
--      count goes on after them.
--   2. A bill can be paid in parts. Until the last part it stays open (the
--      status in bill_list does not change), and its table stays taken.
-- Functions of 0012/0015/0025 change; no row of a bill or payment is touched.

-- ── 1. One counter for all days ────────────────────────────────────────────
create table private.invoice_number (
  only_row boolean primary key default true check (only_row),
  last_no  bigint not null check (last_no >= 0)
);
comment on table private.invoice_number is 'Last invoice number given out. A counter row, not a sequence: a refused bill gives its number back, so there is no gap.';
insert into private.invoice_number (last_no) select count(*) from public.bills;
revoke all on private.invoice_number from public, anon, authenticated, service_role;

create or replace function private.next_invoice_no()
returns text language sql security definer set search_path = '' as $$
  update private.invoice_number n set last_no = n.last_no + 1
  returning 'INV-' || lpad(n.last_no::text, greatest(6, length(n.last_no::text)), '0')
$$;
revoke all on function private.next_invoice_no() from public, anon, authenticated, service_role;

-- ── 2. Payments, also in parts ─────────────────────────────────────────────
-- Less than what is left is only taken when the till says it is a part
-- ("part": true), so a wrong sum is still refused. The order is finished, the
-- table free and the stock used when nothing is left to pay.
create or replace function private.record_payments(p_key uuid, p_bill public.bills, p_payments jsonb, p_me public.profiles, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_sum numeric; v_left numeric; v_part boolean;
begin
  select coalesce(sum((j ->> 'amount')::numeric), 0), coalesce(bool_or((j ->> 'part')::boolean), false) into v_sum, v_part
    from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) j;
  -- begin_billing lets one request at a time in, so this cannot change under us.
  v_left := p_bill.total - coalesce((select sum(x.amount) from public.payments x where x.bill_id = p_bill.id), 0);
  v_part := v_part and v_sum > 0 and v_sum < v_left;
  if v_sum <> v_left and not v_part then raise exception 'Payments (%) do not match the amount to pay (%)', v_sum, v_left; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) j where (j ->> 'amount')::numeric <= 0) and p_bill.total > 0 then
    raise exception 'Check the payment amounts';
  end if;
  insert into public.payments (bill_id, method, amount, tendered, reference, received_by, received_by_name, business_date, idempotency_key, line_no, device)
  select p_bill.id, l.j ->> 'method', (l.j ->> 'amount')::numeric, nullif((l.j ->> 'tendered')::numeric, 0), left(coalesce(l.j ->> 'reference', ''), 100),
         p_me.user_id, private.display_name(p_me), private.current_business_date(), p_key, l.n, left(coalesce(p_device, ''), 200)
  from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) with ordinality l(j, n)
  where (l.j ->> 'amount')::numeric > 0;
  if v_part then return; end if;
  update public.orders o set status = 'completed', deleted_at = now() where o.bill_id = p_bill.id and o.deleted_at is null;
  if p_bill.table_id is not null then perform private.free_table(p_bill.table_id); end if;
  perform private.deduct_stock_for_bill(p_bill.id);
end;
$$;

-- ── 3. create_bill takes the new number; void_bill gives a part back ───────
do $$
declare x record; v_oid oid; v_def text; v_new text;
begin
  for x in select * from (values
    ('create_bill', $q$to_char(v_date, 'YYYYMMDD') || '-' || lpad(v_seq::text, greatest(4, length(v_seq::text)), '0')$q$, 'private.next_invoice_no()'),
    ('void_bill', 'v_bill public.bills; v_status text; o public.orders;', 'v_bill public.bills; v_status text; o public.orders; v_adj uuid;'),
    ('void_bill', $q$private.current_business_date(), p_key, left(coalesce(p_device, ''), 200));$q$,
      $q$private.current_business_date(), p_key, left(coalesce(p_device, ''), 200))
  returning id into v_adj;
  -- What was already paid of it goes back the way it came.
  insert into public.payments (bill_id, adjustment_id, method, amount, received_by, received_by_name, business_date, idempotency_key, line_no, device)
  select p_bill_id, v_adj, y.method, -y.amount, v_me.user_id, private.display_name(v_me), private.current_business_date(), p_key, y.n, left(coalesce(p_device, ''), 200)
    from (select z.method, sum(z.amount) as amount, row_number() over (order by z.method) as n from public.payments z where z.bill_id = p_bill_id group by z.method) y;$q$)
  ) v(fn, old_text, new_text) loop
    select p.oid into strict v_oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = x.fn;
    v_def := pg_get_functiondef(v_oid);
    v_new := replace(v_def, x.old_text, x.new_text);
    if v_new = v_def then raise exception 'private.%: "%" not found', x.fn, x.old_text; end if;
    execute v_new;
  end loop;
end $$;
