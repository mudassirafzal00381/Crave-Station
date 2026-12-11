-- 0007 — Audit discounts on sales (Phase 4, new app)
--
-- Rule 5: every discount writes to audit_log. The new app records the
-- discount on the sales_ledger row; this trigger writes the audit row in the
-- database, so no client can skip it (the app has no INSERT right on
-- audit_log). Manager approval of discounts follows in the billing phase.
-- A row skipped by sync_guard (stale write) fires no AFTER trigger.

create or replace function private.audit_sale_discount()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and coalesce(new.discount, 0) > 0 then
    insert into public.audit_log (actor_id, actor_role, action, entity, entity_id, details)
    values (auth.uid(), (select p.role from public.profiles p where p.user_id = auth.uid()),
            'discount', 'sales_ledger', new.id,
            jsonb_build_object('discount', new.discount, 'total', new.total, 'order_type', new.order_type,
                               'table_id', new.table_id, 'waiter', new.waiter, 'payment', new.payment));
  elsif tg_op = 'UPDATE' and new.discount is distinct from old.discount then
    insert into public.audit_log (actor_id, actor_role, action, entity, entity_id, details)
    values (auth.uid(), (select p.role from public.profiles p where p.user_id = auth.uid()),
            'discount_change', 'sales_ledger', new.id,
            jsonb_build_object('old', old.discount, 'new', new.discount, 'total', new.total));
  end if;
  return new;
end;
$$;
revoke all on function private.audit_sale_discount() from public, anon, authenticated;

drop trigger if exists audit_discount on public.sales_ledger;
create trigger audit_discount after insert or update of discount on public.sales_ledger
  for each row execute function private.audit_sale_discount();
