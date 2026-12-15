// @vitest-environment node
// Migration 0033: every item, size, paid extra and deal on sale takes its ingredients out of the stock by itself.
import { readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import { readImport } from '../src/lib/csv';
import { addUser, as, createDb, migrationFiles, migrationSql, openShift, type TestUser } from './harness';

const menuOnly = async () => {                       // the menu on sale, without the recipes of 0033
  const db = await createDb(27);
  for (const f of migrationFiles().filter(x => x >= '0028' && !x.startsWith('0033'))) await db.exec(`begin; ${migrationSql(f)}; commit;`);
  return db;
};
const recipes = () => migrationSql(migrationFiles().find(f => f.startsWith('0033'))!);
const stock = async (db: PGlite) => Object.fromEntries((await db.query<{ name: string; q: number }>(
  'select i.name, sum(l.qty_delta)::float as q from ingredients i join stock_ledger l on l.ingredient_id = i.id group by 1')).rows.map(r => [r.name, r.q]));
const used = async (db: PGlite, act: () => Promise<unknown>) => {
  const before = await stock(db); await act(); const after = await stock(db);
  return Object.fromEntries(Object.keys(before).filter(k => before[k] !== after[k]).map(k => [k, +(before[k]! - after[k]!).toFixed(3)]));
};
const sell = async (db: PGlite, u: TestUser, lines: unknown[]) => {
  const o = (await as<{ o: { id: string; total: number } }>(db, u, 'select public.create_order(gen_random_uuid(), $1::jsonb, $2) as o', [JSON.stringify({ order_type: 'Takeaway', lines }), 'T']))[0]!.o;
  return (await as<{ r: { id: string; status: string } }>(db, u, 'select public.create_bill(p_key => gen_random_uuid(), p_bill => $1::jsonb, p_payments => $2::jsonb, p_device => $3) as r',
    [JSON.stringify({ order_ids: [o.id] }), JSON.stringify([{ method: 'cash', amount: Number(o.total) }]), 'T']))[0]!.r;
};

it('every sale on the menu moves the stock, exactly by the recipe', async () => {
  const db = await menuOnly();
  await db.exec(`begin; ${recipes()}; commit;`);
  const cashier = await addUser(db, 'cashier1', 'cashier', '4822'), owner = await addUser(db, 'owner1', 'owner', '7391');
  await openShift(db, cashier);

  // Nothing on sale is without a recipe, and no cost is far off what a shop can live with.
  const costs = await as<{ kind: string; name: string; size_code: string; price: number; pct: number | null; complete: boolean; no_cost: number }>(db, owner,
    `select c.kind, coalesce(m.name, d.name, o.name) as name, c.size_code, c.price::float, c.food_cost_percent::float as pct, c.complete, c.no_cost
       from menu_costs c left join menu_items m on c.kind = 'item' and m.id = c.ref_id left join deals d on c.kind = 'deal' and d.id = c.ref_id
       left join modifier_options o on c.kind = 'extra' and o.id = c.ref_id where c.kind <> 'extra' or o.active`);
  if (process.env.SHOW_COSTS) console.log(costs.map(c => `${c.pct}% ${c.kind} ${c.name} ${c.size_code} ${c.price}`).sort((a, b) => parseFloat(b) - parseFloat(a)).join('\n'));
  expect(costs.filter(c => !c.complete || c.no_cost).map(c => c.name)).toEqual([]);
  expect(costs.filter(c => c.pct !== null && (c.pct < 15 || c.pct > 85)).map(c => `${c.name} ${c.size_code} ${c.pct}%`)).toEqual([]);

  // A Large pizza with both extras.
  let bill: { id: string; status: string };
  const takes = { 'Flour (maida)': 300, 'Yeast': 3, 'Cooking oil': 20, 'Pizza sauce': 90, 'Mozzarella cheese': 160 + 60, 'Pizza box large': 1, 'Onion': 40, 'Capsicum': 40,
    'Tomato': 30, 'Boneless chicken': 140 + 80, 'Chicken spice mix': 8 };
  expect(await used(db, async () => { bill = await sell(db, cashier, [{ itemId: 1065, qty: 1, size: 'Large', price: 1300 + 150 + 200,
    modifiers: ['Extra Cheese', 'Extra Chicken'].map(name => ({ group: 'Extra Toppings', name })) }]); })).toEqual(takes);
  expect(bill!.status).toBe('paid');

  // Deal 1: zinger burger, small fries, 350 ml drink.
  expect(await used(db, () => sell(db, cashier, [{ dealId: 9201, qty: 2, price: 520, choices: [] }]))).toEqual({
    'Boneless chicken': 200, 'Breading flour': 60, 'Chicken spice mix': 8, 'Cooking oil': 80, 'Burger bun': 2, 'Mayonnaise': 40, 'Ketchup': 46, 'Lettuce': 24,
    'Wrapping paper': 2, 'Frozen fries': 300, 'Food box': 2, 'Drink 350 ml': 2 });

  // Every item in every size, and every deal with its pizzas chosen: nothing "sold without recipe".
  const items = (await db.query<{ id: number; price: number; variants: { label: string; price: number }[] | null }>('select id::int, price::float, variants from menu_items where deleted_at is null and available order by id')).rows;
  const deals = (await db.query<{ id: number; price: number }>('select id::int, price::float from deals where deleted_at is null order by id')).rows;
  const parts = (await db.query<{ deal_id: number; id: number; qty: number }>('select deal_id::int, id::int, qty from deal_components where category is not null')).rows;
  const lines = [...items.flatMap(i => (i.variants?.length ? i.variants.map(v => ({ itemId: i.id, qty: 1, size: v.label, price: v.price })) : [{ itemId: i.id, qty: 1, price: i.price }])),
    ...deals.map(d => ({ dealId: d.id, qty: 1, price: d.price, choices: parts.filter(p => p.deal_id === d.id).flatMap(p => Array.from({ length: p.qty }, () => ({ componentId: p.id, itemId: 1065 }))) }))];
  for (let i = 0; i < lines.length; i += 40) await sell(db, cashier, lines.slice(i, i + 40));
  expect((await db.query('select * from stock_gaps')).rows).toEqual([]);
  // Opening stock is enough for one of everything.
  expect(Object.entries(await stock(db)).filter(([, q]) => q < 0)).toEqual([]);

  // It never runs twice over what is there.
  await expect(db.exec(recipes())).rejects.toThrow(/already/);
}, 300_000);

it('the two files of docs/stock-estimate go through Stock → Import and give the same', async () => {
  const a = await menuOnly(), b = await menuOnly();
  await a.exec(`begin; ${recipes()}; commit;`);
  const owner = await addUser(b, 'owner1', 'owner', '7391');
  for (const kind of ['ingredients', 'recipes'] as const) {
    const rows = readImport(kind, readFileSync(`../docs/stock-estimate/${kind}.csv`, 'utf8'));
    const [r] = await as<{ r: { errors: unknown[] } }>(b, owner, 'select public.import_stock_file($1, $2::jsonb, true, $3) as r', [kind, JSON.stringify(rows.map(x => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'row' ? v : String(v)])))), 'T']);
    expect(r!.r.errors).toEqual([]);
  }
  const all = `select json_agg(x order by x::text) as j from (
    select i.name, i.unit, i.category, i.min_level::float, i.avg_cost::float, (select sum(qty_delta)::float from stock_ledger l where l.ingredient_id = i.id)::text as q from ingredients i
    union all select r.menu_item_id::text, r.size_code, i.name, r.qty::float, 0, 'item' from recipes r join ingredients i on i.id = r.ingredient_id
    union all select r.option_id::text, r.size_code, i.name, r.qty::float, 0, 'extra' from modifier_recipes r join ingredients i on i.id = r.ingredient_id) x`;
  expect((await a.query(all)).rows).toEqual((await b.query(all)).rows);
}, 300_000);
