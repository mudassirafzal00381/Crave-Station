// @vitest-environment node
// Phase 6B "done when", proven on a real Postgres with this repo's migrations:
// a short delivery shows the difference, a payment moves the supplier's balance,
// losses leave the stock under their own type, and a stocktake corrects each
// difference exactly once. All names, prices and recipes are made up.
import type { PGlite } from '@electric-sql/pglite';
import { addUser, as, createDb, openShift, type TestUser } from './harness';

let db: PGlite;
let owner: TestUser, manager: TestUser, cashier: TestUser, kitchen: TestUser;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const uuid = () => crypto.randomUUID();
const rpc = async (u: TestUser | null, fn: string, args: Row = {}): Promise<any> => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const keys = Object.keys(args);
  const val = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
  return (await as<{ r: unknown }>(db, u, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => val(args[k]))))[0]!.r;
};
const all = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;
const one = async (sql: string, params: unknown[] = []) => (await all(sql, params))[0]!;

const FRIES = 401;
let ali = 0;      // supplier
const ing: Record<string, number> = {};
const ingredient = async (name: string, unit: string, avg_cost = 0, min_level = 0) => {
  ing[name] = Number(await rpc(owner, 'save_ingredient', { p_ingredient: { name, unit, avg_cost, min_level } }));
};
const supplier = async (name: string, over: Row = {}) => Number(await rpc(manager, 'save_supplier', { p_supplier: { name, ...over } }));
const lines = (l: [string, number, number, string?][]) => l.map(([n, qty, price, expiry_date]) => ({ ingredient_id: ing[n], qty, price, ...(expiry_date ? { expiry_date } : {}) }));
const order = async (s: number, l: [string, number, number][]) => Number(await rpc(manager, 'create_purchase_order', { p_key: uuid(), p_order: { supplier_id: s, lines: lines(l) } }));
const receive = async (over: Row, l: [string, number, number, string?][], key = uuid(), u = manager) =>
  Number(await rpc(u, 'receive_goods', { p_key: key, p_receipt: { ...over, lines: lines(l) } }));
const pay = async (s: number, amount: number, over: Row = {}, key = uuid()) =>
  Number(await rpc(manager, 'pay_supplier', { p_key: key, p_payment: { supplier_id: s, amount, method: 'cash', ...over } }));
const level = async (name: string) => one('select stock::float, avg_cost::float as cost, status from stock_levels where id = $1', [ing[name]]);
const balance = async (s: number) => (await one('select balance::float as b from supplier_accounts where id = $1', [s])).b;
const receiptState = async (id: number) => one('select due::float, payment_status from goods_receipt_list where id = $1', [id]);
const approval = async (u: TestUser, action: string, target: string, max = 0, boss = manager) =>
  (await rpc(u, 'request_approval', { p_approver: boss.id, p_pin: boss.pin, p_action: action, p_target: target, p_max_amount: max })).approval_id as string;
const loss = (u: TestUser, kind: string, l: Row[], over: Row = {}, p_approval: string | null = null, p_key = uuid()) =>
  rpc(u, 'record_stock_loss', { p_key, p_loss: { kind, reason_code: 'spoiled', reason_text: '', lines: l, ...over }, p_approval });
const ledger = (refType: string, refId: unknown) =>
  all(`select i.name, l.type, l.qty_delta::float as qty from stock_ledger l join ingredients i on i.id = l.ingredient_id
        where l.ref_type = $1 and l.ref_id like $2 order by l.id`, [refType, `${refId}%`]);

beforeAll(async () => {
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  manager = await addUser(db, 'manager1', 'manager', '4321');
  cashier = await addUser(db, 'cashier1', 'cashier', '1111');
  kitchen = await addUser(db, 'kitchen1', 'kitchen', '3333');
  // Since 0020 the kitchen may enter losses only when the owner allows it, as here.
  await db.exec("update role_permissions set allowed = true where role = 'kitchen' and permission = 'losses'");
  await openShift(db, cashier);
  for (const [n, u] of [['Flour', 'g'], ['Cheese', 'g'], ['Cups', 'pcs'], ['Potato', 'g'], ['Milk', 'ml'], ['Rare spice', 'g']] as const) await ingredient(n, u);
  await rpc(owner, 'save_recipe', { p_kind: 'item', p_target: FRIES, p_size: '', p_lines: [{ ingredient_id: ing.Potato, qty: 200 }, { ingredient_id: ing.Cups, qty: 1 }] });
  ali = await supplier('Ali Traders', { phone: '0300' });
}, 120_000);
afterAll(() => db?.close());

describe('purchases', () => {
  it('a short delivery shows the difference, per ingredient, and moves stock and average cost', async () => {
    const po = await order(ali, [['Flour', 50_000, 0.1], ['Cheese', 10_000, 1.8]]);
    expect(await one('select state, total::float from purchase_order_list where id = $1', [po])).toEqual({ state: 'waiting', total: 23_000 });
    const gr = await receive({ order_id: po, invoice_no: 'A-1' }, [['Flour', 45_000, 0.1], ['Cheese', 10_000, 2]]);
    const diff = await all('select name, ordered::float, received::float, difference::float, order_price::float, received_price::float from purchase_order_lines where purchase_order_id = $1 order by line_no', [po]);
    expect(diff).toEqual([
      { name: 'Flour', ordered: 50_000, received: 45_000, difference: -5000, order_price: 0.1, received_price: 0.1 },
      { name: 'Cheese', ordered: 10_000, received: 10_000, difference: 0, order_price: 1.8, received_price: 2 },
    ]);
    expect(await one('select state, short_lines, received_total::float from purchase_order_list where id = $1', [po])).toEqual({ state: 'partial', short_lines: 1, received_total: 24_500 });
    expect(await ledger('goods_receipt', gr + '/')).toEqual([{ name: 'Flour', type: 'purchase', qty: 45_000 }, { name: 'Cheese', type: 'purchase', qty: 10_000 }]);
    expect(await level('Cheese')).toEqual({ stock: 10_000, cost: 2, status: 'ok' });

    // The rest comes later and dearer: 45 kg at 0.1 and 5 kg at 0.2.
    await receive({ order_id: po, invoice_no: 'A-2' }, [['Flour', 5000, 0.2]]);
    expect(await level('Flour')).toMatchObject({ stock: 50_000, cost: 0.11 });
    expect((await one('select state from purchase_order_list where id = $1', [po])).state).toBe('received');
  });

  it('too much, not ordered, closed short and cancelled', async () => {
    const po = await order(ali, [['Cups', 100, 5]]);
    await expect(rpc(manager, 'finish_purchase_order', { p_id: po, p_status: 'closed', p_reason: ' ' })).rejects.toThrow(/reason/);
    await receive({ order_id: po }, [['Cups', 60, 5], ['Milk', 1000, 0.2]]);
    expect(await all('select name, difference::float from purchase_order_lines where purchase_order_id = $1 order by line_no', [po]))
      .toEqual([{ name: 'Cups', difference: -40 }, { name: 'Milk', difference: 1000 }]);
    await expect(rpc(manager, 'finish_purchase_order', { p_id: po, p_status: 'cancelled', p_reason: 'x' })).rejects.toThrow(/close it instead/);
    await rpc(manager, 'finish_purchase_order', { p_id: po, p_status: 'closed', p_reason: 'sold out' });
    expect((await one('select state from purchase_order_list where id = $1', [po])).state).toBe('closed');
    await expect(receive({ order_id: po }, [['Cups', 40, 5]])).rejects.toThrow(/already closed/);
    await expect(db.exec(`update purchase_orders set status = 'open' where id = ${po}`)).rejects.toThrow(/permanent/);
    const other = await order(ali, [['Cups', 10, 5]]);
    await rpc(manager, 'finish_purchase_order', { p_id: other, p_status: 'cancelled', p_reason: 'wrong supplier' });
    expect((await one('select state from purchase_order_list where id = $1', [other])).state).toBe('cancelled');
  });

  it('a repeated request and a repeated invoice are entered once', async () => {
    const s = await supplier('Bilal'); const key = uuid();
    const before = (await level('Milk')).stock;
    const a = await receive({ supplier_id: s, invoice_no: 'INV 7' }, [['Milk', 500, 0.2]], key);
    expect(await receive({ supplier_id: s, invoice_no: 'INV 7' }, [['Milk', 500, 0.2]], key)).toBe(a);
    await expect(receive({ supplier_id: s, invoice_no: 'inv 7' }, [['Milk', 500, 0.2]])).rejects.toThrow(/already entered/);
    expect((await level('Milk')).stock).toBe(before + 500);
  });

  it('a wrong receipt is cancelled with new rows: stock, cost and debt go back, once', async () => {
    await ingredient('Olives', 'g');
    const s = await supplier('Olive man');
    await receive({ supplier_id: s }, [['Olives', 1000, 1]]);
    const wrong = await receive({ supplier_id: s, payment: { amount: 1000, method: 'cash' } }, [['Olives', 1000, 3]]);
    expect(await level('Olives')).toMatchObject({ stock: 2000, cost: 2 });
    expect(await balance(s)).toBe(3000);
    for (let i = 0; i < 2; i++) await rpc(manager, 'cancel_goods_receipt', { p_id: wrong, p_reason: 'typed wrong' });
    expect(await level('Olives')).toMatchObject({ stock: 1000, cost: 1 });
    expect(await ledger('goods_receipt', wrong + '/')).toEqual([{ name: 'Olives', type: 'purchase', qty: 1000 }, { name: 'Olives', type: 'purchase_reversal', qty: -1000 }]);
    // Its payment is now credit and covers the first receipt.
    expect(await balance(s)).toBe(0);
    expect((await all('select payment_status from goods_receipt_list where supplier_id = $1 order by id', [s])).map(r => r.payment_status)).toEqual(['paid', 'cancelled']);
  });

  it('refuses incomplete lines', async () => {
    await expect(receive({ supplier_id: ali }, [])).rejects.toThrow(/at least one/);
    await expect(receive({ supplier_id: ali }, [['Milk', 0, 1]])).rejects.toThrow(/quantity/);
    await expect(receive({ supplier_id: ali }, [['Milk', 1, -1]])).rejects.toThrow(/price/);
    await expect(receive({}, [['Milk', 1, 1]])).rejects.toThrow(/supplier/);
    await expect(order(ali, [['Milk', 1, 1], ['Milk', 2, 1]])).rejects.toThrow(/twice/);
    await expect(supplier('ali traders')).rejects.toThrow(/already a supplier/);
  });
});

describe('supplier account', () => {
  it('payments move the running balance and the payment status', async () => {
    const s = await supplier('Dairy', { opening_balance: 500 });
    const first = await receive({ supplier_id: s, invoice_no: 'D1' }, [['Milk', 1000, 1]]);
    const second = await receive({ supplier_id: s, invoice_no: 'D2' }, [['Milk', 1000, 2]]);
    expect(await balance(s)).toBe(3500);
    expect(await receiptState(first)).toEqual({ due: 1000, payment_status: 'unpaid' });

    const key = uuid();
    await pay(s, 800, { receipt_id: second }, key);
    await pay(s, 800, { receipt_id: second }, key); // pressed twice
    expect(await balance(s)).toBe(2700);
    expect(await receiptState(second)).toEqual({ due: 1200, payment_status: 'partial' });
    await expect(pay(s, 1200.01, { receipt_id: second })).rejects.toThrow(/Only 1200.00 is due/);

    // On account: first the 500 from before, then the oldest receipt.
    const onAccount = await pay(s, 900, { method: 'bank', reference: 'TT 9' });
    expect(await receiptState(first)).toEqual({ due: 600, payment_status: 'partial' });
    expect(await all('select kind, amount::float, balance::float from supplier_statement where supplier_id = $1 order by line_no', [s])).toEqual([
      { kind: 'opening', amount: 500, balance: 500 }, { kind: 'receipt', amount: 1000, balance: 1500 }, { kind: 'receipt', amount: 2000, balance: 3500 },
      { kind: 'payment', amount: -800, balance: 2700 }, { kind: 'payment', amount: -900, balance: 1800 },
    ]);

    for (let i = 0; i < 2; i++) await rpc(manager, 'reverse_supplier_payment', { p_id: onAccount, p_reason: 'bounced' });
    expect(await balance(s)).toBe(2700);
    expect(await receiptState(first)).toEqual({ due: 1000, payment_status: 'unpaid' });
    await expect(pay(s, 0)).rejects.toThrow(/amount/);
    await expect(pay(s, 5, { method: 'card' })).rejects.toThrow(/how it was paid/);
    await expect(pay(ali, 5, { receipt_id: first })).rejects.toThrow(/not found/);
  });
});

describe('losses', () => {
  it('wastage, staff meal and the others leave the stock under their own type', async () => {
    await receive({ supplier_id: ali }, [['Potato', 20_000, 0.1], ['Cups', 100, 5]]);
    const before = { potato: (await level('Potato')).stock, cups: (await level('Cups')).stock };
    expect(await loss(kitchen, 'wastage', [{ ingredient_id: ing.Potato, qty: 1500 }])).toEqual({ status: 'saved' });
    // Two fries for the staff: 2 × (200 g potato and a cup).
    expect(await loss(cashier, 'staff_meal', [{ menu_item_id: FRIES, size: '', qty: 2 }], { reason_code: 'duty_meal', person: 'Bilal' })).toEqual({ status: 'saved' });
    for (const k of ['expired', 'damaged', 'complimentary']) await loss(manager, k, [{ ingredient_id: ing.Potato, qty: 100 }]);
    expect(await level('Potato')).toMatchObject({ stock: before.potato - 1500 - 400 - 300 });
    expect((await level('Cups')).stock).toBe(before.cups - 2);
    const rows = await all('select l.id, l.kind, l.total_cost::float as cost, l.person, l.recorded_by_name as who from stock_losses l order by id');
    expect(rows.slice(0, 2)).toMatchObject([{ kind: 'wastage', cost: 150, who: 'KITCHEN1' }, { kind: 'staff_meal', cost: 50, person: 'Bilal', who: 'CASHIER1' }]);
    expect(await ledger('stock_loss', rows[0]!.id)).toEqual([{ name: 'Potato', type: 'wastage', qty: -1500 }]);
    expect(await ledger('stock_loss', rows[1]!.id)).toEqual(expect.arrayContaining([{ name: 'Potato', type: 'staff_meal', qty: -400 }, { name: 'Cups', type: 'staff_meal', qty: -2 }]));
    expect(rows.map(r => r.kind)).toEqual(['wastage', 'staff_meal', 'expired', 'damaged', 'complimentary']);
  });

  it('above the limit a manager approves exactly this entry, and the cashier is not told the cost', async () => {
    const big = [{ ingredient_id: ing.Cheese, qty: 300 }]; // 600, the limit is 500
    const before = (await level('Cheese')).stock;
    const asked = await loss(cashier, 'wastage', big);
    expect(Object.keys(asked).sort()).toEqual(['status', 'target']);
    expect(asked.status).toBe('approval_required');
    expect((await level('Cheese')).stock).toBe(before);

    const ok = await approval(cashier, 'stock_loss', asked.target);
    await expect(loss(cashier, 'wastage', [{ ingredient_id: ing.Cheese, qty: 3000 }], {}, ok)).rejects.toThrow(/approval is needed/);
    const key = uuid();
    expect(await loss(cashier, 'wastage', big, {}, ok, key)).toEqual({ status: 'saved' });
    expect(await loss(cashier, 'wastage', big, {}, ok, key)).toEqual({ status: 'saved' }); // pressed twice
    await expect(loss(cashier, 'wastage', big, {}, ok)).rejects.toThrow(/approval is needed/); // used up
    expect((await level('Cheese')).stock).toBe(before - 300);
    expect(await one('select approved_by_name, total_cost::float from stock_losses order by id desc limit 1')).toEqual({ approved_by_name: 'MANAGER1', total_cost: 600 });

    // The kitchen can ask for this approval, and for nothing else.
    const k = await loss(kitchen, 'damaged', big);
    await approval(kitchen, 'stock_loss', k.target);
    await expect(approval(kitchen, 'void', 'x')).rejects.toThrow(/Not allowed/);

    // The owner moves the limit; a manager cannot.
    await expect(as(db, manager, 'update business_settings set loss_approval_value = 99999 where id = 1')).rejects.toThrow(/Only the owner/);
    await as(db, owner, 'update business_settings set loss_approval_value = 600 where id = 1');
    expect((await loss(cashier, 'wastage', big)).status).toBe('saved');
    await as(db, owner, 'update business_settings set loss_approval_value = 500 where id = 1');
    // An unknown cost could be anything.
    expect((await loss(cashier, 'wastage', [{ ingredient_id: ing['Rare spice'], qty: 1 }])).status).toBe('approval_required');
  });

  it('needs a reason, an item and a recipe', async () => {
    const l = [{ ingredient_id: ing.Potato, qty: 1 }];
    await expect(loss(cashier, 'wastage', l, { reason_code: '' })).rejects.toThrow(/reason/);
    await expect(loss(cashier, 'wastage', l, { reason_code: 'other', reason_text: ' ' })).rejects.toThrow(/reason/);
    await expect(loss(cashier, 'purchase', l)).rejects.toThrow(/what happened/);
    await expect(loss(cashier, 'wastage', [])).rejects.toThrow(/at least one/);
    await expect(loss(cashier, 'wastage', [{ ingredient_id: ing.Potato, qty: -1 }])).rejects.toThrow(/quantity/);
    await expect(loss(cashier, 'staff_meal', [{ menu_item_id: 101, size: 'L', qty: 1 }])).rejects.toThrow(/no recipe yet/);
  });
});

describe('stocktake', () => {
  const start = (names: string[] | null) => rpc(manager, 'start_stocktake', { p_key: uuid(), p_ingredient_ids: names && names.map(n => ing[n]) }).then(Number);
  const count = (id: number, c: Record<string, number | null>) =>
    rpc(manager, 'save_stock_counts', { p_id: id, p_counts: Object.entries(c).map(([n, counted]) => ({ ingredient_id: ing[n], counted })) });
  const close = async (id: number, max = 1e6, code = 'monthly_count') =>
    rpc(manager, 'close_stocktake', { p_id: id, p_reason_code: code, p_reason_text: '', p_approval: await approval(manager, 'stocktake', String(id), max) });

  it('a difference makes exactly one ledger row, with its value; a closed stocktake never changes', async () => {
    const before = await level('Potato'); const cups = await level('Cups');
    const id = await start(['Potato', 'Cups', 'Milk']);
    await expect(start(null)).rejects.toThrow(/already open/);
    await expect(close(id)).rejects.toThrow(/Nothing has been counted/);
    await count(id, { Potato: before.stock - 2000, Cups: cups.stock });
    expect(await all('select name, system_qty::float as sys, counted_qty::float as cnt, difference::float as diff, value::float from stocktake_sheet where stocktake_id = $1 order by name', [id])).toEqual([
      { name: 'Cups', sys: cups.stock, cnt: cups.stock, diff: 0, value: 0 }, { name: 'Milk', sys: null, cnt: null, diff: null, value: null },
      { name: 'Potato', sys: before.stock, cnt: before.stock - 2000, diff: -2000, value: -200 },
    ]);
    // Wastage between counting and closing is no difference.
    await loss(manager, 'wastage', [{ ingredient_id: ing.Potato, qty: 500 }]);

    await expect(rpc(manager, 'close_stocktake', { p_id: id, p_reason_code: 'monthly_count', p_reason_text: '', p_approval: null })).rejects.toThrow(/approval is needed/);
    await expect(close(id, 199)).rejects.toThrow(/approval is needed/); // approved for less
    await expect(close(id, 200, '')).rejects.toThrow(/reason/);
    await close(id, 200);
    await rpc(manager, 'close_stocktake', { p_id: id, p_reason_code: 'monthly_count', p_reason_text: '', p_approval: null }); // repeated: nothing more
    expect(await ledger('stocktake', id)).toEqual([{ name: 'Potato', type: 'count_correction', qty: -2000 }]);
    expect((await level('Potato')).stock).toBe(before.stock - 2500);
    expect(await one('select status, missing_value::float as missing, extra_value::float as extra, approved_by_name from stocktakes where id = $1', [id]))
      .toEqual({ status: 'closed', missing: 200, extra: 0, approved_by_name: 'MANAGER1' });

    await expect(count(id, { Potato: 1 })).rejects.toThrow(/already closed/);
    for (const sql of [`update stocktakes set note = 'x' where id = ${id}`, `update stocktake_lines set counted_qty = 1 where stocktake_id = ${id}`,
      `insert into stocktake_lines (stocktake_id, ingredient_id) values (${id}, ${ing.Cheese})`, `delete from stocktake_lines where stocktake_id = ${id}`, `delete from stocktakes where id = ${id}`]) {
      await expect(db.exec(sql), sql).rejects.toThrow(/permanent/);
    }
  });

  it('a cancelled stocktake moves nothing; a count can be taken back', async () => {
    const id = await start(null);
    const before = await level('Flour');
    await count(id, { Flour: 1 });
    await count(id, { Flour: null });
    expect((await one('select counted_qty, system_qty from stocktake_lines where stocktake_id = $1 and ingredient_id = $2', [id, ing.Flour]))).toEqual({ counted_qty: null, system_qty: null });
    await count(id, { Flour: 1 });
    await expect(count(id, { Flour: -1 })).rejects.toThrow(/below zero/);
    await rpc(manager, 'cancel_stocktake', { p_id: id, p_reason: 'started too early' });
    expect(await level('Flour')).toEqual(before);
    expect(await ledger('stocktake', id)).toEqual([]);
  });
});

describe('expiry', () => {
  it('lists the batches that expire soon and are still there', async () => {
    const day = async (n: number) => (await one(`select ((now() at time zone 'Asia/Karachi')::date + $1::int)::text as d`, [n])).d as string;
    await ingredient('Cream', 'ml');
    await receive({ supplier_id: ali }, [['Cream', 1000, 0.5, await day(3)], ['Cream', 2000, 0.5, await day(60)]]);
    await receive({ supplier_id: ali }, [['Cream', 500, 0.5, await day(-1)]]);
    const list = () => all(`select left_qty::float as left, days_left from expiring_batches where name = 'Cream' order by id`);
    expect(await list()).toEqual([{ left: 1000, days_left: 3 }, { left: 500, days_left: -1 }]);
    // The oldest delivery is used first.
    await loss(manager, 'wastage', [{ ingredient_id: ing.Cream, qty: 700 }]);
    expect(await list()).toEqual([{ left: 300, days_left: 3 }, { left: 500, days_left: -1 }]);
    await loss(manager, 'wastage', [{ ingredient_id: ing.Cream, qty: 600 }]);
    expect(await list()).toEqual([{ left: 500, days_left: -1 }]);
  });
});

describe('reports, access and audit', () => {
  it('adds up purchases, dues, losses by reason and stocktake differences', async () => {
    const r = await rpc(manager, 'stock_report', { p_from: '2000-01-01', p_to: '2100-01-01' });
    expect(r.purchases.find((x: Row) => x.name === 'Dairy')).toEqual({ name: 'Dairy', receipts: 2, total: 3000, paid: 800 });
    expect(r.purchases.find((x: Row) => x.name === 'Olive man')).toMatchObject({ receipts: 1, total: 1000, paid: 1000 });
    expect(r.dues.find((x: Row) => x.name === 'Dairy')).toMatchObject({ balance: 2700 });
    expect(r.dues.find((x: Row) => x.name === 'Olive man')).toBeUndefined();
    expect(r.losses.find((x: Row) => x.kind === 'staff_meal')).toEqual({ kind: 'staff_meal', reason: 'duty_meal', records: 1, value: 50 });
    expect(r.stocktakes).toHaveLength(1);
    expect(r.differences).toEqual([{ name: 'Potato', unit: 'g', qty: -2000, value: -200 }]);
    const none = await rpc(manager, 'stock_report', { p_from: '2000-01-01', p_to: '2000-01-02' });
    expect([none.purchases, none.losses, none.stocktakes, none.differences]).toEqual([[], [], [], []]);
  });

  const TABLES = ['suppliers', 'purchase_orders', 'purchase_order_items', 'goods_receipts', 'goods_receipt_items', 'goods_receipt_cancellations', 'supplier_payments',
    'stock_losses', 'stock_loss_items', 'stocktakes', 'stocktake_lines'];
  const VIEWS = ['purchase_order_lines', 'purchase_order_list', 'goods_receipt_list', 'supplier_statement', 'supplier_accounts', 'expiring_batches', 'stocktake_sheet'];

  it('cashier and kitchen read no purchase, cost or count; owner and manager read all', async () => {
    for (const t of [...TABLES, ...VIEWS]) {
      for (const u of [cashier, kitchen]) expect(await as(db, u, `select * from public.${t}`), `${u.role} ${t}`).toEqual([]);
      await expect(as(db, null, `select * from public.${t}`), t).rejects.toThrow(/permission denied/);
      for (const u of [owner, manager]) expect((await as(db, u, `select * from public.${t}`)).length, `${u.role} ${t}`).toBeGreaterThan(0);
    }
    // What they need to enter a loss: names and units, nothing else.
    expect(Object.keys((await rpc(cashier, 'list_loss_items'))[0]).sort()).toEqual(['category', 'id', 'name', 'unit']);
  });

  it('cashier and kitchen cannot use the purchase and stocktake functions; visitors none at all', async () => {
    const calls: [string, Row][] = [
      ['save_supplier', { p_supplier: { name: 'X' } }], ['create_purchase_order', { p_key: uuid(), p_order: {} }], ['finish_purchase_order', { p_id: 1, p_status: 'closed', p_reason: 'x' }],
      ['receive_goods', { p_key: uuid(), p_receipt: {} }], ['cancel_goods_receipt', { p_id: 1, p_reason: 'x' }], ['pay_supplier', { p_key: uuid(), p_payment: {} }],
      ['reverse_supplier_payment', { p_id: 1, p_reason: 'x' }], ['start_stocktake', { p_key: uuid() }], ['save_stock_counts', { p_id: 1, p_counts: [] }],
      ['close_stocktake', { p_id: 1, p_reason_code: 'x', p_reason_text: '', p_approval: null }], ['cancel_stocktake', { p_id: 1, p_reason: 'x' }],
      ['stock_report', { p_from: '2026-01-01', p_to: '2026-01-02' }],
    ];
    for (const [f, a] of calls) {
      for (const u of [cashier, kitchen]) await expect(rpc(u, f, a), `${u.role} ${f}`).rejects.toThrow(/Not allowed/);
      await expect(rpc(null, f, a), f).rejects.toThrow(/permission denied/);
    }
    await expect(rpc(null, 'list_loss_items')).rejects.toThrow(/permission denied/);
    await expect(rpc(null, 'record_stock_loss', { p_key: uuid(), p_loss: {} })).rejects.toThrow(/permission denied/);
    // The free stock entry of 6A is gone: it would get round the approvals.
    expect(await all(`select 1 from pg_proc where proname = 'record_stock'`)).toEqual([]);
  });

  it('nobody writes the tables directly, and records are permanent even for the administrator', async () => {
    for (const t of TABLES) {
      for (const sql of [`delete from public.${t}`, `insert into public.${t} default values`, `truncate public.${t} cascade`]) await expect(as(db, owner, sql), sql).rejects.toThrow(/permission denied/);
      for (const sql of [`delete from public.${t}`, `truncate public.${t} cascade`]) await expect(db.exec(sql), sql).rejects.toThrow(/permanent/);
    }
    for (const t of ['goods_receipts', 'goods_receipt_items', 'supplier_payments', 'stock_losses', 'stock_loss_items', 'purchase_order_items']) {
      await expect(db.exec(`update public.${t} set id = default`), t).rejects.toThrow(/permanent/);
    }
  });

  it('every action is in the audit log with its user', async () => {
    const seen = (await all('select distinct action from audit_log where user_id is not null')).map(r => r.action);
    for (const a of ['supplier_created', 'purchase_ordered', 'purchase_order_changed', 'goods_received', 'goods_receipt_cancelled', 'supplier_payment', 'stock_loss',
      'stocktake_started', 'stock_counted', 'stocktake_changed']) expect(seen).toContain(a);
  });
});
