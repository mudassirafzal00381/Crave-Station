-- 0008 — Crave Station menu from the owner's price list (CLIENT-SPECIFIC, like
-- 0006; a new client skips it). Source: menu PDF given by the owner 2026-12-12.
--
-- * The previous brand's name is left out of item and deal names.
-- * "Price on request" items are Rs 0 + PRICE_TBD until the owner sets a price.
-- * Portions that are not pizza sizes (5/10 pc, Half/Full, litres) are separate
--   items, because the app's variants only hold the codes in menu_sizes.
-- * Nothing is deleted or retired; the 0006 starter items stay.
-- * Inserts into the legacy tables send updated_at = NULL (sync_guard, 0001).

insert into public.menu_categories (name, updated_at)
select n, null from unnest(array['Wings', 'Roast Chicken']) as n
on conflict (name) do nothing;

-- ── Pizzas: Small / Medium / Large, prices still to come ───────────────────
insert into public.menu_items (id, name, cat, price, discount, desc_text, img, available, variants, price_tbd, updated_at)
select x.id, x.name, 'Pizzas', 0, 0, x.descr, '🍕', true,
  (select jsonb_agg(jsonb_build_object('code', s.code, 'label', s.label, 'price', 0) order by s.sort)
     from public.menu_sizes s where s.code in ('S', 'M', 'L')),
  true, null::timestamptz
from (values
  (111, 'Special Pizza',             'Special pizza'),
  (112, 'Pepperoni Special Pizza',   'Special pizza'),
  (113, 'Deep Dish Special Pizza',   'Special pizza'),
  (114, 'Prestigious Special Pizza', 'Special pizza'),
  (115, 'Peri-Peri Pizza',           'Loaded, filled crust edge'),
  (116, 'Chicken BBQ Pizza',         'Loaded, filled crust edge'),
  (117, 'Chicken Fajita Pizza',      'Loaded, filled crust edge'),
  (118, 'Chicken Supreme Pizza',     'Loaded, filled crust edge'),
  (119, 'Crown Crust Pizza',         'Crust pizza'),
  (120, 'Kebab Crust Pizza',         'Crust pizza'),
  (121, 'Royal Kebab Crust Pizza',   'Crust pizza'),
  (122, 'Bihari Kebab Pizza',        'Traditional stuff pizza'),
  (123, 'Malai Pizza',               'Traditional stuff pizza'),
  (124, 'Veg Lover Pizza',           'Traditional stuff pizza'),
  (125, 'Bonfire Pizza',             'Traditional stuff pizza'),
  (126, 'Chicken Tandoori Pizza',    'Traditional stuff pizza'),
  (127, 'Chicken Achari Pizza',      'Traditional stuff pizza')
) as x(id, name, descr)
on conflict (id) do nothing;

-- ── Other items ────────────────────────────────────────────────────────────
insert into public.menu_items (id, name, cat, price, discount, desc_text, img, available, variants, price_tbd, updated_at)
select x.id, x.name, x.cat, x.price, 0, '', x.img, true, '[]'::jsonb, x.price = 0, null::timestamptz
from (values
  (211, 'Special Burger',              'Burgers', 400, '🍔'),
  (212, 'Chicken Patty Burger',        'Burgers', 300, '🍔'),
  (213, 'Double Burger',               'Burgers', 600, '🍔'),
  (214, 'BBQ Grilled Patty Burger',    'Burgers', 500, '🍔'),
  (215, 'Fillet Burger',               'Burgers', 550, '🍔'),
  (216, 'Afghani Burger',              'Burgers', 450, '🍔'),
  (217, 'Grill Burger',                'Burgers', 550, '🍔'),
  (218, 'Cadem Grill Burger',          'Burgers', 600, '🍔'),
  (311, 'Creamy Pasta (Half)',         'Pasta', 400, '🍝'),
  (312, 'Creamy Pasta (Full)',         'Pasta', 800, '🍝'),
  (313, 'Special Pasta (Half)',        'Pasta', 500, '🍝'),
  (314, 'Special Pasta (Full)',        'Pasta', 1000, '🍝'),
  (315, 'Flaming Pasta (Half)',        'Pasta', 400, '🍝'),
  (316, 'Flaming Pasta (Full)',        'Pasta', 800, '🍝'),
  (317, 'Crunchy Pasta (Half)',        'Pasta', 400, '🍝'),
  (318, 'Crunchy Pasta (Full)',        'Pasta', 800, '🍝'),
  (411, 'French Fries',                'Fries and Sides', 200, '🍟'),
  (412, 'Family Fries',                'Fries and Sides', 300, '🍟'),
  (413, 'Loaded Fries',                'Fries and Sides', 400, '🍟'),
  (414, 'Medium Fries',                'Fries and Sides', 300, '🍟'),
  (415, 'Cheese Fries',                'Fries and Sides', 450, '🍟'),
  (511, 'Turkish Wrap',                'Rolls and Wraps', 0, '🌯'),
  (512, 'Special Wrap',                'Rolls and Wraps', 0, '🌯'),
  (513, 'Arabic Wrap',                 'Rolls and Wraps', 0, '🌯'),
  (514, 'Zinger Wrap',                 'Rolls and Wraps', 0, '🌯'),
  (515, 'Fillet Wrap',                 'Rolls and Wraps', 0, '🌯'),
  (611, 'Small Water',                 'Drinks', 50, '💧'),
  (612, 'Large Water',                 'Drinks', 100, '💧'),
  (613, 'Drink (350ml)',               'Drinks', 80, '🥤'),
  (614, 'Drink (1 Liter)',             'Drinks', 170, '🥤'),
  (615, 'Drink (1.5 Liter)',           'Drinks', 200, '🥤'),
  (616, 'Drink (2.25 Liter)',          'Drinks', 280, '🥤'),
  (711, 'Dip Sauce',                   'Dips and Extras', 50, '🥣'),
  (712, 'Mayo',                        'Dips and Extras', 50, '🥣'),
  (713, 'Peri-Peri Sauce',             'Dips and Extras', 50, '🥣'),
  (801, 'Peri-Peri Wings (5 pc)',      'Wings', 350, '🍗'),
  (802, 'Peri-Peri Wings (10 pc)',     'Wings', 650, '🍗'),
  (803, 'BBQ Wings (5 pc)',            'Wings', 350, '🍗'),
  (804, 'BBQ Wings (10 pc)',           'Wings', 650, '🍗'),
  (805, 'Grilled Wings (5 pc)',        'Wings', 350, '🍗'),
  (806, 'Grilled Wings (10 pc)',       'Wings', 650, '🍗'),
  (807, 'Crispy Wings (5 pc)',         'Wings', 350, '🍗'),
  (808, 'Crispy Wings (10 pc)',        'Wings', 650, '🍗'),
  (851, 'Injected Roast Chicken (Quarter)', 'Roast Chicken', 600, '🍗'),
  (852, 'Injected Roast Chicken (Half)',    'Roast Chicken', 900, '🍗'),
  (853, 'Injected Roast Chicken (Full)',    'Roast Chicken', 1750, '🍗')
) as x(id, name, cat, price, img)
on conflict (id) do nothing;

-- Starter items that are on the price list: only while still unpriced.
update public.menu_items set price = 350, price_tbd = false where id = 201 and name = 'Zinger Burger' and price_tbd;
update public.menu_items set price = 200, price_tbd = false where id = 401 and name = 'Regular Fries' and price_tbd;

-- ── Extras on a pizza: Rs 200 for every size ───────────────────────────────
update public.modifier_option_prices p set price = 200
from public.modifier_options o join public.modifier_groups g on g.id = o.group_id
where p.option_id = o.id and g.name = 'Extra Toppings' and o.name in ('Extra Cheese', 'Extra Chicken') and o.price_tbd;
update public.modifier_options o set price_tbd = false
from public.modifier_groups g
where g.id = o.group_id and g.name = 'Extra Toppings' and o.name in ('Extra Cheese', 'Extra Chicken') and o.price_tbd;

-- ── Deals ──────────────────────────────────────────────────────────────────
-- Parts: a fixed item, or a category + label where the list names no item.
create temporary table tmp_parts (deal_id bigint, sort int, qty int, item_id bigint, category text, size_code text, label text) on commit drop;
insert into tmp_parts values
  (9101, 1, 1, null, 'Pizzas', 'L', 'Large Pizza (Fajita or Tikka only)'), (9101, 2, 1, 614, null, null, 'Drink (1 Liter)'),
  (9102, 1, 1, 111, null, 'M', 'Medium Special Pizza'), (9102, 2, 1, 613, null, null, 'Drink (350ml)'),
  (9103, 1, 2, null, 'Pizzas', 'L', 'Large Pizza (Fajita + Tikka)'), (9103, 2, 1, 615, null, null, 'Drink (1.5 Liter)'),
  (9104, 1, 2, null, 'Pizzas', 'S', 'Small Pizza (Fajita + Tikka)'), (9104, 2, 2, 613, null, null, 'Drink (350ml)'),
  (9105, 1, 2, null, 'Pizzas', 'M', 'Medium Pizza (Fajita + Tikka)'), (9105, 2, 1, 614, null, null, 'Drink (1 Liter)'),
  (9106, 1, 3, null, 'Pizzas', 'L', 'Large Pizza (Fajita + Tikka)'), (9106, 2, 1, 615, null, null, 'Drink (1.5 Liter)'),
  (9107, 1, 1, null, 'Pizzas', 'L', 'Large Pizza'), (9107, 2, 1, 201, null, null, 'Zinger Burger'),
  (9107, 3, 1, 615, null, null, 'Drink (1.5 Liter)'), (9107, 4, 1, null, 'Fries and Sides', null, 'Large Fries'),
  (9108, 1, 1, null, 'Pizzas', 'L', 'Large Pizza'), (9108, 2, 1, 201, null, null, 'Zinger Burger'),
  (9108, 3, 1, null, 'Wings', null, '5 Wings'), (9108, 4, 1, 615, null, null, 'Drink (1.5 Liter)'),
  (9109, 1, 1, null, 'Pizzas', 'L', 'Large Pizza (any of 5 loaded flavours)'), (9109, 2, 1, 615, null, null, 'Drink (1.5 Liter)'),
  (9110, 1, 2, null, 'Pizzas', 'L', 'Large Pizza'), (9110, 2, 1, null, 'Wings', null, '10 Wings'),
  (9110, 3, 6, 201, null, null, 'Zinger Burger'), (9110, 4, 1, 412, null, null, 'Family Fries'),
  (9110, 5, 1, 615, null, null, 'Drink (1.5 Liter)'), (9110, 6, 1, null, 'Dips and Extras', null, 'Cake'),
  (9111, 1, 1, 201, null, null, 'Zinger Burger'), (9111, 2, 1, 401, null, null, 'Regular Fries'), (9111, 3, 1, 613, null, null, 'Drink (350ml)'),
  (9112, 1, 2, 201, null, null, 'Zinger Burger'), (9112, 2, 1, 401, null, null, 'Regular Fries'), (9112, 3, 2, 613, null, null, 'Drink (350ml)'),
  (9113, 1, 1, 201, null, null, 'Zinger Burger'), (9113, 2, 1, null, 'Wings', null, '5 Wings'), (9113, 3, 1, 613, null, null, 'Drink (350ml)'),
  (9114, 1, 4, 201, null, null, 'Zinger Burger'), (9114, 2, 1, 613, null, null, 'Drink (350ml)'),
  (9115, 1, 5, 201, null, null, 'Zinger Burger'), (9115, 2, 1, null, 'Fries and Sides', null, 'Large Fries'), (9115, 3, 1, 615, null, null, 'Drink (1.5 Liter)'),
  (9116, 1, 1, null, 'Rolls and Wraps', null, 'Chicken Broast Roll'), (9116, 2, 1, null, 'Drinks', null, 'Drink'),
  (9117, 1, 1, 313, null, null, 'Special Pasta (Small)'), (9117, 2, 1, 613, null, null, 'Drink (350ml)'),
  (9118, 1, 1, 807, null, null, '5 Crispy Wings'), (9118, 2, 1, null, 'Fries and Sides', null, '5 Nuggets'), (9118, 3, 2, 613, null, null, 'Drink (350ml)'),
  (9119, 1, 1, 511, null, null, 'Turkish Wrap'), (9119, 2, 1, 613, null, null, 'Drink (350ml)'),
  (9120, 1, 1, null, 'Fries and Sides', null, '10 Hot Shots'), (9120, 2, 1, 401, null, null, 'Regular Fries'), (9120, 3, 1, 613, null, null, 'Drink (350ml)'),
  (9121, 1, 1, null, 'Fries and Sides', null, 'Loaded Fries (Small)'), (9121, 2, 1, 613, null, null, 'Drink (350ml)'),
  (9122, 1, 1, 805, null, null, '5 Grilled Wings'), (9122, 2, 1, 613, null, null, 'Drink (350ml)');

insert into public.deals (id, name, category, items, price, available, price_tbd, updated_at)
select d.id, d.name, 'Deals',
  (select jsonb_agg(case when p.qty > 1 then p.qty || '× ' else '' end || p.label order by p.sort) from tmp_parts p where p.deal_id = d.id),
  d.price, true, false, null::timestamptz
from (values
  (9101, 'Deal 1', 1420), (9102, 'Deal 2', 1250), (9103, 'Deal 3', 2700), (9104, 'Deal 4', 1120),
  (9105, 'Deal 5', 2120), (9106, 'Deal 6', 4000), (9107, 'Deal 7', 2400), (9108, 'Deal 8', 2100),
  (9109, 'Special Deal', 1650), (9110, 'Deal 10 - Birthday Deal', 6450), (9111, 'Deal 11', 570), (9112, 'Deal 12', 950),
  (9113, 'Deal 13', 620), (9114, 'Deal 14', 1500), (9115, 'Deal 15', 2150), (9116, 'Deal 16', 1050),
  (9117, 'Deal 17', 550), (9118, 'Deal 18', 700), (9119, 'Deal 19', 430), (9120, 'Deal 20', 630),
  (9121, 'Deal 21', 420), (9122, 'Deal 22', 380)
) as d(id, name, price)
on conflict (id) do nothing;

insert into public.deal_components (deal_id, menu_item_id, category, size_code, qty, label, sort)
select p.deal_id, p.item_id, p.category, p.size_code, p.qty, p.label, p.sort
from tmp_parts p
where not exists (select 1 from public.deal_components c where c.deal_id = p.deal_id);

-- ── Self-check: anything unexpected rolls the whole migration back ─────────
do $$
begin
  if (select count(*) from public.menu_items where id between 111 and 127 and cat = 'Pizzas' and price_tbd and jsonb_array_length(to_jsonb(variants)) = 3) <> 17 then raise exception 'pizzas'; end if;
  if (select count(*) from public.menu_items where id between 211 and 853 and id not in (301, 401, 501, 601, 701)) <> 46 then raise exception 'items'; end if;
  if (select sum(price) from public.menu_items where id between 211 and 853 and id not in (301, 401, 501, 601, 701)) <> 18980 then
    raise exception 'item prices: %', (select sum(price) from public.menu_items where id between 211 and 853 and id not in (301, 401, 501, 601, 701)); end if;
  if (select count(*) from public.deals where id between 9101 and 9122) <> 22 then raise exception 'deals'; end if;
  if (select sum(price) from public.deals where id between 9101 and 9122) <> 35160 then
    raise exception 'deal prices: %', (select sum(price) from public.deals where id between 9101 and 9122); end if;
  if (select count(distinct deal_id) from public.deal_components where deal_id between 9101 and 9122) <> 22 then raise exception 'deal parts'; end if;
end $$;
