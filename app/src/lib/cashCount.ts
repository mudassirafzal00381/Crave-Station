// Counting the drawer by notes and coins.
import { parseRupeesInput } from './money';

/** What was typed per note ("5000" → "2") as numbers; empty fields are left out. bad: not a whole number. */
export function readCounts(typed: Record<string, string>): { counts: Record<string, number>; total: number; bad: boolean } {
  const counts: Record<string, number> = {};
  let total = 0, bad = false;
  for (const [note, text] of Object.entries(typed)) {
    const t = text.trim();
    if (!t) continue;
    if (!/^\d{1,6}$/.test(t)) { bad = true; continue; }
    if (Number(t) === 0) continue;
    counts[note] = Number(t);
    total += Number(note) * Number(t) * 100;
  }
  return { counts, total, bad };
}

/** A typed amount in paisa. Unlike parseRupeesInput, 0 and "nothing typed" differ: null = not a usable amount. */
export function amountOrNull(text: string): number | null {
  const t = text.trim().replace(/,/g, '');
  return /^\d{1,9}(\.\d{1,2})?$/.test(t) ? parseRupeesInput(t) : null;
}
