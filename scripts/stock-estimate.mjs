// Starting recipes, costs and opening stock for the menu of 0028/0029.
// EVERY NUMBER HERE IS AN ESTIMATE: the shop replaces them with its own.
// `node scripts/stock-estimate.mjs` writes the two CSV files of Stock → Import.
// Migration 0033 was made once with `--sql <file>` and is never written again.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// name: [category, unit people buy in, warn at, rupees per unit, opening stock]
export const INGREDIENTS = {
  'Flour (maida)': ['Dough and bread', 'kg', 20, 130, 100],
  'Yeast': ['Dough and bread', 'kg', 0.5, 1200, 3],
  'Burger bun': ['Dough and bread', 'pcs', 40, 28, 250],
  'Shawarma bread': ['Dough and bread', 'pcs', 30, 20, 150],
  'Paratha': ['Dough and bread', 'pcs', 30, 30, 150],
  'Bread slice': ['Dough and bread', 'pcs', 30, 9, 150],
  'Pasta (dry)': ['Dough and bread', 'kg', 3, 400, 15],
  'Boneless chicken': ['Meat', 'kg', 10, 950, 60],
  'Chicken wing': ['Meat', 'pcs', 50, 25, 300],
  'Chicken leg piece': ['Meat', 'pcs', 10, 170, 40],
  'Chicken chest piece': ['Meat', 'pcs', 10, 200, 40],
  'Chicken patty': ['Meat', 'pcs', 30, 60, 150],
  'Beef patty': ['Meat', 'pcs', 15, 150, 60],
  'Chicken nugget': ['Meat', 'pcs', 50, 20, 300],
  'Chapli kabab (raw)': ['Meat', 'pcs', 15, 60, 80],
  'Seekh kabab (raw)': ['Meat', 'pcs', 20, 40, 120],
  'Mozzarella cheese': ['Dairy', 'kg', 8, 1500, 40],
  'Cheese slice': ['Dairy', 'pcs', 40, 28, 250],
  'Cream': ['Dairy', 'litre', 2, 900, 10],
  'Milk': ['Dairy', 'litre', 3, 220, 15],
  'Onion': ['Vegetables', 'kg', 3, 120, 20],
  'Capsicum': ['Vegetables', 'kg', 3, 200, 15],
  'Tomato': ['Vegetables', 'kg', 3, 120, 15],
  'Cabbage': ['Vegetables', 'kg', 3, 80, 15],
  'Lettuce': ['Vegetables', 'kg', 1, 300, 6],
  'Olives': ['Vegetables', 'kg', 1, 1200, 5],
  'Mushroom': ['Vegetables', 'kg', 1, 1000, 4],
  'Sweet corn': ['Vegetables', 'kg', 1, 500, 5],
  'Frozen fries': ['Frozen', 'kg', 10, 450, 50],
  'Pizza sauce': ['Sauces', 'kg', 3, 350, 20],
  'Mayonnaise': ['Sauces', 'kg', 3, 550, 20],
  'Ketchup': ['Sauces', 'kg', 2, 300, 15],
  'Hot sauce': ['Sauces', 'kg', 1, 450, 6],
  'B.B.Q sauce': ['Sauces', 'kg', 1, 600, 6],
  'White sauce mix': ['Sauces', 'kg', 1, 700, 6],
  'Cooking oil': ['Dry goods', 'litre', 10, 520, 60],
  'Chicken spice mix': ['Dry goods', 'kg', 1, 1200, 8],
  'Breading flour': ['Dry goods', 'kg', 5, 300, 30],
  'Pizza box small': ['Packing', 'pcs', 30, 25, 200],
  'Pizza box medium': ['Packing', 'pcs', 30, 35, 200],
  'Pizza box large': ['Packing', 'pcs', 30, 50, 200],
  'Pizza box family': ['Packing', 'pcs', 15, 70, 80],
  'Food box': ['Packing', 'pcs', 50, 15, 400],
  'Wrapping paper': ['Packing', 'pcs', 100, 3, 1000],
  'Dip cup': ['Packing', 'pcs', 50, 4, 400],
  'Drink 350 ml': ['Drinks', 'pcs', 24, 60, 120],
  'Drink half liter': ['Drinks', 'pcs', 24, 75, 120],
  'Drink 1 liter': ['Drinks', 'pcs', 12, 130, 72],
  'Drink 1.5 liter': ['Drinks', 'pcs', 12, 165, 72],
  'Drink 2 liter': ['Drinks', 'pcs', 6, 170, 36],
  'Drink 2.25 liter': ['Drinks', 'pcs', 6, 230, 36],
  'Water small': ['Drinks', 'pcs', 24, 35, 96],
  'Water large': ['Drinks', 'pcs', 12, 70, 48],
  'Juice pack': ['Drinks', 'pcs', 10, 50, 40],
  'Pound cake': ['Deal items', 'pcs', 2, 500, 6],
  'Toy': ['Deal items', 'pcs', 5, 60, 25],
};

// Recipe lines in g, ml or pieces. `add` joins recipes and sums what is in both.
const add = (...parts) => parts.reduce((all, p) => {
  for (const [k, v] of Object.entries(p)) all[k] = +((all[k] ?? 0) + v).toFixed(3);
  return all;
}, {});
const times = (r, n) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +(v * n).toFixed(3)]));

// One column per size: Small, Medium, Large, Family.
const SIZE = { S: 0, M: 1, L: 2, P: 3 };
const by = (size, rows) => Object.fromEntries(Object.entries(rows).map(([k, q]) => [k, Array.isArray(q) ? q[SIZE[size]] : q]));
const BOX = { S: 'Pizza box small', M: 'Pizza box medium', L: 'Pizza box large', P: 'Pizza box family' };
const base = z => ({ ...by(z, { 'Flour (maida)': [110, 200, 300, 450], 'Yeast': [1, 2, 3, 4.5], 'Cooking oil': [8, 14, 20, 30],
  'Pizza sauce': [35, 60, 90, 130], 'Mozzarella cheese': [60, 110, 160, 250] }), [BOX[z]]: 1 });
const veg = z => by(z, { 'Onion': [15, 25, 40, 60], 'Capsicum': [15, 25, 40, 60], 'Tomato': [10, 20, 30, 45] });
const meat = z => by(z, { 'Boneless chicken': [50, 90, 140, 220], 'Chicken spice mix': [3, 5, 8, 12] });
const olives = z => by(z, { 'Olives': [5, 10, 15, 25] });
const mushroom = z => by(z, { 'Mushroom': [10, 20, 30, 45] });
const hot = z => by(z, { 'Hot sauce': [8, 15, 22, 35] });
const bbq = z => by(z, { 'B.B.Q sauce': [12, 22, 35, 50] });
const creamy = z => by(z, { 'Cream': [10, 20, 30, 45] });
const mayo = z => by(z, { 'Mayonnaise': [12, 22, 35, 50] });
const cheese = z => by(z, { 'Mozzarella cheese': [20, 40, 60, 90] });
const kabab = z => by(z, { 'Seekh kabab (raw)': [1, 2, 3, 5] });
const chicken = z => add(base(z), veg(z), meat(z));
const PIZZAS = {
  'Chicken Tikka Pizza': chicken,
  'Chicken Fajita Pizza': z => add(chicken(z), by(z, { 'Capsicum': [5, 10, 15, 20] })),
  'Chicken Tandoori Pizza': chicken,
  'Chicken Bar B Q Pizza': z => add(chicken(z), bbq(z)),
  'Chicken Hot & Spicy Pizza': z => add(chicken(z), hot(z)),
  'Chicken Supreme Pizza': z => add(chicken(z), olives(z), mushroom(z)),
  'Chicken Mughlai Pizza': z => add(chicken(z), creamy(z)),
  'Chicken Afghani Pizza': z => add(chicken(z), creamy(z)),
  'Chicken Achari Pizza': z => add(chicken(z), by(z, { 'Chicken spice mix': [2, 3, 4, 6] })),
  'Chicken Peri Peri Pizza': z => add(chicken(z), hot(z), mayo(z)),
  'Cheese Lover Pizza': z => add(base(z), cheese(z)),
  'Vegetable Pizza': z => add(base(z), veg(z), olives(z), mushroom(z), by(z, { 'Sweet corn': [10, 20, 30, 45] })),
  'Crave Station Special Pizza': z => add(chicken(z), cheese(z), olives(z), mushroom(z), mayo(z)),
  'Chicken Crown Crust Pizza': z => add(chicken(z), cheese(z), mayo(z)),
  'Chicken Gola Kabab Pizza': z => add(base(z), veg(z), kabab(z), kabab(z), mayo(z)),
  'Chicken Lasagna Pizza': z => add(chicken(z), cheese(z), by(z, { 'Pasta (dry)': [25, 45, 70, 110], 'White sauce mix': [6, 12, 18, 28] })),
  'Chicken Behari Pizza': z => add(chicken(z), olives(z), mayo(z)),
  'Chicken Shahi Pizza': z => add(chicken(z), creamy(z), olives(z)),
  'Chicken Bonfire Pizza': z => add(chicken(z), hot(z), olives(z)),
  'Chicken Special Tikka Pizza': z => add(chicken(z), olives(z), mayo(z)),
  'Chicken Special Fajita Pizza': z => add(chicken(z), olives(z), mushroom(z)),
  'Chicken Malai Boti Pizza': z => add(chicken(z), creamy(z), mayo(z)),
  'Crave Station Kababish Pizza': z => add(base(z), veg(z), meat(z), kabab(z), mayo(z)),
  'Crave Station Extreme Kabab Crust': z => add(chicken(z), kabab(z), cheese(z), mayo(z)),
  'Double Extreme Pizza': z => add(chicken(z), meat(z), cheese(z), olives(z), mushroom(z), mayo(z)),
};
// Crown/lasagna style pizzas without a Small, and Double Extreme without a Family.
const SIZES_OF = { 'Crave Station Special Pizza': 'MLP', 'Chicken Lasagna Pizza': 'MLP', 'Crave Station Extreme Kabab Crust': 'MLP', 'Double Extreme Pizza': 'ML' };

const zinger = { 'Boneless chicken': 100, 'Breading flour': 30, 'Chicken spice mix': 4, 'Cooking oil': 25 };
const boti = { 'Boneless chicken': 90, 'Chicken spice mix': 5, 'Cooking oil': 8 };
const bun = { 'Burger bun': 1, 'Mayonnaise': 20, 'Ketchup': 8, 'Lettuce': 12, 'Wrapping paper': 1 };
const wrap = { 'Mayonnaise': 20, 'Onion': 15, 'Cabbage': 25, 'Wrapping paper': 1 };
const shawarma = add({ 'Shawarma bread': 1 }, wrap);
const roll = add({ 'Paratha': 1 }, wrap);
const slice = { 'Cheese slice': 1 };
const patty = { 'Chicken patty': 1, 'Cooking oil': 10 };
const beef = { 'Beef patty': 1, 'Cooking oil': 10 };
const melt = { 'Mozzarella cheese': 25, 'Pizza sauce': 15 };
const creamy2 = { 'Cream': 10 };
const sandwich = { 'Bread slice': 3, 'Mayonnaise': 25, 'Cabbage': 25, 'Tomato': 15, 'Food box': 1 };
const bigSandwich = { 'Flour (maida)': 150, 'Yeast': 1.5, 'Cooking oil': 12, 'Mozzarella cheese': 80, 'Pizza sauce': 40, 'Mayonnaise': 25, 'Onion': 20, 'Capsicum': 20, 'Food box': 1 };
const wing = { 'Chicken wing': 1, 'Breading flour': 8, 'Cooking oil': 7, 'Chicken spice mix': 1 };
const hotShot = { 'Boneless chicken': 15, 'Breading flour': 5, 'Cooking oil': 5, 'Chicken spice mix': 0.5 };
const nugget = { 'Chicken nugget': 1, 'Cooking oil': 4 };
const dip = { 'Mayonnaise': 25, 'Dip cup': 1 };
const box = { 'Food box': 1 };
const friesOf = g => ({ 'Frozen fries': g, 'Cooking oil': g / 10, 'Ketchup': 15, 'Food box': 1 });
const pasta = { 'Pasta (dry)': 100, 'Boneless chicken': 80, 'White sauce mix': 15, 'Milk': 80, 'Cream': 40, 'Mozzarella cheese': 25, 'Cooking oil': 8, 'Chicken spice mix': 4, 'Food box': 1 };
const twoSizes = r => ({ S: r, L: { ...times(r, 2), 'Food box': 1 } });

const ITEMS = {
  'Zinger Burger': add(zinger, bun), 'Zinger Cheese Burger': add(zinger, bun, slice),
  'Patty Burger': add(patty, bun), 'Chicken Cheese Patty Burger': add(patty, bun, slice),
  'Grilled Burger': add(boti, bun), 'Tower Burger': add(zinger, patty, bun, slice),
  'Pizza Burger': add(patty, bun, melt), 'Hot & Spicy Burger': add(patty, bun, { 'Hot sauce': 12 }),
  'Malai Boti Burger': add(boti, bun, creamy2), 'Double Zinger Burger': add(zinger, zinger, bun),
  'Crave Station Special Pizza Burger': add(patty, bun, melt, slice), 'Crave Station Special Zinger Burger': add(zinger, bun, slice, { 'Hot sauce': 10 }),
  'Beef Burger': add(beef, bun), 'Beef Cheese Burger': add(beef, bun, slice), 'Special Beef Burger': add(beef, beef, bun, slice, slice),
  'Malai Boti Roll': add(boti, roll, creamy2), 'Behari Malai Boti Roll': add(boti, roll, creamy2, { 'Boneless chicken': 15 }),
  'Behari Cheese Roll': add(boti, roll, slice), 'Behari Shawarma': add(boti, shawarma), 'Chicken Roll': add(boti, roll),
  'Zinger Paratha': add(zinger, roll), 'Behari Roll': add(boti, roll), 'Chicken Cheese Shawarma': add(times(boti, 0.7), shawarma, slice),
  'Chicken Shawarma': add(times(boti, 0.7), shawarma), 'Zinger Shawarma': add(zinger, shawarma), 'Zinger Cheese Shawarma': add(zinger, shawarma, slice),
  'Turkish Roll': add(boti, roll, { 'Mozzarella cheese': 20 }),
  'Hot Wings (10 Pcs)': add(times(wing, 10), { 'Hot sauce': 30 }, box, dip), 'B.B.Q Wings (10 Pcs)': add(times(wing, 10), { 'B.B.Q sauce': 50 }, box, dip),
  'Nuggets (10 Pcs)': add(times(nugget, 10), box, dip), 'Hot Shot (10 Pcs)': add(times(hotShot, 10), box, dip),
  'Leg Piece': { 'Chicken leg piece': 1, 'Breading flour': 35, 'Cooking oil': 30, 'Chicken spice mix': 5, 'Food box': 1 },
  'Chest Piece': { 'Chicken chest piece': 1, 'Breading flour': 40, 'Cooking oil': 30, 'Chicken spice mix': 5, 'Food box': 1 },
  'Chapli Kabab': { 'Chapli kabab (raw)': 1, 'Cooking oil': 12, 'Wrapping paper': 1 }, 'Seekh Kabab': { 'Seekh kabab (raw)': 1, 'Cooking oil': 4, 'Wrapping paper': 1 },
  'Nuggets (5 Pcs)': add(times(nugget, 5), box), 'Hot Wings (5 Pcs)': add(times(wing, 5), { 'Hot sauce': 15 }, box),
  'B.B.Q Wings (5 Pcs)': add(times(wing, 5), { 'B.B.Q sauce': 25 }, box), 'Wings (3 Pcs)': add(times(wing, 3), box), 'Hot Shot (5 Pcs)': add(times(hotShot, 5), box),
  'Chapli Burger': add({ 'Chapli kabab (raw)': 1, 'Cooking oil': 12 }, bun), 'Pound Cake': { 'Pound cake': 1 }, 'Juice': { 'Juice pack': 1 }, 'Toy': { 'Toy': 1 },
  'Dip Sauce': dip, 'Cheese Slice': slice,
  'Drink (350ml)': { 'Drink 350 ml': 1 }, 'Drink (Half Liter)': { 'Drink half liter': 1 }, 'Drink (1 Liter)': { 'Drink 1 liter': 1 },
  'Drink (1.5 Liter)': { 'Drink 1.5 liter': 1 }, 'Drink (2 Liter)': { 'Drink 2 liter': 1 }, 'Drink (2.25 Liter)': { 'Drink 2.25 liter': 1 },
  'Small Water': { 'Water small': 1 }, 'Large Water': { 'Water large': 1 },
  'Pizza Sandwich': add(bigSandwich, times(boti, 1.2)), 'Behari Pizza Sandwich': add(bigSandwich, times(boti, 1.5)),
  'Tikka / Fajita Sandwich': add(sandwich, times(boti, 0.8)), 'Malai Boti Sandwich': add(sandwich, boti, creamy2),
  'Crave Station Special Sandwich': add(sandwich, times(boti, 1.3), slice, { 'Bread slice': 1, 'Mozzarella cheese': 30 }),
};
const friesLoad = { 'Boneless chicken': 60, 'Cheese slice': 2, 'Mayonnaise': 25, 'Chicken spice mix': 3 };
const SIZED = {
  'Fries': { S: friesOf(150), L: friesOf(270), P: friesOf(350) },
  'Loaded Fries': twoSizes(add(friesOf(180), friesLoad)), 'Zinger Fries': twoSizes(add(friesOf(180), zinger, slice, { 'Mayonnaise': 25 })),
  'Alfredo Pasta': twoSizes(pasta), 'Creamy Pasta': twoSizes(add(pasta, { 'Cream': 15 })),
  'Crispy Pasta': twoSizes(add(pasta, { 'Breading flour': 25, 'Cooking oil': 15 })),
  'Crave Station Special Pasta': twoSizes(add(pasta, { 'Mozzarella cheese': 20, 'Olives': 8, 'Mushroom': 15 })),
};
const EXTRAS = {
  'Extra Toppings: Extra Cheese': { S: { 'Mozzarella cheese': 30 }, M: { 'Mozzarella cheese': 45 }, L: { 'Mozzarella cheese': 60 }, P: { 'Mozzarella cheese': 70 } },
  'Extra Toppings: Extra Chicken': { S: { 'Boneless chicken': 40 }, M: { 'Boneless chicken': 60 }, L: { 'Boneless chicken': 80 }, P: { 'Boneless chicken': 100 } },
};

const UNIT = { kg: ['g', 1000], litre: ['ml', 1000], pcs: ['pcs', 1] };
export const RECIPES = [];   // [type, name, size, ingredient, quantity, unit]
const put = (type, name, size, lines) => {
  for (const [i, q] of Object.entries(lines)) {
    if (!INGREDIENTS[i]) throw new Error(`${name}: "${i}" is not an ingredient`);
    RECIPES.push([type, name, size, i, q, UNIT[INGREDIENTS[i][1]][0]]);
  }
};
for (const [n, r] of Object.entries(PIZZAS)) for (const z of SIZES_OF[n] ?? 'SMLP') put('item', n, z, r(z));
for (const [n, r] of Object.entries(SIZED)) for (const [z, lines] of Object.entries(r)) put('item', n, z, lines);
for (const [n, r] of Object.entries(ITEMS)) put('item', n, '', r);
for (const [n, r] of Object.entries(EXTRAS)) for (const [z, lines] of Object.entries(r)) put('extra', n, z, lines);

const unused = Object.keys(INGREDIENTS).filter(i => !RECIPES.some(r => r[3] === i));
if (unused.length) throw new Error('Not used in any recipe: ' + unused.join(', '));

const cell = v => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
const csv = (head, rows) => [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
const folder = fileURLToPath(new URL('../docs/stock-estimate/', import.meta.url));
mkdirSync(folder, { recursive: true });
writeFileSync(folder + 'ingredients.csv', csv(['name', 'unit', 'category', 'min_level', 'average_cost', 'opening_stock'],
  Object.entries(INGREDIENTS).map(([n, [cat, unit, min, cost, open]]) => [n, unit, cat, min, cost, open])));
writeFileSync(folder + 'recipes.csv', csv(['type', 'name', 'size', 'ingredient', 'quantity', 'unit'], RECIPES));

const out = process.argv[process.argv.indexOf('--sql') + 1];
if (process.argv.includes('--sql')) {
  const s = v => `'${String(v).replaceAll("'", "''")}'`;
  const names = Object.keys(INGREDIENTS);
  const ing = Object.entries(INGREDIENTS).map(([n, [cat, unit, min, cost, open]], k) => {
    const [u, f] = UNIT[unit];
    return `(${k + 1},${s(n)},${s(u)},${s(cat)},${+(min * f).toFixed(3)},${+(cost / f).toFixed(6)},${+(open * f).toFixed(3)})`;
  });
  // One line per item: type, name, sizes, "ingredient number:quantity per size ...".
  const items = new Map();
  for (const [type, name, size, i, q] of RECIPES) {
    const k = JSON.stringify([type, name.replace('Extra Toppings: ', '')]);
    const it = items.get(k) ?? { sizes: [], lines: new Map() };
    items.set(k, it);
    if (!it.sizes.includes(size)) it.sizes.push(size);
    const row = it.lines.get(i) ?? {};
    it.lines.set(i, row);
    row[size] = q;
  }
  const rec = [...items].map(([k, it]) => `(${JSON.parse(k).map(s).join(',')},${s(it.sizes.join(''))},${
    s([...it.lines].map(([i, row]) => names.indexOf(i) + 1 + ':' + it.sizes.map(z => row[z] ?? 0).join('/')).join(' '))})`);
  writeFileSync(out, `-- 0033 — Starting recipes, costs and opening stock (ESTIMATES)
--
-- The stock rules of 0014/0015 were live, but there was no recipe yet, so no
-- sale moved any stock. This fills in every item, size and paid extra on sale
-- (menu of 0028/0029). The quantities, costs and the opening stock are
-- estimates to start with, asked for by the owner on 2026-12-14: the shop
-- corrects them in Menu → Recipe, Stock → Import and with a stocktake.
-- Made by scripts/stock-estimate.mjs; the same numbers are in docs/stock-estimate.
-- Only for this client (docs/NEW_CLIENT_SETUP.md).

create temporary table est_ingredients (no int, name text, unit text, category text, min_level numeric, avg_cost numeric, stock numeric) on commit drop;
insert into est_ingredients values
${ing.join(',\n')};

-- sizes: S, M, L, P (family), '' = the item has none.
-- uses: "number of the ingredient above:quantity for each size", in g, ml or pieces.
create temporary table est_items (type text, name text, sizes text, uses text) on commit drop;
insert into est_items values
${rec.join(',\n')};

create temporary table est_recipes on commit drop as
select e.type, e.name, z.size, jsonb_object_agg(i.name, split_part(split_part(u.use, ':', 2), '/', z.n::int)::numeric)
                                 filter (where split_part(split_part(u.use, ':', 2), '/', z.n::int)::numeric > 0) as lines
  from est_items e
  cross join lateral regexp_split_to_table(e.sizes, '') with ordinality z(size, n)
  cross join lateral regexp_split_to_table(e.uses, ' ') u(use)
  join est_ingredients i on i.no = split_part(u.use, ':', 1)::int
 group by e.type, e.name, z.size;

do $$
declare v_missing text; v_n int;
begin
  -- Never over something a person entered.
  if exists (select 1 from public.ingredients) or exists (select 1 from public.recipes) or exists (select 1 from public.modifier_recipes) then
    raise exception 'There are ingredients or recipes already';
  end if;

  select string_agg(e.type || ' ' || e.name || ' ' || e.size, ', ') into v_missing from est_recipes e
   where 1 <> case e.type
     when 'item' then (select count(*) from public.menu_items m where m.deleted_at is null and m.name = e.name
                         and case when e.size = '' then jsonb_array_length(coalesce(m.variants, '[]'::jsonb)) = 0
                                  else exists (select 1 from jsonb_array_elements(coalesce(m.variants, '[]'::jsonb)) v where v ->> 'code' = e.size) end)
     else (select count(*) from public.modifier_options o join public.modifier_groups g on g.id = o.group_id
            where g.name = 'Extra Toppings' and o.name = e.name and o.active) end;
  if v_missing is not null then raise exception 'Not on the menu, or there twice: %', v_missing; end if;

  insert into public.ingredients (name, unit, category, min_level, avg_cost)
  select e.name, e.unit, e.category, e.min_level, e.avg_cost from est_ingredients e;

  insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_name, business_date)
  select i.id, e.stock, 'adjustment', 'opening', i.id::text, 'Opening stock (estimate)', i.avg_cost, 'System setup', private.current_business_date()
    from est_ingredients e join public.ingredients i on i.name = e.name;

  insert into public.recipes (menu_item_id, size_code, ingredient_id, qty)
  select m.id, e.size, i.id, l.value::numeric
    from est_recipes e join public.menu_items m on m.name = e.name and m.deleted_at is null
    cross join lateral jsonb_each_text(e.lines) l join public.ingredients i on i.name = l.key
   where e.type = 'item';
  insert into public.modifier_recipes (option_id, size_code, ingredient_id, qty)
  select o.id, e.size, i.id, l.value::numeric
    from est_recipes e join public.modifier_options o on o.name = e.name and o.active
    join public.modifier_groups g on g.id = o.group_id and g.name = 'Extra Toppings'
    cross join lateral jsonb_each_text(e.lines) l join public.ingredients i on i.name = l.key
   where e.type = 'extra';

  select (select count(*) from public.recipes) + (select count(*) from public.modifier_recipes) into v_n;
  if v_n <> (select sum((select count(*) from jsonb_object_keys(e.lines))) from est_recipes e) then raise exception 'A recipe line is missing'; end if;
  insert into public.audit_log (action, table_name, record_id, new_data)
  values ('recipe_change', 'recipes', 'all', jsonb_build_object('note', 'Starting recipes (estimates), migration 0033', 'recipes', (select count(*) from est_recipes), 'lines', v_n));
end $$;
`);
}
console.log(`${Object.keys(INGREDIENTS).length} ingredients, ${RECIPES.length} recipe lines`);
