-- 0013 — Close the old way of billing (Phase 5)
--
-- Apply together with the release of the Phase 5 app: from here on the app of
-- Phase 4 (and the legacy Electron app) can read but no longer take orders or
-- bills. Nothing is deleted.
--
-- 1. Sales recorded in sales_ledger so far are copied into bills, with their
--    old number, time, discount and payment. Safe to run again: a sale already
--    copied is skipped.
-- 2. sales_ledger, cancelled_orders, daily_closeouts and unpaid_bills become
--    read-only for every app user; orders are written by the functions of 0012.

insert into public.bills (invoice_no, business_date, order_type, table_id, items, subtotal, discount, service_charge, tax, per_head,
                          delivery_charge, total, customer_phone, customer_address, cashier_name, legacy_sale_id, device, created_at)
select coalesce(nullif(s.invoice_no, ''), s.id),
       coalesce(nullif(s.date, '')::date, private.business_date(s.created_at)),
       case when s.order_type in ('Dine-in', 'Takeaway', 'Delivery') then s.order_type else 'Dine-in' end,
       s.table_id, coalesce(s.items, '[]'::jsonb),
       x.total - x.tax - x.service - x.per_head - x.delivery + x.discount, x.discount, x.service, x.tax, x.per_head, x.delivery, x.total,
       coalesce(s.customer_phone, ''), coalesce(s.customer_address, ''), coalesce(s.waiter, ''), s.id, 'imported from sales_ledger',
       coalesce(s.created_at, now())
from public.sales_ledger s
cross join lateral (select round(coalesce(s.total, 0), 2) as total, round(coalesce(s.discount, 0), 2) as discount, round(s.tax, 2) as tax,
                           round(s.service_charge, 2) as service, round(coalesce(s.per_head, 0), 2) as per_head,
                           round(s.delivery_charge, 2) as delivery) x
where s.deleted_at is null and not exists (select 1 from public.bills b where b.legacy_sale_id = s.id);

insert into public.bill_adjustments (bill_id, type, amount, percent, reason_code, reason_text, requested_by_name, business_date, device, created_at)
select b.id, 'discount', b.discount, round(b.discount * 100 / b.subtotal, 2), 'imported', 'Given before Phase 5 (no reason was asked)',
       b.cashier_name, b.business_date, b.device, b.created_at
from public.bills b
where b.legacy_sale_id is not null and b.discount > 0
  and not exists (select 1 from public.bill_adjustments a where a.bill_id = b.id and a.type = 'discount');

insert into public.payments (bill_id, method, amount, received_by_name, business_date, device, created_at)
select b.id, case when s.payment ilike 'cash%' or coalesce(s.payment, '') = '' then 'cash' else 'online' end, b.total,
       b.cashier_name, b.business_date, b.device, b.created_at
from public.bills b join public.sales_ledger s on s.id = b.legacy_sale_id
where b.total > 0 and not exists (select 1 from public.payments p where p.bill_id = b.id);

do $$
declare t text;
begin
  foreach t in array array['sales_ledger', 'cancelled_orders', 'daily_closeouts', 'unpaid_bills'] loop
    execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated, service_role', t);
    execute format('drop policy if exists foh_insert on public.%I', t);
    execute format('drop policy if exists foh_update on public.%I', t);
    execute format('drop policy if exists managers_insert on public.%I', t);
    execute format('drop policy if exists managers_update on public.%I', t);
  end loop;
  foreach t in array array['sales_ledger', 'cancelled_orders', 'daily_closeouts'] loop
    execute format('create trigger a_permanent_rows before insert or update or delete on public.%I
                    for each row execute function private.refuse_change()', t);
    execute format('create trigger a_permanent_table before truncate on public.%I
                    for each statement execute function private.refuse_change()', t);
  end loop;
end $$;

-- Orders: only through create_order, set_order_status, cancel_order_items and the bill functions.
revoke insert, update on public.orders from authenticated;
drop policy if exists foh_insert on public.orders;
drop policy if exists staff_update on public.orders;
