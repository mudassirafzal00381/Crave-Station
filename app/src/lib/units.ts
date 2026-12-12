// Quantities are stored in a base unit (g, ml, pcs); people buy and count in
// kg and litres. Costs are integer paisa per "big" unit (kg, litre, piece);
// the database keeps rupees per base unit with 6 decimals.
import { toRupees } from './money';

export type Unit = 'g' | 'ml' | 'pcs';
export const UNITS: Unit[] = ['g', 'ml', 'pcs'];
const BIG: Record<Unit, { name: string; factor: number }> = {
  g: { name: 'kg', factor: 1000 }, ml: { name: 'litre', factor: 1000 }, pcs: { name: 'pcs', factor: 1 },
};
export const UNIT_LABEL: Record<Unit, string> = { g: 'Weight (g / kg)', ml: 'Liquid (ml / litre)', pcs: 'Pieces' };

export const unitOf = (u: unknown): Unit => (UNITS.includes(u as Unit) ? (u as Unit) : 'pcs');
export const bigUnit = (u: Unit) => BIG[u].name;
/** The units a person may type a quantity in: [['kg', 1000], ['g', 1]]. */
export const inputUnits = (u: Unit): [string, number][] => (u === 'pcs' ? [['pcs', 1]] : [[BIG[u].name, BIG[u].factor], [u, 1]]);

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** 12500 g → "12.5 kg"; 350 g → "350 g"; −2 pcs → "-2 pcs". */
export function formatQty(qty: number, u: Unit): string {
  const big = BIG[u];
  const useBig = big.factor > 1 && Math.abs(qty) >= big.factor;
  const n = round3(useBig ? qty / big.factor : qty);
  return `${n.toLocaleString('en-US', { maximumFractionDigits: 3 })} ${useBig ? big.name : u}`;
}

/** What was typed ("1,250.5") × factor → base units with 3 decimals; bad input → null. */
export function parseQty(text: string, factor = 1, allowNegative = false): number | null {
  const t = text.trim().replace(/,/g, '');
  if (!(allowNegative ? /^-?\d{1,7}(\.\d{1,3})?$/ : /^\d{1,7}(\.\d{1,3})?$/).test(t)) return null;
  return round3(Number(t) * factor);
}

/** Rupees per base unit (database) → paisa per kg / litre / piece. */
export const costPerBig = (avgCost: unknown, u: Unit) => Math.round((Number(avgCost) || 0) * BIG[u].factor * 100);
/** Paisa per kg / litre / piece → rupees per base unit (database). */
export const costPerBase = (paisa: number, u: Unit) => Number((toRupees(paisa) / BIG[u].factor).toFixed(6));
/** Cost in paisa of a quantity in base units, from rupees per base unit. */
export const costOf = (qty: number, avgCost: number) => Math.round(qty * avgCost * 100);
