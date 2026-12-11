// Money is integer paisa everywhere in the app (rule 3). The legacy tables
// store rupees as NUMERIC; convert only at the database edge.

/** Rupees (number or numeric string from Postgres) → integer paisa. */
export function toPaisa(rupees: unknown): number {
  const n = typeof rupees === 'string' ? Number(rupees) : (rupees as number);
  if (typeof n !== 'number' || !Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** Integer paisa → rupees with 2 decimals, for NUMERIC(12,2) columns. */
export function toRupees(paisa: number): number {
  return Math.round(paisa) / 100;
}

/** Integer paisa → "Rs 1,250" or "Rs 1,250.50". */
export function formatMoney(paisa: number, symbol = 'Rs'): string {
  const p = Math.round(Number(paisa) || 0);
  const abs = Math.abs(p);
  const r = Math.floor(abs / 100);
  const c = abs % 100;
  return (p < 0 ? '-' : '') + symbol + ' ' + r.toLocaleString('en-US') + (c ? '.' + String(c).padStart(2, '0') : '');
}

/** Parses what a cashier typed ("150", "150.5") into paisa; bad input → 0. */
export function parseRupeesInput(text: string): number {
  const t = String(text ?? '').trim().replace(/,/g, '');
  if (!/^\d{0,9}(\.\d{0,2})?$/.test(t) || t === '' || t === '.') return 0;
  return toPaisa(Number(t));
}
