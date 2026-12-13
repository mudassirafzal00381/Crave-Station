// @vitest-environment node
// Phase 9 "done when", proven on a real Postgres with this repo's migrations:
// the dashboard and every report against totals counted by hand-written SQL on
// the plain tables (none of the functions of 0022/0023 is used for the check).
// All names and amounts are made up (seedMonths.ts).
import type { PGlite } from '@electric-sql/pglite';
import { addUser, as, createDb, openShift, type TestUser } from './harness';
import { seedMonths } from './seedMonths';
import { MANUAL_CHECK } from './manualCheck';

let db: PGlite;
let owner: TestUser, manager: TestUser, ali: TestUser, sana: TestUser, kitchen: TestUser;
let today = '', from = '';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const all = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;
const one = async (sql: string, params: unknown[] = []) => (await all(sql, params))[0]!;
const dashboard = async (u: TestUser, a: string | null = null, b: string | null = null) => (await as<{ r: Row }>(db, u, 'select public.owner_dashboard($1::date, $2::date) as r', [a, b]))[0]!.r;
const report = async (u: TestUser, name: string, a = from, b = today) => (await as<{ r: Row }>(db, u, 'select public.owner_report($1, $2::date, $3::date) as r', [name, a, b]))[0]!.r;
const section = (r: Row, title: string) => (r.sections as Row[]).find(s => s.title === title)!;
const sum = (rows: Row[], key: string) => Math.round(rows.reduce((s, r) => s + Number(r[key] ?? 0), 0) * 100) / 100;

export const REPORTS = ['sales_daily', 'sales_weekly', 'sales_monthly', 'items', 'categories', 'profit', 'food_cost', 'stock', 'wastage', 'purchases', 'expenses', 'cash', 'staff', 'audit'];

beforeAll(async () => {
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  manager = await addUser(db, 'manager1', 'manager', '4321');
  ali = await addUser(db, 'ali', 'cashier', '1111');
  sana = await addUser(db, 'sana', 'cashier', '2222');
  kitchen = await addUser(db, 'kitchen1', 'kitchen', '3333');
  await seedMonths(db, { owner, manager, cashiers: [ali, sana] }, { days: 34, billsPerDay: 7, billsToday: 12 });
  today = (await one('select private.current_business_date()::text as d')).d;
  from = (await one('select ($1::date - 34)::text as d', [today])).d;
}, 600_000);
afterAll(() => db?.close());

describe('the dashboard', () => {
  it('matches the manual SQL check for today and for the whole period', async () => {
    for (const [a, b] of [[today, today], [from, today]] as const) {
      const m = await one(MANUAL_CHECK, [a, b]);
      const d = await dashboard(owner, a, b);
      const app = { sales: d.sales, orders: d.orders, bills: d.bills, average: d.average, refunds: d.refunds, expenses: d.expenses, food_cost: d.food_cost, profit: d.profit, drawer_cash: d.drawer_cash, online: d.payments.online };
      console.log(`${a} to ${b}\n  manual SQL: ${JSON.stringify(m)}\n  dashboard : ${JSON.stringify(app)}`);
      expect(app).toEqual(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, Number(v)])));
      expect(m.sales).not.toBe('0');
      expect(Number(m.food_cost)).toBeGreaterThan(0);
      expect(Number(m.online)).toBeGreaterThan(0);
    }
  });

  it('agrees with the day summary of the cashier screens', async () => {
    const s = (await as<{ r: Row }>(db, owner, 'select public.day_summary() as r'))[0]!.r;
    const d = await dashboard(owner);
    expect([d.sales, d.bills, d.refunds, d.payments.cash, d.open_bills]).toEqual([s.net_sales, s.bills_count, s.refunds_total, s.expected_cash, 1]);
  });

  it('the charts add up to the totals', async () => {
    const d = await dashboard(owner, from, today);
    expect(d.hours).toHaveLength(24);
    expect(d.hours[0].hour).toBe(5);
    expect(sum(d.hours, 'sales')).toBe(d.sales);
    expect(d.days).toHaveLength(14);
    expect(d.days[13].day).toBe(today);
    expect(d.months).toHaveLength(12);
    expect(sum(d.months, 'sales')).toBe(d.sales);
    expect(d.days[13].sales).toBe((await dashboard(owner)).sales);
    const top = await all(`select i.name, sum(i.qty)::float as qty, sum(i.qty * i.unit_price)::float as sales from bills b join order_items i on i.order_id = any (b.order_ids)
      where not exists (select 1 from bill_adjustments a where a.bill_id = b.id and a.type = 'void') group by 1 order by 3 desc, 1 limit 8`);
    expect(d.top_items).toEqual(top);
  });

  it('warns about stock, dues, open shifts and items without a recipe', async () => {
    const d = await dashboard(owner);
    expect(d.shifts).toEqual([expect.objectContaining({ till: 'Main counter', by: 'ALI', opening_cash: 5000, expected_cash: d.drawer_cash })]);
    expect(d.dues_total).toBe(Number((await one('select sum(balance) s from supplier_accounts where balance > 0')).s));
    expect(d.dues_total).toBeGreaterThan(0);
    expect(d.low_stock.map((x: Row) => x.name).sort()).toEqual((await all(`select name from stock_levels where active and status <> 'ok' order by name`)).map(x => x.name));
    expect((await dashboard(owner, from, today)).no_recipe).toBe((await one('select count(distinct order_item_id)::int n from stock_gaps')).n);
  });

  it('every void, refund, large discount and shortage is an alert; small discounts are not', async () => {
    const want = await all(`select case type when 'discount' then 'large_discount' else type end as kind, count(*)::int n from bill_adjustments where type <> 'discount' or percent > 10 group by 1
      union all select 'cash_shortage', count(*)::int from cash_sessions where -difference > 500 order by 1`);
    expect(await all('select kind, count(*)::int n from owner_alerts group by 1 order by 1')).toEqual(want);
    expect(want.map(x => x.kind)).toEqual(['cash_shortage', 'large_discount', 'refund', 'void']);
    expect((await one(`select count(*)::int n from bill_adjustments where type = 'discount' and percent <= 10`)).n).toBeGreaterThan(0);
    const d = await dashboard(owner);
    expect(d.alerts.map((a: Row) => a.kind).sort()).toEqual(['large_discount', 'refund', 'refund', 'void']);
    expect(d.alerts.find((a: Row) => a.kind === 'void').message).toMatch(/^ALI voided bill \d{8}-\d{4} \(1380\)\. Reason: customer left\. Approved by MANAGER1$/);
    expect(d.alerts.find((a: Row) => a.kind === 'large_discount').message).toMatch(/gave a discount on bill .*: \d+ \(\d+(\.\d+)?%\)/);
  });

  it('the activity list says who did what', async () => {
    const d = await dashboard(owner);
    expect(d.activity).toHaveLength(40);
    const voided = (await dashboard(manager)).activity.concat(section(await report(owner, 'audit', today, today), 'Entries').rows).find((a: Row) => a.action === 'void');
    expect(voided).toMatchObject({ who: 'ALI', amount: 1380, details: 'customer left' });
    expect(voided.record).toMatch(/^\d{8}-\d{4}$/);
  });
});

describe('the reports', () => {
  it('all have the same shape and every cell belongs to a column', async () => {
    for (const name of REPORTS) {
      const r = await report(owner, name);
      expect(r.sections.length, name).toBeGreaterThan(0);
      for (const s of r.sections as Row[]) {
        expect(s.columns.length, `${name} ${s.title}`).toBeGreaterThan(1);
        for (const c of s.columns) expect(['text', 'date', 'month', 'time', 'int', 'qty', 'money', 'percent'], `${name} ${s.title} ${c.key}`).toContain(c.type);
        if (name !== 'cash' || s.title !== 'Closed days') expect(s.rows.length, `${name} ${s.title}`).toBeGreaterThan(0);
        for (const c of s.columns) if (s.rows[0]) expect(Object.keys(s.rows[0]), `${name} ${s.title}`).toContain(c.key);
      }
    }
  });

  it('daily, weekly, monthly and item sales end with the same total', async () => {
    const want = await one(`select sum(total)::float as sales, count(*)::int as bills, sum(subtotal)::float as subtotal, sum(discount)::float as discounts from bills b
      where not exists (select 1 from bill_adjustments a where a.bill_id = b.id and a.type = 'void')`);
    for (const n of ['sales_daily', 'sales_weekly', 'sales_monthly']) {
      const s = section(await report(owner, n), 'Sales');
      expect(s.total, n).toMatchObject(want);
      expect([sum(s.rows, 'sales'), sum(s.rows, 'bills')], n).toEqual([want.sales, want.bills]);
    }
    expect(section(await report(owner, 'sales_daily'), 'Sales').rows).toHaveLength(35);
    const items = section(await report(owner, 'items'), 'Items'), cats = section(await report(owner, 'categories'), 'Categories');
    expect(items.total).toMatchObject({ amount: want.subtotal, discount: want.discounts, net: want.sales });
    expect(cats.total).toMatchObject({ amount: want.subtotal, net: want.sales });
    expect(cats.rows.map((r: Row) => r.category).sort()).toEqual(['Burgers', 'Drinks', 'Pizza', 'Sides']);
  });

  it('profit and food cost come from the stock ledger', async () => {
    const d = await dashboard(owner, from, today);
    const p = await report(owner, 'profit');
    const line = (t: string) => section(p, 'Summary').rows.find((r: Row) => r.line === t).amount;
    expect([line('Food cost'), line('Expenses'), line('Estimated profit')]).toEqual([-d.food_cost, -d.expenses, d.profit]);
    expect(section(p, 'By month').total.profit).toBe(d.profit);
    expect(sum(section(p, 'By day').rows, 'profit')).toBe(d.profit);
    expect(p.notes.join(' ')).toMatch(/sold without a recipe/);

    // The cost kept per line is the same money the bill took out of stock.
    const [x] = await all(`select (select sum(cost) from bill_item_costs)::float as lines, (select -sum(qty_delta * unit_cost) from stock_ledger where type = 'sale')::float as ledger`);
    expect(Math.abs(x!.lines - x!.ledger)).toBeLessThan(5);
    const f = await report(owner, 'food_cost');
    expect(section(f, 'Categories').total.cost).toBeCloseTo(Number((await one('select sum(round(cost, 2)) c from bill_item_costs')).c), 2);
    expect(section(f, 'Ingredients used by sold food').total.cost).toBe(d.food_cost);
    const dip = section(f, 'Items').rows.find((r: Row) => r.item === 'Garlic Dip');
    expect(dip.known).toBe('Too low: recipe or price missing');
    const pizza = section(f, 'Items').rows.find((r: Row) => r.item === 'Cheese Lover Pizza');
    expect(pizza.food).toBeCloseTo(pizza.cost * 100 / (pizza.cost + pizza.margin), 0);
  });

  it('a later recipe or price change does not change what was sold before', async () => {
    const before = section(await report(owner, 'food_cost'), 'Items').rows;
    const flour = (await one(`select id from ingredients where name = 'Flour'`)).id;
    await as(db, owner, 'select public.save_recipe($1, $2, $3, $4)', ['item', 8003, '', JSON.stringify([{ ingredient_id: flour, qty: 5000 }])]);
    expect(section(await report(owner, 'food_cost'), 'Items').rows).toEqual(before);
  });

  it('stock value, wastage, purchases, expenses, cash and staff against the plain tables', async () => {
    const stock = section(await report(owner, 'stock'), 'Ingredients');
    const value = Number((await one('select sum(round(l.q * i.avg_cost, 2)) v from ingredients i join (select ingredient_id, sum(qty_delta) q from stock_ledger group by 1) l on l.ingredient_id = i.id')).v);
    expect(stock.total.value).toBe(value);
    for (const r of stock.rows) expect(r.opening + r.bought - r.used - r.lost + r.corrected, r.name).toBeCloseTo(r.closing, 2);

    const loss = Number((await one(`select -sum(round(qty_delta * unit_cost, 2)) v from stock_ledger where type in ('wastage', 'expired', 'damaged', 'staff_meal', 'complimentary')`)).v);
    const w = await report(owner, 'wastage');
    expect([section(w, 'By reason').total.value, section(w, 'By ingredient').total.value, (await dashboard(owner, from, today)).losses]).toEqual([loss, loss, loss]);

    const b = section(await report(owner, 'purchases'), 'By supplier').total;
    expect([b.total, b.paid]).toEqual([Number((await one('select sum(total) t from goods_receipts')).t), Number((await one('select sum(amount) t from supplier_payments')).t)]);

    const e = section(await report(owner, 'expenses'), 'By category').total;
    expect(e.amount).toBe(Number((await one('select sum(amount) t from expense_ledger')).t));

    const c = section(await report(owner, 'cash'), 'Shifts');
    expect(c.rows).toHaveLength(35);
    expect(c.total.difference).toBe(Number((await one('select sum(difference) t from cash_sessions')).t));
    expect(c.rows.at(-1).state).toBe('Open now');

    const s = section(await report(owner, 'staff'), 'By person');
    const who = await all(`select p.name, (select count(*)::int from bills b where b.cashier_id = p.user_id and not exists (select 1 from bill_adjustments a where a.bill_id = b.id and a.type = 'void')) as bills,
        (select count(*)::int from bill_adjustments a where a.requested_by = p.user_id and a.type = 'void') as vn, (select count(*)::int from bill_adjustments a where a.requested_by = p.user_id and a.type = 'refund') as rn,
        (select coalesce(sum(amount), 0)::float from bill_adjustments a where a.requested_by = p.user_id and a.type = 'discount') as dt from profiles p where p.role = 'cashier' order by 1`);
    expect(s.rows.map((r: Row) => ({ name: r.name, bills: r.bills, vn: r.vn, rn: r.rn, dt: r.dt })).sort((x: Row, y: Row) => x.name.localeCompare(y.name))).toEqual(who);
  });

  it('refuses nonsense', async () => {
    await expect(report(owner, 'nothing')).rejects.toThrow('Unknown report');
    await expect(report(owner, 'items', today, from)).rejects.toThrow(/first day is after/);
    await expect(report(owner, 'items', '2020-01-01', today)).rejects.toThrow(/at most two years/);
  });

  it('a day with no data gives zeros, not errors', async () => {
    const d = await dashboard(owner, '2025-01-01', '2025-01-01');
    expect([d.sales, d.bills, d.average, d.food_cost, d.profit, d.top_items, d.alerts]).toEqual([0, 0, 0, 0, 0, [], []]);
    for (const n of REPORTS) await expect(report(owner, n, '2025-01-01', '2025-01-01'), n).resolves.toHaveProperty('title');
  });
});

describe('who may look', () => {
  it('only owner and manager; cashier, kitchen and strangers get nothing', async () => {
    expect((await dashboard(manager)).sales).toBe((await dashboard(owner)).sales);
    for (const u of [ali, kitchen]) {
      await expect(dashboard(u)).rejects.toThrow(/Not allowed/);
      for (const n of REPORTS) await expect(report(u, n), `${u.role} ${n}`).rejects.toThrow(/Not allowed/);
      expect(await as(db, u, 'select * from bill_item_costs')).toEqual([]);
      await expect(as(db, u, 'select public.save_push_subscription($1)', ['{}'])).rejects.toThrow(/Not allowed/);
    }
    for (const sql of ['select public.owner_dashboard()', `select public.owner_report('items', '${today}', '${today}')`]) await expect(as(db, null, sql)).rejects.toThrow(/permission denied/);
    for (const fn of ['private.daily_figures(current_date, current_date)', 'private.sold_lines(current_date, current_date)', 'private.audit_lines(current_date, current_date, 5)'])
      await expect(as(db, ali, `select * from ${fn}`), fn).rejects.toThrow(/permission denied/);
    await expect(as(db, owner, 'select public.push_job(1)')).rejects.toThrow(/permission denied/);
  });

  it('what the owner takes away from managers is gone here too', async () => {
    const set = (p: string, on: boolean) => db.query(`update role_permissions set allowed = $2 where role = 'manager' and permission = $1`, [p, on]);
    await set('costs', false);
    const d = await dashboard(manager);
    expect([d.food_cost, d.profit, d.dues, d.low_stock, d.no_recipe]).toEqual([null, null, null, null, null]);
    await expect(report(manager, 'profit')).rejects.toThrow(/Not allowed/);
    await expect(report(manager, 'items')).resolves.toHaveProperty('title');
    await set('costs', true);
    await set('cash_review', false);
    expect((await dashboard(manager)).drawer_cash).toBeNull();
    expect((await dashboard(manager)).shifts[0].expected_cash).toBeNull();
    await expect(report(manager, 'cash')).rejects.toThrow(/Not allowed/);
    await set('cash_review', true);
    await set('reports', false);
    await expect(dashboard(manager)).rejects.toThrow(/Not allowed/);
    await set('reports', true);
  });

  it('the dashboard changes nothing', async () => {
    const count = () => one('select (select count(*) from audit_log) a, (select count(*) from stock_ledger) b, (select count(*) from owner_alerts) c');
    const before = await count();
    await dashboard(owner);
    for (const n of REPORTS) await report(owner, n);
    expect(await count()).toEqual(before);
    expect((await all(`select provolatile from pg_proc where proname in ('owner_dashboard', 'owner_report')`)).map(x => x.provolatile)).toEqual(['s', 's', 's', 's']);
  });

  it('a tax is taken off the profit', async () => {
    const before = await dashboard(owner);
    await db.exec('update business_settings set tax_percent = 10');
    await as(db, sana, 'select 1');
    const key = crypto.randomUUID();
    await db.query(`insert into tills (name) select 'Second till' where not exists (select 1 from tills where name = 'Second till')`);
    const till = (await one(`select id from tills where name = 'Second till'`)).id;
    await as(db, manager, 'select public.set_device_till($1, $2)', [till, 'Bar tablet']);
    await openShift(db, sana, 0, 'Bar tablet');
    const o = (await as<{ r: Row }>(db, sana, 'select public.create_order($1, $2, $3) as r', [crypto.randomUUID(), JSON.stringify({ order_type: 'Takeaway', lines: [{ itemId: 8009, name: 'x', qty: 10, price: 80 }] }), 'Bar tablet']))[0]!.r;
    await as(db, sana, 'select public.create_bill($1, $2, $3, null, $4)', [key, JSON.stringify({ order_ids: [o.id] }), JSON.stringify([{ method: 'cash', amount: 880 }]), 'Bar tablet']);
    const after = await dashboard(owner);
    expect([after.sales - before.sales, Math.round((after.profit - before.profit) * 100) / 100, after.tax, after.drawer_cash - before.drawer_cash]).toEqual([880, 800, 80, 880]);
    await db.exec('update business_settings set tax_percent = 0');
  });
});

describe('messages to the phone', () => {
  const sub = (host = 'https://fcm.googleapis.com/fcm/send/', n = 1) => ({ endpoint: `${host}test-${n}`, keys: { p256dh: 'B' + 'a'.repeat(86), auth: 'c'.repeat(22) } });
  const save = (u: TestUser, s: Row) => as(db, u, 'select public.save_push_subscription($1, $2)', [JSON.stringify(s), 'Test phone']);
  const job = async (alert: number | null, user: string | null = null): Promise<Row> => (await one('select public.push_job($1, $2) as r', [alert, user])).r;

  it('only known push services, one row per phone', async () => {
    await expect(save(owner, sub('https://evil.example/'))).rejects.toThrow(/check constraint/);
    await expect(save(owner, sub('http://fcm.googleapis.com/'))).rejects.toThrow(/check constraint/);
    await save(owner, sub()); await save(owner, sub());
    await save(manager, sub('https://web.push.apple.com/', 2));
    expect((await one('select count(*)::int n from push_subscriptions')).n).toBe(2);
    await expect(as(db, owner, 'select * from push_subscriptions')).rejects.toThrow(/permission denied/);
  });

  it('an alert goes to owner and manager, a test only to one person', async () => {
    const id = Number((await one(`select max(id) id from owner_alerts where kind = 'void'`)).id);
    const j = await job(id);
    expect(j).toMatchObject({ kind: 'void', message: expect.stringContaining('voided bill') });
    expect(j.targets).toHaveLength(2);
    expect((await job(null, owner.id)).targets).toHaveLength(1);
    expect(await job(999999)).toBeNull();
    expect(await job(null)).toBeNull();
    await db.query('update profiles set active = false where user_id = $1', [manager.id]);
    expect((await job(id)).targets).toHaveLength(1);
    await db.query('update profiles set active = true where user_id = $1', [manager.id]);
  });

  it('switched off here, or gone for good', async () => {
    await as(db, manager, 'select public.remove_push_subscription($1)', [sub().endpoint]);      // not the manager's phone
    expect((await one('select count(*)::int n from push_subscriptions')).n).toBe(2);
    await as(db, owner, 'select public.remove_push_subscription($1)', [sub().endpoint]);
    await db.query('select public.push_gone($1)', [[sub('https://web.push.apple.com/', 2).endpoint]]);
    expect((await one('select count(*)::int n from push_subscriptions')).n).toBe(0);
  });

  it('live updates are switched on for everything the dashboard shows', async () => {
    const t = (await all(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).map(x => x.tablename);
    expect(t).toEqual(expect.arrayContaining(['bills', 'payments', 'bill_adjustments', 'cash_sessions', 'cash_movements', 'expense_ledger', 'owner_alerts']));
  });
});
