// The one window for money: how it is paid, change, split, discount, CONFIRM.
// It also sends to the kitchen what has not been sent. A bill that was printed
// before only gets its payment here. Once made a bill is never changed.
import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlreadySentError, createBill, newKey, payBill, submitOrder, type NewOrder } from '../data/api';
import { billNumber } from '../data/local';
import type { Bill, Order } from '../data/types';
import { lineTotal, type BillTotals } from '../lib/bill';
import { emptyPayment, planPayment } from '../lib/payments';
import { reasonReady } from '../lib/reasons';
import { useBrand } from '../state/brand';
import { useCart } from '../state/cart';
import { ApprovalModal } from '../ui/ApprovalModal';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { useMoney } from '../ui/money';
import { PaymentFields } from '../ui/PaymentFields';
import { ReasonFields } from '../ui/ReasonFields';
import { toastError } from '../ui/toast';
import { totalsOf } from './posLogic';

export interface Payable {
  title: string;
  /** Orders the kitchen has already. */
  orders: Order[];
  /** Items not sent yet, with the key of the order on the screen. */
  unsent?: { order: NewOrder; key: string };
  /** A bill printed before. */
  bill?: Bill;
}
/** total: of the bill; when only a part was paid, what is left. */
export interface Paid { bill: Bill; change: number; total: number }

const billTotals = (b: Bill): BillTotals => ({
  lines: b.lines, sub: b.subtotal, discount: b.discount, service: b.serviceCharge, tax: b.tax, perHead: b.perHead, delivery: b.deliveryCharge, total: b.total, cash: 0, change: 0,
});

export function PayWindow({ what, onSent, onDone, onClose }: { what: Payable; onSent?: (o: Order) => void; onDone: (p: Paid) => void; onClose: () => void }) {
  const brand = useBrand();
  const money = useMoney();
  const extras = useCart(s => s.extras);
  const setExtras = useCart(s => s.setExtras);
  const [key] = useState(newKey); // one per window: pressing twice makes one bill
  const [pay, setPay] = useState(emptyPayment);
  const [more, setMore] = useState<'discount' | 'charges' | null>(null);
  const [approving, setApproving] = useState<'pay' | 'print' | null>(null);
  const sent = useRef<Order | null>(null);

  const { bill, orders, unsent } = what;
  const t = bill ? billTotals(bill) : totalsOf([...orders.flatMap(o => o.lines), ...(unsent?.order.lines ?? [])], extras, brand);
  const due = t.total - (bill?.paidTotal ?? 0);   // a part of it can be paid already
  const plan = planPayment(pay, due);
  const tooMuch = !bill && Number(extras.discount) * 100 > t.sub;
  const needsManager = !bill && t.discount * 100 > brand.discountApprovalPercent * t.sub;
  const problem = tooMuch ? 'Discount is more than the subtotal.' : !bill && t.discount > 0 && !reasonReady(extras.reason) ? 'Choose the reason for the discount.' : null;
  const dineIn = (orders[0]?.orderType ?? unsent?.order.orderType) === 'Dine-in';

  const make = useMutation({
    mutationFn: async ({ mode, approvalId }: { mode: 'pay' | 'print'; approvalId?: string }): Promise<Paid> => {
      const change = mode === 'pay' ? plan.change : 0;
      if (bill) return { bill: await payBill(key, bill, plan.parts), change, total: plan.balance || t.total };
      if (unsent && !sent.current) { sent.current = await submitOrder(unsent.order, unsent.key); onSent?.(sent.current); }
      const made = await createBill({
        key, orders: sent.current ? [...orders, sent.current] : orders, discount: t.discount, discountReason: extras.reason, deliveryCharge: t.delivery, perHead: t.perHead,
        taxPercent: brand.taxPercent, serviceChargePercent: brand.serviceChargePercent, payments: mode === 'pay' ? plan.parts : null, approvalId,
      });
      return { bill: made, change, total: (mode === 'pay' && plan.balance) || t.total };
    },
    onSuccess: onDone,
    onError: e => {
      if (!(e instanceof AlreadySentError)) return;
      useCart.getState().newKey();
      onClose();
    },
  });
  const start = (mode: 'pay' | 'print') => {
    if (make.isPending || problem || (mode === 'pay' && plan.problem)) return;
    if (needsManager) setApproving(mode); else make.mutate({ mode }, { onError: toastError });
  };
  const row = (label: string, value: string, testId?: string) => <div className="bill-row"><span>{label}</span><span data-testid={testId}>{value}</span></div>;

  return (
    <Modal title={`Pay — ${what.title}`} wide onClose={() => { if (!make.isPending) onClose(); }} footer={(
      <div className="pay-foot">
        <div className="total-row"><span>{due < t.total ? 'Left to pay' : 'Total'}</span><span data-testid="bill-total">{money(due)}</span></div>
        {problem && <div className="error">{problem}</div>}
        <div className="main-buttons">
          {!bill && <Button size="xl" disabled={make.isPending || !!problem || t.total === 0} onClick={() => start('print')}>Print bill, pay later</Button>}
          <Button variant="success" size="xl" className="confirm" busy={make.isPending} disabled={!!plan.problem || !!problem} onClick={() => start('pay')}>{pay.part === null ? 'Confirm ✓' : 'Confirm part ✓'}</Button>
        </div>
      </div>
    )}>
      <div className="pay-layout" onKeyDown={e => {
        // Enter confirms, except on a button or a list, which have their own Enter.
        if (e.key === 'Enter' && (e.target as HTMLElement).matches('input')) { e.preventDefault(); start('pay'); }
      }}>
        <section className="stack" aria-label="Payment">
          {t.total > 0 && <PaymentFields form={pay} plan={plan} onChange={setPay} />}
          <div className="row wrap">
            {!bill && <Button selected={more === 'discount'} onClick={() => setMore(more === 'discount' ? null : 'discount')}>% Discount</Button>}
            {!bill && <Button selected={more === 'charges'} onClick={() => setMore(more === 'charges' ? null : 'charges')}>+ {dineIn ? 'Per head or delivery' : 'Delivery charge'}</Button>}
            {t.total > 0 && <Button onClick={() => setPay({ ...pay, cash: '', part: pay.part === null ? '' : null })}>{pay.part === null ? 'Pay a part' : 'Pay all'}</Button>}
          </div>
          {!bill && (more === 'discount' || extras.discount !== '') && (
            <div className="stack">
              <Field label={`Discount (${brand.currencySymbol})`}>
                <Input inputMode="decimal" autoFocus={more === 'discount'} value={extras.discount} onChange={e => setExtras({ discount: e.target.value })} placeholder="0" aria-invalid={tooMuch} />
              </Field>
              {t.discount > 0 && <ReasonFields kind="discount" value={extras.reason} onChange={reason => setExtras({ reason })} />}
              {t.discount > 0 && needsManager && <div className="banner">Above {brand.discountApprovalPercent}%: a manager has to approve this discount with a PIN.</div>}
            </div>
          )}
          {!bill && (more === 'charges' || extras.delivery !== '' || extras.perHead !== '') && (
            <div className="option-grid">
              <Field label={`Delivery charge (${brand.currencySymbol})`}><Input inputMode="decimal" value={extras.delivery} onChange={e => setExtras({ delivery: e.target.value })} placeholder="0" /></Field>
              {dineIn && <Field label="Per-head rate"><Input inputMode="decimal" value={extras.perHead} onChange={e => setExtras({ perHead: e.target.value })} placeholder="0" /></Field>}
              {dineIn && <Field label="Persons"><Input inputMode="numeric" value={extras.persons} onChange={e => setExtras({ persons: e.target.value })} /></Field>}
            </div>
          )}
        </section>
        <section className="pay-bill" aria-label="Bill">
          {bill && <strong>Bill {billNumber(bill)}</strong>}
          {t.lines.map((l, i) => (
            <div key={i} className="bill-row">
              <span dir="auto">{l.qty}× {l.name}{l.modifiers?.length ? <span className="mods"> + {l.modifiers.map(m => m.name).join(', ')}</span> : null}</span>
              <span>{money(lineTotal(l))}</span>
            </div>
          ))}
          <hr />
          {row('Subtotal', money(t.sub), 'bill-sub')}
          {t.discount > 0 && row('Discount', '−' + money(t.discount), 'bill-discount')}
          {t.service > 0 && row(`Service charge (${bill?.serviceChargePercent ?? brand.serviceChargePercent}%)`, money(t.service))}
          {row(`Tax (${bill?.taxPercent ?? brand.taxPercent}%)`, money(t.tax))}
          {t.perHead > 0 && row('Per head', money(t.perHead))}
          {t.delivery > 0 && row('Delivery charges', money(t.delivery), 'bill-delivery')}
          {unsent && <p className="muted">New items go to the kitchen when you confirm.</p>}
        </section>
      </div>
      {approving && (
        <ApprovalModal title="Approve discount" action="discount" target={key} amount={t.discount} withReason={false} confirmLabel="Approve and make bill"
          run={async approvalId => { await make.mutateAsync({ mode: approving, approvalId }); }} onClose={() => setApproving(null)}>
          <p>Discount of <strong>{money(t.discount)}</strong> ({Math.round(t.discount * 100 / t.sub)}%) on {money(t.sub)}.</p>
        </ApprovalModal>
      )}
    </Modal>
  );
}
