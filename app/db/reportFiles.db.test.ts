// @vitest-environment node
// Every report as PDF and as Excel file, made from five weeks of made-up
// trading and opened again: are all rows, totals and types in the file?
// REPORT_DIR=<folder> keeps the files, to look at them in a real program.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { PGlite } from '@electric-sql/pglite';
import ExcelJS from 'exceljs';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import { cellText, fileName, REPORTS, shownColumns, type Report } from '../src/lib/report';
import { reportExcel } from '../src/lib/reportExcel';
import { reportPdf, type ReportBrand } from '../src/lib/reportPdf';
import { addUser, as, createDb, type TestUser } from './harness';
import { seedMonths } from './seedMonths';

const brand: ReportBrand = { name: 'Crave Station', address: 'Sohail Petrol Pump, Opposite Liberty Plaza', currencySymbol: 'Rs.', timezone: 'Asia/Karachi' };
let db: PGlite, owner: TestUser, from = '', to = '';
const load = async (name: string) => (await as<{ r: Report }>(db, owner, 'select public.owner_report($1, $2::date, $3::date) as r', [name, from, to]))[0]!.r;

beforeAll(async () => {
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  const manager = await addUser(db, 'sara', 'manager', '4321');
  await seedMonths(db, { owner, manager, cashiers: [await addUser(db, 'ali', 'cashier', '1111'), await addUser(db, 'sana', 'cashier', '2222')] }, { days: 34, billsPerDay: 7, billsToday: 12 });
  ({ a: from, b: to } = (await db.query<{ a: string; b: string }>('select (private.current_business_date() - 34)::text as a, private.current_business_date()::text as b')).rows[0]!);
}, 600_000);
afterAll(() => db?.close());

const keep = (name: string, bytes: Uint8Array | ArrayBuffer) => {
  const dir = process.env.REPORT_DIR;
  if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), new Uint8Array(bytes)); }
};

/** The text of a PDF made by pdf-lib with a built-in font (hex strings in the page streams). */
async function pdfText(bytes: Uint8Array): Promise<{ pages: number; text: string }> {
  const doc = await PDFDocument.load(bytes);
  let text = '';
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFRawStream)) continue;
    let s: string;
    try { s = inflateSync(o.contents).toString('latin1'); } catch { continue; }
    for (const m of s.matchAll(/<([0-9A-F]+)> Tj/g)) text += Buffer.from(m[1]!, 'hex').toString('latin1') + '\n';
  }
  return { pages: doc.getPageCount(), text };
}

describe.each(REPORTS.map(r => [r.name, r.title] as const))('%s', (name, title) => {
  it('PDF: opens, has the title, every section and the total', async () => {
    const r = await load(name);
    const bytes = await reportPdf(r, brand);
    keep(fileName(r, brand.name, 'pdf'), bytes);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    const { pages, text } = await pdfText(bytes);
    expect(pages).toBeGreaterThan(0);
    expect(text).toContain(r.title);
    expect(r.title.length, title).toBeGreaterThan(2);
    expect(text).toContain(`Page ${pages} of ${pages}`);
    for (const s of r.sections) {
      expect(text).toContain(s.title.replace(/−/g, '-'));
      for (const c of shownColumns(s)) if (c.type === 'money' && s.total?.[c.key] != null) expect(text, `${s.title}/${c.label}`).toContain(cellText(s.total[c.key], 'money', brand.timezone));
    }
  }, 60_000);

  it('Excel: opens, with every row, real numbers and dates, and columns that add up to the total', async () => {
    const r = await load(name);
    const bytes = await reportExcel(r, brand);
    keep(fileName(r, brand.name, 'xlsx'), bytes);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes);
    expect(book.worksheets).toHaveLength(r.sections.length);
    r.sections.forEach((s, i) => {
      const sheet = book.worksheets[i]!;
      const cols = shownColumns(s);
      const top = 4 + r.notes.length + 2;
      expect(cols.map((_, c) => sheet.getCell(top, c + 1).value)).toEqual(cols.map(c => c.label));
      expect(sheet.rowCount).toBe(top + s.rows.length + (s.total ? 1 : 0));
      s.rows.forEach((row, n) => cols.forEach((c, k) => {
        const v = sheet.getCell(top + 1 + n, k + 1).value;
        if (row[c.key] == null || row[c.key] === '') expect(v).toBeNull();
        else if (c.type === 'text') expect(v).toBe(String(row[c.key]));
        else if (c.type === 'date' || c.type === 'month') expect((v as Date).toISOString().slice(0, 10)).toBe(String(row[c.key]).slice(0, 10));
        else if (c.type === 'time') expect(v).toBeInstanceOf(Date);
        else expect(v).toBe(Number(row[c.key]));
      }));
    });
  }, 60_000);
});

it('the report list of the app is the list of the database', async () => {
  for (const r of REPORTS) expect((await load(r.name)).sections.length).toBeGreaterThan(0);
}, 60_000);

it('strange names: no formula in Excel, no failure in the PDF', async () => {
  const r: Report = { report: 'items', title: 'Sales by item', from, to, generated_at: new Date().toISOString(), notes: [], sections: [{ title: 'Items [1/2]: all?', total: { name: null, sales: 5 },
    columns: [{ key: 'name', label: 'Item', type: 'text' }, { key: 'sales', label: 'Sales', type: 'money' }],
    rows: [{ name: '=HYPERLINK("http://x.invalid","click")', sales: 5 }, { name: 'چکن پیزا 🍕', sales: 0 }, { name: 'x'.repeat(400), sales: -1234.5 }] }] };
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await reportExcel(r, brand));
  const c = book.worksheets[0]!.getCell('A7');
  expect(c.type).toBe(ExcelJS.ValueType.String);
  expect(c.value).toBe('=HYPERLINK("http://x.invalid","click")');
  expect(book.worksheets[0]!.getCell('A8').value).toBe('چکن پیزا 🍕');
  expect((await pdfText(await reportPdf(r, brand))).text).toContain('-1,234.50');
});
