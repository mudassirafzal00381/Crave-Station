-- 0006 — Crave Station client seed (CLIENT-SPECIFIC: a new client skips this
-- file or uses a copy with their own data; see docs/NEW_CLIENT_SETUP.md).
--
-- Brand settings, sizes, a starter pizza menu, modifiers, two deals and 10
-- dine-in tables. Every price is 0 and flagged PRICE_TBD until the owner sets
-- it; the app warns while any PRICE_TBD remains. Re-running changes nothing
-- (inserts use ON CONFLICT DO NOTHING; the brand is only set while it still
-- has the generic default name).
--
-- Legacy sync tables (menu_categories, menu_items, deals, tables) have the
-- sync_guard trigger from 0001: an INSERT must send updated_at = NULL to mean
-- "new row", otherwise the trigger skips it.

-- ── Brand ──────────────────────────────────────────────────────────────────
update public.business_settings set
  name = 'Crave Station',
  tagline = 'Pizza & Fast Food',
  address = 'Sohail Petrol Pump, Opposite Liberty Plaza',
  currency = 'PKR',
  currency_symbol = 'Rs',
  receipt_footer = 'Thank you for choosing Crave Station! Please visit again.',
  timezone = 'Asia/Karachi',
  business_day_cutoff_hour = 5,
  theme = '{"primary":"#D62828","accent":"#F77F00","background":"#121212"}'::jsonb,
  table_count = 10
where id = 1 and name = 'My Restaurant';

-- ── Sizes ──────────────────────────────────────────────────────────────────
insert into public.menu_sizes (code, label, inches, sort) values
  ('S', 'Small 6"', 6, 1),
  ('M', 'Medium 9"', 9, 2),
  ('L', 'Large 12"', 12, 3),
  ('P', 'Party 15"', 15, 4)
on conflict (code) do nothing;

-- ── Categories ─────────────────────────────────────────────────────────────
insert into public.menu_categories (name, updated_at)
select n, null from unnest(array['Pizzas', 'Deals', 'Burgers', 'Pasta', 'Fries and Sides',
  'Rolls and Wraps', 'Drinks', 'Dips and Extras']) as n
on conflict (name) do nothing;

-- ── Menu items (all prices 0, PRICE_TBD) ───────────────────────────────────
with sizes as (
  select '[{"code":"S","label":"Small 6\"","price":0},
           {"code":"M","label":"Medium 9\"","price":0},
           {"code":"L","label":"Large 12\"","price":0},
           {"code":"P","label":"Party 15\"","price":0}]'::jsonb as v
)
insert into public.menu_items (id, name, cat, price, discount, desc_text, img, available, variants, price_tbd, updated_at)
select x.id, x.name, 'Pizzas', 0, 0, x.descr, '🍕', true, (select v from sizes), true, null
from (values
  (101, 'Chicken Tikka Pizza',   'Chicken tikka, onion, capsicum, mozzarella'),
  (102, 'Fajita Pizza',          'Fajita chicken, onion, capsicum, mozzarella'),
  (103, 'Pepperoni Pizza',       'Beef pepperoni, mozzarella'),
  (104, 'Cheese Lover Pizza',    'Mozzarella and cheddar'),
  (105, 'Veggie Supreme Pizza',  'Onion, capsicum, olives, mushrooms, sweet corn'),
  (106, 'BBQ Pizza',             'BBQ chicken, onion, BBQ sauce'),
  (107, 'Malai Boti Pizza',      'Malai boti chicken, onion, creamy sauce')
) as x(id, name, descr)
on conflict (id) do nothing;

insert into public.menu_items (id, name, cat, price, discount, desc_text, img, available, variants, price_tbd, updated_at)
select id, name, cat, 0, 0, '', img, true, '[]'::jsonb, true, null::timestamptz from (values
  (201, 'Zinger Burger',          'Burgers',         '🍔'),
  (301, 'Chicken Alfredo Pasta',  'Pasta',           '🍝'),
  (401, 'Regular Fries',          'Fries and Sides', '🍟'),
  (501, 'Chicken Paratha Roll',   'Rolls and Wraps', '🌯'),
  (601, 'Soft Drink 345ml',       'Drinks',          '🥤'),
  (701, 'Garlic Mayo Dip',        'Dips and Extras', '🥣')
) as x(id, name, cat, img)
on conflict (id) do nothing;

-- ── Modifiers ──────────────────────────────────────────────────────────────
insert into public.modifier_groups (name, min_select, max_select, categories, sort) values
  ('Crust',          0, 1, '{Pizzas}', 1),
  ('Extra Toppings', 0, 0, '{Pizzas}', 2),
  ('Sauces',         0, 0, '{Pizzas,Burgers,"Fries and Sides","Rolls and Wraps"}', 3)
on conflict (name) do nothing;

insert into public.modifier_options (group_id, name, sort, price_tbd)
select g.id, o.name, o.sort, o.tbd
from (values
  ('Crust', 'Regular Crust', 1, false),
  ('Crust', 'Thin Crust', 2, true),
  ('Crust', 'Stuffed Crust', 3, true),
  ('Extra Toppings', 'Extra Cheese', 1, true),
  ('Extra Toppings', 'Extra Chicken', 2, true),
  ('Extra Toppings', 'Jalapenos', 3, true),
  ('Extra Toppings', 'Olives', 4, true),
  ('Extra Toppings', 'Mushrooms', 5, true),
  ('Sauces', 'Extra Sauce', 1, true),
  ('Sauces', 'Garlic Mayo', 2, true),
  ('Sauces', 'Ranch', 3, true)
) as o(grp, name, sort, tbd)
join public.modifier_groups g on g.name = o.grp
on conflict (group_id, name) do nothing;

-- One price row per size for every option (0 until the owner sets it);
-- Sauces also get a '' row for items without sizes.
insert into public.modifier_option_prices (option_id, size_code, price)
select o.id, s.code, 0
from public.modifier_options o
join public.modifier_groups g on g.id = o.group_id
cross join (values ('S'), ('M'), ('L'), ('P')) as s(code)
on conflict do nothing;

insert into public.modifier_option_prices (option_id, size_code, price)
select o.id, '', 0
from public.modifier_options o
join public.modifier_groups g on g.id = o.group_id and g.name = 'Sauces'
on conflict do nothing;

-- ── Deals (combos made of other items) ─────────────────────────────────────
insert into public.deals (id, name, category, items, price, available, price_tbd, updated_at) values
  (9001, 'Solo Deal', 'Deals', '["1x Small 6\" Pizza (any flavour)", "1x Soft Drink 345ml"]', 0, true, true, null),
  (9002, 'Family Deal', 'Deals', '["1x Large 12\" Pizza (any flavour)", "1x Regular Fries", "2x Soft Drink 345ml"]', 0, true, true, null)
on conflict (id) do nothing;

insert into public.deal_components (deal_id, menu_item_id, category, size_code, qty, label, sort)
select v.deal_id, v.item_id, v.category, v.size_code, v.qty, v.label, v.sort
from (values
  (9001::bigint, null::bigint, 'Pizzas', 'S', 1, 'Small 6" Pizza (any flavour)', 1),
  (9001, 601, null, null, 1, 'Soft Drink 345ml', 2),
  (9002, null, 'Pizzas', 'L', 1, 'Large 12" Pizza (any flavour)', 1),
  (9002, 401, null, null, 1, 'Regular Fries', 2),
  (9002, 601, null, null, 2, 'Soft Drink 345ml', 3)
) as v(deal_id, item_id, category, size_code, qty, label, sort)
where not exists (select 1 from public.deal_components d where d.deal_id = v.deal_id);

-- ── Tables: 10 dine-in tables ──────────────────────────────────────────────
insert into public.tables (id, status, persons, seats, updated_at)
select g, 'available', 0, 4, null from generate_series(1, 10) as g
on conflict (id) do nothing;
-- Older installs had 12; retire 11+ (tombstone, not deleted) while free.
update public.tables set deleted_at = now()
where id > 10 and deleted_at is null and status = 'available' and coalesce(persons, 0) = 0;
