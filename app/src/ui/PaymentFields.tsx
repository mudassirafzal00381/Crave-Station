import { PAYMENT_LABEL, PAYMENT_METHODS, type PaymentMethod } from '../data/types';
import type { PaymentForm, PaymentPlan } from '../lib/payments';
import { useBrand } from '../state/brand';
import { Button } from './Button';
import { Field, Input, Select } from './Field';
import { useMoney } from './money';

const QUICK_CASH = [500, 1000, 2000, 5000];

/** One payment method, or a bill split over several. */
export function PaymentFields({ form, plan, onChange }: { form: PaymentForm; plan: PaymentPlan; onChange: (f: PaymentForm) => void }) {
  const { currencySymbol } = useBrand();
  const money = useMoney();
  const setPart = (i: number, patch: Partial<PaymentForm['parts'][number]>) =>
    onChange({ ...form, parts: form.parts.map((p, n) => (n === i ? { ...p, ...patch } : p)) });
  const unused = PAYMENT_METHODS.find(m => !form.parts.some(p => p.method === m));
  const hasOther = form.split ? form.parts.some(p => p.method !== 'cash') : form.method !== 'cash';
  return (
    <>
      <div className="row between">
        <span className="small muted">Payment method</span>
        <Button selected={form.split} onClick={() => onChange({ ...form, split: !form.split })}>Split payment</Button>
      </div>
      {!form.split ? (
        <div className="row wrap">
          {PAYMENT_METHODS.map(m => (
            <Button key={m} size="lg" className="grow" selected={form.method === m} onClick={() => onChange({ ...form, method: m })}>{PAYMENT_LABEL[m]}</Button>
          ))}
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
          <div className="row between">
            <span className={plan.left === 0 ? 'ok' : 'error'} data-testid="split-left">{plan.left >= 0 ? 'Left' : 'Too much'}: {money(Math.abs(plan.left))}</span>
            {unused && <Button onClick={() => onChange({ ...form, parts: [...form.parts, { method: unused, amount: '' }] })}>+ Method</Button>}
          </div>
        </div>
      )}
      {plan.cashDue > 0 && (
        <>
          <Field label={`Cash received (${currencySymbol})`}>
            <Input inputMode="decimal" value={form.cash} onChange={e => onChange({ ...form, cash: e.target.value })} placeholder="0" />
          </Field>
          <div className="row wrap">
            <Button onClick={() => onChange({ ...form, cash: String(plan.cashDue / 100) })}>Exact</Button>
            {QUICK_CASH.map(a => <Button key={a} onClick={() => onChange({ ...form, cash: String(a) })}>{a.toLocaleString()}</Button>)}
          </div>
          {plan.change > 0 && <div className="bill-row"><span>Change</span><strong data-testid="bill-change">{money(plan.change)}</strong></div>}
        </>
      )}
      {hasOther && (
        <Field label="Transaction number (optional)">
          <Input value={form.reference} maxLength={100} onChange={e => onChange({ ...form, reference: e.target.value })} />
        </Field>
      )}
      {plan.problem && <div className="small error">{plan.problem}</div>}
    </>
  );
}
