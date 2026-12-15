// @vitest-environment node
// Phase 5 "done when", proven on a real Postgres with this repo's migrations:
// nobody can edit or delete a bill, a repeated request makes one bill, a refund
// without approval is refused, and audit_log keeps who, when, before and after.
import type { PGlite } from '@electric-sql/pglite';
import { addUser, as, closeShift, createDb, migrationFiles, migrationSql, openShift, type TestUser } from './harness';

let db: PGlite;
let shift: number;
let owner: TestUser, manager: TestUser, cashier: TestUser, cashier2: TestUser, kitchen: TestUser;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const uuid = () => crypto.randomUUID();
const rpc = async (u: TestUser | null, fn: string, args: Record<string, unknown>): Promise<Row> => {
  const keys = Object.keys(args);
  const val = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
  const rows = await as<{ r: Row }>(db, u, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => val(args[k])));
  return rows[0]!.r;
};
const all = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;
const burger = { itemId: 9001, name: 'Test Burger', qty: 2, price: 350 };
const pizza = { itemId: 9002, name: 'Test Pizza', size: 'Large', qty: 1, price: 1700, modifiers: [{ group: 'TCrust', name: 'TStuffed', price: 200 }] };

const order = (u: TestUser, over: Row = {}, key = uuid()) =>
  rpc(u, 'create_order', { p_key: key, p_order: { order_type: 'Takeaway', lines: [burger], ...over }, p_device: 'Counter 1' });
const approve = (u: TestUser, boss: TestUser, action: string, target: string, max: number, pin = boss.pin) =>
  rpc(u, 'request_approval', { p_approver: boss.id, p_pin: pin, p_action: action, p_target: target, p_max_amount: max });
const approval = async (...a: Parameters<typeof approve>) => {
  const r = await approve(...a);
  expect(r.status).toBe('ok');
  return r.approval_id as string;
};
const cash = (amount: number) => [{ method: 'cash', amount, tendered: amount }];
const paidBill = async (u = cashier) => {
  const o = await order(u);
  return rpc(u, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id] }, p_payments: cash(700) });
};
const openBill = async (u = cashier, over: Row = {}) => {
  const o = await order(u, over);
  return rpc(u, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id] } });
};
const reason = { p_reason_code: 'customer_complaint', p_reason_text: 'cold food' };

beforeAll(async () => {
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  manager = await addUser(db, 'manager1', 'manager', '4321');
  cashier = await addUser(db, 'cashier1', 'cashier', '1111');
  cashier2 = await addUser(db, 'cashier2', 'cashier', '2222');
  kitchen = await addUser(db, 'kitchen1', 'kitchen', '3333');
  await db.exec(`
    insert into public.menu_items (id, name, cat, price, discount, available, variants, updated_at) values
      (9001, 'Test Burger', 'Burgers', 350, 0, true, '[]', null),
      (9002, 'Test Pizza', 'Pizza', 0, 0, true, '[{"code":"L","label":"Large","price":1500}]', null);
    with g as (insert into public.modifier_groups (name, min_select, max_select, categories, sort) values ('TCrust', 0, 1, '{Pizza}', 99) returning id),
         o as (insert into public.modifier_options (group_id, name, sort) select id, 'TStuffed', 1 from g returning id)
    insert into public.modifier_option_prices (option_id, size_code, price) select id, 'L', 200 from o;`);
  shift = await openShift(db, cashier);
}, 120_000);
afterAll(() => db?.close());

describe('orders', () => {
  it('takes name and price from the menu and stores the items with their modifiers', async () => {
    const o = await order(cashier, { order_type: 'Dine-in', table_id: 1, lines: [burger, pizza], note: 'less spicy' });
    expect(o).toMatchObject({ status: 'pending', waiter: 'CASHIER1', table_id: 1, created_by: cashier.id, is_add_on: false });
    expect(Number(o.total)).toBe(2400);
    const items = await all('select name, size, qty::float, unit_price::float, modifiers from order_items where order_id = $1 order by line_no', [o.id]);
    expect(items[1]).toMatchObject({ name: 'Test Pizza (Large)', size: 'Large', qty: 1, unit_price: 1700, modifiers: [{ group: 'TCrust', name: 'TStuffed', price: 200 }] });
    expect((await all('select status from tables where id = 1'))[0]!.status).toBe('occupied');
    expect((await order(cashier, { order_type: 'Dine-in', table_id: 1 })).is_add_on).toBe(true);
  });

  it('refuses a price the app made up, an unknown item and bad quantities', async () => {
    await expect(order(cashier, { lines: [{ ...burger, price: 1 }] })).rejects.toThrow(/price of Test Burger changed/);
    await expect(order(cashier, { lines: [{ ...burger, itemId: 424242 }] })).rejects.toThrow(/not on the menu/);
    await expect(order(cashier, { lines: [{ ...burger, qty: -1 }] })).rejects.toThrow(/quantities/);
    await expect(order(cashier, { lines: [{ ...pizza, size: undefined }] })).rejects.toThrow(/size/);
  });

  it('a repeated request makes one order', async () => {
    const key = uuid();
    const a = await order(cashier, {}, key);
    const b = await order(cashier, {}, key);
    expect(b.id).toBe(a.id);
  });

  it('kitchen moves the ticket; it cannot take orders or bills', async () => {
    const o = await order(cashier);
    await rpc(kitchen, 'set_order_status', { p_order_id: o.id, p_status: 'preparing' });
    const [r] = await all('select status, kitchen_started_at from orders where id = $1', [o.id]);
    expect(r!.status).toBe('preparing');
    expect(r!.kitchen_started_at).not.toBeNull();
    await expect(rpc(kitchen, 'set_order_status', { p_order_id: o.id, p_status: 'completed' })).rejects.toThrow();
    await expect(order(kitchen)).rejects.toThrow(/Not allowed/);
    await expect(rpc(kitchen, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id] } })).rejects.toThrow(/Not allowed/);
  });
});

describe('bills and payments', () => {
  it('numbers bills in order within the business day and accepts split payments', async () => {
    const a = await paidBill();
    const o = await order(cashier);
    const b = await rpc(cashier, 'create_bill', {
      p_key: uuid(), p_bill: { order_ids: [o.id], expected_total: 700 },
      p_payments: [{ method: 'cash', amount: 300, tendered: 500 }, { method: 'easypaisa', amount: 250, reference: 'EP1' }, { method: 'jazzcash', amount: 150 }],
    });
    expect(a.invoice_no).toMatch(/^INV-\d{6}$/);
    expect(Number(b.invoice_no.slice(4))).toBe(Number(a.invoice_no.slice(4)) + 1);
    expect(b.day_seq).toBe(a.day_seq + 1);
    expect(b).toMatchObject({ status: 'paid', cashier_id: cashier.id, cashier_name: 'CASHIER1' });
    expect([...b.methods].sort()).toEqual(['cash', 'easypaisa', 'jazzcash']);
    expect((await all('select status from orders where id = $1', [o.id]))[0]).toEqual({ status: 'completed' });
  });

  it('a duplicate request creates one bill and one payment', async () => {
    const o = await order(cashier);
    const key = uuid();
    const call = () => rpc(cashier, 'create_bill', { p_key: key, p_bill: { order_ids: [o.id] }, p_payments: cash(700) });
    const a = await call();
    const b = await call();
    expect(b.id).toBe(a.id);
    expect(b.invoice_no).toBe(a.invoice_no);
    expect((await all('select count(*)::int n from bills where idempotency_key = $1', [key]))[0]!.n).toBe(1);
    expect((await all('select count(*)::int n from payments where bill_id = $1', [a.id]))[0]!.n).toBe(1);
    // A new key for the same, already billed order is refused too.
    await expect(rpc(cashier, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id] }, p_payments: cash(700) })).rejects.toThrow(/already billed/);
  });

  it('refuses wrong payment sums, an old total and unknown methods', async () => {
    const o = await order(cashier);
    const bill = (p_payments: unknown, extra: Row = {}) => rpc(cashier, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id], ...extra }, p_payments });
    await expect(bill(cash(699))).rejects.toThrow(/do not match/);
    await expect(bill(cash(700), { expected_total: 650 })).rejects.toThrow(/changed on another device/);
    await expect(bill([{ method: 'cheque', amount: 700 }])).rejects.toThrow();
    await expect(bill([{ method: 'cash', amount: 800 }, { method: 'card', amount: -100 }])).rejects.toThrow(/amounts/);
  });

  it('open bill: printed first, paid later, once', async () => {
    const b = await openBill(cashier, { order_type: 'Dine-in', table_id: 3 });
    expect(b.status).toBe('open');
    const key = uuid();
    const paid = await rpc(cashier, 'pay_bill', { p_key: key, p_bill_id: b.id, p_payments: [{ method: 'card', amount: 700 }] });
    expect(paid.status).toBe('paid');
    await rpc(cashier, 'pay_bill', { p_key: key, p_bill_id: b.id, p_payments: [{ method: 'card', amount: 700 }] });
    expect((await all('select count(*)::int n from payments where bill_id = $1', [b.id]))[0]!.n).toBe(1);
    await expect(rpc(cashier, 'pay_bill', { p_key: uuid(), p_bill_id: b.id, p_payments: cash(700) })).rejects.toThrow(/already paid/);
    expect((await all('select status from tables where id = 3'))[0]!.status).toBe('available');
  });

  it('paid in parts: open with its table until the last part, never more than what is left', async () => {
    const b = await openBill(cashier, { order_type: 'Dine-in', table_id: 4 });
    const pay = (p_payments: unknown, p_key = uuid()) => rpc(cashier, 'pay_bill', { p_key, p_bill_id: b.id, p_payments });
    await expect(pay(cash(300))).rejects.toThrow(/do not match/);   // a part has to be meant
    const key = uuid(), first = [{ method: 'cash', amount: 300, tendered: 500, part: true }];
    await pay(first, key);
    const half = await pay(first, key);
    expect({ ...half, paid_total: Number(half.paid_total) }).toMatchObject({ status: 'open', paid_total: 300, methods: ['cash'] });
    expect((await all('select status from tables where id = 4'))[0]!.status).not.toBe('available');
    await expect(pay([{ method: 'card', amount: 401, part: true }])).rejects.toThrow(/do not match the amount to pay \(400/);
    const done = await pay([{ method: 'jazzcash', amount: 400 }]);
    expect(done.status).toBe('paid');
    expect((await all('select status from tables where id = 4'))[0]!.status).toBe('available');
    expect((await all('select status from orders where bill_id = $1', [b.id]))[0]).toEqual({ status: 'completed' });
  });

  it('a new bill can start with a part; its void gives that part back', async () => {
    const o = await order(cashier);
    const b = await rpc(cashier, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id] }, p_payments: [{ method: 'cash', amount: 100, part: true }, { method: 'card', amount: 50, part: true }] });
    expect(b.status).toBe('open');
    const id = await approval(cashier, manager, 'void', b.id, 700);
    const v = await rpc(cashier, 'void_bill', { p_key: uuid(), p_bill_id: b.id, p_reopen: false, ...reason, p_approval: id });
    expect(v.status).toBe('void');
    expect(await all('select method, sum(amount)::float as left, count(*)::int as n from payments where bill_id = $1 group by method order by method', [b.id]))
      .toEqual([{ method: 'card', left: 0, n: 2 }, { method: 'cash', left: 0, n: 2 }]);
  });

  it('a refused bill leaves no gap in the invoice numbers', async () => {
    const a = await paidBill();
    const o = await order(cashier);
    await expect(rpc(cashier, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id] }, p_payments: cash(1) })).rejects.toThrow(/do not match/);
    expect(Number((await paidBill()).invoice_no.slice(4))).toBe(Number(a.invoice_no.slice(4)) + 1);
    await expect(as(db, cashier, 'select private.next_invoice_no()')).rejects.toThrow(/permission denied/);
  });

  it('uses the tax and service rates of the settings, not of the request', async () => {
    await db.exec('update business_settings set tax_percent = 16, service_charge_percent = 5 where id = 1');
    try {
      const b = await openBill();
      expect([b.service_charge, b.tax, b.total].map(Number)).toEqual([35, 117.6, 852.6]);
    } finally { await db.exec('update business_settings set tax_percent = 0, service_charge_percent = 0 where id = 1'); }
  });
});

describe('nobody can edit or delete money rows', () => {
  const TABLES = ['bills', 'payments', 'bill_adjustments', 'order_items', 'order_cancellations', 'day_closes', 'audit_log'];

  it('app users (owner included) are refused by direct SQL', async () => {
    await paidBill();
    for (const u of [owner, manager, cashier, kitchen, null]) {
      for (const t of TABLES) {
        for (const sql of [`delete from public.${t}`, `truncate public.${t} cascade`, `update public.${t} set created_at = now()`, `insert into public.${t} default values`]) {
          await expect(as(db, u, sql), `${u?.role ?? 'anon'}: ${sql}`).rejects.toThrow(/permission denied/);
        }
      }
    }
    for (const sql of ['update public.bills set total = 1', 'update public.payments set amount = 1', 'delete from public.orders', "update public.orders set status = 'completed'",
      "insert into public.sales_ledger (id) values ('x')", 'update public.sales_ledger set total = 0', 'delete from public.sales_ledger', 'update public.daily_closeouts set total_sales = 0']) {
      await expect(as(db, owner, sql), sql).rejects.toThrow(/permission denied/);
    }
  });

  it('even the database administrator is stopped by the triggers', async () => {
    const o = await order(cashier);
    await rpc(cashier, 'cancel_order_items', { p_key: uuid(), p_order_id: o.id, ...reason, p_approval: await approval(cashier, manager, 'cancel', o.id, 0) });
    const b = await paidBill();
    await rpc(cashier, 'refund_bill', { p_key: uuid(), p_bill_id: b.id, p_amount: 10, p_method: 'cash', ...reason, p_approval: await approval(cashier, manager, 'refund', b.id, 10) });
    for (const t of TABLES.filter(x => x !== 'day_closes')) {
      await expect(db.exec(`update public.${t} set created_at = now()`), t).rejects.toThrow(/permanent|append-only/);
      await expect(db.exec(`delete from public.${t}`), t).rejects.toThrow(/permanent|append-only/);
      await expect(db.exec(`truncate public.${t} cascade`), t).rejects.toThrow(/permanent|append-only/);
    }
    await db.exec('set role service_role');
    await expect(db.exec('delete from public.bills')).rejects.toThrow(/permission denied/);
    await expect(db.exec("update public.audit_log set action = 'x'")).rejects.toThrow(/permission denied/);
    await db.exec('reset role');
  });

  it('the internal helpers cannot be called by staff', async () => {
    await expect(as(db, cashier, `select private.begin_billing('x')`)).rejects.toThrow(/permission denied/);
    await expect(as(db, cashier, `select public.staff_pin_check('manager1', '4321')`)).rejects.toThrow(/permission denied/);
    await expect(as(db, cashier, 'select * from private.approvals')).rejects.toThrow(/permission denied/);
    await expect(as(db, null, 'select * from public.list_approvers()')).rejects.toThrow(/permission denied/);
  });
});

describe('void and refund', () => {
  it('void before payment needs a manager PIN and a reason', async () => {
    const b = await openBill(cashier, { order_type: 'Dine-in', table_id: 4 });
    const args = { p_key: uuid(), p_bill_id: b.id, p_reopen: false };
    await expect(rpc(cashier, 'void_bill', { ...args, ...reason, p_approval: null })).rejects.toThrow(/approval is needed/);
    await expect(rpc(cashier, 'void_bill', { ...args, ...reason, p_approval: uuid() })).rejects.toThrow(/approval is needed/);
    const id = await approval(cashier, manager, 'void', b.id, 700);
    await expect(rpc(cashier, 'void_bill', { ...args, p_reason_code: '', p_reason_text: '', p_approval: id })).rejects.toThrow(/reason/);
    await expect(rpc(cashier, 'void_bill', { ...args, p_reason_code: 'other', p_reason_text: ' ', p_approval: id })).rejects.toThrow(/reason/);
    const v = await rpc(cashier, 'void_bill', { ...args, ...reason, p_approval: id });
    expect(v.status).toBe('void');
    const [adj] = await all(`select * from bill_adjustments where bill_id = $1`, [b.id]);
    expect(adj).toMatchObject({ type: 'void', reason_code: 'customer_complaint', requested_by: cashier.id, approved_by: manager.id });
    // Its orders are cancelled and kept; the table is free.
    expect((await all('select status from orders where bill_id = $1', [b.id]))[0]!.status).toBe('cancelled');
    expect((await all('select status from tables where id = 4'))[0]!.status).toBe('available');
    await expect(rpc(cashier, 'pay_bill', { p_key: uuid(), p_bill_id: b.id, p_payments: cash(700) })).rejects.toThrow(/already void/);
  });

  it('void and reopen: the order can be billed again on a new number', async () => {
    const b = await openBill();
    await rpc(cashier, 'void_bill', { p_key: uuid(), p_bill_id: b.id, p_reopen: true, p_reason_code: 'wrong_items', p_reason_text: '', p_approval: await approval(cashier, manager, 'void', b.id, 700) });
    const c = await rpc(cashier, 'create_bill', { p_key: uuid(), p_bill: { order_ids: b.order_ids }, p_payments: cash(700) });
    expect(c.status).toBe('paid');
    expect(c.invoice_no).not.toBe(b.invoice_no);
  });

  it('a paid bill cannot be voided', async () => {
    const b = await paidBill();
    const id = await approval(cashier, manager, 'void', b.id, 700);
    await expect(rpc(cashier, 'void_bill', { p_key: uuid(), p_bill_id: b.id, p_reopen: false, ...reason, p_approval: id })).rejects.toThrow(/refund/);
  });

  it('a refund without approval is rejected; partial then full refund with approval', async () => {
    const b = await paidBill();
    const refund = (amount: number, p_approval: string | null, p_key = uuid(), u = cashier) =>
      rpc(u, 'refund_bill', { p_key, p_bill_id: b.id, p_amount: amount, p_method: 'cash', ...reason, p_approval });
    await expect(refund(200, null)).rejects.toThrow(/approval is needed/);
    await expect(refund(200, null, uuid(), manager)).rejects.toThrow(/approval is needed/);
    expect((await all('select count(*)::int n from payments where bill_id = $1', [b.id]))[0]!.n).toBe(1);

    const id = await approval(cashier, manager, 'refund', b.id, 200);
    await expect(refund(300, id)).rejects.toThrow(/approval is needed/); // more than approved
    await expect(refund(200, id, uuid(), cashier2)).rejects.toThrow(/approval is needed/); // asked by somebody else
    const key = uuid();
    const part = await refund(200, id, key);
    expect(part.status).toBe('partially_refunded');
    expect((await refund(200, id, key)).refunded_total).toBe(part.refunded_total); // repeated request
    await expect(refund(200, id)).rejects.toThrow(/approval is needed/); // an approval works once
    await expect(refund(501, await approval(cashier, manager, 'refund', b.id, 501))).rejects.toThrow(/left to refund/);
    const full = await refund(500, await approval(cashier, manager, 'refund', b.id, 500));
    expect(full.status).toBe('refunded');
    expect((await all('select amount::float a from payments where bill_id = $1 order by created_at, amount desc', [b.id])).map(r => r.a)).toEqual([700, -200, -500]);
  });

  it('an approval for one bill or action does not work for another, nor after 3 minutes', async () => {
    const [a, b] = [await paidBill(), await paidBill()];
    const args = { p_amount: 100, p_method: 'cash', ...reason };
    const refundB = (p_approval: string) => rpc(cashier, 'refund_bill', { p_key: uuid(), p_bill_id: b.id, ...args, p_approval });
    await expect(refundB(await approval(cashier, manager, 'refund', a.id, 100))).rejects.toThrow(/approval is needed/);
    await expect(refundB(await approval(cashier, manager, 'void', b.id, 100))).rejects.toThrow(/approval is needed/);
    const old = await approval(cashier, manager, 'refund', b.id, 100);
    await db.query(`update private.approvals set created_at = now() - interval '4 minutes' where id = $1`, [old]);
    await expect(refundB(old)).rejects.toThrow(/approval is needed/);
  });
});

describe('manager approval', () => {
  it('wrong PIN is counted and locks after 5; a cashier can never approve', async () => {
    const m2 = await addUser(db, 'manager2', 'manager', '9876');
    for (let i = 0; i < 4; i++) expect((await approve(cashier, m2, 'void', 'x', 1, '0000')).status).toBe('wrong_pin');
    expect((await approve(cashier, m2, 'void', 'x', 1, '0000')).status).toBe('locked');
    expect((await approve(cashier, m2, 'void', 'x', 1, '9876')).status).toBe('locked');
    expect((await approve(cashier, cashier2, 'void', 'x', 1)).status).toBe('not_allowed');
    expect((await approve(cashier, cashier, 'void', 'x', 1)).status).toBe('not_allowed');
    expect((await all(`select count(*)::int n from login_attempts where username = 'manager2' and not success`))[0]!.n).toBe(6);
  });

  it('the owner approves on their own sign-in, and elsewhere only after setting an approval PIN', async () => {
    expect((await approve(owner, owner, 'void', 'x', 1)).status).toBe('ok');
    expect((await approve(cashier, owner, 'void', 'x', 1)).status).toBe('not_allowed');
    expect((await as(db, cashier, 'select name from list_approvers()')).map(r => r.name)).not.toContain('BOSS');
    expect((await rpc(owner, 'set_approval_pin', { p_new: '7788' })).status).toBe('ok');
    expect((await approve(cashier, owner, 'void', 'x', 1, '7788')).status).toBe('ok');
    expect((await approve(owner, owner, 'void', 'x', 1, '')).status).toBe('wrong_pin');
    expect((await rpc(owner, 'set_approval_pin', { p_new: '1234', p_current: '0000' })).status).toBe('wrong_pin');
    await expect(rpc(manager, 'set_approval_pin', { p_new: '1234' })).rejects.toThrow(/Not allowed/);
    // It is not a way to sign in as the owner.
    expect((await all(`select status from staff_pin_check('boss', '7788')`))[0]!.status).toBe('invalid');
  });
});

describe('discounts', () => {
  const bill = async (discount: number, extra: Row = {}, p_approval: string | null = null, key = uuid()) => {
    const o = await order(cashier);
    return rpc(cashier, 'create_bill', { p_key: key, p_bill: { order_ids: [o.id], discount, discount_reason_code: 'regular_customer', ...extra }, p_payments: cash(700 - discount), p_approval });
  };
  it('up to the limit: no approval, but reason, amount and percent are stored', async () => {
    const b = await bill(70);
    const [a] = await all('select type, amount::float, percent::float, reason_code, approved_by from bill_adjustments where bill_id = $1', [b.id]);
    expect(a).toEqual({ type: 'discount', amount: 70, percent: 10, reason_code: 'regular_customer', approved_by: null });
    await expect(bill(70, { discount_reason_code: '' })).rejects.toThrow(/reason/);
  });
  it('above the limit: needs approval and stores the approver', async () => {
    await expect(bill(71)).rejects.toThrow(/approval is needed/);
    const key = uuid();
    const b = await bill(140, {}, await approval(cashier, manager, 'discount', key, 140), key);
    expect((await all('select approved_by, percent::float from bill_adjustments where bill_id = $1', [b.id]))[0]).toEqual({ approved_by: manager.id, percent: 20 });
    await expect(bill(701)).rejects.toThrow(/more than the subtotal/);
  });
  it('only the owner changes the limit', async () => {
    await expect(as(db, manager, 'update business_settings set discount_approval_percent = 90 where id = 1')).rejects.toThrow(/Only the owner/);
    await as(db, owner, 'update business_settings set discount_approval_percent = 15 where id = 1');
    await as(db, owner, 'update business_settings set discount_approval_percent = 10 where id = 1');
    const [a] = await all(`select old_data, new_data, user_id from audit_log where action = 'settings_change' order by id desc limit 1`);
    expect(a).toEqual({ old_data: { discount_approval_percent: 15 }, new_data: { discount_approval_percent: 10 }, user_id: owner.id });
  });
});

describe('cancelled items and orders', () => {
  it('needs approval; keeps who, when, why and whether the kitchen had started', async () => {
    const o = await order(cashier, { lines: [burger, pizza] });
    await rpc(kitchen, 'set_order_status', { p_order_id: o.id, p_status: 'preparing' });
    const items = await all('select id, name from order_items where order_id = $1 order by line_no', [o.id]);
    const args = { p_order_id: o.id, p_reason_code: 'kitchen_mistake', p_reason_text: 'burnt' };
    const ok = () => approval(cashier, manager, 'cancel', o.id, 0);
    const some = (qty: number) => [{ order_item_id: items[0]!.id, qty }];
    await expect(rpc(cashier, 'cancel_order_items', { p_key: uuid(), ...args, p_items: some(1), p_approval: null })).rejects.toThrow(/approval is needed/);
    await rpc(cashier, 'cancel_order_items', { p_key: uuid(), ...args, p_items: some(1), p_approval: await ok() });
    const [c] = await all('select * from order_cancellations where order_id = $1', [o.id]);
    expect(c).toMatchObject({ item_name: 'Test Burger', kitchen_started: true, whole_order: false, reason_text: 'burnt', cancelled_by: cashier.id, approved_by: manager.id });
    expect([Number(c!.qty), Number(c!.amount)]).toEqual([1, 350]);
    const [left] = await all('select total::float, items from orders where id = $1', [o.id]);
    expect(left!.total).toBe(2050);
    expect(left!.items[0]).toMatchObject({ name: 'Test Burger', qty: 1, price: 350 });
    expect(left!.items[1].modifiers[0].name).toBe('TStuffed');
    // What was ordered first is still there, and the bill only has what is left.
    expect((await all('select sum(qty)::float q from order_items where order_id = $1', [o.id]))[0]!.q).toBe(3);
    await expect(rpc(cashier, 'cancel_order_items', { p_key: uuid(), ...args, p_items: some(2), p_approval: await ok() })).rejects.toThrow(/left to cancel/);
    const b = await rpc(cashier, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id] }, p_payments: cash(2050) });
    expect(Number(b.total)).toBe(2050);
    await expect(rpc(cashier, 'cancel_order_items', { p_key: uuid(), ...args, p_approval: await ok() })).rejects.toThrow(/already on a bill/);
  });
  it('whole order before the kitchen started', async () => {
    const o = await order(cashier, { order_type: 'Dine-in', table_id: 6 });
    await rpc(cashier, 'cancel_order_items', { p_key: uuid(), p_order_id: o.id, p_reason_code: 'customer_left', p_reason_text: '', p_approval: await approval(cashier, manager, 'cancel', o.id, 0) });
    expect((await all('select status, deleted_at is not null as hidden from orders where id = $1', [o.id]))[0]).toEqual({ status: 'cancelled', hidden: true });
    expect((await all('select kitchen_started, whole_order from order_cancellations where order_id = $1', [o.id]))[0]).toEqual({ kitchen_started: false, whole_order: true });
    expect((await all('select status from tables where id = 6'))[0]!.status).toBe('available');
  });
});

describe('audit_log', () => {
  it('records user, role, time, device, reason and before/after values', async () => {
    const o = await order(cashier);
    await rpc(kitchen, 'set_order_status', { p_order_id: o.id, p_status: 'preparing', p_device: 'Kitchen tab' });
    const b = await rpc(cashier, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id] }, p_payments: cash(700), p_device: 'Counter 1' });
    await rpc(cashier, 'refund_bill', { p_key: uuid(), p_bill_id: b.id, p_amount: 50, p_method: 'cash', ...reason, p_approval: await approval(cashier, manager, 'refund', b.id, 50), p_device: 'Counter 1' });

    const log = await all(`select *, now() - created_at < interval '1 minute' as fresh from audit_log where record_id = $1 order by id`, [o.id]);
    expect(log[0]).toMatchObject({ action: 'order_created', user_id: cashier.id, role: 'cashier', device: 'Counter 1', ip: '10.0.0.7', fresh: true, old_data: null });
    expect(log[1]).toMatchObject({ action: 'order_changed', user_id: kitchen.id, role: 'kitchen', device: 'Kitchen tab', old_data: { status: 'pending' }, new_data: { status: 'preparing' } });
    const [created] = await all(`select * from audit_log where table_name = 'bills' and record_id = $1`, [b.id]);
    expect(created).toMatchObject({ action: 'bill_created', user_id: cashier.id });
    expect(created!.new_data.total).toBe(700);
    const [refund] = await all(`select * from audit_log where action = 'refund' and new_data ->> 'bill_id' = $1`, [b.id]);
    expect(refund).toMatchObject({ table_name: 'bill_adjustments', reason: 'customer_complaint: cold food', user_id: cashier.id });
    expect(refund!.new_data.approved_by).toBe(manager.id);
  });
  it('only the owner reads it', async () => {
    expect((await as(db, owner, 'select id from audit_log limit 1')).length).toBe(1);
    for (const u of [manager, cashier, kitchen]) expect(await as(db, u, 'select id from audit_log limit 1')).toEqual([]);
  });
});

describe('what each role sees', () => {
  it('kitchen sees no money; a cashier sees bills but not the day figures', async () => {
    const b = await paidBill();
    for (const t of ['bills', 'bill_list', 'payments', 'bill_adjustments', 'report_cashier_adjustments', 'day_closes']) expect(await as(db, kitchen, `select * from ${t}`)).toEqual([]);
    expect(await as(db, cashier, 'select id from bill_list where id = $1', [b.id])).toHaveLength(1);
    await expect(rpc(cashier, 'day_summary', {})).rejects.toThrow(/Not allowed/);
  });
});

describe('report and day close', () => {
  it('voids, refunds, discounts and cancelled items per cashier per day', async () => {
    const rows = await as<Row>(db, manager, `select user_name, voids_count, refunds_count, refunds_total::float, discounts_count, cancelled_count from report_cashier_adjustments where user_id = $1`, [cashier.id]);
    expect(rows).toHaveLength(1);
    const [x] = await all(`select (select count(*)::int from bill_adjustments where type='void' and requested_by=$1) v, (select count(*)::int from bill_adjustments where type='refund' and requested_by=$1) r,
      (select sum(amount)::float from bill_adjustments where type='refund' and requested_by=$1) rt, (select count(*)::int from bill_adjustments where type='discount' and requested_by=$1) d, (select count(*)::int from order_cancellations where cancelled_by=$1) c`, [cashier.id]);
    expect(rows[0]).toEqual({ user_name: 'CASHIER1', voids_count: x!.v, refunds_count: x!.r, refunds_total: x!.rt, discounts_count: x!.d, cancelled_count: x!.c });
    expect(x!.v).toBeGreaterThan(0);
  });

  it('closes a day once, only without open bills, and later sales go to the next day', async () => {
    const day = (await all('select private.current_business_date()::text d'))[0]!.d as string;
    await expect(rpc(cashier, 'close_day', { p_date: day })).rejects.toThrow(/Not allowed/);
    await openBill();
    await expect(rpc(manager, 'close_day', { p_date: day })).rejects.toThrow(/unpaid bill/);
    for (const b of await all(`select id, total::float t from bill_list where status = 'open'`)) await rpc(cashier, 'pay_bill', { p_key: uuid(), p_bill_id: b.id, p_payments: cash(b.t) });
    const s = await rpc(manager, 'day_summary', {});
    await expect(rpc(manager, 'close_day', { p_date: day })).rejects.toThrow('Close the open shift first: Main counter (CASHIER1)');
    await closeShift(db, cashier, shift);
    const c = await rpc(manager, 'close_day', { p_date: day, p_note: 'ok' });
    const [x] = await all(`select (select sum(total)::float from bill_list where status <> 'void') net, (select sum(amount)::float from payments where method='cash') cash`);
    expect(Number(c.net_sales)).toBe(x!.net);
    expect(Number(c.expected_cash)).toBe(x!.cash);
    expect(c).toMatchObject({ bills_count: s.bills_count, closed_by: manager.id, note: 'ok' });
    await expect(rpc(manager, 'close_day', { p_date: day })).rejects.toThrow(/already closed/);
    await expect(db.exec('update day_closes set net_sales = 0')).rejects.toThrow(/permanent/);
    await openShift(db, cashier);
    const [last] = await all('select max(invoice_no) as no from bills');
    const next = await paidBill();
    expect(next.business_date > day).toBe(true);
    expect(next.day_seq).toBe(1);
    // A new day starts no new invoice numbers.
    expect(Number(next.invoice_no.slice(4))).toBe(Number(last!.no.slice(4)) + 1);
    await expect(rpc(manager, 'close_day', { p_date: next.business_date })).rejects.toThrow(/not started/);
    expect(Number((await rpc(manager, 'day_summary', { p_date: day })).net_sales)).toBe(x!.net);
  });
});

describe('moving the old sales over (0013)', () => {
  it('copies each old sale once with its number, discount and payment', async () => {
    const old = await createDb(12);
    // Exactly what the Phase 4 app writes, as a cashier: it must keep working until 0013.
    const c = await addUser(old, 'cashier1', 'cashier', '1111');
    await as(old, c, `insert into orders (id, table_id, items, status, order_type, updated_at) values ('ORD1', 1, '[{"name":"Burger","qty":1,"price":400,"itemId":211,"desc":""}]', 'pending', 'Dine-in', null)`);
    await as(old, c, `insert into sales_ledger (id, invoice_no, date, table_id, order_type, items, total, payment, waiter, discount, delivery_charge, updated_at)
      values ('SL1', 'SL1', '2026-12-12', 1, 'Dine-in', '[{"name":"Burger","qty":1,"price":400}]', 450, 'Cash', 'Ali', 50, 100, null)`);
    await as(old, c, `update orders set status = 'completed', deleted_at = now() where id = 'ORD1'`);
    expect((await old.query<Row>('select count(*)::int n from order_items')).rows[0]!.n).toBe(1);
    expect((await old.query<Row>(`select new_data from audit_log where action = 'discount'`)).rows[0]!.new_data.discount).toBe(50);

    await old.exec(migrationSql(migrationFiles().find(f => f.startsWith('0013'))!));
    const { rows } = await old.query<Row>('select invoice_no, subtotal::float, discount::float, total::float, status, methods, cashier_name from bill_list');
    expect(rows).toEqual([{ invoice_no: 'SL1', subtotal: 400, discount: 50, total: 450, status: 'paid', methods: ['cash'], cashier_name: 'Ali' }]);
    expect((await old.query<Row>('select count(*)::int n from sales_ledger')).rows[0]!.n).toBe(1);
    await expect(as(old, c, `insert into sales_ledger (id, updated_at) values ('SL2', null)`)).rejects.toThrow(/permission denied/);
    await old.close();
  }, 120_000);
});
