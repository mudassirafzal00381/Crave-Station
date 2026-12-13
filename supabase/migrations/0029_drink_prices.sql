-- 0029 — Prices of the half liter and 2 liter drinks (CLIENT-SPECIFIC, like 0028;
-- a new client skips it). Given by the owner on 2026-12-13. Until now the two
-- were only parts of deals; from here on they are sold alone as well.
-- Data only. The trigger audit_price records the change.
update public.menu_items i
   set price = x.price, price_tbd = false, available = true, desc_text = ''
  from (values (1201, 100), (1202, 210)) as x(id, price)
 where i.id = x.id and i.deleted_at is null;

do $$
declare n integer;
begin
  select count(*) into n from public.menu_items
   where deleted_at is null and available and not price_tbd and (id, price) in ((1201, 100), (1202, 210));
  if n <> 2 then raise exception 'drinks with a price: %', n; end if;
end $$;
