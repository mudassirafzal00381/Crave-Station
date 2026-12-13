// One report as the database sends it (private.owner_report, migration 0023).
// The screen, the PDF and the Excel file are all made from this.
import { formatMoney, toPaisa } from './money';

export type ColumnType = 'text' | 'date' | 'month' | 'time' | 'int' | 'qty' | 'money' | 'percent';
export type Cell = string | number | null | undefined;
export interface Column { key: string; label: string; type: ColumnType }
export interface Section { title: string; columns: Column[]; rows: Record<string, Cell>[]; total: Record<string, Cell> | null }
export interface Report { report: string; title: string; from: string; to: string; generated_at: string; notes: string[]; sections: Section[] }

export type ReportName = 'sales_daily' | 'sales_weekly' | 'sales_monthly' | 'items' | 'categories' | 'profit' | 'food_cost' | 'stock' | 'wastage' | 'purchases' | 'expenses' | 'cash' | 'staff' | 'audit';
/** needs: the permission besides 'reports' (checked by the database). */
export const REPORTS: { name: ReportName; title: string; about: string; needs?: 'costs' | 'cash_review' }[] = [
  { name: 'sales_daily', title: 'Daily sales', about: 'Bills, discounts, refunds and sales of every day' },
  { name: 'sales_weekly', title: 'Weekly sales', about: 'The same, week by week' },
  { name: 'sales_monthly', title: 'Monthly sales', about: 'The same, month by month' },
  { name: 'items', title: 'Sales by item', about: 'What sold most' },
  { name: 'categories', title: 'Sales by category', about: 'Pizza, burgers, drinks…' },
  { name: 'profit', title: 'Profit', about: 'Sales, food cost, expenses and what is left', needs: 'costs' },
  { name: 'food_cost', title: 'Food cost', about: 'Food cost % and margin of every item', needs: 'costs' },
  { name: 'stock', title: 'Stock and its value', about: 'What came in, what went out, what it is worth', needs: 'costs' },
  { name: 'wastage', title: 'Wastage', about: 'Spoiled, expired, staff meals, free food', needs: 'costs' },
  { name: 'purchases', title: 'Purchases', about: 'Deliveries, suppliers and what you owe', needs: 'costs' },
  { name: 'expenses', title: 'Expenses', about: 'Gas, bills, salaries…' },
  { name: 'cash', title: 'Cash closing', about: 'Every shift: expected, counted, difference', needs: 'cash_review' },
  { name: 'staff', title: 'Staff performance', about: 'Sales, voids, refunds and discounts per person' },
  { name: 'audit', title: 'Audit log', about: 'Who did what and when' },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2026-12-13' → '13 Dec 2026' (no time zone involved). */
export function dayText(iso: string, year = true): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]}${year ? ' ' + y : ''}` : '';
}
export const monthText = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''} ${iso.slice(0, 4)}`;
export const rangeText = (from: string, to: string) => (from === to ? dayText(from) : `${dayText(from)} to ${dayText(to)}`);

/** Wall clock of the business as [year, month, day, hour, minute]. */
export function wallClock(iso: string, timeZone: string): [number, number, number, number, number] | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const p: Record<string, number> = {};
  for (const x of new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at)) {
    if (x.type !== 'literal') p[x.type] = Number(x.value);
  }
  return [p.year!, p.month!, p.day!, p.hour!, p.minute!];
}
export function timeText(iso: string, timeZone: string): string {
  const c = wallClock(iso, timeZone);
  if (!c) return '';
  return `${c[2]} ${MONTHS[c[1] - 1]}, ${c[3] % 12 || 12}:${String(c[4]).padStart(2, '0')} ${c[3] < 12 ? 'am' : 'pm'}`;
}

export const isNumber = (t: ColumnType) => t === 'int' || t === 'qty' || t === 'money' || t === 'percent';

/** What the screen and the PDF show. Money without the currency sign (it is in the heading). */
export function cellText(value: Cell, type: ColumnType, timeZone: string): string {
  if (value === null || value === undefined || value === '') return '';
  switch (type) {
    case 'date': return dayText(String(value));
    case 'month': return monthText(String(value));
    case 'time': return timeText(String(value), timeZone);
    case 'money': return formatMoney(toPaisa(value), '').replace(' ', '');
    case 'percent': return Number(value).toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%';
    case 'int': case 'qty': return Number(value).toLocaleString('en-US', { maximumFractionDigits: 3 });
    default: return String(value);
  }
}

/** A column that is empty in every row tells nothing (e.g. tax while there is none). */
export function shownColumns(s: Section): Column[] {
  if (!s.rows.length) return s.columns;
  return s.columns.filter((c, i) => i === 0 || s.rows.some(r => r[c.key] !== null && r[c.key] !== undefined && r[c.key] !== '' && !((c.key === 'tax' || c.key === 'charges') && Number(r[c.key]) === 0)));
}

/** Safe in every file system: 'Crave Station - Daily sales 2026-12-01 to 2026-12-13.pdf' */
export function fileName(r: Report, business: string, ext: string): string {
  const days = r.from === r.to ? r.from : `${r.from} to ${r.to}`;
  return `${business} - ${r.title} ${days}`.replace(/[\\/:*?"<>|\p{Cc}\s]+/gu, ' ').trim().slice(0, 120) + '.' + ext;
}

export function downloadFile(name: string, bytes: Uint8Array | ArrayBuffer, type: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
