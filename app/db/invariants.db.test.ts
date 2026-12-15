// @vitest-environment node
// Rules that must hold over the whole shop, whatever was sold: five weeks of
// made-up trading, then the books are checked row by row. Also: the till and the
// database agree on every bill to the paisa, and nobody can delete anything.
import type { PGlite } from '@electric-sql/pglite';
import { computeBill } from '../src/lib/bill';
import { toPaisa, toRupees } from '../src/lib/money';
import type { OrderLine } from '../src/data/types';
import { addUser, as, createDb, openShift, type TestUser } from './harness';
import { seedMonths } from './seedMonths';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
let db: PGlite;
let owner: TestUser, manager: TestUser, ali: TestUser, sana: TestUser;

const all = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;
const rpc = async (u: TestUser, fn: string, args: Row): Promise<Row> => {
  const keys = Object.keys(args);
  const val = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
  return (await as<{ r: Row }>(db, u, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => val(args[k]))))[0]!.r;
};

beforeAll(async () => {
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  manager = await addUser(db, 'manager1', 'manager', '4321');
  ali = await addUser(db, 'ali', 'cashier', '1111');
  sana = await addUser(db, 'sana', 'cashier', '2222');
  await addUser(db, 'kitchen1', 'kitchen', '3333');
  await seedMonths(db, { owner, manager, cashiers: [ali, sana] }, { days: 34, billsPerDay: 7, billsToday: 12 });
}, 600_000);
afterAll(() => db?.close());

describe('the books after five weeks', () => {
  it('every bill is the sum of its parts, and what was paid is its total', async () => {
    expect((await all('select count(*)::int as n from bills'))[0]!.n).toBeGreaterThan(200);
    expect(await all(`select b.invoice_no from bills b where b.total <> b.subtotal - b.discount + b.service_charge + b.tax + b.per_head + b.delivery_charge
      or b.subtotal <> (select sum(round((x ->> 'qty')::numeric * (x ->> 'price')::numeric, 2)) from jsonb_array_elements(b.items) x)`)).toEqual([]);
    expect(await all(`select b.invoice_no from bills b join bill_list l on l.id = b.id where l.status not in ('open', 'void')
      and b.total <> (select coalesce(sum(p.amount), 0) from payments p where p.bill_id = b.id and p.amount > 0)`)).toEqual([]);
  });

  it('bill numbers have no gap and no double, over all days', async () => {
    expect(await all(`select count(*)::int as n, count(distinct invoice_no)::int as d, max(substr(invoice_no, 5)::int) as last from bills having count(*) <> max(substr(invoice_no, 5)::int)`)).toEqual([]);
    expect(await all('select business_date from bills group by business_date having count(*) <> max(day_seq) or count(distinct day_seq) <> count(*) or min(day_seq) <> 1')).toEqual([]);
  });

  it('the stock on the screen is the sum of the ledger, and each sale took its recipe once', async () => {
    expect(await all(`select s.name from stock_levels s where s.stock <> coalesce((select sum(l.qty_delta) from stock_ledger l where l.ingredient_id = s.id), 0)`)).toEqual([]);
    const twice = await all(`select ref_id, ingredient_id, count(*) from stock_ledger where type = 'sale' group by ref_type, ref_id, ingredient_id having count(*) > 1`);
    expect(twice).toEqual([]);
    // Flour is only in the pizzas (320 g each): what was sold, counted from the bills, is what left the stock.
    const [flour] = await all(`select (select sum((x ->> 'qty')::numeric) * 320 from bills b join bill_list l on l.id = b.id, jsonb_array_elements(b.items) x
        where l.status not in ('open', 'void') and x ->> 'name' in ('Chicken Tikka Pizza', 'Fajita Pizza', 'Cheese Lover Pizza'))::float as sold,
      (select -sum(qty_delta) from stock_ledger l join ingredients i on i.id = l.ingredient_id where i.name = 'Flour' and l.type = 'sale')::float as taken`);
    expect(flour!.sold).toBeGreaterThan(10_000);
    expect(flour!.taken).toBe(flour!.sold);
  });

  it('cash in the drawers: opening + sales − refunds − expenses − withdrawals, for every closed shift', async () => {
    const rows = await all(`select c.id, c.expected_cash::float as e,
        (c.opening_cash + coalesce((select sum(p.amount) from payments p where p.cash_session_id = c.id and p.method = 'cash'), 0)
         - coalesce((select sum(m.amount) from cash_movements m where m.cash_session_id = c.id), 0))::float as by_hand
      from cash_sessions c where c.status = 'closed'`);
    expect(rows.length).toBe(34);
    for (const r of rows) expect(r.by_hand).toBe(r.e);
  });
});

describe('the till and the database count the same', () => {
  it('60 bills with odd prices, discounts, tax and service: never one paisa apart', async () => {
    const menu = [[8801, 333.35], [8802, 1249.99], [8803, 0.5], [8804, 87.15]] as const;
    for (const [id, price] of menu) await db.query(`insert into menu_items (id, name, cat, price, discount, available, variants, updated_at) values ($1, $2, 'Pizza', $3, 0, true, '[]', null)`, [id, `Odd ${id}`, price]);
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (const [tax, service] of [[16, 0], [8.25, 2.5], [0.35, 0], [13.75, 7.15], [0, 10], [0.29, 0.35]] as const) {
      await db.query('update business_settings set tax_percent = $1, service_charge_percent = $2 where id = 1', [tax, service]);
      for (let n = 0; n < 10; n++) {
        const lines: OrderLine[] = menu.slice(0, 1 + rnd(4)).map(([id, price]) => ({ itemId: id, name: `Odd ${id}`, qty: 1 + rnd(5), price: toPaisa(price) }));
        const sub = lines.reduce((s, l) => s + l.qty * l.price, 0);
        const input = { lines, discount: Math.floor(sub * rnd(9) / 100), deliveryCharge: rnd(3) * 4950, taxPercent: tax, serviceChargePercent: service };
        const t = computeBill(input);
        const order = await rpc(ali, 'create_order', { p_key: crypto.randomUUID(), p_order: { order_type: 'Takeaway', lines: lines.map(l => ({ ...l, price: toRupees(l.price) })) }, p_device: 'Counter PC' });
        const bill = await rpc(ali, 'create_bill', { p_key: crypto.randomUUID(), p_device: 'Counter PC',
          p_bill: { order_ids: [order.id], expected_total: toRupees(t.total), delivery_charge: toRupees(t.delivery), ...(t.discount ? { discount: toRupees(t.discount), discount_reason_code: 'regular_customer' } : {}) },
          p_payments: [{ method: 'cash', amount: toRupees(t.total) }] });
        const [b] = await all('select subtotal, service_charge, tax, total from bills where id = $1', [bill.id]);
        expect([b!.subtotal, b!.service_charge, b!.tax, b!.total].map(toPaisa)).toEqual([t.sub, t.service, t.tax, t.total]);
      }
    }
  }, 120_000);
});

describe('money and deleting, for every table there is', () => {
  it('no amount of money is a float', async () => {
    expect(await all(`select table_name || '.' || column_name as c, data_type from information_schema.columns
      where table_schema in ('public', 'private') and data_type in ('real', 'double precision')`)).toEqual([]);
    const loose = await all(`select c.table_name || '.' || c.column_name as c from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
      where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.data_type = 'numeric' and coalesce(c.numeric_scale, -1) <> 2
        and c.column_name ~ '(total|amount|price|cash|tax|discount|subtotal|charge)$' and c.table_name in ('bills', 'payments', 'bill_adjustments', 'cash_sessions', 'cash_movements', 'day_closes', 'supplier_payments', 'employee_payments')`);
    expect(loose).toEqual([]);
  });

  const PERMANENT = ['bills', 'payments', 'bill_adjustments', 'audit_log', 'stock_ledger', 'cash_sessions', 'cash_movements', 'day_closes', 'goods_receipts', 'supplier_payments', 'stock_losses'];
  it('no screen account may delete or empty any money or stock table, and the administrator is stopped too', async () => {
    expect(await all(`select r || ' ' || t as c from unnest($1::text[]) t, unnest(array['anon', 'authenticated']) r
      where has_table_privilege(r, 'public.' || t, 'delete') or has_table_privilege(r, 'public.' || t, 'truncate')
         or has_table_privilege(r, 'public.' || t, 'update') or has_table_privilege(r, 'public.' || t, 'insert')`, [PERMANENT])).toEqual([]);
    for (const t of PERMANENT) {
      const { n } = (await all(`select count(*)::int as n from public.${t}`))[0]!;
      if (!n) continue;   // a trigger per row needs a row
      await expect(db.exec(`delete from public.${t}`), t).rejects.toThrow();
      await expect(db.exec(`truncate public.${t} cascade`), t).rejects.toThrow();
      expect((await all(`select count(*)::int as n from public.${t}`))[0]!.n).toBe(n);
    }
  });

  it('every request key is unique in its table, so a repeated request cannot make a second row', async () => {
    const keys = await all(`select c.table_name as t, c.column_name as k, exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
        where i.indrelid = format('public.%I', c.table_name)::regclass and i.indisunique and a.attname = c.column_name) as uniq
      from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
      where c.table_schema = 'public' and x.table_type = 'BASE TABLE' and c.column_name = 'idempotency_key'`);
    expect(keys.length).toBeGreaterThan(5);
    expect(keys.filter(k => !k.uniq)).toEqual([]);
  });
});

it('a second shift of the same till is refused while one is open', async () => {
  await expect(openShift(db, manager, 0, 'Counter PC')).rejects.toThrow();
});
