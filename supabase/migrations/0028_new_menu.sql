-- 0028 — New menu from the owner's price list of 2026-12-13 (CLIENT-SPECIFIC,
-- like 0006, 0008 and 0009; a new client skips it).
--
-- Data only, no structure: it runs on a database at 0012 as well as at 0027,
-- and goes live before 0013 on the owner's wish.
--   * The old menu is retired, not deleted: deleted_at = null brings a row back.
--   * Item numbers are the numbers on the paper menu + 1000, deals + 9200.
--     Number 36 and 90 are the same Beef Burger; it is here once.
--   * The other brand's name on the paper is replaced by Crave Station.
--   * The paper has no prices for soft drinks: the four old ones stay as they
--     were. Half liter and 2 liter are needed by deals but have no price, so
--     they are switched off and cannot be sold alone.
--   * Things that exist only inside deals (5 nuggets, cake, toy) are items of
--     the category Deals, switched off: the till never offers them alone, and
--     they can still get a recipe for the stock.

-- ── 1. Retire the old menu ─────────────────────────────────────────────────
update public.deals set deleted_at = now() where deleted_at is null and id < 9200;
update public.menu_items set deleted_at = now() where deleted_at is null and id < 1000 and id not in (613, 614, 615, 616);
update public.menu_categories set deleted_at = now() where deleted_at is null and name in ('Wings', 'Roast Chicken');
update public.modifier_groups set active = false where name in ('Crust', 'Sauces') and active;
update public.modifier_options o set active = false from public.modifier_groups g
 where g.id = o.group_id and o.active and o.name not in ('Extra Cheese', 'Extra Chicken');

-- ── 2. Sizes: the paper names no inches, and the biggest is "Family" ───────
update public.menu_sizes s set label = x.label, inches = null
from (values ('S', 'Small'), ('M', 'Medium'), ('L', 'Large'), ('P', 'Family')) as x(code, label) where s.code = x.code;

-- ── 3. Categories ──────────────────────────────────────────────────────────
insert into public.menu_categories (name, updated_at)
select n, null from unnest(array['Special Pizzas', 'Beef Burgers', 'Crispy Chicken', 'Sandwiches']) as n
on conflict (name) do nothing;

-- ── 4. Items with sizes ────────────────────────────────────────────────────
create temporary table tmp_sized (id bigint, name text, cat text, img text, s int, m int, l int, f int) on commit drop;
insert into tmp_sized values
  (1065, 'Chicken Tikka Pizza',       'Pizzas', '🍕', 550, 950, 1300, 2050),
  (1066, 'Chicken Fajita Pizza',      'Pizzas', '🍕', 550, 950, 1300, 2050),
  (1067, 'Chicken Tandoori Pizza',    'Pizzas', '🍕', 550, 950, 1350, 2100),
  (1068, 'Chicken Bar B Q Pizza',     'Pizzas', '🍕', 550, 1000, 1350, 2100),
  (1069, 'Chicken Hot & Spicy Pizza', 'Pizzas', '🍕', 550, 1000, 1350, 2100),
  (1070, 'Chicken Supreme Pizza',     'Pizzas', '🍕', 600, 1050, 1400, 2200),
  (1071, 'Chicken Mughlai Pizza',     'Pizzas', '🍕', 600, 1050, 1500, 2250),
  (1072, 'Chicken Afghani Pizza',     'Pizzas', '🍕', 600, 1050, 1500, 2250),
  (1073, 'Chicken Achari Pizza',      'Pizzas', '🍕', 550, 1050, 1450, 2200),
  (1074, 'Chicken Peri Peri Pizza',   'Pizzas', '🍕', 600, 1100, 1450, 2250),
  (1075, 'Cheese Lover Pizza',        'Pizzas', '🍕', 450, 850, 1100, 1750),
  (1076, 'Vegetable Pizza',           'Pizzas', '🍕', 450, 850, 1100, 1750),
  (1077, 'Crave Station Special Pizza',       'Special Pizzas', '🍕', null, 1200, 1650, 2600),
  (1078, 'Chicken Crown Crust Pizza',         'Special Pizzas', '🍕', 650, 1200, 1650, 2500),
  (1079, 'Chicken Gola Kabab Pizza',          'Special Pizzas', '🍕', 650, 1200, 1650, 2500),
  (1080, 'Chicken Lasagna Pizza',             'Special Pizzas', '🍕', null, 1200, 1700, 2600),
  (1081, 'Chicken Behari Pizza',              'Special Pizzas', '🍕', 650, 1150, 1600, 2500),
  (1082, 'Chicken Shahi Pizza',               'Special Pizzas', '🍕', 600, 1100, 1500, 2400),
  (1083, 'Chicken Bonfire Pizza',             'Special Pizzas', '🍕', 600, 1100, 1500, 2300),
  (1084, 'Chicken Special Tikka Pizza',       'Special Pizzas', '🍕', 600, 1050, 1450, 2400),
  (1085, 'Chicken Special Fajita Pizza',      'Special Pizzas', '🍕', 600, 1050, 1450, 2400),
  (1086, 'Chicken Malai Boti Pizza',          'Special Pizzas', '🍕', 600, 1050, 1500, 2400),
  (1087, 'Crave Station Kababish Pizza',      'Special Pizzas', '🍕', 650, 1150, 1550, 2500),
  (1088, 'Crave Station Extreme Kabab Crust', 'Special Pizzas', '🍕', null, 1400, 1850, 2800),
  (1089, 'Double Extreme Pizza',              'Special Pizzas', '🍕', null, 1500, 2300, null),
  (1053, 'Alfredo Pasta',               'Pasta', '🍝', 500, null, 950, null),
  (1054, 'Crispy Pasta',                'Pasta', '🍝', 500, null, 950, null),
  (1055, 'Creamy Pasta',                'Pasta', '🍝', 500, null, 950, null),
  (1056, 'Crave Station Special Pasta', 'Pasta', '🍝', 550, null, 1050, null),
  (1101, 'Fries',        'Fries and Sides', '🍟', 200, null, 350, 450),
  (1102, 'Loaded Fries', 'Fries and Sides', '🍟', 450, null, 850, null),
  (1103, 'Zinger Fries', 'Fries and Sides', '🍟', 500, null, 950, null);

insert into public.menu_items (id, name, cat, price, discount, desc_text, img, available, variants, price_tbd, updated_at)
select t.id, t.name, t.cat, v.lowest, 0, '', t.img, true, v.list, false, null::timestamptz
from tmp_sized t cross join lateral (
  select min(x.price) as lowest, jsonb_agg(jsonb_build_object('code', z.code, 'label', z.label, 'price', x.price) order by z.sort) as list
  from (values ('S', t.s), ('M', t.m), ('L', t.l), ('P', t.f)) as x(code, price) join public.menu_sizes z on z.code = x.code
  where x.price is not null) v;

-- ── 5. Items with one price ────────────────────────────────────────────────
insert into public.menu_items (id, name, cat, price, discount, desc_text, img, available, variants, price_tbd, updated_at)
select x.id, x.name, x.cat, x.price, 0, x.descr, x.img, true, '[]'::jsonb, false, null::timestamptz
from (values
  (1028, 'Zinger Burger',               'Burgers', 320, '', '🍔'),
  (1029, 'Zinger Cheese Burger',        'Burgers', 380, '', '🍔'),
  (1030, 'Patty Burger',                'Burgers', 270, '', '🍔'),
  (1031, 'Chicken Cheese Patty Burger', 'Burgers', 320, '', '🍔'),
  (1032, 'Grilled Burger',              'Burgers', 300, '', '🍔'),
  (1033, 'Tower Burger',                'Burgers', 550, '', '🍔'),
  (1034, 'Pizza Burger',                'Burgers', 280, '', '🍔'),
  (1035, 'Hot & Spicy Burger',          'Burgers', 250, '', '🍔'),
  (1037, 'Malai Boti Burger',           'Burgers', 300, '', '🍔'),
  (1038, 'Double Zinger Burger',        'Burgers', 500, '', '🍔'),
  (1039, 'Crave Station Special Pizza Burger',  'Burgers', 350, '', '🍔'),
  (1040, 'Crave Station Special Zinger Burger', 'Burgers', 370, '', '🍔'),
  (1090, 'Beef Burger',                 'Beef Burgers', 500, '', '🍔'),
  (1091, 'Beef Cheese Burger',          'Beef Burgers', 560, '', '🍔'),
  (1092, 'Special Beef Burger',         'Beef Burgers', 850, 'Double cheese, double beef patty', '🍔'),
  (1041, 'Malai Boti Roll',             'Rolls and Wraps', 300, '', '🌯'),
  (1042, 'Behari Malai Boti Roll',      'Rolls and Wraps', 340, '', '🌯'),
  (1043, 'Behari Cheese Roll',          'Rolls and Wraps', 350, '', '🌯'),
  (1044, 'Behari Shawarma',             'Rolls and Wraps', 300, '', '🌯'),
  (1045, 'Chicken Roll',                'Rolls and Wraps', 250, '', '🌯'),
  (1046, 'Zinger Paratha',              'Rolls and Wraps', 320, '', '🌯'),
  (1047, 'Behari Roll',                 'Rolls and Wraps', 300, '', '🌯'),
  (1048, 'Chicken Cheese Shawarma',     'Rolls and Wraps', 230, '', '🌯'),
  (1049, 'Chicken Shawarma',            'Rolls and Wraps', 180, '', '🌯'),
  (1050, 'Zinger Shawarma',             'Rolls and Wraps', 300, '', '🌯'),
  (1051, 'Zinger Cheese Shawarma',      'Rolls and Wraps', 330, '', '🌯'),
  (1052, 'Turkish Roll',                'Rolls and Wraps', 330, '', '🌯'),
  (1057, 'Hot Wings (10 Pcs)',          'Crispy Chicken', 600, '', '🍗'),
  (1058, 'B.B.Q Wings (10 Pcs)',        'Crispy Chicken', 600, '', '🍗'),
  (1059, 'Nuggets (10 Pcs)',            'Crispy Chicken', 500, '', '🍗'),
  (1060, 'Leg Piece',                   'Crispy Chicken', 400, '', '🍗'),
  (1061, 'Chest Piece',                 'Crispy Chicken', 450, '', '🍗'),
  (1062, 'Hot Shot (10 Pcs)',           'Crispy Chicken', 400, '', '🍗'),
  (1063, 'Chapli Kabab',                'Crispy Chicken', 120, '', '🍢'),
  (1064, 'Seekh Kabab',                 'Crispy Chicken', 80, '', '🍢'),
  (1096, 'Pizza Sandwich',              'Sandwiches', 700, '', '🥪'),
  (1097, 'Behari Pizza Sandwich',       'Sandwiches', 800, '', '🥪'),
  (1098, 'Tikka / Fajita Sandwich',     'Sandwiches', 300, '', '🥪'),
  (1099, 'Malai Boti Sandwich',         'Sandwiches', 350, '', '🥪'),
  (1100, 'Crave Station Special Sandwich', 'Sandwiches', 500, '', '🥪'),
  (1094, 'Small Water',                 'Drinks', 60, '', '💧'),
  (1095, 'Large Water',                 'Drinks', 120, '', '💧'),
  (1106, 'Dip Sauce',                   'Dips and Extras', 50, '', '🥣'),
  (1107, 'Cheese Slice',                'Dips and Extras', 60, '', '🧀')
) as x(id, name, cat, price, descr, img);

-- Needed by the deals, not sold alone (no price on the paper).
insert into public.menu_items (id, name, cat, price, discount, desc_text, img, available, variants, price_tbd, updated_at)
select x.id, x.name, x.cat, 0, 0, x.descr, x.img, false, '[]'::jsonb, true, null::timestamptz
from (values
  (1201, 'Drink (Half Liter)',  'Drinks', 'Give it a price before switching it on', '🥤'),
  (1202, 'Drink (2 Liter)',     'Drinks', 'Give it a price before switching it on', '🥤'),
  (1211, 'Nuggets (5 Pcs)',     'Deals', 'Only in deals', '🍗'),
  (1212, 'Hot Wings (5 Pcs)',   'Deals', 'Only in deals', '🍗'),
  (1213, 'B.B.Q Wings (5 Pcs)', 'Deals', 'Only in deals', '🍗'),
  (1214, 'Wings (3 Pcs)',       'Deals', 'Only in deals', '🍗'),
  (1215, 'Hot Shot (5 Pcs)',    'Deals', 'Only in deals', '🍗'),
  (1216, 'Chapli Burger',       'Deals', 'Only in deals', '🍔'),
  (1217, 'Pound Cake',          'Deals', 'Only in deals', '🎂'),
  (1218, 'Juice',               'Deals', 'Only in deals', '🧃'),
  (1219, 'Toy',                 'Deals', 'Only in deals', '🧸')
) as x(id, name, cat, descr, img);

-- ── 6. Extras on a pizza ───────────────────────────────────────────────────
-- The paper has no Family price: the Large price, until the owner says otherwise.
update public.modifier_groups set categories = array['Pizzas', 'Special Pizzas'] where name = 'Extra Toppings';
insert into public.modifier_option_prices (option_id, size_code, price)
select o.id, x.size, x.price
from (values ('Extra Cheese', 'S', 70), ('Extra Cheese', 'M', 100), ('Extra Cheese', 'L', 150), ('Extra Cheese', 'P', 150),
             ('Extra Chicken', 'S', 100), ('Extra Chicken', 'M', 150), ('Extra Chicken', 'L', 200), ('Extra Chicken', 'P', 200)) as x(name, size, price)
join public.modifier_options o on o.name = x.name join public.modifier_groups g on g.id = o.group_id and g.name = 'Extra Toppings'
on conflict (option_id, size_code) do update set price = excluded.price;

-- ── 7. Deals ───────────────────────────────────────────────────────────────
-- Parts: a fixed item (with its size), or "any pizza of this size" to choose.
create temporary table tmp_new_parts (deal int, sort int, qty int, item_id bigint, category text, size_code text, label text) on commit drop;
insert into tmp_new_parts values
  (1, 1, 1, 1028, null, null, 'Zinger Burger'), (1, 2, 1, 1101, null, 'S', 'Fries'), (1, 3, 1, 613, null, null, 'Regular Coke/Pepsi'),
  (2, 1, 2, 1028, null, null, 'Zinger Burger'), (2, 2, 1, 1201, null, null, 'Half Liter Coke/Pepsi'),
  (3, 1, 3, 1028, null, null, 'Zinger Burger'), (3, 2, 1, 1201, null, null, 'Half Liter Coke/Pepsi'),
  (4, 1, 1, 1028, null, null, 'Zinger Burger'), (4, 2, 1, 1212, null, null, '5 Hot Wings'), (4, 3, 1, 1049, null, null, 'Chicken Shawarma'),
  (4, 4, 1, 1201, null, null, 'Half Liter Coke/Pepsi'),
  (5, 1, 5, 1028, null, null, 'Zinger Burger'), (5, 2, 1, 614, null, null, '1 Liter Coke/Pepsi'),
  (6, 1, 5, 1030, null, null, 'Patty Burger'), (6, 2, 1, 614, null, null, '1 Liter Coke/Pepsi'),
  (7, 1, 10, 1028, null, null, 'Zinger Burger'), (7, 2, 1, 616, null, null, 'Jumbo Coke/Pepsi'),
  (8, 1, 2, 1028, null, null, 'Zinger Burger'), (8, 2, 1, null, 'Pizzas', 'M', 'Medium Pizza'), (8, 3, 1, 614, null, null, '1 Liter Coke'),
  (9, 1, 1, null, 'Pizzas', 'S', 'Small Pizza (Tikka or Fajita)'), (9, 2, 1, 613, null, null, 'Regular Coke/Pepsi'),
  (10, 1, 1, null, 'Pizzas', 'M', 'Medium Pizza (Tikka or Fajita)'), (10, 2, 1, 1201, null, null, 'Half Liter Coke/Pepsi'),
  (11, 1, 1, null, 'Pizzas', 'L', 'Large Pizza (Tikka or Fajita)'), (11, 2, 1, 614, null, null, '1 Liter Coke/Pepsi'),
  (12, 1, 2, null, 'Pizzas', 'M', 'Medium Pizza (Tikka or Fajita)'), (12, 2, 2, 1028, null, null, 'Zinger Burger'),
  (12, 3, 1, 1212, null, null, '5 Wings'), (12, 4, 1, 616, null, null, 'Jumbo Coke/Pepsi'),
  (13, 1, 2, null, 'Pizzas', 'L', 'Large Pizza (Tikka or Fajita)'), (13, 2, 2, 1028, null, null, 'Zinger Burger'),
  (13, 3, 2, 1030, null, null, 'Patty Burger'), (13, 4, 1, 616, null, null, 'Jumbo Coke/Pepsi'),
  (14, 1, 1, 1214, null, null, '3 Wings'), (14, 2, 1, 1030, null, null, 'Patty Burger'), (14, 3, 1, 1211, null, null, '5 Nuggets'),
  (14, 4, 1, 1215, null, null, '5 Hot Shot'), (14, 5, 1, 1201, null, null, 'Half Liter Coke/Pepsi'),
  (15, 1, 1, 1028, null, null, 'Zinger Burger'), (15, 2, 1, 1214, null, null, '3 Wings'), (15, 3, 1, 613, null, null, 'Regular Coke/Pepsi'),
  (16, 1, 1, 1028, null, null, 'Zinger Burger'), (16, 2, 1, 1034, null, null, 'Pizza Burger'), (16, 3, 1, 1211, null, null, '5 Nuggets'),
  (16, 4, 1, 1201, null, null, 'Half Liter Coke/Pepsi'),
  (17, 1, 1, null, 'Pizzas', 'S', 'Small Pizza (Tikka or Fajita)'), (17, 2, 1, 1028, null, null, 'Zinger Burger'),
  (17, 3, 1, 1049, null, null, 'Shawarma'), (17, 4, 1, 1201, null, null, 'Half Liter Coke/Pepsi'),
  (18, 1, 1, null, 'Pizzas', 'L', 'Large Pizza (Tikka or Fajita)'), (18, 2, 1, null, 'Pizzas', 'M', 'Medium Pizza'),
  (18, 3, 2, 1028, null, null, 'Zinger Burger'), (18, 4, 1, 615, null, null, '1.5 Liter Coke/Pepsi'),
  (19, 1, 1, null, 'Pizzas', 'S', 'Small Pizza (Tikka or Fajita)'), (19, 2, 1, 1060, null, null, 'Leg Piece'),
  (19, 3, 1, 1201, null, null, 'Half Liter Coke/Pepsi'),
  -- No size on the paper; the price fits Large (1600) and a liter.
  (20, 1, 1, 1081, null, 'L', 'Behari Pizza (Large)'), (20, 2, 1, 614, null, null, '1 Liter Coke/Pepsi'),
  (21, 1, 1, 1077, null, 'L', 'Large Crave Station Special Pizza'), (21, 2, 2, 1028, null, null, 'Zinger Burger'),
  (21, 3, 1, 1211, null, null, '5 Nuggets'), (21, 4, 1, 1213, null, null, '5 B.B.Q Wings'), (21, 5, 1, 615, null, null, '1.5 Liter Coke/Pepsi'),
  (22, 1, 2, null, 'Pizzas', 'S', 'Small Pizza (Tikka or Fajita)'), (22, 2, 1, 1201, null, null, 'Half Liter Coke/Pepsi'),
  (23, 1, 2, null, 'Pizzas', 'M', 'Medium Pizza (Tikka or Fajita)'), (23, 2, 1, 614, null, null, '1 Liter Coke/Pepsi'),
  (24, 1, 2, null, 'Pizzas', 'L', 'Large Pizza (Tikka or Fajita)'), (24, 2, 1, 615, null, null, '1.5 Liter Coke/Pepsi'),
  (25, 1, 3, null, 'Pizzas', 'L', 'Large Pizza (Tikka or Fajita)'), (25, 2, 1, 616, null, null, 'Jumbo Coke'),
  (26, 1, 1, null, 'Pizzas', 'L', 'Large Pizza (Tikka or Fajita)'), (26, 2, 1, null, 'Pizzas', 'M', 'Medium Pizza'),
  (26, 3, 2, 1028, null, null, 'Zinger Burger'), (26, 4, 2, 1030, null, null, 'Patty Burger'), (26, 5, 1, 1059, null, null, '10 Nuggets'),
  (26, 6, 1, 1212, null, null, '5 Hot Wings'), (26, 7, 1, 1217, null, null, 'Pound Cake, with decoration'), (26, 8, 1, 1202, null, null, '2 Liter Coke'),
  (27, 1, 1, null, 'Pizzas', 'L', 'Large Pizza (Tikka or Fajita)'), (27, 2, 2, 1030, null, null, 'Patty Burger'),
  (27, 3, 2, 1216, null, null, 'Chapli Burger'), (27, 4, 1, 1217, null, null, 'Pound Cake, with decoration'), (27, 5, 1, 615, null, null, '1.5 Liter Coke'),
  (28, 1, 1, 1030, null, null, 'Patty Burger'), (28, 2, 1, 1211, null, null, '5 Nuggets'), (28, 3, 1, 1218, null, null, 'Juice'), (28, 4, 1, 1219, null, null, 'Toy');

insert into public.deals (id, name, category, items, price, available, price_tbd, updated_at)
select 9200 + d.n, d.name, 'Deals',
  (select jsonb_agg(case when p.qty > 1 then p.qty || '× ' else '' end || p.label order by p.sort) from tmp_new_parts p where p.deal = d.n),
  d.price, true, false, null::timestamptz
from (values
  (1, 'Deal 1', 520), (2, 'Deal 2', 730), (3, 'Deal 3', 1050), (4, 'Deal 4', 870), (5, 'Deal 5', 1700), (6, 'Deal 6', 1400),
  (7, 'Deal 7', 3300), (8, 'Deal 8', 1650), (9, 'Deal 9', 600), (10, 'Deal 10', 1030), (11, 'Deal 11', 1450), (12, 'Deal 12', 2980),
  (13, 'Deal 13', 3880), (14, 'Deal 14', 970), (15, 'Deal 15', 560), (16, 'Deal 16', 930), (17, 'Deal 17', 1130), (18, 'Deal 18', 2980),
  (19, 'Deal 19', 1050), (20, 'Deal 20', 1700), (21, 'Deal 21 - Crave Station Super Offer', 2950), (22, 'Deal 22', 1150),
  (23, 'Deal 23', 1980), (24, 'Deal 24', 2700), (25, 'Deal 25', 4000), (26, 'Deal 26 - Happy Birthday', 5200),
  (27, 'Deal 27 - Happy Birthday', 3580), (28, 'Kids Deal', 650)
) as d(n, name, price);

insert into public.deal_components (deal_id, menu_item_id, category, size_code, qty, label, sort)
select 9200 + p.deal, p.item_id, p.category, p.size_code, p.qty, p.label, p.sort from tmp_new_parts p;

-- ── 8. Self-check: anything unexpected rolls the whole migration back ─────
do $$
declare n numeric;
begin
  select count(*) into n from public.menu_items where deleted_at is null and available;
  if n <> 80 then raise exception 'items on sale: %', n; end if;
  if exists (select 1 from public.menu_items i where i.deleted_at is null and i.available and (i.price <= 0 or i.price_tbd
              or exists (select 1 from jsonb_array_elements(i.variants) v where (v ->> 'price')::numeric <= 0))) then
    raise exception 'an item on sale has no price'; end if;
  select count(*) into n from public.deals where deleted_at is null and available and price > 0;
  if n <> 28 then raise exception 'deals: %', n; end if;
  if exists (select 1 from public.menu_items where deleted_at is null and (name || desc_text) ~* '7 ?th|street')
    or exists (select 1 from public.deals where deleted_at is null and (name || items::text) ~* '7 ?th|street') then
    raise exception 'the other brand is still in a name'; end if;
  if exists (select 1 from public.menu_items i where i.deleted_at is null
             and not exists (select 1 from public.menu_categories c where c.name = i.cat and c.deleted_at is null)) then
    raise exception 'an item without a category'; end if;
  if exists (select 1 from public.deal_components c join public.deals d on d.id = c.deal_id left join public.menu_items i on i.id = c.menu_item_id
             where d.deleted_at is null and c.active and c.menu_item_id is not null and (i.deleted_at is not null
               or (c.size_code is not null and not exists (select 1 from jsonb_array_elements(i.variants) v where v ->> 'code' = c.size_code)))) then
    raise exception 'a deal uses a retired item or a size it does not have'; end if;
  if exists (select 1 from public.modifier_options o join public.modifier_groups g on g.id = o.group_id where o.active and g.active
             and (o.price_tbd or (select count(*) from public.modifier_option_prices p
                                  where p.option_id = o.id and p.size_code in ('S', 'M', 'L', 'P') and p.price > 0) <> 4)) then
    raise exception 'an extra has no price'; end if;
end $$;
