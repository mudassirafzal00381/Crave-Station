-- 0009 — Retire the 0006 sample items and deals that are not on the owner's
-- menu (CLIENT-SPECIFIC, owner approved 2026-12-12). Tombstones only: set
-- deleted_at = null to bring one back. Only rows that were never priced.
update public.menu_items set deleted_at = now()
where id in (102, 103, 104, 105, 106, 107, 301, 501, 601, 701) and price_tbd and deleted_at is null;

update public.deals set deleted_at = now()
where id in (9001, 9002) and price_tbd and deleted_at is null;

do $$
begin
  if (select count(*) from public.menu_items where id in (102, 103, 104, 105, 106, 107, 301, 501, 601, 701) and deleted_at is not null) <> 10
    then raise exception 'items not retired'; end if;
  if (select count(*) from public.deals where id in (9001, 9002) and deleted_at is not null) <> 2
    then raise exception 'deals not retired'; end if;
  if exists (select 1 from public.deal_components c join public.deals d on d.id = c.deal_id
             join public.menu_items i on i.id = c.menu_item_id
             where d.deleted_at is null and c.active and i.deleted_at is not null)
    then raise exception 'a live deal uses a retired item'; end if;
end $$;
