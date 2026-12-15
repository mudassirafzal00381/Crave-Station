import { PAYMENT_LABEL, PAYMENT_METHODS, type PaymentMethod } from '../data/types';
import type { PaymentForm, PaymentPlan } from '../lib/payments';
import { useBrand } from '../state/brand';
import { Button } from './Button';
import { Field, Input, Select } from './Field';
import { useMoney } from './money';
import { hasMouse } from './useWide';

const QUICK_CASH = [500, 1000, 2000, 5000];

/** One payment method, or a bill split over several. */
export function PaymentFields({ form, plan, onChange }: { form: PaymentForm; plan: PaymentPlan; onChange: (f: PaymentForm) => void }) {
  const { currencySymbol } = useBrand();
  const money = useMoney();
  const setPart = (i: number, patch: Partial<PaymentForm['parts'][number]>) =>
    onChange({ ...form, parts: form.parts.map((p, n) => (n === i ? { ...p, ...patch } : p)) });
  const unused = PAYMENT_METHODS.find(m => !form.parts.some(p => p.method === m));
  const hasOther = form.split ? form.parts.some(p => p.method !== 'cash') : form.method !== 'cash';
  const exact = String(plan.cashDue / 100);
  return (
    <>
      {form.part !== null && (
        <div className="cash-row">
          <Field label={`Paid now (${currencySymbol})`}>
            <Input inputMode="decimal" autoFocus value={form.part} onChange={e => onChange({ ...form, part: e.target.value })} placeholder="0" />
          </Field>
          <span className="change">Left to pay <strong data-testid="bill-balance">{money(plan.balance)}</strong></span>
        </div>
      )}
      {!form.split ? (
        <div className="pay-methods" role="group" aria-label="Payment method">
          {PAYMENT_METHODS.map(m => (
            <Button key={m} size="lg" selected={form.method === m} onClick={() => onChange({ ...form, method: m })}>{PAYMENT_LABEL[m]}</Button>
          ))}
          <Button size="lg" onClick={() => onChange({ ...form, split: true })}>Split payment</Button>
        </div>
      ) : (
        <div className="stack">
          {form.parts.map((p, i) => (
            <div className="row" key={i}>
              <Select aria-label={`Method ${i + 1}`} value={p.method} onChange={e => setPart(i, { method: e.target.value as PaymentMethod })}>
                {PAYMENT_METHODS.map(m => <option key={m} value={m}>{PAYMENT_LABEL[m]}</option>)}
              </Select>
              <Input aria-label={`Amount ${i + 1}`} inputMode="decimal" placeholder="0" value={p.amount} onChange={e => setPart(i, { amount: e.target.value })} />
              {form.parts.length > 2 && (
                <Button variant="ghost" aria-label={`Remove method ${i + 1}`} onClick={() => onChange({ ...form, parts: form.parts.filter((_, n) => n !== i) })}>✕</Button>
              )}
            </div>
          ))}
          <div className="row between wrap">
            <span className={plan.left === 0 ? 'ok' : 'error'} data-testid="split-left">{plan.left >= 0 ? 'Left' : 'Too much'}: {money(Math.abs(plan.left))}</span>
            <span className="row">
              {unused && <Button onClick={() => onChange({ ...form, parts: [...form.parts, { method: unused, amount: '' }] })}>+ Method</Button>}
              <Button onClick={() => onChange({ ...form, split: false })}>One method</Button>
            </span>
          </div>
        </div>
      )}
      {plan.cashDue > 0 && (
        <>
          <div className="quick-cash" role="group" aria-label="Quick cash">
            <Button selected={form.cash === '' || form.cash === exact} onClick={() => onChange({ ...form, cash: exact })}>Exact</Button>
            {QUICK_CASH.map(a => (
              <Button key={a} selected={form.cash === String(a)} disabled={a * 100 < plan.cashDue} onClick={() => onChange({ ...form, cash: String(a) })}>{a.toLocaleString('en-US')}</Button>
            ))}
          </div>
          <div className="cash-row">
            <Field label={`Cash received (${currencySymbol})`}>
              <Input inputMode="decimal" value={form.cash} autoFocus={!form.split && form.part === null && hasMouse()} onChange={e => onChange({ ...form, cash: e.target.value })} placeholder="exact" />
            </Field>
            <span className="change">Change <strong data-testid="bill-change">{money(plan.change)}</strong></span>
          </div>
        </>
      )}
      {hasOther && (
        <Field label="Transaction number (optional)">
          <Input value={form.reference} maxLength={100} onChange={e => onChange({ ...form, reference: e.target.value })} />
        </Field>
      )}
      {plan.problem && <div className="error">{plan.problem}</div>}
    </>
  );
}
