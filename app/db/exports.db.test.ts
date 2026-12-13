// @vitest-environment node
// The owner's data exports against five weeks of made-up trading: every line is
// there, and the sums are those of the tables themselves.
import type { PGlite } from '@electric-sql/pglite';
import { exportCsv, EXPORTS } from '../src/lib/exports';
import type { Report } from '../src/lib/report';
import { reportExcel } from '../src/lib/reportExcel';
import ExcelJS from 'exceljs';
import { addUser, as, createDb, type TestUser } from './harness';
import { seedMonths } from './seedMonths';

let db: PGlite, owner: TestUser, sara: TestUser, from: string, to: string;
const brand = { name: 'Test', address: '', currencySymbol: 'Rs.', timezone: 'Asia/Karachi' };
const exp = async (what: string, u = owner) => (await as<{ r: Report }>(db, u, 'select public.owner_export($1, $2, $3) as r', [what, from, to]))[0]!.r;
const one = async (sql: string) => Number((await db.query<{ n: string }>(sql)).rows[0]!.n);
const sum = (r: Report, key: string) => Math.round(r.sections[0]!.rows.reduce((a, x) => a + Number(x[key] ?? 0) * 100, 0)) / 100;

beforeAll(async () => {
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  sara = await addUser(db, 'sara', 'manager', '7391');
  const ali = await addUser(db, 'ali', 'cashier', '4826');
  await seedMonths(db, { owner, manager: sara, cashiers: [ali, await addUser(db, 'sana', 'cashier', '6402')] }, { days: 10, billsPerDay: 5, billsToday: 4 });
  const { rows: [d] } = await db.query<{ a: string; b: string }>(`select min(business_date)::text a, max(business_date)::text b from public.bills`);
  from = d!.a; to = d!.b;
}, 120_000);
afterAll(() => db.close());

it('every export works, in both file types', async () => {
  for (const e of EXPORTS) {
    const r = await exp(e.name);
    expect(r.title.length, e.name).toBeLessThanOrEqual(31);
    const s = r.sections[0]!;
    if (!['staff_payments'].includes(e.name)) expect(s.rows.length, e.name).toBeGreaterThan(0);
    for (const row of s.rows) for (const c of s.columns) expect(row, `${e.name}.${c.key}`).toHaveProperty(c.key);
    expect(exportCsv(r, brand.timezone).split('\r\n')).toHaveLength(s.rows.length + 2);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await reportExcel(r, brand));
    expect(book.worksheets[0]!.rowCount).toBeGreaterThanOrEqual(s.rows.length);
  }
  expect(await one(`select count(*) n from public.audit_log where action = 'data_exported'`)).toBe(EXPORTS.length);
}, 60_000);

it('the sums are those of the tables', async () => {
  const bills = await exp('bills');
  expect(bills.sections[0]!.rows).toHaveLength(await one('select count(*) n from public.bills'));
  expect(sum(bills, 'total')).toBe(await one('select sum(total) n from public.bills'));
  expect(sum(await exp('payments'), 'amount')).toBe(await one('select sum(amount) n from public.payments'));
  expect(sum(await exp('purchases'), 'amount')).toBe(await one('select sum(amount) n from public.goods_receipt_items'));
  expect(sum(await exp('stock_movements'), 'change')).toBeCloseTo(await one('select round(sum(qty_delta), 2) n from public.stock_ledger'), 1);
});

it('only the owner, and nothing unknown', async () => {
  await expect(exp('bills', sara)).rejects.toThrow('Not allowed');
  await expect(exp('profiles')).rejects.toThrow('Unknown export');
});
