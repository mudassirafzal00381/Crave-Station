// Bill math, ported from renderer/receipt.js (D17). All amounts in paisa.
// Order: subtotal − discount = base; service charge on base; tax on
// base + service charge; per-head and delivery added after tax (untaxed).
import type { OrderLine } from '../data/types';

export const clampPercent = (v: unknown) => Math.min(100, Math.max(0, Number(v) || 0));
/** Percentage of an amount, rounded exactly like round(numeric, 2) in the database: whole numbers until the last step. */
export const percentOf = (paisa: number, percent: unknown) => Math.round(paisa * Math.round(clampPercent(percent) * 100) / 10000);

/** Unit price of a line = base (size) price + selected modifiers. */
export function unitPrice(basePaisa: number, modifiers: { price: number }[] = []): number {
  return basePaisa + modifiers.reduce((a, m) => a + (m.price || 0), 0);
}

/** Lines with the same item, size and modifiers merge; others stay apart. */
export function lineKey(line: Pick<OrderLine, 'name' | 'modifiers' | 'desc' | 'note'>): string {
  const mods = (line.modifiers ?? []).map(m => `${m.group ?? ''}:${m.name}`).sort().join(',');
  return `${line.name}|${mods}|${line.desc ?? ''}${line.note ? `|${line.note}` : ''}`;
}

export function mergeLines(lines: OrderLine[]): OrderLine[] {
  const map = new Map<string, OrderLine>();
  for (const l of lines) {
    const k = lineKey(l);
    const found = map.get(k);
    if (found) found.qty += l.qty;
    else map.set(k, { ...l, modifiers: [...(l.modifiers ?? [])] });
  }
  return [...map.values()];
}

export interface BillInput {
  lines: OrderLine[];
  discount?: number;        // paisa, flat
  deliveryCharge?: number;  // paisa
  perHead?: number;         // paisa (already rate × persons)
  cashReceived?: number;    // paisa
  taxPercent?: number;
  serviceChargePercent?: number;
}

export interface BillTotals {
  lines: OrderLine[];
  sub: number; discount: number; service: number; tax: number;
  perHead: number; delivery: number; total: number; cash: number; change: number;
}

export function lineTotal(l: OrderLine): number {
  return Math.round(l.price * l.qty);
}

export function computeBill(o: BillInput): BillTotals {
  const lines = mergeLines(o.lines);
  const sub = lines.reduce((a, l) => a + lineTotal(l), 0);
  const discount = Math.min(Math.max(0, Math.round(o.discount ?? 0)), sub);
  const base = sub - discount;
  const service = percentOf(base, o.serviceChargePercent);
  const tax = percentOf(base + service, o.taxPercent);
  const perHead = Math.max(0, Math.round(o.perHead ?? 0));
  const delivery = Math.max(0, Math.round(o.deliveryCharge ?? 0));
  const total = base + service + tax + perHead + delivery;
  const cash = Math.max(0, Math.round(o.cashReceived ?? 0));
  return { lines, sub, discount, service, tax, perHead, delivery, total, cash, change: cash ? cash - total : 0 };
}
