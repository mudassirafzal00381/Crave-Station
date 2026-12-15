// What the cashier typed on the payment form → the payment parts to record.
// Pure, all amounts in paisa.
import { PAYMENT_LABEL, type PaymentMethod, type PaymentPart } from '../data/types';
import { parseRupeesInput } from './money';

export interface PaymentForm {
  split: boolean;
  method: PaymentMethod;                                // one method pays everything
  parts: { method: PaymentMethod; amount: string }[];   // split payment
  cash: string;                                         // cash handed over by the customer
  reference: string;                                    // transaction number (optional)
  part: string | null;                                  // only this much now, the rest later; null = all of it
}

export const emptyPayment = (): PaymentForm => ({
  split: false, method: 'cash', parts: [{ method: 'cash', amount: '' }, { method: 'card', amount: '' }], cash: '', reference: '', part: null,
});

export interface PaymentPlan { parts: PaymentPart[]; cashDue: number; change: number; left: number; /** Still to pay after this payment. */ balance: number; problem: string | null }

/** total: what is left to pay of the bill. */
export function planPayment(f: PaymentForm, total: number): PaymentPlan {
  const due = f.part === null ? total : parseRupeesInput(f.part);
  const parts: PaymentPart[] = f.split
    ? f.parts.map(p => ({ method: p.method, amount: parseRupeesInput(p.amount) })).filter(p => p.amount > 0)
    : due > 0 ? [{ method: f.method, amount: due }] : [];
  const left = due - parts.reduce((a, p) => a + p.amount, 0);
  const cashDue = parts.filter(p => p.method === 'cash').reduce((a, p) => a + p.amount, 0);
  const received = parseRupeesInput(f.cash);
  const cashPart = parts.find(p => p.method === 'cash');
  const reference = f.reference.trim();
  if (cashPart && received > 0) cashPart.tendered = received;
  if (reference) for (const p of parts) if (p.method !== 'cash') p.reference = reference;
  let problem: string | null = null;
  if (f.part !== null && due <= 0) problem = 'Enter how much is paid now.';
  else if (f.part !== null && due >= total) problem = 'A part is less than the total. Press "Pay all" to take the whole amount.';
  else if (new Set(parts.map(p => p.method)).size !== parts.length) problem = 'Use each payment method once.';
  else if (left > 0) problem = f.part === null ? 'Some of the total is not covered yet.' : 'Some of this part is not covered yet.';
  else if (left < 0) problem = f.part === null ? 'The payments are more than the total.' : 'The payments are more than this part.';
  else if (cashDue > 0 && received > 0 && received < cashDue) problem = 'Cash received is less than the cash amount.';
  return { parts, cashDue, change: cashDue > 0 && received > 0 ? received - cashDue : 0, left, balance: Math.max(0, total - due), problem };
}

/** "Cash + Easypaisa" */
export const methodsText = (m: PaymentMethod[]) => m.map(x => PAYMENT_LABEL[x]).join(' + ');
