// Made-up but realistic trading data for the dashboard tests. Every order, bill,
// refund, delivery and shift goes through the real database functions; only
// then is the finished day moved into the past (as administrator of the
// in-memory database), because the functions always work on the current day.
// Deterministic: the same numbers on every run. Never used on a real project.
import type { PGlite } from '@electric-sql/pglite';
import { as, closeShift, openShift, type TestUser } from './harness';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
export interface SeedUsers { owner: TestUser; manager: TestUser; cashiers: [TestUser, TestUser] }
export interface SeedOptions { days: number; billsPerDay: number; billsToday: number }

const uuid = () => crypto.randomUUID();
function random(seed: number) {
  let a = seed;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const INGREDIENTS: [string, string, string, number, number][] = [   // name, unit, category, low level, price per unit
  ['Flour', 'g', 'Dry goods', 10000, 0.14], ['Pizza cheese', 'g', 'Dairy', 6000, 1.35], ['Chicken', 'g', 'Meat', 8000, 0.68], ['Burger bun', 'pcs', 'Bakery', 40, 28],
  ['Beef patty', 'pcs', 'Meat', 30, 95], ['Potato', 'g', 'Vegetables', 10000, 0.09], ['Cooking oil', 'ml', 'Dry goods', 8000, 0.52], ['Tomato sauce', 'g', 'Dry goods', 4000, 0.38],
  ['Soft drink 345 ml', 'pcs', 'Drinks', 48, 62], ['Pizza box', 'pcs', 'Packing', 50, 34],
];
const MENU: [number, string, string, number, Record<string, number> | null][] = [
  [8001, 'Chicken Tikka Pizza', 'Pizza', 1350, { Flour: 320, 'Pizza cheese': 190, Chicken: 150, 'Tomato sauce': 90, 'Pizza box': 1 }],
  [8002, 'Fajita Pizza', 'Pizza', 1450, { Flour: 320, 'Pizza cheese': 210, Chicken: 160, 'Tomato sauce': 90, 'Pizza box': 1 }],
  [8003, 'Cheese Lover Pizza', 'Pizza', 1250, { Flour: 320, 'Pizza cheese': 290, 'Tomato sauce': 90, 'Pizza box': 1 }],
  [8004, 'Zinger Burger', 'Burgers', 590, { 'Burger bun': 1, Chicken: 140, 'Cooking oil': 60, 'Tomato sauce': 15 }],
  [8005, 'Beef Smash Burger', 'Burgers', 690, { 'Burger bun': 1, 'Beef patty': 2, 'Pizza cheese': 25, 'Tomato sauce': 15 }],
  [8006, 'Loaded Fries', 'Sides', 450, { Potato: 300, 'Cooking oil': 70, 'Pizza cheese': 40 }],
  [8007, 'Hot Wings (8)', 'Sides', 620, { Chicken: 380, 'Cooking oil': 80 }],
  [8008, 'Soft Drink', 'Drinks', 120, { 'Soft drink 345 ml': 1 }],
  [8009, 'Garlic Dip', 'Sides', 80, null],   // no recipe on purpose: the reports have to say so
];
// Bought per bill; what is not listed runs low on purpose (9 pieces or 900 g/ml).
const PER_BILL: Record<string, number> = { Flour: 4000, 'Pizza cheese': 2700, Chicken: 3200, Potato: 1500, 'Tomato sauce': 1250, 'Pizza box': 10 };
const WEIGHTS = [18, 14, 8, 22, 9, 16, 9, 26, 6];
// Share of the bills per hour after the start of the business day (5:00).
const HOURS = [0, 0, 0, 0, 0, 0, 1, 4, 8, 7, 4, 3, 3, 5, 9, 14, 17, 14, 9, 5, 2, 1, 0, 0];

function pick(r: number, weights: number[]): number {
  let x = r * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) { x -= weights[i]!; if (x < 0) return i; }
  return weights.length - 1;
}

export async function seedMonths(db: PGlite, users: SeedUsers, opts: SeedOptions): Promise<void> {
  const rnd = random(20261213);
  const { owner, manager, cashiers } = users;
  const rpc = async (u: TestUser, fn: string, args: Row): Promise<any> => {
    const keys = Object.keys(args);
    const val = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
    return (await as<{ r: unknown }>(db, u, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => val(args[k]))))[0]!.r;
  };
  const one = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows[0]!;
  const approval = async (u: TestUser, action: string, target: string, max: number) =>
    (await rpc(u, 'request_approval', { p_approver: manager.id, p_pin: manager.pin, p_action: action, p_target: target, p_max_amount: max })).approval_id as string;

  const today = (await one('select private.current_business_date()::text as d')).d as string;
  const prefix = today.replaceAll('-', '');

  // ── Menu, recipes, stock, suppliers, staff ────────────────────────────────
  await db.exec(`insert into public.menu_categories (name, updated_at) select x, null from unnest(array['Pizza', 'Burgers', 'Sides', 'Drinks']) x
    where not exists (select 1 from public.menu_categories c where c.name = x);
    update public.menu_categories set deleted_at = null where name in ('Pizza', 'Burgers', 'Sides', 'Drinks') and deleted_at is not null`);
  for (const [id, name, cat, price] of MENU) {
    await db.query(`insert into public.menu_items (id, name, cat, price, discount, available, variants, updated_at) values ($1, $2, $3, $4, 0, true, '[]', null)`, [id, name, cat, price]);
  }
  const ing: Record<string, number> = {};
  for (const [name, unit, category, min_level] of INGREDIENTS) ing[name] = Number(await rpc(owner, 'save_ingredient', { p_ingredient: { name, unit, category, min_level, avg_cost: 0 } }));
  for (const [id, , , , recipe] of MENU) {
    if (recipe) await rpc(owner, 'save_recipe', { p_kind: 'item', p_target: id, p_size: '', p_lines: Object.entries(recipe).map(([n, qty]) => ({ ingredient_id: ing[n], qty })) });
  }
  const meat = Number(await rpc(manager, 'save_supplier', { p_supplier: { name: 'Test Meat House' } }));
  const grocer = Number(await rpc(manager, 'save_supplier', { p_supplier: { name: 'Test Wholesale Grocers' } }));
  const helper = Number(await rpc(manager, 'save_employee', { p_employee: { name: 'Test Helper', designation: 'Kitchen helper', salary: 32000 } }));

  /** Usage of one bill is small, so a delivery for about ten days of sales. */
  const delivery = async (factor: number, paidShare: number) => {
    for (const [supplier, own] of [[meat, (c: string) => c === 'Meat'], [grocer, (c: string) => c !== 'Meat']] as const) {
      const lines = INGREDIENTS.filter(i => own(i[2])).map(([name, unit, , , price]) => ({
        ingredient_id: ing[name], qty: Math.round((PER_BILL[name] ?? (unit === 'pcs' ? 9 : 900)) * opts.billsPerDay * factor),
        price: Math.round(price * (0.95 + rnd() * 0.1) * 10000) / 10000,
      }));
      const id = await rpc(manager, 'receive_goods', { p_key: uuid(), p_receipt: { supplier_id: supplier, invoice_no: `T-${Math.floor(rnd() * 9000) + 1000}`, lines } });
      const total = Number((await one('select total from public.goods_receipts where id = $1', [id])).total);
      const amount = Math.floor(total * paidShare);
      if (amount > 0) await rpc(manager, 'pay_supplier', { p_key: uuid(), p_payment: { supplier_id: supplier, receipt_id: id, amount, method: 'bank' } });
    }
  };

  const tradingDay = async (index: number, bills: number, isToday: boolean) => {
    const cashier = cashiers[index % 2]!;
    const shift = await openShift(db, cashier, 5000, 'Counter PC');
    const made: { id: string; total: number; paid: boolean }[] = [];
    for (let n = 0; n < bills; n++) {
      const kinds = new Map<number, number>();
      for (let k = 1 + Math.floor(rnd() * 3); k > 0; k--) { const m = pick(rnd(), WEIGHTS); kinds.set(m, (kinds.get(m) ?? 0) + 1 + (rnd() < 0.25 ? 1 : 0)); }
      const lines = [...kinds].map(([m, qty]) => ({ itemId: MENU[m]![0], name: MENU[m]![1], qty, price: MENU[m]![3] }));
      const subtotal = lines.reduce((s, l) => s + l.qty * l.price, 0);
      const key = uuid();
      const order = await rpc(cashier, 'create_order', { p_key: uuid(), p_order: { order_type: rnd() < 0.6 ? 'Takeaway' : 'Delivery', customer_phone: '0300 0000000', customer_address: 'Test street 1', lines }, p_device: 'Counter PC' });
      const big = n === 5 && index % 4 === 0;
      const discount = big ? Math.round(subtotal * 0.25) : rnd() < 0.12 ? Math.round(subtotal * 0.05) : 0;
      const total = subtotal - discount;
      const way = rnd();
      const method = way < 0.62 ? 'cash' : way < 0.74 ? 'card' : way < 0.88 ? 'easypaisa' : way < 0.96 ? 'jazzcash' : 'online';
      const unpaid = isToday && n === bills - 1;
      const bill = await rpc(cashier, 'create_bill', {
        p_key: key, p_bill: { order_ids: [order.id], ...(discount ? { discount, discount_reason_code: big ? 'complaint' : 'regular_customer' } : {}) },
        p_payments: unpaid ? null : [{ method, amount: total }], p_approval: big ? await approval(cashier, 'discount', key, discount) : null, p_device: 'Counter PC',
      });
      made.push({ id: bill.id ?? bill.bill?.id, total, paid: !unpaid });
    }
    const paid = made.filter(b => b.paid);
    if (index % 3 === 0 && paid[2]) {
      const b = paid[2];
      await rpc(cashier, 'refund_bill', { p_key: uuid(), p_bill_id: b.id, p_amount: b.total, p_method: 'cash', p_reason_code: 'wrong_items', p_reason_text: '',
        p_approval: await approval(cashier, 'refund', b.id, b.total), p_device: 'Counter PC', p_food_prepared: index % 2 === 0 });
    }
    if (index % 5 === 0 && paid[3]) {
      const back = Math.min(100, Number(paid[3].total));   // a small bill cannot give back more than it took
      await rpc(cashier, 'refund_bill', { p_key: uuid(), p_bill_id: paid[3].id, p_amount: back, p_method: 'cash', p_reason_code: 'late', p_reason_text: '',
        p_approval: await approval(cashier, 'refund', paid[3].id, back), p_device: 'Counter PC', p_food_prepared: true });
    }
    if (index % 4 === 0) {   // a bill that is void: it may not count anywhere
      const order = await rpc(cashier, 'create_order', { p_key: uuid(), p_order: { order_type: 'Takeaway', lines: [{ itemId: 8005, name: 'x', qty: 2, price: 690 }] }, p_device: 'Counter PC' });
      const bill = await rpc(cashier, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [order.id] }, p_payments: null, p_device: 'Counter PC' });
      await rpc(cashier, 'void_bill', { p_key: uuid(), p_bill_id: bill.id, p_reopen: false, p_reason_code: 'customer_left', p_reason_text: '', p_approval: await approval(cashier, 'void', bill.id, 1380), p_device: 'Counter PC' });
    }
    await rpc(cashier, 'add_cash_movement', { p_key: uuid(), p_movement: { kind: 'expense', category: index % 2 ? 'Gas' : 'Cleaning', amount: 300 + Math.floor(rnd() * 8) * 50, reason: index % 2 ? 'Gas cylinder' : 'Soap and bags' }, p_device: 'Counter PC' });
    if (index % 7 === 1) await rpc(manager, 'pay_staff', { p_key: uuid(), p_payment: { employee_id: helper, kind: 'advance', amount: 1500, method: 'bank', note: 'Test advance' } });
    if (index % 3 === 1) await rpc(manager, 'record_stock_loss', { p_key: uuid(), p_loss: { kind: index % 2 ? 'wastage' : 'expired', reason_code: 'spoiled', reason_text: '', lines: [{ ingredient_id: ing.Chicken, qty: 400 }] }, p_approval: await approval(manager, 'stock_loss', '', 0).catch(() => null) }).catch(() => undefined);
    if (!isToday) {
      const expected = Number((await one('select expected_cash from private.shift_figures($1)', [shift])).expected_cash);
      await closeShift(db, cashier, shift, expected - (index % 9 === 4 ? 900 : index % 4 === 2 ? 20 : 0));
      if (index % 9 !== 4) await rpc(manager, 'review_shift', { p_id: shift, p_note: '' });
    }
  };

  /** Moves everything of the current day `back` days into the past and spreads the bills over the day. */
  const moveBack = async (since: string, back: number) => {
    await db.exec('set session_replication_role = replica');
    const columns = (await db.query<{ t: string; c: string; date: boolean }>(`
      select format('%I.%I', c.table_schema, c.table_name) as t, quote_ident(c.column_name) as c, c.data_type = 'date' as date
        from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
       where c.table_schema in ('public', 'private') and t.table_type = 'BASE TABLE' and c.data_type in ('date', 'timestamp with time zone')
         and c.column_name <> 'expiry_date' and c.table_name not in ('profiles', 'menu_items', 'menu_categories', 'business_settings')`)).rows;
    for (const { t, c, date } of columns) {
      await db.query(date ? `update ${t} set ${c} = ${c} - $2::int where ${c} = $1::date` : `update ${t} set ${c} = ${c} - make_interval(days => $2::int) where ${c} >= $1::timestamptz`, [date ? today : since, back]);
    }
    const day = (await one('select ($1::date - $2::int)::text as d', [today, back])).d as string;
    const p = day.replaceAll('-', '');
    await db.query('update public.expense_ledger set date = $2 where date = $1', [today, day]);
    await db.query('update public.bills set invoice_no = replace(invoice_no, $1, $2) where business_date = $3::date', [prefix, p, day]);
    await db.query('update public.owner_alerts set message = replace(replace(message, $1, $2), $3, $4) where message like \'%\' || $1 || \'%\' or message like \'%\' || $3 || \'%\'', [prefix, p, today, day]);
    await db.query('update public.stock_ledger set reason = replace(reason, $1, $2) where business_date = $3::date', [prefix, p, day]);
    await db.query(`update public.audit_log set new_data = replace(replace(new_data::text, $1, $2), $3, $4)::jsonb where new_data::text like '%' || $1 || '%' or new_data::text like '%' || $3 || '%'`, [prefix, p, today, day]);
    await spread(day);
    await db.exec('set session_replication_role = origin');
  };
  const spread = async (day: string, until = 24) => {
    const weights = HOURS.map((w, i) => (i < until ? w : 0));
    for (const { id } of (await db.query<{ id: string }>('select id from public.bills where business_date = $1::date order by day_seq', [day])).rows) {
      const at = pick(rnd(), weights) + rnd();
      await db.query('update public.bills set created_at = least(private.day_start($2::date) + make_interval(mins => $3::int), now()) where id = $1', [id, day, Math.floor(Math.min(at, until) * 60)]);
    }
  };

  for (let back = opts.days; back >= 1; back--) {
    const since = (await one('select clock_timestamp()::text as t')).t as string;
    if ((opts.days - back) % 10 === 0) await delivery(1, back > 10 ? 1 : 0.6);
    await tradingDay(back, opts.billsPerDay + Math.floor(rnd() * 4) + ([5, 6, 0].includes(new Date(Date.parse(today) - back * 86400000).getUTCDay()) ? 4 : 0), false);
    await moveBack(since, back);
  }
  await tradingDay(0, opts.billsToday, true);
  const elapsed = Number((await one('select extract(epoch from now() - private.day_start($1::date)) / 3600 as h', [today])).h);
  await db.exec('set session_replication_role = replica');
  await spread(today, elapsed >= 7 ? elapsed : 24);
  await db.exec('set session_replication_role = origin');
}
