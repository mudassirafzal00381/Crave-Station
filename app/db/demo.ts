// The practice shop (docs/TRAINING-PLAN.md, `npm run demo`) and its test: the
// menu of the client with MADE-UP prices and recipes, a month of made-up sales,
// deliveries, refunds and shifts, and a few orders that are open right now.
// It fills a database that lives in the memory of this program. There is no
// address, key or connection here, so it cannot reach a real project.
import type { PGlite } from '@electric-sql/pglite';
import { as, openShift, type TestUser } from './harness';
import { seedMonths, type SeedUsers } from './seedMonths';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
export interface DemoUsers extends SeedUsers { kitchen: TestUser }

const uuid = () => crypto.randomUUID();
const PIZZA_PRICE = { S: 700, M: 1200, L: 1700, P: 2400 };
/** What a pizza of each size takes; the flavour adds nothing here. */
const PIZZA = { S: 0.45, M: 0.7, L: 1, P: 1.5 };
const RECIPES: [string, Record<string, number>][] = [   // category or item name, per piece
  ['Burgers', { 'Burger bun': 1, Chicken: 140, 'Cooking oil': 60, 'Tomato sauce': 15 }],
  ['Pasta', { Chicken: 90, 'Pizza cheese': 40, 'Tomato sauce': 60 }],
  ['Fries and Sides', { Potato: 250, 'Cooking oil': 60 }],
  ['Wings', { Chicken: 260, 'Cooking oil': 60 }],
  ['Roast Chicken', { Chicken: 450, 'Cooking oil': 40 }],
  ['Rolls and Wraps', { Flour: 90, Chicken: 110, 'Tomato sauce': 15 }],
];

export async function seedDemo(db: PGlite, users: DemoUsers, days = 30): Promise<void> {
  const { owner, manager, cashiers: [ali], kitchen } = users;
  const rpc = async (u: TestUser, fn: string, args: Row): Promise<any> => {
    const keys = Object.keys(args);
    const val = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
    return (await as<{ r: unknown }>(db, u, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => val(args[k]))))[0]!.r;
  };
  const all = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;

  await db.exec(`update public.business_settings set name = 'PRACTICE - Crave Station', tagline = 'Not a real shop', receipt_footer = 'PRACTICE - NOT A REAL BILL',
      currency_symbol = 'Rs.', tax_percent = 0, service_charge_percent = 0 where id = 1;
    update public.profiles set name = initcap(username);`);
  await seedMonths(db, users, { days, billsPerDay: 8, billsToday: 9 });

  // From now on the menu of the client is sold, with made-up prices.
  await db.exec(`update public.menu_items set deleted_at = now() where id between 8001 and 8009;
    update public.menu_categories c set deleted_at = now() where deleted_at is null and not exists (select 1 from public.menu_items i where i.cat = c.name and i.deleted_at is null) and c.name <> 'Deals';`);
  await db.query(`update public.menu_items i set price_tbd = false, variants = (select jsonb_agg(v || jsonb_build_object('price', ($1::jsonb ->> (v ->> 'code'))::int)) from jsonb_array_elements(i.variants) v)
    where i.deleted_at is null and jsonb_array_length(i.variants) > 0`, [JSON.stringify(PIZZA_PRICE)]);
  await db.exec(`update public.menu_items set price = 450, price_tbd = false where deleted_at is null and price_tbd;
    update public.deals set price = 1500, price_tbd = false where deleted_at is null and price_tbd;
    update public.modifier_option_prices p set price = case when o.name like '%Crust' then 150 else 60 end from public.modifier_options o where o.id = p.option_id and o.price_tbd;
    update public.modifier_options set price_tbd = false where price_tbd;`);

  // ── Recipes ──
  const ing = Object.fromEntries((await all('select id, name from public.ingredients')).map(r => [r.name, Number(r.id)]));
  const lines = (r: Record<string, number>, times = 1) => Object.entries(r).map(([n, q]) => ({ ingredient_id: ing[n], qty: ing[n] && n.endsWith('box') ? q : Math.round(q * times) }));
  for (const item of await all('select id, name, cat, variants from public.menu_items where deleted_at is null order by id')) {
    const save = (size: string, l: unknown) => rpc(owner, 'save_recipe', { p_kind: 'item', p_target: item.id, p_size: size, p_lines: l });
    if (item.cat === 'Pizzas') {
      for (const v of item.variants as { code: keyof typeof PIZZA }[]) await save(v.code, lines({ Flour: 320, 'Pizza cheese': 190, Chicken: 150, 'Tomato sauce': 90, 'Pizza box': 1 }, PIZZA[v.code]));
    } else if (/^Drink \(350/.test(item.name)) await save('', lines({ 'Soft drink 345 ml': 1 }));
    else { const r = RECIPES.find(([c]) => c === item.cat); if (r) await save('', lines(r[1])); }
  }
  const [cheese] = await all(`select id from public.modifier_options where name = 'Extra Cheese'`);
  await rpc(owner, 'save_recipe', { p_kind: 'extra', p_target: cheese!.id, p_size: '', p_lines: lines({ 'Pizza cheese': 60 }) });

  // ── People and an order at the supplier ──
  const today = (await all('select private.current_business_date()::text as d'))[0]!.d as string;
  for (const [name, designation, salary] of [['Demo Chef', 'Chef', 55000], ['Demo Rider', 'Rider', 30000]] as const) {
    const id = Number(await rpc(manager, 'save_employee', { p_employee: { name, designation, salary } }));
    for (let back = 6; back >= 0; back--) {
      const date = new Date(Date.parse(today) - back * 86400000).toISOString().slice(0, 10);
      await rpc(manager, 'mark_attendance', { p_employee_id: id, p_date: date, p_status: back === 3 ? 'late' : back === 5 ? 'absent' : 'present' });
    }
  }
  const [meat] = await all(`select id from public.suppliers where name = 'Test Meat House'`);
  await rpc(manager, 'create_purchase_order', { p_key: uuid(), p_order: { supplier_id: meat!.id, lines: [{ ingredient_id: ing.Chicken, qty: 20000, price: 0.7 }, { ingredient_id: ing['Beef patty'], qty: 60, price: 95 }] } });

  // ── The food of the sales above has been handed out; last night's backup was good ──
  const steps = ['new', 'preparing', 'ready', 'served'];
  for (const t of await all(`select id, status from public.kitchen_tickets where status in ('new', 'preparing', 'ready')`)) {
    for (const s of steps.slice(steps.indexOf(t.status) + 1)) await rpc(kitchen, 'set_ticket_status', { p_ticket_id: t.id, p_status: s, p_device: 'Kitchen' });
  }
  await db.exec(`insert into public.backup_log (ok, file_name, size_bytes, finished_at) values (true, 'practice', 420000, now() - interval '9 hours')`);

  // ── Right now: one shift is open, four orders are on their way ──
  if (!(await all(`select 1 from public.cash_sessions where status = 'open'`)).length) await openShift(db, ali, 5000);
  const size = async (id: number, code: string) => (await all(`select v ->> 'label' as l from public.menu_items, jsonb_array_elements(variants) v where id = $1 and v ->> 'code' = $2`, [id, code]))[0]!.l as string;
  const order = async (over: Row, ...status: string[]) => {
    const o = await rpc(ali, 'create_order', { p_key: uuid(), p_order: over, p_device: 'Counter PC' });
    for (const t of await all('select id from public.kitchen_tickets where order_id = $1', [o.id])) for (const s of status) await rpc(kitchen, 'set_ticket_status', { p_ticket_id: t.id, p_status: s, p_device: 'Kitchen' });
  };
  await order({ order_type: 'Dine-in', table_id: 3, lines: [{ itemId: 117, qty: 1, size: await size(117, 'L'), modifiers: [{ group: 'Extra Toppings', name: 'Extra Cheese' }] }, { itemId: 613, qty: 4 }] }, 'preparing', 'ready');
  await order({ order_type: 'Dine-in', table_id: 5, lines: [{ itemId: 201, qty: 3 }, { itemId: 413, qty: 1, note: 'extra spicy' }] }, 'preparing');
  await order({ order_type: 'Takeaway', lines: [{ itemId: 805, qty: 2 }, { itemId: 711, qty: 2 }] });
  await order({ order_type: 'Delivery', customer_phone: '0300 0000000', customer_address: 'Practice street 1', lines: [{ itemId: 101, qty: 1, size: await size(101, 'M') }] });
}
