-- 0030 — Favourites: what the till shows first. A manager marks items and deals
-- with a star on the Menu screen. The rules for reading and writing menu_items
-- and deals (0003, 0019) cover the new column as well. Structure only.
alter table public.menu_items add column if not exists favourite boolean not null default false;
alter table public.deals      add column if not exists favourite boolean not null default false;
comment on column public.menu_items.favourite is 'Shown in the first group of the order screen';
comment on column public.deals.favourite is 'Shown in the first group of the order screen';
