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
}

export const emptyPayment = (): PaymentForm => ({
  split: false, method: 'cash', parts: [{ method: 'cash', amount: '' }, { method: 'card', amount: '' }], cash: '', reference: '',
});

export interface PaymentPlan { parts: PaymentPart[]; cashDue: number; change: number; left: number; problem: string | null }

export function planPayment(f: PaymentForm, total: number): PaymentPlan {
  const parts: PaymentPart[] = f.split
    ? f.parts.map(p => ({ method: p.method, amount: parseRupeesInput(p.amount) })).filter(p => p.amount > 0)
    : total > 0 ? [{ method: f.method, amount: total }] : [];
  const left = total - parts.reduce((a, p) => a + p.amount, 0);
  const cashDue = parts.filter(p => p.method === 'cash').reduce((a, p) => a + p.amount, 0);
  const received = parseRupeesInput(f.cash);
  const cashPart = parts.find(p => p.method === 'cash');
  const reference = f.reference.trim();
  if (cashPart && received > 0) cashPart.tendered = received;
  if (reference) for (const p of parts) if (p.method !== 'cash') p.reference = reference;
  let problem: string | null = null;
  if (new Set(parts.map(p => p.method)).size !== parts.length) problem = 'Use each payment method once.';
  else if (left > 0) problem = 'Some of the total is not covered yet.';
  else if (left < 0) problem = 'The payments are more than the total.';
  else if (cashDue > 0 && received > 0 && received < cashDue) problem = 'Cash received is less than the cash amount.';
  return { parts, cashDue, change: cashDue > 0 && received > 0 ? received - cashDue : 0, left, problem };
}

/** "Cash + Easypaisa" */
export const methodsText = (m: PaymentMethod[]) => m.map(x => PAYMENT_LABEL[x]).join(' + ');
