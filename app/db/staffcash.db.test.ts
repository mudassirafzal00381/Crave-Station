// @vitest-environment node
// Phase 7 "done when", proven on a real Postgres with this repo's migrations:
// the expected-cash formula with refunds and withdrawals, what each role may do
// at API level (not only hidden buttons), and a shortage that alerts the owner.
// All names and amounts are made up.
import type { PGlite } from '@electric-sql/pglite';
import { addUser, as, closeShift, createDb, migrationFiles, migrationSql, openShift, type TestUser } from './harness';

let db: PGlite;
let owner: TestUser, manager: TestUser, manager2: TestUser, ali: TestUser, sana: TestUser, kitchen: TestUser;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const COUNTER = 'Counter PC', BAR = 'Bar tablet';
const uuid = () => crypto.randomUUID();
const rpc = async (u: TestUser | null, fn: string, args: Row = {}): Promise<any> => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const keys = Object.keys(args);
  const val = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
  return (await as<{ r: unknown }>(db, u, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => val(args[k]))))[0]!.r;
};
const all = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;
const one = async (sql: string, params: unknown[] = []) => (await all(sql, params))[0]!;

const order = (u: TestUser, qty = 1, device = COUNTER) =>
  rpc(u, 'create_order', { p_key: uuid(), p_order: { order_type: 'Takeaway', lines: [{ itemId: 9001, name: 'x', qty, price: 100 }] }, p_device: device });
const sell = async (u: TestUser, qty: number, method = 'cash', device = COUNTER) => {
  const o = await order(u, qty, device);
  return rpc(u, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id] }, p_payments: [{ method, amount: qty * 100 }], p_device: device });
};
const approval = async (u: TestUser, action: string, target: string, max: number, boss = manager) =>
  (await rpc(u, 'request_approval', { p_approver: boss.id, p_pin: boss.pin, p_action: action, p_target: target, p_max_amount: max })).approval_id as string;
const refund = async (u: TestUser, billId: string, amount: number, method = 'cash', device = COUNTER) =>
  rpc(u, 'refund_bill', { p_key: uuid(), p_bill_id: billId, p_amount: amount, p_method: method, p_reason_code: 'wrong_items', p_reason_text: '',
    p_approval: await approval(u, 'refund', billId, amount), p_device: device });
const move = (u: TestUser, p: Row, p_approval: string | null = null, key = uuid(), device = COUNTER) =>
  rpc(u, 'add_cash_movement', { p_key: key, p_movement: p, p_approval, p_device: device });
const close = (u: TestUser, id: number, counted: number | null, over: Row = {}) => rpc(u, 'close_shift', { p_id: id, p_counted: counted, ...over });
const expected = async (id: number) => (await one('select expected_cash::float as e from private.shift_figures($1)', [id])).e as number;
const audits = async (action: string) => (await all('select user_id, role, old_data, new_data, reason from audit_log where action = $1 order by id', [action]));

beforeAll(async () => {
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  manager = await addUser(db, 'manager1', 'manager', '4321');
  manager2 = await addUser(db, 'manager2', 'manager', '8765');
  ali = await addUser(db, 'ali', 'cashier', '1111');
  sana = await addUser(db, 'sana', 'cashier', '2222');
  kitchen = await addUser(db, 'kitchen1', 'kitchen', '3333');
  await db.exec(`insert into public.menu_items (id, name, cat, price, discount, available, variants, updated_at)
    values (9001, 'Test Burger', 'Burgers', 100, 0, true, '[]', null)`);
}, 120_000);
afterAll(() => db?.close());

describe('a shift', () => {
  let id = 0;

  it('without an open shift the till takes no order and no payment', async () => {
    await expect(order(ali)).rejects.toThrow('No shift is open on Main counter. Open the shift first.');
    await expect(move(ali, { kind: 'expense', category: 'Gas', amount: 10, reason: 'x' })).rejects.toThrow(/Open the shift first/);
    expect((await one('select count(*)::int n from orders where created_by = $1', [ali.id])).n).toBe(0);
  });

  it('opens with the opening cash, once per till and per person', async () => {
    await expect(rpc(ali, 'open_shift', { p_key: uuid(), p_opening: null })).rejects.toThrow(/opening cash/);
    await expect(rpc(ali, 'open_shift', { p_key: uuid(), p_opening: -5 })).rejects.toThrow(/opening cash/);
    const key = uuid();
    id = Number(await rpc(ali, 'open_shift', { p_key: key, p_opening: 2000, p_device: COUNTER }));
    expect(Number(await rpc(ali, 'open_shift', { p_key: key, p_opening: 2000, p_device: COUNTER }))).toBe(id);
    await expect(rpc(sana, 'open_shift', { p_key: uuid(), p_opening: 0, p_device: COUNTER })).rejects.toThrow('This till already has an open shift (ALI)');
    const s = await rpc(ali, 'current_shift', { p_device: COUNTER });
    expect(s).toMatchObject({ till: 'Main counter', elsewhere: null, shift: { id, opened_by: ali.id, opening_cash: 2000, can_close: true } });
    // What should be in the drawer is not told before the count.
    expect(JSON.stringify(s)).not.toContain('expected');
    expect((await rpc(sana, 'current_shift', { p_device: COUNTER })).shift.can_close).toBe(false);
  });

  it('expected cash = opening + cash sales − cash refunds − expenses − withdrawals', async () => {
    const a = await sell(ali, 50);                       // cash 5,000
    await sell(ali, 30, 'card');                         // card 3,000
    await sell(ali, 20, 'easypaisa');                    // online 2,000
    const o = await order(ali, 10);                      // split: 400 cash, 600 online
    await rpc(ali, 'create_bill', { p_key: uuid(), p_bill: { order_ids: [o.id] }, p_payments: [{ method: 'cash', amount: 400 }, { method: 'online', amount: 600 }], p_device: COUNTER });
    expect(await expected(id)).toBe(2000 + 5400);
    await refund(ali, a.id, 700);                        // cash back
    const c = await sell(ali, 5, 'card');
    await refund(ali, c.id, 500, 'card');                // not from the drawer
    await move(ali, { kind: 'expense', category: 'Gas', amount: 1250.5, reason: 'Cylinder' });
    await move(ali, { kind: 'withdrawal', amount: 1000, reason: 'Owner' }, await approval(ali, 'withdrawal', String(id), 1000));
    await move(ali, { kind: 'drop', amount: 500, reason: 'Safe' }, await approval(ali, 'withdrawal', String(id), 500));
    expect(await expected(id)).toBe(2000 + 5400 - 700 - 1250.5 - 1500);
  });

  it('an expense needs a category and a reason and is in the expense ledger', async () => {
    await expect(move(ali, { kind: 'expense', amount: 10, reason: 'x' })).rejects.toThrow(/category/);
    await expect(move(ali, { kind: 'expense', category: 'Gas', amount: 10 })).rejects.toThrow(/reason/);
    await expect(move(ali, { kind: 'expense', category: 'Gas', amount: -10, reason: 'x' })).rejects.toThrow(/amount/);
    await expect(move(ali, { kind: 'gift', amount: 10, reason: 'x' })).rejects.toThrow(/what the cash is for/);
    expect(await all(`select category, amount::float, description from expense_ledger`)).toEqual([{ category: 'Gas', amount: 1250.5, description: 'Cylinder' }]);
  });

  it('a withdrawal needs an approval for this shift and this amount, used once', async () => {
    const p = { kind: 'withdrawal', amount: 100, reason: 'Owner' };
    await expect(move(ali, p)).rejects.toThrow(/Manager approval is needed/);
    await expect(move(ali, p, await approval(ali, 'withdrawal', String(id), 50))).rejects.toThrow(/approval/);
    await expect(move(ali, p, await approval(ali, 'withdrawal', '999', 100))).rejects.toThrow(/approval/);
    const ok = await approval(ali, 'withdrawal', String(id), 100);
    const key = uuid();
    const n = await move(ali, p, ok, key);
    expect(await move(ali, p, null, key)).toBe(n);       // the same request again
    await expect(move(ali, p, ok)).rejects.toThrow(/approval/);
    expect(await one('select approved_by, approved_by_name, created_by_name from cash_movements where id = $1', [n])).toEqual({ approved_by: manager.id, approved_by_name: 'MANAGER1', created_by_name: 'ALI' });
    await expect(move(ali, { kind: 'expense', category: 'Gas', amount: 999999, reason: 'x' })).rejects.toThrow('There is not that much cash in the till');
  });

  it('a wrong entry is taken back by a manager with a minus row', async () => {
    const before = await expected(id);
    const n = await move(ali, { kind: 'expense', category: 'Repair', amount: 300, reason: 'Typo' });
    expect(await expected(id)).toBe(before - 300);
    await expect(rpc(ali, 'reverse_cash_movement', { p_id: n, p_reason: 'x' })).rejects.toThrow(/Not allowed/);
    await rpc(manager, 'reverse_cash_movement', { p_id: n, p_reason: 'Wrong amount', p_device: COUNTER });
    await rpc(manager, 'reverse_cash_movement', { p_id: n, p_reason: 'Again', p_device: COUNTER });
    expect(await expected(id)).toBe(before);
    expect((await one(`select sum(amount)::float s, count(*)::int n from expense_ledger where category = 'Repair'`))).toEqual({ s: 0, n: 2 });
  });

  it('cannot close without a count; the notes must add up; the difference is shown', async () => {
    await expect(close(ali, id, null)).rejects.toThrow('Count the cash and enter the amount');
    await expect(close(sana, id, 100)).rejects.toThrow('Only ALI or a manager can close this shift');
    await expect(close(ali, id, 5000, { p_counts: { 1000: 4 } })).rejects.toThrow('The notes add up to 4000, not 5000');
    await expect(close(ali, id, 5000, { p_counts: { 1000: -5 } })).rejects.toThrow(/number of notes/);
    await expect(db.exec(`update cash_sessions set status = 'closed' where id = ${id}`)).rejects.toThrow(/check constraint/);
    const e = await expected(id);
    expect(e).toBe(3849.5);
    const r = await close(ali, id, 3800, { p_counts: { 1000: 3, 500: 1, 100: 3 }, p_note: 'ok' });
    expect(r).toMatchObject({ status: 'closed', opening_cash: 2000, cash_sales: 5400, cash_refunds: 700, card_sales: 3000, online_sales: 2600, expenses: 1250.5,
      withdrawals: 1600, expected_cash: 3849.5, counted_cash: 3800, difference: -49.5, flagged: false, denominations: { 1000: 3, 500: 1, 100: 3 } });
    expect((await close(ali, id, 3800)).difference).toBe(-49.5);   // the same request again
    await expect(close(ali, id, 3849.5)).rejects.toThrow('This shift is already closed');
  });

  it('a closed shift never changes, for anybody', async () => {
    await expect(order(ali)).rejects.toThrow(/Open the shift first/);
    for (const sql of ['update cash_sessions set counted_cash = 0, difference = 0', 'delete from cash_sessions', 'truncate cash_sessions cascade', 'update cash_movements set amount = 1',
      'delete from cash_movements', 'delete from expense_ledger', 'update expense_ledger set amount = 1']) await expect(db.exec(sql)).rejects.toThrow(/permanent/);
    for (const u of [owner, manager, ali]) {
      await expect(as(db, u, 'update cash_sessions set counted_cash = 0')).rejects.toThrow(/permission denied/);
      await expect(as(db, u, `insert into cash_movements (cash_session_id, kind, amount, reason_text) values (${id}, 'expense', 1, 'x')`)).rejects.toThrow(/permission denied/);
    }
    await openShift(db, manager);
    const [m] = await all(`select id from cash_movements where kind = 'drop'`);
    await expect(rpc(manager, 'reverse_cash_movement', { p_id: m!.id, p_reason: 'late' })).rejects.toThrow('This shift is closed and cannot change');
    const [s] = await all(`select id from cash_sessions where status = 'open'`);
    await closeShift(db, manager, Number(s!.id));
  });
});

describe('sign-off and owner alerts', () => {
  it('a shortage above the limit alerts the owner; up to the limit it does not', async () => {
    // Since 0022 voids, refunds and large discounts are alerts too.
    const shortages = async () => (await one("select count(*)::int n from owner_alerts where kind = 'cash_shortage'")).n;
    expect(await shortages()).toBe(0);
    const a = await openShift(db, ali, 3000);
    expect(await close(ali, a, 2500)).toMatchObject({ difference: -500, flagged: false });   // exactly the limit
    expect(await shortages()).toBe(0);
    const b = await openShift(db, ali, 3000);
    expect(await close(ali, b, 2499)).toMatchObject({ difference: -501, flagged: true });
    const c = await openShift(db, ali, 1000);
    expect(await close(ali, c, 5000)).toMatchObject({ difference: 4000, flagged: false });   // over is no shortage
    const alerts = await as<Row>(db, owner, "select kind, cash_session_id::int s, amount::float a, message, seen_at from owner_alerts where kind = 'cash_shortage'");
    expect(alerts).toEqual([{ kind: 'cash_shortage', s: b, a: 501, message: expect.stringContaining('ALI closed short by 501.00'), seen_at: null }]);

    // Only the owner sees it and puts it away.
    for (const u of [manager, ali, kitchen]) expect(await as(db, u, 'select * from owner_alerts')).toEqual([]);
    const [x] = await all("select id from owner_alerts where kind = 'cash_shortage'");
    await expect(rpc(manager, 'seen_alert', { p_id: x!.id })).rejects.toThrow(/Not allowed/);
    await rpc(owner, 'seen_alert', { p_id: x!.id });
    expect((await one('select seen_by from owner_alerts where id = $1', [x!.id])).seen_by).toBe(owner.id);
    await expect(db.exec('update owner_alerts set amount = 0')).rejects.toThrow(/permanent/);
  });

  it('the owner sets the limit; a manager cannot', async () => {
    await expect(as(db, manager, 'update business_settings set cash_shortage_limit = 99999')).rejects.toThrow(/Only the owner/);
    await as(db, owner, 'update business_settings set cash_shortage_limit = 100');
    const a = await openShift(db, sana, 1000);
    expect((await close(sana, a, 850)).flagged).toBe(true);
    await as(db, owner, 'update business_settings set cash_shortage_limit = 500');
  });

  it('a manager signs off, but not the own shift, and explains a flagged one', async () => {
    const m = await openShift(db, manager, 100);
    await expect(rpc(manager2, 'review_shift', { p_id: m })).rejects.toThrow(/closed first/);
    await closeShift(db, manager, m);
    await expect(rpc(manager, 'review_shift', { p_id: m })).rejects.toThrow(/Somebody else/);
    await expect(rpc(ali, 'review_shift', { p_id: m })).rejects.toThrow(/Not allowed/);
    await rpc(manager2, 'review_shift', { p_id: m, p_note: 'Counted again' });
    await rpc(owner, 'review_shift', { p_id: m });   // already signed: no second row
    expect(await all('select reviewed_by, reason_text from cash_session_reviews where cash_session_id = $1', [m])).toEqual([{ reviewed_by: manager2.id, reason_text: 'Counted again' }]);
    const flagged = Number((await one('select min(id) id from cash_sessions where flagged')).id);
    await expect(rpc(manager, 'review_shift', { p_id: flagged })).rejects.toThrow(/shortage/);
    await rpc(manager, 'review_shift', { p_id: flagged, p_note: 'Wrong change given' });
    await expect(db.exec('delete from cash_session_reviews')).rejects.toThrow(/permanent/);
  });
});

describe('two tills and the daily summary', () => {
  it('each device works with its till; sales go to the shift of that till', async () => {
    const bar = Number(await rpc(manager, 'save_till', { p_id: null, p_name: 'Bar' }));
    await expect(rpc(manager, 'save_till', { p_id: null, p_name: 'bar' })).rejects.toThrow(/already a till/);
    await expect(rpc(ali, 'save_till', { p_id: null, p_name: 'Mine' })).rejects.toThrow(/Not allowed/);
    await rpc(sana, 'set_device_till', { p_till_id: bar, p_device: BAR });
    const a = await openShift(db, ali, 1000, COUNTER);
    await expect(order(sana, 1, BAR)).rejects.toThrow('No shift is open on Bar');
    await expect(openShift(db, ali, 0, BAR)).rejects.toThrow('You still have an open shift on Main counter');
    const b = await openShift(db, sana, 500, BAR);
    await sell(ali, 10);
    await sell(sana, 7, 'cash', BAR);
    await sell(manager, 2);        // the manager helps at the counter: same drawer
    expect([await expected(a), await expected(b)]).toEqual([2200, 1200]);
    await expect(rpc(manager, 'save_till', { p_id: bar, p_name: 'Bar', p_active: false })).rejects.toThrow(/Close the open shift/);
    await close(ali, a, 2200);
    await close(manager, b, 1150, { p_device: BAR });      // a manager may close it for the cashier
    await rpc(manager, 'save_till', { p_id: bar, p_name: 'Bar', p_active: false });
    expect((await rpc(sana, 'current_shift', { p_device: BAR })).till).toBe('Main counter');
  });

  it('adds up the shifts of the day, for managers only', async () => {
    await expect(rpc(ali, 'cash_report')).rejects.toThrow(/Not allowed/);
    const open = await openShift(db, ali, 50);
    const r = await rpc(manager, 'cash_report');
    const t = await one(`select sum(opening_cash)::float opening_cash, sum(cash_sales)::float cash_sales, sum(cash_refunds)::float cash_refunds, sum(card_sales)::float card_sales,
      sum(online_sales)::float online_sales, sum(expenses)::float expenses, sum(withdrawals)::float withdrawals, sum(expected_cash)::float expected_cash,
      sum(counted_cash)::float counted_cash, sum(difference)::float difference from cash_sessions where status = 'closed'`);
    expect(r.totals).toMatchObject({ ...t, opening_cash: t.opening_cash + 50, open_shifts: 1 });
    expect(r.totals.difference).toBe(r.totals.counted_cash - r.totals.expected_cash);
    expect(r.shifts).toHaveLength((await all('select id from cash_sessions')).length);
    expect(r.shifts.at(-1)).toMatchObject({ id: open, status: 'open', expected_cash: 50, counted_cash: null });
    expect(r.waiting).toEqual([{ business_date: r.business_date, count: (await one(`select count(*)::int n from cash_sessions s where status = 'closed' and not exists (select 1 from cash_session_reviews r where r.cash_session_id = s.id)`)).n }]);
    await closeShift(db, ali, open);
  });
});

describe('paying suppliers from the till', () => {
  it('takes the cash out of the shift and puts it back when cancelled', async () => {
    const s = Number(await rpc(manager, 'save_supplier', { p_supplier: { name: 'Test Traders' } }));
    const pay = (over: Row) => rpc(manager, 'pay_supplier', { p_key: uuid(), p_payment: { supplier_id: s, amount: 400, method: 'cash', ...over } });
    await expect(pay({ from_till: true })).rejects.toThrow(/Open the shift first/);
    await pay({});                                        // cash from elsewhere needs no shift
    const id = await openShift(db, ali, 1000);
    await expect(pay({ from_till: true, method: 'bank' })).rejects.toThrow(/Only cash/);
    const p = await pay({ from_till: true });
    await pay({});
    expect(await expected(id)).toBe(600);
    const [m] = await all(`select id from cash_movements where kind = 'supplier'`);
    await expect(rpc(manager, 'reverse_cash_movement', { p_id: m!.id, p_reason: 'x' })).rejects.toThrow(/supplier's page/);
    await rpc(manager, 'reverse_supplier_payment', { p_id: p, p_reason: 'Wrong supplier' });
    expect(await expected(id)).toBe(1000);
    await closeShift(db, ali, id);
  });
});

describe('employees', () => {
  let emp = 0;
  const balance = async () => (await one('select advance_balance::float b from employee_list where id = $1', [emp])).b as number;
  const pay = (p: Row, key = uuid()) => rpc(manager, 'pay_staff', { p_key: key, p_payment: { employee_id: emp, ...p } });

  it('are added, changed and switched off, never deleted', async () => {
    emp = Number(await rpc(manager, 'save_employee', { p_employee: { name: 'Bilal Test', designation: 'Chef', salary: 30000, phone: '0300' } }));
    await rpc(manager, 'save_employee', { p_employee: { id: emp, name: 'Bilal Test', designation: 'Head chef', salary: 32000, active: false } });
    expect(await one('select name, designation, salary::float, active from employee_list where id = $1', [emp])).toEqual({ name: 'Bilal Test', designation: 'Head chef', salary: 32000, active: false });
    await rpc(manager, 'save_employee', { p_employee: { id: emp, name: 'Bilal Test', designation: 'Head chef', salary: 32000 } });
    await expect(db.exec('delete from employees')).rejects.toThrow(/permanent/);
    await expect(as(db, manager, 'update employees set salary = 1')).rejects.toThrow(/permission denied/);
    expect((await audits('employee_changed')).some(a => a.new_data.active === false && a.user_id === manager.id)).toBe(true);
  });

  it('attendance: one entry per day, changes are audited, not for tomorrow', async () => {
    const { d } = await one('select private.current_business_date()::text d');
    const mark = (p_status: string, p_date = d) => rpc(manager, 'mark_attendance', { p_employee_id: emp, p_date, p_status });
    await mark('late'); await mark('late'); await mark('present');
    expect(await all('select status, marked_by_name from staff_attendance where employee_id = $1', [emp])).toEqual([{ status: 'present', marked_by_name: 'MANAGER1' }]);
    const changes = await audits('attendance_changed');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ old_data: { status: 'late' }, new_data: { status: 'present' } });
    await expect(mark('present', '2099-01-01')).rejects.toThrow(/not started/);
    await expect(mark('holiday')).rejects.toThrow(/Choose/);
  });

  it('salary and advances are expenses; a deducted advance is not counted twice', async () => {
    const spent = async () => (await one(`select coalesce(sum(amount), 0)::float s from expense_ledger where category like 'Salary%'`)).s as number;
    await expect(pay({ kind: 'advance', amount: 5000, method: 'bank' })).rejects.toThrow(/reason/);
    await pay({ kind: 'advance', amount: 5000, method: 'bank', note: 'Rent' });
    expect([await balance(), await spent()]).toEqual([5000, 5000]);
    const salary = { kind: 'salary', month: '2026-12', amount: 27000, deduct: 5000, method: 'bank' };
    await expect(pay({ ...salary, deduct: 6000 })).rejects.toThrow('Only 5000.00 of advances is left');
    await expect(pay({ ...salary, month: 'December' })).rejects.toThrow(/month/);
    const key = uuid();
    const a = await pay(salary, key);
    expect(await pay(salary, key)).toBe(a);
    expect([await balance(), await spent()]).toEqual([0, 32000]);
    await expect(pay({ kind: 'salary', month: '2026-12', amount: 1000, method: 'cash' })).rejects.toThrow(/more than the salary/);
    const bonus = await pay({ kind: 'salary', month: '2026-12', amount: 1000, method: 'cash', note: 'Bonus' });
    expect(await one(`select e.category, e.amount::float, e.description, e.meta->>'employee_id' emp from staff_payments p join expense_ledger e on e.id = p.expense_id where p.id = $1`, [bonus]))
      .toEqual({ category: 'Salary', amount: 1000, description: 'Bilal Test 2026-12 Bonus', emp: String(emp) });
    // Cancelling: the advance cannot go before the salary that used it.
    const [adv] = await all(`select id from staff_payments where kind = 'advance'`);
    await expect(rpc(manager, 'reverse_staff_payment', { p_id: adv!.id, p_reason: 'x' })).rejects.toThrow(/already deducted/);
    await rpc(manager, 'reverse_staff_payment', { p_id: a, p_reason: 'Wrong month' });
    await rpc(manager, 'reverse_staff_payment', { p_id: a, p_reason: 'Again' });
    expect([await balance(), await spent()]).toEqual([5000, 6000]);
    await pay({ kind: 'settlement', amount: 2000, note: 'Gave it back' });
    expect([await balance(), await spent()]).toEqual([3000, 6000]);
    await expect(db.exec('update staff_payments set amount = 1')).rejects.toThrow(/permanent/);
  });

  it('a salary paid from the till lowers the expected cash of the shift', async () => {
    await expect(pay({ kind: 'advance', amount: 100, method: 'cash', from_till: true, note: 'x' })).rejects.toThrow(/Open the shift first/);
    const id = await openShift(db, ali, 1000);
    const p = await pay({ kind: 'salary', month: '2026-11', amount: 800, method: 'cash', from_till: true });
    expect(await expected(id)).toBe(200);
    await expect(pay({ kind: 'salary', month: '2026-11', amount: 800, method: 'cash', from_till: true })).rejects.toThrow(/not that much cash/);
    const [m] = await all(`select id from cash_movements where category = 'Salary' and cash_session_id = $1`, [id]);
    await expect(rpc(manager, 'reverse_cash_movement', { p_id: m!.id, p_reason: 'x' })).rejects.toThrow(/Staff page/);
    await rpc(manager, 'reverse_staff_payment', { p_id: p, p_reason: 'Wrong person' });
    expect(await expected(id)).toBe(1000);
    await closeShift(db, ali, id);
  });
});

describe('permissions at API level', () => {
  const allowed = (u: TestUser, p: string) => as<{ c: boolean }>(db, u, 'select private.can($1) c', [p]).then(r => r[0]!.c);

  it('a cashier changes no price, recipe, purchase or stock record and reads no cost', async () => {
    const calls: [string, Row][] = [
      ['save_recipe', { p_kind: 'item', p_target: 401, p_size: '', p_lines: [] }], ['save_ingredient', { p_ingredient: { name: 'X', unit: 'g' } }],
      ['import_stock_file', { p_kind: 'ingredients', p_rows: [], p_apply: false }], ['import_stock_file', { p_kind: 'recipes', p_rows: [], p_apply: false }],
      ['save_supplier', { p_supplier: { name: 'X' } }], ['create_purchase_order', { p_key: uuid(), p_order: {} }], ['receive_goods', { p_key: uuid(), p_receipt: {} }],
      ['pay_supplier', { p_key: uuid(), p_payment: {} }], ['reverse_supplier_payment', { p_id: 1, p_reason: 'x' }], ['cancel_goods_receipt', { p_id: 1, p_reason: 'x' }],
      ['start_stocktake', { p_key: uuid() }], ['save_stock_counts', { p_id: 1, p_counts: [] }], ['stock_report', { p_from: '2026-01-01', p_to: '2026-12-31' }],
      ['day_summary', {}], ['cash_report', {}], ['review_shift', { p_id: 1 }], ['reverse_cash_movement', { p_id: 1, p_reason: 'x' }],
      ['save_employee', { p_employee: { name: 'X' } }], ['mark_attendance', { p_employee_id: 1, p_date: '2026-12-01', p_status: 'present' }],
      ['pay_staff', { p_key: uuid(), p_payment: {} }], ['reverse_staff_payment', { p_id: 1, p_reason: 'x' }], ['save_till', { p_id: null, p_name: 'X' }],
      ['set_role_permission', { p_role: 'cashier', p_permission: 'losses', p_allowed: true }], ['seen_alert', { p_id: 1 }],
    ];
    for (const u of [ali, kitchen]) for (const [fn, args] of calls) await expect(rpc(u, fn, args), `${u.role} ${fn}`).rejects.toThrow(/Not allowed for your role/);
    for (const [fn, args] of calls) await expect(rpc(null, fn, args), `visitor ${fn}`).rejects.toThrow(/permission denied/);

    for (const u of [ali, kitchen]) {
      for (const t of ['ingredients', 'recipes', 'modifier_recipes', 'stock_ledger', 'suppliers', 'supplier_payments', 'purchase_orders', 'goods_receipts', 'stock_losses', 'stocktakes', 'stock_levels',
        'employees', 'employee_list', 'staff_payments', 'staff_attendance', 'expense_ledger', 'petty_cash', 'day_closes', 'owner_alerts', 'audit_log']) {
        expect(await as(db, u, `select * from ${t}`), `${u.role} ${t}`).toEqual([]);
      }
      await expect(as(db, u, `insert into menu_items (id, name, cat, price, updated_at) values (77, 'X', 'Burgers', 1, null)`)).rejects.toThrow(/row-level security/);
      await as(db, u, 'update menu_items set price = 1 where id = 9001');           // RLS: no row is reached
      await as(db, u, `update business_settings set name = 'Hacked'`);
      await expect(as(db, u, 'update role_permissions set allowed = true')).rejects.toThrow(/permission denied/);
    }
    expect((await one('select price::float p from menu_items where id = 9001')).p).toBe(100);
    expect((await one('select count(*)::int n from business_settings where name = $1', ['Hacked'])).n).toBe(0);
  });

  it('a cashier reads only the own shifts', async () => {
    const rows = await as<Row>(db, sana, 'select distinct opened_by from cash_sessions');
    expect(rows).toEqual([{ opened_by: sana.id }]);
    expect((await as(db, ali, 'select m.id from cash_movements m join cash_sessions s on s.id = m.cash_session_id where s.opened_by <> $1', [ali.id]))).toEqual([]);
    expect(await as(db, kitchen, 'select * from cash_sessions')).toEqual([]);
    expect((await as(db, manager, 'select id from cash_sessions')).length).toBe((await all('select id from cash_sessions')).length);
  });

  it('a manager cannot change the owner settings; the owner can', async () => {
    for (const set of ['discount_approval_percent = 90', 'loss_approval_value = 9999', 'cash_shortage_limit = 9999', 'tax_percent = 1', 'service_charge_percent = 1', 'business_day_cutoff_hour = 3']) {
      await expect(as(db, manager, `update business_settings set ${set}`), set).rejects.toThrow(/Only the owner/);
    }
    await expect(rpc(manager, 'set_role_permission', { p_role: 'manager', p_permission: 'owner_settings', p_allowed: true })).rejects.toThrow(/Not allowed/);
    await as(db, manager, `update business_settings set phone = '0300'`);
    await as(db, owner, 'update business_settings set tax_percent = 1'); await as(db, owner, 'update business_settings set tax_percent = 0');
    expect(await allowed(manager, 'owner_settings')).toBe(false);
    for (const { permission } of await all('select distinct permission from role_permissions')) expect(await allowed(owner, permission)).toBe(true);
  });

  it('the owner switches a permission off and on: functions and tables follow at once, audited', async () => {
    const set = (role: string, permission: string, on: boolean) => rpc(owner, 'set_role_permission', { p_role: role, p_permission: permission, p_allowed: on });
    await set('manager', 'purchases', false); await set('manager', 'costs', false); await set('manager', 'menu', false);
    await expect(rpc(manager, 'save_supplier', { p_supplier: { name: 'Y' } })).rejects.toThrow(/Not allowed/);
    expect(await as(db, manager, 'select * from suppliers')).toEqual([]);
    await as(db, manager, 'update menu_items set price = 5 where id = 9001');
    expect((await one('select price::float p from menu_items where id = 9001')).p).toBe(100);
    await set('manager', 'purchases', true); await set('manager', 'costs', true); await set('manager', 'menu', true);
    await rpc(manager, 'save_supplier', { p_supplier: { name: 'Y' } });
    await set('cashier', 'losses', false);
    await expect(rpc(ali, 'list_loss_items')).rejects.toThrow(/Not allowed/);
    await set('cashier', 'losses', true);
    expect((await audits('permission_changed')).find(a => a.user_id)).toMatchObject({ user_id: owner.id, old_data: { allowed: true }, new_data: { allowed: false } });
    expect((await one(`select record_id from audit_log where action = 'permission_changed' and user_id is not null order by id limit 1`)).record_id).toBe('manager:purchases');
  });

  it('fixed limits hold even for the owner and the administrator', async () => {
    for (const p of ['menu', 'recipes', 'purchases', 'stock', 'costs']) {
      await expect(rpc(owner, 'set_role_permission', { p_role: 'cashier', p_permission: p, p_allowed: true }), p).rejects.toThrow(/fixed/);
    }
    await expect(db.exec(`update role_permissions set allowed = true where role = 'cashier' and permission = 'costs'`)).rejects.toThrow(/fixed/);
    await expect(db.exec('delete from role_permissions')).rejects.toThrow(/permanent/);
  });

  it('a switched-off account may do nothing at all', async () => {
    await db.query('update profiles set active = false where user_id = $1', [manager2.id]);
    await expect(rpc(manager2, 'cash_report')).rejects.toThrow(/Not allowed/);
    expect(await as(db, manager2, 'select * from cash_sessions')).toEqual([]);
  });
});

describe('audit and moving the old staff records over', () => {
  it('every cash and staff action is in the audit log with its user', async () => {
    for (const a of ['shift_opened', 'shift_closed', 'cash_out', 'shift_signed_off', 'owner_alert', 'owner_alert_seen', 'till_added', 'till_changed', 'expense',
      'employee_added', 'attendance_marked', 'staff_payment']) {
      const rows = await audits(a);
      expect(rows.length, a).toBeGreaterThan(0);
      if (a !== 'till_added') expect(rows.every(r => r.user_id), a).toBe(true);
    }
    expect((await audits('cash_out')).some(r => r.reason === 'Cylinder' && r.role === 'cashier')).toBe(true);
  });

  it('0018 copies attendance, salaries and open advances of the old app', async () => {
    const old = await createDb(17);
    await old.exec(`insert into employees (id, name, salary, updated_at, salary_payments, advances, attendance_log) values
      (5, 'Old Worker', 20000, null, '[{"month":"November 2026","amount":20000,"date":"2026-11-30","method":"Bank Transfer","note":""}, {"month":"x","amount":5,"date":"soon"}]',
       '[{"amount":5000,"date":"2026-12-01","reason":"Rent","remaining":3000}, {"amount":900,"date":"2026-10-01","reason":"Old","remaining":0}]',
       '[{"date":"2026-12-01","status":"Late"}, {"date":"2026-12-01","status":"Present"}, {"date":"2026-12-02","status":"Absent"}]');
      insert into employees (id, name, updated_at) values (6, 'New Worker', null);`);
    for (const f of migrationFiles().filter(x => Number(x.slice(0, 4)) > 17)) await old.exec(migrationSql(f));
    const rows = async (sql: string) => (await old.query<Row>(sql)).rows;
    expect(await rows('select id::int, advance_balance::float b, active from employee_list order by id')).toEqual([{ id: 5, b: 3000, active: true }, { id: 6, b: 0, active: true }]);
    expect(await rows('select work_date::text d, status from staff_attendance order by 1')).toEqual([{ d: '2026-12-01', status: 'present' }, { d: '2026-12-02', status: 'absent' }]);
    expect(await rows(`select salary_month::text m, amount::float a, method, reason_text from staff_payments where kind = 'salary'`)).toEqual([{ m: '2026-11-01', a: 20000, method: 'bank', reason_text: 'November 2026' }]);
    expect((await rows('select count(*)::int n from expense_ledger'))[0]!.n).toBe(0);
    await old.close();
  }, 60_000);
});
