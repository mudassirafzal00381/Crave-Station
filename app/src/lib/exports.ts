// What the owner can take along as CSV or Excel (private.owner_export, 0027).
import { toCsv } from './csv';
import { isNumber, wallClock, type Cell, type ColumnType, type Report } from './report';

export type ExportName = 'bills' | 'bill_items' | 'payments' | 'adjustments' | 'shifts' | 'expenses' | 'purchases' | 'stock_movements' | 'staff_payments' | 'menu' | 'stock' | 'suppliers';
/** now: a list as of today, the chosen days do not matter. */
export const EXPORTS: { name: ExportName; title: string; about: string; now?: boolean }[] = [
  { name: 'bills', title: 'Bills', about: 'Every bill with its totals, also void ones' },
  { name: 'bill_items', title: 'Sold items', about: 'Every line of every bill' },
  { name: 'payments', title: 'Payments', about: 'Cash, card, online, and money given back' },
  { name: 'adjustments', title: 'Voids, refunds, discounts', about: 'With reason and who approved' },
  { name: 'shifts', title: 'Cash shifts', about: 'Expected, counted, difference' },
  { name: 'expenses', title: 'Expenses', about: 'Gas, bills, salaries…' },
  { name: 'purchases', title: 'Purchases', about: 'Every line of every delivery' },
  { name: 'stock_movements', title: 'Stock movements', about: 'What went in and out, and why' },
  { name: 'staff_payments', title: 'Salaries and advances', about: 'Who was paid what' },
  { name: 'menu', title: 'Menu', about: 'Items, sizes and prices', now: true },
  { name: 'stock', title: 'Stock', about: 'What is there and what it is worth', now: true },
  { name: 'suppliers', title: 'Suppliers', about: 'What you owe whom', now: true },
];

const two = (n: number) => String(n).padStart(2, '0');

/** A text that a spreadsheet would take for a formula gets a ' in front: somebody could have typed it as a customer name. */
const safeText = (s: string) => (/^[\s]*[=+\-@]|^[\t\r]/.test(s) ? `'${s}` : s);

export function csvCell(v: Cell, type: ColumnType, timeZone: string): string | number {
  if (v === null || v === undefined || v === '') return '';
  if (isNumber(type)) return type === 'money' ? Number(v).toFixed(2) : Number(v);
  if (type === 'date') return String(v).slice(0, 10);
  if (type === 'month') return String(v).slice(0, 7);
  if (type === 'time') {
    const c = wallClock(String(v), timeZone);
    return c ? `${c[0]}-${two(c[1])}-${two(c[2])} ${two(c[3])}:${two(c[4])}` : '';
  }
  return safeText(String(v));
}

/** One line per row under the column names; all columns, also empty ones, so the file always looks the same. */
export function exportCsv(r: Report, timeZone: string): string {
  const s = r.sections[0]!;
  return toCsv([s.columns.map(c => c.label), ...s.rows.map(row => s.columns.map(c => csvCell(row[c.key], c.type, timeZone)))]);
}
