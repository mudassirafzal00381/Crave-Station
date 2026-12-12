// @vitest-environment node
// Phase 6A "done when", proven on a real Postgres with this repo's migrations:
// a sale takes exactly the recipe, once; a refund puts it back; a cashier reads
// no recipe, cost or stock. All recipes and costs here are made up.
import type { PGlite } from '@electric-sql/pglite';
import { addUser, as, createDb, type TestUser } from './harness';

let db: PGlite;
let owner: TestUser, manager: TestUser, cashier: TestUser, kitchen: TestUser;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const uuid = () => crypto.randomUUID();
const rpc = async (u: TestUser | null, fn: string, args: Row): Promise<Row> => {
  const keys = Object.keys(args);
  const val = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
  const rows = await as<{ r: Row }>(db, u, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => val(args[k])));
  return rows[0]!.r;
};
const all = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;

// Seeded by 0006/0008: the real menu of the client.
const PEPPERONI = 112, TIKKA = 101, DRINK = 613, FRIES = 401;
const ing: Record<string, number> = {};
const addIngredient = async (name: string, unit: string, avg_cost: number, extra: Row = {}) => {
  ing[name] = Number(await rpc(owner, 'save_ingredient', { p_ingredient: { name, unit, avg_cost, ...extra } }));
};
const recipe = (kind: string, target: number, size: string, lines: Record<string, number>, u = owner) =>
  rpc(u, 'save_recipe', { p_kind: kind, p_target: target, p_size: size, p_lines: Object.entries(lines).map(([n, qty]) => ({ ingredient_id: ing[n], qty })) });
const optionId = async (name: string) => Number((await all('select id from modifier_options where name = $1', [name]))[0]!.id);
const stock = async (): Promise<Record<string, number>> =>
  Object.fromEntries((await all('select name, stock::float from stock_levels order by name')).map(r => [r.name, r.stock]));
/** What changed in stock while fn ran. */
const moved = async (fn: () => Promise<unknown>) => {
  const before = await stock();
  await fn();
  const after = await stock();
  return Object.fromEntries(Object.keys(after).filter(k => after[k] !== (before[k] ?? 0)).map(k => [k, Math.round((after[k]! - (before[k] ?? 0)) * 1000) / 1000]));
};
const ledger = (refType: string, refId: unknown) =>
  all(`select i.name, l.type, l.qty_delta::float as qty from stock_ledger l join ingredients i on i.id = l.ingredient_id
        where l.ref_type = $1 and l.ref_id = $2 order by l.type, i.name`, [refType, String(refId)]);

const line = (itemId: number, size?: string, mods: string[] = [], qty = 1) => ({
  itemId, qty, ...(size ? { size } : {}), modifiers: mods.map(name => ({ group: name.includes('Crust') ? 'Crust' : 'Extra Toppings', name })),
});
const L = 'Large 12"';
const order = (lines: Row[], over: Row = {}) => rpc(cashier, 'create_order', { p_key: uuid(), p_order: { order_type: 'Takeaway', lines, ...over } });
const start = (orderId: string) => rpc(kitchen, 'set_order_status', { p_order_id: orderId, p_status: 'preparing' });
const bill = async (orderIds: string[], pay = true, key = uuid()) => {
  const [t] = await all('select sum(total)::float as t from orders where id = any($1)', [orderIds]);
  return rpc(cashier, 'create_bill', { p_key: key, p_bill: { order_ids: orderIds }, p_payments: pay ? (t!.t > 0 ? [{ method: 'cash', amount: t!.t }] : []) : null });
};
const approval = async (action: string, target: string, max: number) =>
  (await rpc(cashier, 'request_approval', { p_approver: manager.id, p_pin: manager.pin, p_action: action, p_target: target, p_max_amount: max })).approval_id as string;
const refund = async (b: Row, amount: number, prepared: boolean | null = null, key = uuid()) =>
  rpc(cashier, 'refund_bill', { p_key: key, p_bill_id: b.id, p_amount: amount, p_method: 'cash', p_reason_code: 'wrong_items', p_reason_text: '',
    p_approval: await approval('refund', b.id, amount), ...(prepared === null ? {} : { p_food_prepared: prepared }) });

const PEPPERONI_L = { Dough: 350, Mozzarella: 180, Pepperoni: 75.5, 'Pizza sauce': 90, 'Box 12 inch': 1 };

beforeAll(async () => {
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  manager = await addUser(db, 'manager1', 'manager', '4321');
  cashier = await addUser(db, 'cashier1', 'cashier', '1111');
  kitchen = await addUser(db, 'kitchen1', 'kitchen', '3333');
  for (const [n, u, c] of [['Dough', 'g', 0.15], ['Mozzarella', 'g', 2], ['Pepperoni', 'g', 3], ['Pizza sauce', 'ml', 0.5], ['Box 12 inch', 'pcs', 40],
    ['Box 9 inch', 'pcs', 30], ['Potato', 'g', 0.1], ['Bottle 350ml', 'pcs', 50], ['Chicken tikka', 'g', 1.5]] as const) await addIngredient(n, u, c, { min_level: 100 });
  await recipe('item', PEPPERONI, 'L', PEPPERONI_L);
  await recipe('item', PEPPERONI, 'M', { Dough: 220, Mozzarella: 110, Pepperoni: 45, 'Pizza sauce': 60, 'Box 9 inch': 1 });
  await recipe('item', TIKKA, 'L', { Dough: 350, Mozzarella: 150, 'Chicken tikka': 120, 'Box 12 inch': 1 });
  await recipe('item', FRIES, '', { Potato: 200 });
  await recipe('item', DRINK, '', { 'Bottle 350ml': 1 });
  await recipe('extra', await optionId('Extra Cheese'), 'L', { Mozzarella: 60 });
  await recipe('extra', await optionId('Extra Cheese'), '', { Mozzarella: 35 });
}, 120_000);
afterAll(() => db?.close());

describe('deduction at payment', () => {
  it('a Large Pepperoni with Extra Cheese takes exactly the recipe', async () => {
    const o = await order([line(PEPPERONI, L, ['Extra Cheese'])]);
    let b: Row = {};
    expect(await moved(async () => { b = await bill([o.id]); })).toEqual({ Dough: -350, Mozzarella: -240, Pepperoni: -75.5, 'Pizza sauce': -90, 'Box 12 inch': -1 });
    // Pizza and extra both use mozzarella: one row with the sum.
    expect((await ledger('bill', b.id)).filter(r => r.name === 'Mozzarella')).toEqual([{ name: 'Mozzarella', type: 'sale', qty: -240 }]);
    const [row] = await all(`select l.user_id, l.user_name, l.reason, l.unit_cost::float from stock_ledger l where ref_id = $1 and ingredient_id = $2`, [b.id, ing.Dough]);
    expect(row).toEqual({ user_id: cashier.id, user_name: 'CASHIER1', reason: `Bill ${b.invoice_no}`, unit_cost: 0.15 });
  });

  it('size, quantity, several lines and several orders add up; an extra without a recipe for the size uses its general one', async () => {
    const a = await order([line(PEPPERONI, L, [], 2), line(PEPPERONI, 'Medium 9"', ['Extra Cheese'], 3)], { order_type: 'Dine-in', table_id: 1 });
    const c = await order([line(FRIES)], { order_type: 'Dine-in', table_id: 1 });
    expect(await moved(() => bill([a.id, c.id]))).toEqual({
      Dough: -(700 + 660), Mozzarella: -(360 + 330 + 105), Pepperoni: -(151 + 135), 'Pizza sauce': -(180 + 180), 'Box 12 inch': -2, 'Box 9 inch': -3, Potato: -200,
    });
  });

  it('the same bill submitted twice deducts once, also when the recipe changed in between', async () => {
    const o = await order([line(FRIES)]);
    const key = uuid();
    let id = '';
    expect(await moved(async () => { id = (await bill([o.id], true, key)).id; })).toEqual({ Potato: -200 });
    expect(await moved(() => bill([o.id], true, key))).toEqual({});
    await recipe('item', FRIES, '', { Potato: 200, Mozzarella: 10 });
    expect(await moved(() => db.query('select private.deduct_stock_for_bill($1)', [id]))).toEqual({});
    await recipe('item', FRIES, '', { Potato: 200 });
    // The ledger itself refuses a second row too.
    await expect(db.query(`insert into stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, business_date) values ($1, -1, 'sale', 'bill', $2, now())`, [ing.Potato, id]))
      .rejects.toThrow(/duplicate key/);
  });

  it('a bill printed first deducts when it is paid, not before', async () => {
    const o = await order([line(FRIES)]);
    let b: Row = {};
    expect(await moved(async () => { b = await bill([o.id], false); })).toEqual({});
    await expect(db.query('select private.deduct_stock_for_bill($1)', [b.id])).rejects.toThrow(/when the bill is paid/);
    const pay = { p_key: uuid(), p_bill_id: b.id, p_payments: [{ method: 'cash', amount: 200 }] };
    expect(await moved(() => rpc(cashier, 'pay_bill', pay))).toEqual({ Potato: -200 });
    expect(await moved(() => rpc(cashier, 'pay_bill', pay))).toEqual({});
  });

  it('a payment that fails leaves the stock alone; a zero bill still takes stock', async () => {
    const o = await order([line(FRIES)]);
    expect(await moved(() => expect(rpc(cashier, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id] }, p_payments: [{ method: 'cash', amount: 1 }] })).rejects.toThrow())).toEqual({});
    const z = await order([line(PEPPERONI, L)]); // still priced 0
    expect(Number(z.total)).toBe(0);
    expect(await moved(() => bill([z.id], false))).toEqual({ Dough: -350, Mozzarella: -180, Pepperoni: -75.5, 'Pizza sauce': -90, 'Box 12 inch': -1 });
  });

  it('items cancelled before billing are not deducted', async () => {
    const o = await order([line(FRIES, undefined, [], 3)]);
    const [i] = await all('select id from order_items where order_id = $1', [o.id]);
    const cancel = async () => rpc(cashier, 'cancel_order_items', { p_key: uuid(), p_order_id: o.id, p_items: [{ order_item_id: i!.id, qty: 1 }], p_reason_code: 'customer_changed_mind', p_reason_text: '',
      p_approval: await approval('cancel', o.id, 0) });
    expect(await moved(cancel)).toEqual({}); // the kitchen had not started
    expect(await moved(() => bill([o.id]))).toEqual({ Potato: -400 });
  });

  it('selling without a recipe works and is reported, per item and paid extra', async () => {
    const o = await order([line(211), line(PEPPERONI, L, ['Extra Chicken', 'Stuffed Crust']), line(PEPPERONI, 'Small 6"')]);
    const b = await bill([o.id]);
    expect(b.status).toBe('paid');
    expect(await all('select item_name, size_code, qty::float, reason from stock_gaps where bill_id = $1 order by id', [b.id])).toEqual([
      { item_name: 'Special Burger', size_code: '', qty: 1, reason: 'no_recipe' },
      { item_name: 'Extra: Extra Chicken', size_code: 'L', qty: 1, reason: 'no_recipe' },
      { item_name: 'Pepperoni Special Pizza (Small 6")', size_code: 'S', qty: 1, reason: 'no_recipe' },
    ]);
    expect((await as(db, manager, 'select * from stock_gap_summary')).length).toBeGreaterThanOrEqual(3);
  });
});

describe('deals', () => {
  // Deal 4: 2 small pizzas + 2 drinks; Deal 3: 2 large pizzas of any kind + a 1.5 l drink.
  const part = async (deal: number) => Number((await all('select id from deal_components where deal_id = $1 and category is not null', [deal]))[0]!.id);

  it('expands into the recipes of its parts, with the pizzas the customer chose', async () => {
    const c = await part(9103);
    await recipe('item', 615, '', { 'Bottle 350ml': 4 });
    const o = await order([{ dealId: 9103, qty: 2, choices: [{ componentId: c, itemId: PEPPERONI }, { componentId: c, itemId: TIKKA }] }]);
    expect(await moved(() => bill([o.id]))).toEqual({
      Dough: -1400, Mozzarella: -2 * (180 + 150), Pepperoni: -151, 'Pizza sauce': -180, 'Chicken tikka': -240, 'Box 12 inch': -4, 'Bottle 350ml': -8,
    });
  });

  it('keeps the parts of the order when the deal is changed before payment', async () => {
    const c = await part(9101);
    const o = await order([{ dealId: 9101, qty: 1, choices: [{ componentId: c, itemId: PEPPERONI }] }]);
    await db.query(`update deal_components set size_code = 'M' where id = $1`, [c]);
    expect(await moved(() => bill([o.id]))).toMatchObject({ Dough: -350, 'Box 12 inch': -1 });
    await db.query(`update deal_components set size_code = 'L' where id = $1`, [c]);
  });

  it('refuses an impossible choice; a missing choice is reported, the rest is deducted', async () => {
    const c = await part(9104);
    await expect(order([{ dealId: 9104, qty: 1, choices: [{ componentId: c, itemId: FRIES }] }])).rejects.toThrow(/not possible/);
    const o = await order([{ dealId: 9104, qty: 1, choices: [{ componentId: c, itemId: PEPPERONI }] }]);
    let b: Row = {};
    expect(await moved(async () => { b = await bill([o.id]); })).toEqual({ 'Bottle 350ml': -2 });
    expect((await all('select reason, size_code from stock_gaps where bill_id = $1 order by reason', [b.id]))).toEqual([{ reason: 'no_recipe', size_code: 'S' }, { reason: 'not_chosen', size_code: 'S' }]);
  });

  it('an order from before this phase (no size code, no parts) still finds its recipe', async () => {
    const id = 'OLD' + Date.now();
    await db.query(`insert into orders (id, items, status, total, order_type, updated_at) values ($1, $2, 'pending', 200, 'Takeaway', null)`,
      [id, JSON.stringify([{ name: 'x', qty: 1, price: 200, itemId: PEPPERONI, size: L, modifiers: [{ group: 'Extra Toppings', name: 'Extra Cheese', price: 200 }] }, { name: 'Deal', qty: 1, price: 0, dealId: 9111 }])]);
    const b = await moved(() => bill([id]));
    expect(b).toMatchObject({ Mozzarella: -240, Potato: -200, 'Bottle 350ml': -1 });
  });
});

describe('refund, void and cancelled food', () => {
  const full = { Dough: 350, Mozzarella: 240, Pepperoni: 75.5, 'Pizza sauce': 90, 'Box 12 inch': 1 };
  const paidPizza = async (started = false) => {
    const o = await order([line(PEPPERONI, L, ['Extra Cheese'])]);
    if (started) await start(o.id);
    return bill([o.id]);
  };

  it('a full refund restores the stock, once, even if the recipe changed since', async () => {
    const b = await paidPizza();
    await recipe('item', PEPPERONI, 'L', { Dough: 1 });
    const key = uuid();
    expect(await moved(() => refund(b, 200, false, key))).toEqual(full);
    expect(await moved(() => refund(b, 200, false, key))).toEqual({});
    await recipe('item', PEPPERONI, 'L', PEPPERONI_L);
    expect((await ledger('bill', b.id)).map(r => r.type)).toEqual([...Array(5).fill('sale'), ...Array(5).fill('sale_reversal')]);
  });

  it('food the kitchen had started is reversed and booked as waste', async () => {
    const b = await paidPizza(true);
    expect(await moved(() => refund(b, 200, false))).toEqual({}); // "not made" cannot overrule the kitchen
    const rows = await ledger('bill', b.id);
    expect(rows.filter(r => r.name === 'Mozzarella')).toEqual([
      { name: 'Mozzarella', type: 'sale', qty: -240 }, { name: 'Mozzarella', type: 'sale_reversal', qty: 240 }, { name: 'Mozzarella', type: 'wastage', qty: -240 },
    ]);
    expect((await all(`select food_prepared from bill_adjustments where bill_id = $1`, [b.id]))[0]).toEqual({ food_prepared: true });
  });

  it('whoever refunds can say the food was made although nobody pressed start', async () => {
    const b = await paidPizza();
    expect(await moved(() => refund(b, 200, true))).toEqual({});
    expect((await ledger('bill', b.id)).filter(r => r.type === 'wastage')).toHaveLength(5);
  });

  it('a part refund moves only money; the stock comes back when the whole bill is refunded', async () => {
    const b = await paidPizza();
    expect(await moved(() => refund(b, 50))).toEqual({});
    expect(await moved(() => refund(b, 150))).toEqual(full);
  });

  it('void: nothing was deducted; started food becomes waste unless the order stays open', async () => {
    const voidBill = async (b: Row, p_reopen: boolean) => rpc(cashier, 'void_bill', { p_key: uuid(), p_bill_id: b.id, p_reopen, p_reason_code: 'wrong_items', p_reason_text: '', p_approval: await approval('void', b.id, 200) });
    const open = async (started: boolean) => {
      const o = await order([line(PEPPERONI, L, ['Extra Cheese'])]);
      if (started) await start(o.id);
      return bill([o.id], false);
    };
    expect(await moved(async () => voidBill(await open(false), false))).toEqual({});
    const wasted = Object.fromEntries(Object.entries(full).map(([k, v]) => [k, -v]));
    expect(await moved(async () => voidBill(await open(true), false))).toEqual(wasted);
    const b = await open(true);
    expect(await moved(() => voidBill(b, true))).toEqual({});
    expect(await moved(() => bill(b.order_ids))).toEqual(wasted); // billed again: a normal sale
  });

  it('items cancelled after the kitchen started are waste', async () => {
    const o = await order([line(FRIES, undefined, [], 2)]);
    await start(o.id);
    const [i] = await all('select id from order_items where order_id = $1', [o.id]);
    expect(await moved(async () => rpc(cashier, 'cancel_order_items', { p_key: uuid(), p_order_id: o.id, p_items: [{ order_item_id: i!.id, qty: 1 }], p_reason_code: 'kitchen_mistake', p_reason_text: 'burnt', p_approval: await approval('cancel', o.id, 0) })))
      .toEqual({ Potato: -200 });
    const [w] = await all(`select type, reason from stock_ledger where ref_type = 'order_cancellation' order by id desc limit 1`);
    expect(w).toEqual({ type: 'wastage', reason: 'Cancelled Regular Fries: kitchen_mistake burnt' });
  });
});

describe('who can see and change it', () => {
  const READ = ['units', 'ingredients', 'recipes', 'modifier_recipes', 'stock_ledger', 'stock_gaps', 'stock_levels', 'menu_costs', 'stock_gap_summary'];

  it('cashier and kitchen read nothing, visitors are refused, owner and manager read all', async () => {
    for (const t of READ) {
      for (const u of [cashier, kitchen]) expect(await as(db, u, `select * from public.${t}`), `${u.role} ${t}`).toEqual([]);
      await expect(as(db, null, `select * from public.${t}`), t).rejects.toThrow(/permission denied/);
      for (const u of [owner, manager]) expect((await as(db, u, `select * from public.${t}`)).length, `${u.role} ${t}`).toBeGreaterThan(0);
    }
    // Nor through the audit log, where costs and recipes are written too.
    expect(await as(db, cashier, 'select * from public.audit_log')).toEqual([]);
  });

  it('cashier and kitchen cannot use the stock functions, and nothing in a bill tells them', async () => {
    const calls: [string, Row][] = [
      ['save_ingredient', { p_ingredient: { name: 'X', unit: 'g' } }], ['save_recipe', { p_kind: 'item', p_target: FRIES, p_size: '', p_lines: [] }],
      ['record_stock', { p_key: uuid(), p_ingredient_id: ing.Dough, p_type: 'purchase', p_qty: 1 }],
      ['import_stock_file', { p_kind: 'ingredients', p_rows: [{ row: 2, name: 'X', unit: 'g' }], p_apply: false }],
    ];
    for (const u of [cashier, kitchen]) for (const [f, a] of calls) await expect(rpc(u, f, a), `${u.role} ${f}`).rejects.toThrow(/Not allowed/);
    for (const [f, a] of calls) await expect(rpc(null, f, a), f).rejects.toThrow(/permission denied/);
    for (const u of [cashier, manager, owner]) {
      for (const f of [`deduct_stock_for_bill('${uuid()}')`, `reverse_stock_for_bill('${uuid()}', false, '')`, 'ingredient_stock(1)', 'recipe_use(1, 1)', `recipe_json('item', ${FRIES}, '')`, 'deal_parts(9101, null)']) {
        await expect(as(db, u, `select * from private.${f}`), f).rejects.toThrow(/permission denied/);
      }
    }
    const b = await bill([(await order([line(FRIES)])).id]);
    expect(Object.keys(b).filter(k => /cost|stock|recipe|margin/.test(k))).toEqual([]);
  });

  it('nobody writes the tables directly; ledger rows are permanent even for the administrator', async () => {
    for (const u of [owner, manager, cashier]) {
      for (const t of READ.slice(0, 6)) {
        for (const sql of [`delete from public.${t}`, `insert into public.${t} default values`, `truncate public.${t} cascade`]) await expect(as(db, u, sql), sql).rejects.toThrow(/permission denied/);
      }
      await expect(as(db, u, 'update public.stock_ledger set qty_delta = 1')).rejects.toThrow(/permission denied/);
      await expect(as(db, u, 'update public.ingredients set avg_cost = 0')).rejects.toThrow(/permission denied/);
    }
    for (const t of ['stock_ledger', 'stock_gaps']) {
      for (const sql of [`update public.${t} set created_at = now()`, `delete from public.${t}`, `truncate public.${t}`]) await expect(db.exec(sql), sql).rejects.toThrow(/permanent/);
    }
    await expect(db.exec('delete from public.ingredients')).rejects.toThrow(/permanent/);
  });
});

describe('stock entries', () => {
  const entry = (p_type: string, p_qty: number, over: Row = {}, name = 'Onion') =>
    rpc(manager, 'record_stock', { p_key: uuid(), p_ingredient_id: ing[name], p_type, p_qty, p_reason: 'test', ...over });
  const level = async (name = 'Onion') => (await all('select stock::float, avg_cost::float, status from stock_levels where name = $1', [name]))[0];

  it('purchase, use, count; weighted average cost; low and negative alerts', async () => {
    await addIngredient('Onion', 'g', 0, { min_level: 500 });
    expect(await level()).toEqual({ stock: 0, avg_cost: 0, status: 'low' });
    const key = uuid();
    const buy = () => entry('purchase', 1000, { p_key: key, p_reason: '', p_total_cost: 100 });
    expect(Number(await buy())).toBe(1000);
    expect(Number(await buy())).toBe(1000); // repeated request
    expect(await level()).toEqual({ stock: 1000, avg_cost: 0.1, status: 'ok' });
    await entry('purchase', 3000, { p_total_cost: 900 });
    expect(await level()).toEqual({ stock: 4000, avg_cost: 0.25, status: 'ok' });
    for (const t of ['wastage', 'expired', 'damaged', 'staff_meal', 'complimentary']) await entry(t, 100);
    await entry('adjustment', -3000);
    expect(await level()).toMatchObject({ stock: 500, status: 'low' });
    expect(Number(await entry('count_correction', 480))).toBe(480);
    await entry('count_correction', 480); // counted and right: a row with 0
    expect((await all(`select qty_delta::float q from stock_ledger where type = 'count_correction' order by id`)).map(r => r.q)).toEqual([-20, 0]);
    await entry('wastage', 600);
    expect(await level()).toMatchObject({ stock: -120, status: 'negative' });
    const [a] = await all(`select user_id, new_data ->> 'type' as type from audit_log where action = 'stock_entry' order by id desc limit 1`);
    expect(a).toEqual({ user_id: manager.id, type: 'wastage' });
  });

  it('refuses a missing reason, wrong quantities and types the system writes itself', async () => {
    await expect(entry('wastage', 5, { p_reason: ' ' })).rejects.toThrow(/reason/);
    await expect(entry('purchase', 0)).rejects.toThrow(/quantity/);
    await expect(entry('wastage', -5)).rejects.toThrow(/quantity/);
    await expect(entry('sale', 5)).rejects.toThrow(/what happened/);
    await expect(entry('sale_reversal', 5)).rejects.toThrow(/what happened/);
    await expect(entry('wastage', 5, { p_total_cost: 5 })).rejects.toThrow(/price/);
  });

  it('keeps names unique and the unit fixed once used', async () => {
    await expect(addIngredient('dough', 'g', 1)).rejects.toThrow(/already an ingredient/);
    await expect(rpc(owner, 'save_ingredient', { p_ingredient: { id: ing.Dough, name: 'Dough', unit: 'pcs' } })).rejects.toThrow(/cannot change/);
  });
});

describe('recipe cost, food cost % and margin', () => {
  const cost = async (kind: string, id: number, size: string) =>
    (await as(db, owner, 'select price::float, cost::float, food_cost_percent::float as pct, margin::float, complete, no_cost, estimate from menu_costs where kind = $1 and ref_id = $2 and size_code = $3', [kind, id, size]))[0];

  it('works them out per item, size, extra and deal; price 0 has no percent', async () => {
    // 350×0.15 + 180×2 + 75.5×3 + 90×0.5 + 40 = 724
    expect(await cost('item', PEPPERONI, 'L')).toEqual({ price: 0, cost: 724, pct: null, margin: null, complete: true, no_cost: 0, estimate: false });
    await db.query(`update menu_items set variants = jsonb_set(variants, '{2,price}', '1810') where id = $1`, [PEPPERONI]);
    expect(await cost('item', PEPPERONI, 'L')).toMatchObject({ price: 1810, pct: 40, margin: 1086 });
    expect(await cost('item', PEPPERONI, 'S')).toMatchObject({ complete: false, cost: 0, margin: null });
    expect(await cost('item', FRIES, '')).toMatchObject({ price: 200, cost: 20, pct: 10, margin: 180 });
    expect(await cost('extra', await optionId('Extra Cheese'), 'L')).toMatchObject({ price: 200, cost: 120, pct: 60, margin: 80 });
    expect(await cost('extra', await optionId('Extra Cheese'), 'S')).toMatchObject({ cost: 70 });
    // Every menu item and size has a row.
    const [n] = await all(`select sum(greatest(1, jsonb_array_length(coalesce(variants, '[]'))))::int n from menu_items where deleted_at is null`);
    expect((await as(db, owner, `select * from menu_costs where kind = 'item'`)).length).toBe(n!.n);
    // Deal 11: zinger burger + fries + drink, the burger has no recipe yet.
    expect(await cost('deal', 9111, '')).toMatchObject({ complete: false, margin: null });
    await recipe('item', 201, '', { Mozzarella: 50 });
    expect(await cost('deal', 9111, '')).toEqual({ price: 570, cost: 170, pct: 29.8, margin: 400, complete: true, no_cost: 0, estimate: false });
    expect(await cost('deal', 9101, '')).toMatchObject({ estimate: true, complete: false });
  });

  it('warns about ingredients without a cost', async () => {
    await addIngredient('Salt', 'g', 0);
    await recipe('item', FRIES, '', { Potato: 200, Salt: 2 });
    expect(await cost('item', FRIES, '')).toMatchObject({ complete: true, no_cost: 1 });
    await recipe('item', FRIES, '', { Potato: 200 });
  });

  it('checks a recipe and audits it before and after', async () => {
    await expect(recipe('item', PEPPERONI, '', { Dough: 1 })).rejects.toThrow(/size/);
    await expect(recipe('item', FRIES, 'L', { Potato: 1 })).rejects.toThrow(/size/);
    await expect(recipe('item', FRIES, '', { Potato: 0 })).rejects.toThrow(/quantity/);
    await expect(rpc(owner, 'save_recipe', { p_kind: 'item', p_target: FRIES, p_size: '', p_lines: [{ ingredient_id: ing.Potato, qty: 1 }, { ingredient_id: ing.Potato, qty: 2 }] })).rejects.toThrow(/twice/);
    await recipe('item', FRIES, '', { Potato: 210 }, manager);
    const [a] = await all(`select user_id, record_id, old_data, new_data from audit_log where action = 'recipe_change' order by id desc limit 1`);
    expect(a).toEqual({ user_id: manager.id, record_id: String(FRIES), old_data: { Potato: 200 }, new_data: { Potato: 210 } });
  });
});

describe('CSV import', () => {
  const load = (p_kind: string, rows: Row[], p_apply = true) => rpc(owner, 'import_stock_file', { p_kind, p_rows: rows.map((r, i) => ({ row: i + 2, ...r })), p_apply });

  it('ingredients: converts units, keeps empty cells, opening stock only once', async () => {
    const rows = [{ name: 'Flour', unit: 'kg', category: 'Dry', min_level: '5', average_cost: '1,250.50', opening_stock: '20' }, { name: 'Sauce cup', unit: 'pcs', average_cost: '3.5' }];
    expect(await load('ingredients', rows, false)).toMatchObject({ errors: [], created: 2 });
    expect(await all(`select 1 from ingredients where name = 'Flour'`)).toEqual([]); // only checked
    await load('ingredients', rows);
    const flour = async () => (await all(`select unit, category, min_level::float, avg_cost::float, stock::float from stock_levels where name = 'Flour'`))[0];
    expect(await flour()).toEqual({ unit: 'g', category: 'Dry', min_level: 5000, avg_cost: 1.2505, stock: 20000 });
    expect(await load('ingredients', [{ name: 'FLOUR', unit: 'g', min_level: '3000', opening_stock: '99' }])).toMatchObject({ created: 0, updated: 1 });
    expect(await flour()).toEqual({ unit: 'g', category: 'Dry', min_level: 3000, avg_cost: 1.2505, stock: 20000 });
  });

  it('recipes: by size name or code, items and extras; the file replaces the old recipe', async () => {
    const r = await load('recipes', [
      { type: 'item', name: 'pepperoni special pizza', size: 'Small', ingredient: 'flour', quantity: '0.12', unit: 'kg' },
      { type: 'item', name: 'Pepperoni Special Pizza', size: 'S', ingredient: 'Mozzarella', quantity: '70', unit: 'g' },
      { type: 'extra', name: 'Extra Sauce', size: '', ingredient: 'Pizza sauce', quantity: '30', unit: 'ml' },
      { type: 'item', name: 'Regular Fries', size: '', ingredient: 'Potato', quantity: '190', unit: 'g' },
    ]);
    expect(r).toMatchObject({ errors: [], recipes: 3 });
    expect(await all(`select i.name, r.qty::float from recipes r join ingredients i on i.id = r.ingredient_id where r.menu_item_id = $1 and r.size_code = 'S' order by 1`, [PEPPERONI]))
      .toEqual([{ name: 'Flour', qty: 120 }, { name: 'Mozzarella', qty: 70 }]);
    expect((await all(`select count(*)::int n from recipes where menu_item_id = $1 and size_code = 'L'`, [PEPPERONI]))[0]!.n).toBe(5); // not in the file: kept
  });

  it('reports every wrong line and then saves nothing', async () => {
    const r = await load('recipes', [
      { type: 'item', name: 'Regular Fries', ingredient: 'Potato', quantity: '5', unit: 'g' },
      { type: 'item', name: 'Nothing', ingredient: 'Potato', quantity: '1', unit: 'g' },
      { type: 'item', name: 'Pepperoni Special Pizza', ingredient: 'Potato', quantity: '1', unit: 'g' },
      { type: 'item', name: 'Pepperoni Special Pizza', size: 'XXL', ingredient: 'Potato', quantity: '1', unit: 'g' },
      { type: 'item', name: 'Regular Fries', ingredient: 'Gold', quantity: '1', unit: 'g' },
      { type: 'item', name: 'Regular Fries', ingredient: 'Mozzarella', quantity: '1', unit: 'ml' },
      { type: 'item', name: 'Regular Fries', ingredient: 'Mozzarella', quantity: 'some', unit: 'g' },
      { type: 'item', name: 'Regular Fries', ingredient: 'potato', quantity: '9', unit: 'g' },
      { type: 'thing', name: 'Regular Fries', ingredient: 'Potato', quantity: '9', unit: 'g' },
    ]);
    expect(r.errors.map((e: Row) => e.row)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
    expect(r.errors.map((e: Row) => e.message).join('\n')).toMatch(/not on the menu[\s\S]*fill in the size[\s\S]*"XXL"[\s\S]*import the ingredients first[\s\S]*kept in g[\s\S]*not a number[\s\S]*twice[\s\S]*item or extra/);
    expect((await all('select qty::float q from recipes where menu_item_id = $1', [FRIES]))[0]!.q).toBe(190);
    const bad = await load('ingredients', [{ name: '', unit: 'g' }, { name: 'A', unit: 'bag' }, { name: 'B', unit: 'g', average_cost: 'x' }, { name: 'B', unit: 'g' }, { name: 'Dough', unit: 'pcs' }]);
    expect(bad.errors).toHaveLength(5);
  });
});
