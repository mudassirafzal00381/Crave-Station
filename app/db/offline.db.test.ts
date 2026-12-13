// @vitest-environment node
// Phase 10 rules on a real Postgres with this repo's migrations: every entry of
// a device is carried out exactly once, in the name and at the time of whoever
// made it, also when the menu, the tax or the day has changed in the meantime.
// All names and amounts are made up.
import type { PGlite } from '@electric-sql/pglite';
import { addUser, as, createDb, openShift, closeShift, type TestUser } from './harness';

let db: PGlite;
let owner: TestUser, manager: TestUser, ali: TestUser, sana: TestUser, omar: TestUser, kitchen: TestUser;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const COUNTER = 'Counter PC';
const uuid = () => crypto.randomUUID();
const DEV_A = uuid(), DEV_B = uuid();
const rpc = async (u: TestUser | null, fn: string, args: Row = {}): Promise<any> => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const keys = Object.keys(args);
  const val = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
  return (await as<{ r: unknown }>(db, u, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => val(args[k]))))[0]!.r;
};
const all = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;
const one = async (sql: string, params: unknown[] = []) => (await all(sql, params))[0]!;

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const push = (u: TestUser, e: Row) => rpc(u, 'sync_push', { p_entry: { key: uuid(), device_id: DEV_A, device: COUNTER, offline: true, made_at: ago(5), made_by: u.id, ...e } });
let ms = 1_790_000_000_000;
const orderId = (series = 'A') => `ORD${ms++}${series}`;
const burger = (qty = 1, price = 100) => ({ itemId: 9001, name: 'Test Burger', qty, price });
let no = 0;
const nextNo = () => `A-${String(++no).padStart(4, '0')}`;

/** An order and its paid bill as an offline device sends them. */
async function sell(u: TestUser, over: { qty?: number; at?: string; line?: Row; bill?: Row; by?: TestUser; total?: number } = {}) {
  const id = orderId(), qty = over.qty ?? 1, total = over.total ?? qty * 100, at = over.at ?? ago(5), made_by = (over.by ?? u).id;
  const order = { key: uuid(), kind: 'order', made_at: at, made_by, data: { id, order_type: 'Takeaway', lines: [{ ...burger(qty), ...over.line }], printed: true, paper_no: 'A7' } };
  const bill = { key: uuid(), kind: 'bill', made_at: at, made_by, data: { order_ids: [id], device_no: nextNo(), tax_percent: 0, service_charge_percent: 0, expected_total: total,
    payments: [{ method: 'cash', amount: total }], ...over.bill } };
  await push(u, order);
  return { id, order, bill, row: await push(u, bill) as Row };
}

beforeAll(async () => {
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  manager = await addUser(db, 'manager1', 'manager', '4321');
  ali = await addUser(db, 'ali', 'cashier', '1111');
  sana = await addUser(db, 'sana', 'cashier', '2222');
  omar = await addUser(db, 'omar', 'cashier', '3333');
  kitchen = await addUser(db, 'kitchen1', 'kitchen', '4444');
  await db.exec(`
    update public.business_settings set tax_percent = 0, service_charge_percent = 0 where id = 1;
    insert into public.menu_items (id, name, cat, price, discount, available, variants, updated_at) values (9001, 'Test Burger', 'Burgers', 100, 0, true, '[]', null), (9002, 'Old Item', 'Burgers', 50, 0, true, '[]', null);
    insert into public.ingredients (id, name, unit, avg_cost) overriding system value values (9901, 'Test bun', 'pcs', 10);
    insert into public.recipes (menu_item_id, size_code, ingredient_id, qty) values (9001, '', 9901, 1);`);
}, 120_000);
afterAll(() => db?.close());

describe('devices', () => {
  it('every device gets its own letter once, and keeps it', async () => {
    expect(await rpc(ali, 'register_device', { p_device_id: DEV_A, p_name: COUNTER })).toMatchObject({ series: 'A', last_no: 0 });
    expect(await rpc(kitchen, 'register_device', { p_device_id: DEV_B, p_name: 'Kitchen tab' })).toMatchObject({ series: 'B' });
    expect(await rpc(sana, 'register_device', { p_device_id: DEV_A, p_name: COUNTER })).toMatchObject({ series: 'A' });
    expect((await all('select private.series_code(n) as c from unnest(array[1, 26, 27, 52, 53, 702, 703]) n')).map(r => r.c)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
    await expect(rpc(null, 'register_device', { p_device_id: uuid(), p_name: '' })).rejects.toThrow(/permission denied/);
  });

  it('only managers read the devices and the sync log; nobody writes them directly', async () => {
    for (const t of ['devices', 'device_users', 'sync_log']) {
      expect(await as(db, ali, `select * from public.${t}`)).toEqual([]);
      await expect(as(db, owner, `delete from public.${t}`)).rejects.toThrow(/permission denied/);
    }
    expect(await as(db, manager, 'select * from public.devices')).toHaveLength(2);
    await expect(rpc(ali, 'list_devices')).rejects.toThrow(/Not allowed/);
    await expect(db.exec('delete from public.sync_log')).resolves.toBeTruthy(); // empty
  });

  it('an unknown device or a stranger cannot send', async () => {
    await expect(push(ali, { kind: 'shift', device_id: uuid(), data: { opening: 0 } })).rejects.toThrow(/not known yet/);
    await expect(push(ali, { kind: 'shift', made_by: omar.id, data: { opening: 0 } })).rejects.toThrow(/never signed in on this device/);
    await expect(push(kitchen, { kind: 'shift', data: { opening: 0 } })).rejects.toThrow(/Not allowed/);
    await expect(push(ali, { kind: 'something', data: {} })).rejects.toThrow(/sync_log_kind_check|Unknown entry/);
    expect((await one('select count(*)::int n from sync_log')).n).toBe(0);
  });
});

describe('entries made without internet', () => {
  it('a whole shift: opening, order, bill, expense — with the time and the name of the cashier', async () => {
    const at = ago(50);
    await push(ali, { kind: 'shift', made_at: ago(55), data: { opening: 1000, note: '' } });
    const s = await sell(ali, { qty: 2, at });
    expect(s.row).toMatchObject({ device_no: 'A-0001', total: 200, status: 'paid', cashier_name: 'ALI', order_ids: [s.id] });
    expect(s.row.id).toBe(s.bill.key);
    expect(s.row.invoice_no).toMatch(/^\d{8}-0001$/);
    expect(new Date(s.row.created_at).toISOString()).toBe(at);
    expect(Math.abs(Date.parse(s.row.synced_at) - Date.now())).toBeLessThan(10_000);
    await push(ali, { kind: 'cash', made_at: ago(10), data: { kind: 'expense', amount: 150, category: 'Gas', reason: 'Cylinder' } });
    const shift = await one(`select expected_cash::float e from private.shift_figures((select id from cash_sessions where status = 'open'))`);
    expect(shift.e).toBe(1000 + 200 - 150);
    expect(await all(`select qty_delta::float q from stock_ledger where ref_id = $1`, [s.row.id])).toEqual([{ q: -2 }]);
  });

  it('the same entry ten times, also after it was carried out, stays one', async () => {
    const s = await sell(ali);
    for (let i = 0; i < 5; i++) {
      expect((await push(ali, s.order) as Row).id).toBe(s.id);
      expect((await push(ali, s.bill) as Row)).toMatchObject({ id: s.row.id, invoice_no: s.row.invoice_no });
    }
    for (const [sql, p] of [['bills where id = $1', s.row.id], ['payments where bill_id = $1', s.row.id], ['orders where id = $1', s.id], ['kitchen_tickets where order_id = $1', s.id],
      ['stock_ledger where ref_id = $1', s.row.id], ["audit_log where action = 'bill_created' and record_id = $1", s.row.id], ["audit_log where action = 'offline_entry' and record_id = $1", s.row.id]] as const) {
      expect([sql, (await one(`select count(*)::int n from ${sql}`, [p])).n]).toEqual([sql, 1]);
    }
    // The key belongs to this bill only.
    await expect(push(ali, { ...s.bill, kind: 'cash', data: { kind: 'expense', amount: 1, category: 'x', reason: 'x' } })).rejects.toThrow(/already used/);
  });

  it('an online entry whose answer got lost is not repeated when it comes again as offline', async () => {
    const key = uuid(), id = orderId();
    const data = { id, order_type: 'Takeaway', lines: [burger()] };
    await push(ali, { key, kind: 'order', offline: false, data });
    expect((await one('select count(*)::int n from kitchen_prints p join kitchen_tickets t on t.id = p.ticket_id where t.order_id = $1 and p.printed_at is null', [id])).n).toBe(1);
    await push(ali, { key, kind: 'order', data: { ...data, printed: true, paper_no: 'A9' } });
    expect((await one('select count(*)::int n from orders where id = $1', [id])).n).toBe(1);
    // It is on paper already: the queue does not print it again.
    expect((await one('select count(*)::int n from kitchen_prints p join kitchen_tickets t on t.id = p.ticket_id where t.order_id = $1 and p.printed_at is null', [id])).n).toBe(0);
  });

  it('a refused entry leaves nothing behind and can be sent again', async () => {
    const key = uuid();
    await expect(push(ali, { key, kind: 'bill', data: { order_ids: ['ORD1790000099999A'], device_no: nextNo(), payments: null } })).rejects.toThrow();
    expect((await one('select count(*)::int n from sync_log where idempotency_key = $1', [key])).n).toBe(0);
    no--;
  });

  it('a bill number of another device is refused, and no number is used twice', async () => {
    const id = orderId();
    await push(ali, { kind: 'order', data: { id, order_type: 'Takeaway', lines: [burger()] } });
    const bill = (device_no: string) => push(ali, { kind: 'bill', data: { order_ids: [id], device_no, payments: [{ method: 'cash', amount: 100 }] } });
    await expect(bill('B-0001')).rejects.toThrow(/does not belong to this device/);
    await expect(bill('A-0001')).rejects.toThrow(/device_no/);
    await bill(nextNo());
  });
});

describe('what changed while the internet was away', () => {
  const alerts = () => all(`select kind, amount::float a, message m from owner_alerts where kind like 'offline%' order by id`);

  it('price, tax or menu item: the bill is as the customer paid it, and the owner hears of it', async () => {
    const before = (await alerts()).length;
    await db.exec(`update public.menu_items set price = 120 where id = 9001; update public.business_settings set tax_percent = 16 where id = 1`);
    const s = await sell(ali, { qty: 2 });
    expect(s.row).toMatchObject({ total: 200, tax: 0, subtotal: 200 });
    await db.exec(`update public.menu_items set deleted_at = now() where id = 9002`);
    const gone = await sell(ali, { line: { itemId: 9002, name: 'Old Item', price: 50 }, total: 50 });
    expect(gone.row).toMatchObject({ total: 50 });
    const list = (await alerts()).slice(before);
    expect(list.map(a => a.a)).toEqual([-40, 0, 0, 0]);
    expect(list[0]!.m).toContain('2 × Test Burger sold at 100, the menu says 120');
    expect(list[1]!.m).toContain('tax 0% and service charge 0% on the receipt, now 16% and 0%');
    expect(list[2]!.m).toContain('Old Item sold at 50, not on the menu like this any more');
    const audit = await one(`select details from audit_log where action = 'offline_entry' and record_id = $1`, [s.id]);
    expect(audit.details.differences).toHaveLength(1);
    // Online the same old price is refused, as before.
    await expect(push(ali, { kind: 'order', offline: false, data: { order_type: 'Takeaway', lines: [burger()] } })).rejects.toThrow(/price of Test Burger changed/);
    await db.exec(`update public.menu_items set price = 100 where id = 9001; update public.business_settings set tax_percent = 0 where id = 1`);
  });

  it('an item that never existed is refused', async () => {
    await expect(push(ali, { kind: 'order', data: { id: orderId(), order_type: 'Takeaway', lines: [{ ...burger(), itemId: 123456 }] } })).rejects.toThrow(/not on the menu/);
  });

  it('a big discount still needs a manager, also offline', async () => {
    const id = orderId();
    await push(ali, { kind: 'order', data: { id, order_type: 'Takeaway', lines: [burger()] } });
    const key = uuid(), data = { order_ids: [id], discount: 50, discount_reason_code: 'promotion', device_no: nextNo(), payments: [{ method: 'cash', amount: 50 }] };
    await expect(push(ali, { key, kind: 'bill', data })).rejects.toThrow(/approval is needed/);
    const a = await rpc(ali, 'request_approval', { p_approver: manager.id, p_pin: manager.pin, p_action: 'discount', p_target: key, p_max_amount: 50 });
    expect(await push(ali, { key, kind: 'bill', approval: a.approval_id, data })).toMatchObject({ total: 50 });
  });

  it('sent by somebody else: the bill stays in the name of who made it, and the log says who sent it', async () => {
    await rpc(manager, 'register_device', { p_device_id: DEV_A, p_name: COUNTER });
    const s = await sell(manager, { by: sana });
    expect(s.row.cashier_name).toBe('SANA');
    expect(await all(`select user_id from audit_log where action in ('bill_created', 'payment') and (record_id = $1 or new_data ->> 'bill_id' = $1)`, [s.row.id]))
      .toEqual([{ user_id: sana.id }, { user_id: sana.id }]);
    expect(await one('select made_by, synced_by from sync_log where idempotency_key = $1', [s.bill.key])).toEqual({ made_by: sana.id, synced_by: manager.id });
    expect((await one(`select user_id from audit_log where action = 'offline_entry' and record_id = $1`, [s.row.id])).user_id).toBe(manager.id);
  });

  it('a cashier whose account was switched off: the money is recorded under who sends it, and the owner is told', async () => {
    await db.query('update public.profiles set active = false where user_id = $1', [sana.id]);
    const s = await sell(manager, { by: sana });
    expect(s.row.cashier_name).toBe('MANAGER1');
    expect((await alerts()).at(-1)!.m).toContain('SANA, whose account is switched off');
    await db.query('update public.profiles set active = true where user_id = $1', [sana.id]);
  });

  it('old orders are not cooked again; new ones that are not on paper go to the printer', async () => {
    const tickets = (id: string) => all(`select t.status, t.note, p.printed_at is not null printed from kitchen_tickets t join kitchen_prints p on p.ticket_id = t.id where t.order_id = $1`, [id]);
    const late = await sell(ali, { at: ago(180) });
    expect(await tickets(late.id)).toEqual([{ status: 'served', note: 'sent without internet as A7', printed: true }]);
    const id = orderId();
    await push(ali, { kind: 'order', data: { id, order_type: 'Takeaway', lines: [burger()], printed: false } });
    expect(await tickets(id)).toEqual([{ status: 'new', note: '', printed: false }]);
  });

  it('a closed shift or day: the entry waits for a shift and then belongs to the open day', async () => {
    const at = ago(5);
    for (const o of await all(`select id from orders where deleted_at is null and bill_id is null`)) {
      await push(ali, { kind: 'bill', offline: false, data: { order_ids: [o.id], device_no: nextNo(), payments: [{ method: 'cash', amount: 100 }] } });
    }
    await closeShift(db, ali, (await one(`select id from cash_sessions where status = 'open'`)).id);
    const [day] = await all('select private.current_business_date()::text d');
    await rpc(manager, 'close_day', { p_date: day!.d });
    const id = orderId(), key = uuid();
    const order = { key, kind: 'order', made_at: at, data: { id, order_type: 'Takeaway', lines: [burger()] } };
    await expect(push(ali, order)).rejects.toThrow(/No shift is open/);
    await openShift(db, ali, 0, COUNTER);
    await push(ali, order);
    const b = await push(ali, { kind: 'bill', made_at: at, data: { order_ids: [id], device_no: nextNo(), payments: [{ method: 'cash', amount: 100 }] } });
    expect(b.business_date > day!.d).toBe(true);
    expect(new Date(b.created_at).toISOString()).toBe(at);
  });

  it('a wrong clock cannot write into the future or far into the past', async () => {
    const at = async (made_at: string) => Date.parse((await sell(ali, { at: made_at })).row.created_at);
    expect(Math.abs(await at('2099-01-01T00:00:00Z') - Date.now())).toBeLessThan(10_000);
    expect(Math.abs(await at('2001-01-01T00:00:00Z') - (Date.now() - 30 * 86_400_000))).toBeLessThan(10_000);
  });
});

describe('numbers and removed entries', () => {
  it('only a manager removes an entry that was never sent; it stays in the audit log and the number shows as missing', async () => {
    const lost = { key: uuid(), kind: 'bill', device_id: DEV_A, device: COUNTER, made_by: ali.id, data: { device_no: nextNo(), order_ids: ['x'] } };
    const remove = (u: TestUser, reason: string, entry: Row = lost) => rpc(u, 'remove_offline_entry', { p_entry: entry, p_number: lost.data.device_no, p_amount: 700, p_reason: reason });
    await expect(remove(ali, 'x')).rejects.toThrow(/Not allowed/);
    await expect(remove(manager, ' ')).rejects.toThrow(/reason/);
    await remove(manager, 'Test entry');
    await remove(manager, 'Test entry');
    const log = await all(`select user_id, details from audit_log where action = 'offline_entry_removed'`);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ user_id: manager.id, details: { reason: 'Test entry', entry: { data: { device_no: lost.data.device_no } } } });
    expect((await all(`select message m from owner_alerts where kind = 'offline_removed'`))).toEqual([{ m: `MANAGER1 removed an entry that was never sent: ${lost.data.device_no}, 700, made by ALI. Reason: Test entry` }]);

    const sent = await sell(ali);
    await expect(remove(manager, 'x', { ...lost, key: sent.bill.key })).rejects.toThrow(/already arrived/);
    const [a] = await rpc(manager, 'list_devices') as Row[];
    expect(a).toMatchObject({ series: 'A', name: COUNTER, last_no: no, missing: [lost.data.device_no] });
    expect(await rpc(ali, 'register_device', { p_device_id: DEV_A, p_name: COUNTER })).toMatchObject({ last_no: no });
  });

  it('the sync log cannot be changed, and the dashboard still adds up', async () => {
    await expect(db.exec('delete from public.sync_log')).rejects.toThrow();
    await expect(db.exec(`update public.sync_log set offline = false`)).rejects.toThrow();
    const d = await rpc(owner, 'owner_dashboard', {}) as Row;
    const own = await one(`select count(*)::int n, coalesce(sum(total), 0)::float s from bill_list where business_date = private.current_business_date()`);
    expect([d.bills, Number(d.sales)]).toEqual([own.n, own.s]);
  });
});
