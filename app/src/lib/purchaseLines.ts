// What was typed into the lines of a purchase order or a delivery.
import type { PurchaseLine } from '../data/purchasing';
import type { Ingredient } from '../data/stock';
import { parseRupeesInput, toRupees } from './money';
import { inputUnits, parseQty } from './units';

/** ordered: what is still to come from the order (base units); undefined = not ordered. */
export interface DraftLine { ingredientId: number; qty: string; price: string; expiry: string; ordered?: number }
export const emptyLine: DraftLine = { ingredientId: 0, qty: '', price: '', expiry: '' };
export const priceText = (paisa: number | null) => (paisa ? String(toRupees(paisa)) : '');

const factorOf = (i: Ingredient) => inputUnits(i.unit)[0]![1];
export const qtyOf = (l: DraftLine, i?: Ingredient) => (i ? parseQty(l.qty, factorOf(i)) : null);
export const amountOf = (l: DraftLine, i?: Ingredient) => (i ? Math.round(((qtyOf(l, i) ?? 0) * parseRupeesInput(l.price)) / factorOf(i)) : 0);
/** An ordered line left empty did not come. */
export const skipped = (l: DraftLine) => l.ordered !== undefined && /^0*$/.test(l.qty.trim());

export function draftTotal(lines: DraftLine[], byId: Map<number, Ingredient>): number {
  return lines.reduce((a, l) => a + (skipped(l) ? 0 : amountOf(l, byId.get(l.ingredientId))), 0);
}

/** The lines for the database, or what is still wrong. */
export function readLines(lines: DraftLine[], byId: Map<number, Ingredient>): { lines: PurchaseLine[]; problem: string | null } {
  const out: PurchaseLine[] = [];
  for (const l of lines) {
    if (skipped(l)) continue;
    const i = byId.get(l.ingredientId);
    if (!i) return { lines: [], problem: 'Choose the ingredient in every line.' };
    const qty = qtyOf(l, i);
    if (!qty) return { lines: [], problem: `Enter the quantity of ${i.name}.` };
    if (!/^\d[\d,]*(\.\d{1,2})?$/.test(l.price.trim())) return { lines: [], problem: `Enter the price of ${i.name} (0 if it was free).` };
    out.push({ ingredientId: i.id, unit: i.unit, qty, price: parseRupeesInput(l.price), expiryDate: l.expiry || undefined });
  }
  return { lines: out, problem: out.length ? null : 'Enter at least one line.' };
}
