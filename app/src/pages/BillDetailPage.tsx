// One bill with everything that happened to it. Corrections are new records
// (refund, void) approved by a manager; the bill itself is never edited.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { newKey, payBill, refundBill, voidBill } from '../data/api';
import { billNumber } from '../data/local';
import { orderLabel } from '../data/mappers';
import { refreshBilling, useBill } from '../data/queries';
import { PAYMENT_LABEL, PAYMENT_METHODS, type Bill, type PaymentMethod } from '../data/types';
import { lineTotal } from '../lib/bill';
import { dateTimeText } from '../lib/businessDate';
import { parseRupeesInput } from '../lib/money';
import { emptyPayment, planPayment } from '../lib/payments';
import { printHtml } from '../lib/print';
import { reasonText } from '../lib/reasons';
import { billHtml } from '../lib/receipt';
import { useBrand } from '../state/brand';
import { ApprovalModal } from '../ui/ApprovalModal';
import { BillStatusBadge } from '../ui/BillStatusBadge';
import { Button } from '../ui/Button';
import { Check, Field, Input, Select } from '../ui/Field';
import { PaymentFields } from '../ui/PaymentFields';
import { QueryState } from '../ui/QueryState';
import { useMoney } from '../ui/money';
import { toast, toastError } from '../ui/toast';

function TakePayment({ bill }: { bill: Bill }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [key] = useState(newKey);
  const [pay, setPay] = useState(emptyPayment);
  const plan = planPayment(pay, bill.total);
  const save = useMutation({
    mutationFn: () => payBill(key, bill, plan.parts),
    onSuccess: async () => {
      toast('Payment recorded ✓');
      navigate(`/receipt/${bill.id}`, { state: { fresh: true } });
      await refreshBilling(qc);
    },
    onError: toastError,
  });
  return (
    <section className="card stack" aria-label="Payment">
      <h2>Take payment</h2>
      <PaymentFields form={pay} plan={plan} onChange={setPay} />
      <Button variant="success" size="xl" block busy={save.isPending} disabled={!!plan.problem} onClick={() => save.mutate()}>Settle & show receipt</Button>
    </section>
  );
}

function VoidModal({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const qc = useQueryClient();
  const [key] = useState(newKey);
  const [reopen, setReopen] = useState(false);
  return (
    <ApprovalModal title={`Void bill ${billNumber(bill)}`} action="void" target={bill.id} amount={bill.total} confirmLabel="Void this bill"
      run={async (approvalId, reason) => {
        await voidBill({ key, billId: bill.id, reopen, reason, approvalId });
        toast('Bill voided');
        onClose();
        await refreshBilling(qc);
      }} onClose={onClose}>
      <p>The bill stays in the history, marked <strong>VOID</strong>.</p>
      <Check label="Keep the order open, to make a corrected bill" checked={reopen} onChange={e => setReopen(e.target.checked)} />
      {!reopen && <p className="small muted">The order is cancelled with the bill.</p>}
    </ApprovalModal>
  );
}

function RefundModal({ bill, kitchenStarted, onClose }: { bill: Bill; kitchenStarted: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const money = useMoney();
  const { currencySymbol } = useBrand();
  const left = bill.paidTotal - bill.refundedTotal;
  const [key] = useState(newKey);
  const [amount, setAmount] = useState(String(left / 100));
  const [method, setMethod] = useState<PaymentMethod>(bill.methods[0] ?? 'cash');
  const [made, setMade] = useState(kitchenStarted ? 'yes' : '');
  const paisa = parseRupeesInput(amount);
  // Stock only moves when the whole bill is refunded (migration 0015).
  const whole = paisa === left;
  return (
    <ApprovalModal title={`Refund bill ${billNumber(bill)}`} action="refund" target={bill.id} amount={paisa} confirmLabel={`Refund ${money(paisa)}`}
      blocked={paisa <= 0 ? 'Enter the refund amount.' : paisa > left ? `Only ${money(left)} is left to refund.`
        : whole && !made ? 'Say whether the food was already made.' : null}
      run={async (approvalId, reason) => {
        await refundBill({ key, billId: bill.id, amount: paisa, method, reason, approvalId, foodPrepared: whole ? made === 'yes' : undefined });
        toast('Refund recorded');
        onClose();
        await refreshBilling(qc);
      }} onClose={onClose}>
      <div className="row">
        <Field label={`Refund amount (${currencySymbol})`}><Input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></Field>
        <Field label="Give back by">
          <Select value={method} onChange={e => setMethod(e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map(m => <option key={m} value={m}>{PAYMENT_LABEL[m]}</option>)}
          </Select>
        </Field>
      </div>
      {whole && (
        <Field label="Was the food already made?">
          <Select value={made} disabled={kitchenStarted} onChange={e => setMade(e.target.value)}>
            <option value="">— choose —</option>
            <option value="yes">Yes, it is wasted</option>
            <option value="no">No, nothing was made</option>
          </Select>
        </Field>
      )}
    </ApprovalModal>
  );
}

const KIND = { void: 'Void', refund: 'Refund', discount: 'Discount' } as const;

export function BillDetailPage() {
  const { billId = '' } = useParams();
  const detail = useBill(billId);
  const brand = useBrand();
  const money = useMoney();
  const [modal, setModal] = useState<'void' | 'refund' | null>(null);
  const d = detail.data;
  const at = (iso: string) => (iso ? dateTimeText(new Date(iso), brand.timezone) : '');
  const row = (label: string, value: string) => <div className="bill-row"><span>{label}</span><span>{value}</span></div>;

  return (
    <QueryState isLoading={detail.isLoading} error={detail.error} onRetry={() => void detail.refetch()}>
      {!d ? <div className="card stack"><p>Bill not found.</p><Link className="btn" to="/bills">Bill history</Link></div> : (
        <div className="bill-layout">
          <section className="card stack" aria-label="Bill">
            <div className="row between wrap"><h1 style={{ margin: 0 }}>Bill {billNumber(d.bill)}</h1><BillStatusBadge status={d.bill.status} /></div>
            <div className="small muted">{orderLabel(d.bill)} · {at(d.bill.createdAt)} · {d.bill.cashier}{d.bill.invoiceNo && d.bill.deviceNo && ` · ${d.bill.deviceNo}`}</div>
            {!d.bill.invoiceNo && <div className="banner small">Only on this device so far. It gets its final number when it has been sent.</div>}
            {d.bill.customerPhone && <div className="small">📞 {d.bill.customerPhone} {d.bill.customerAddress}</div>}
            <div>
              {d.bill.lines.map((l, i) => (
                <div key={i} className="bill-row">
                  <span>{l.qty}× {l.name}{l.modifiers?.length ? <span className="mods"> + {l.modifiers.map(m => m.name).join(', ')}</span> : null}</span>
                  <span>{money(lineTotal(l))}</span>
                </div>
              ))}
            </div>
            <hr style={{ borderColor: 'var(--border)', width: '100%' }} />
            {row('Subtotal', money(d.bill.subtotal))}
            {d.bill.discount > 0 && row('Discount', '−' + money(d.bill.discount))}
            {d.bill.serviceCharge > 0 && row('Service charge', money(d.bill.serviceCharge))}
            {d.bill.tax > 0 && row('Tax', money(d.bill.tax))}
            {d.bill.perHead > 0 && row('Per head', money(d.bill.perHead))}
            {d.bill.deliveryCharge > 0 && row('Delivery charges', money(d.bill.deliveryCharge))}
            <div className="total-row"><span>TOTAL</span><span data-testid="bill-total">{money(d.bill.total)}</span></div>
            <div className="row wrap">
              {d.bill.status === 'open'
                ? <Button variant="primary" size="lg" onClick={() => void printHtml(billHtml({ brand, detail: d }), 'receipt').catch(toastError)}>Print bill</Button>
                : <Link className="btn btn-ghost btn-lg" to={`/receipt/${d.bill.id}`}>Receipt copy</Link>}
              {d.bill.invoiceNo && d.bill.status === 'open' && <Button variant="danger" size="lg" onClick={() => setModal('void')}>Void</Button>}
              {d.bill.invoiceNo && (d.bill.status === 'paid' || d.bill.status === 'partially_refunded') && d.bill.total > 0 && (
                <Button variant="danger" size="lg" onClick={() => setModal('refund')}>Refund</Button>
              )}
            </div>
          </section>

          <div className="stack">
            {d.bill.status === 'open' && <TakePayment bill={d.bill} />}
            {d.payments.length > 0 && (
              <section className="card stack" aria-label="Payments">
                <h2>Payments</h2>
                {d.payments.map(p => (
                  <div key={p.id}>
                    {row(`${PAYMENT_LABEL[p.method]}${p.amount < 0 ? ' (refund)' : ''}`, (p.amount < 0 ? '−' : '') + money(Math.abs(p.amount)))}
                    <div className="small muted">{at(p.createdAt)} · {p.receivedBy}{p.reference && ` · ${p.reference}`}</div>
                  </div>
                ))}
              </section>
            )}
            {d.adjustments.length > 0 && (
              <section className="card stack" aria-label="Adjustments">
                <h2>Adjustments</h2>
                {d.adjustments.map(a => (
                  <div key={a.id} data-testid="adjustment">
                    {row(`${KIND[a.type]}${a.type === 'discount' ? ` (${a.percent}%)` : ''}`, money(a.amount))}
                    <div className="small">{reasonText(a)}</div>
                    <div className="small muted">{at(a.createdAt)} · {a.requestedBy}{a.approvedBy ? ` · approved by ${a.approvedBy}` : ''}</div>
                  </div>
                ))}
              </section>
            )}
            {d.cancellations.length > 0 && (
              <section className="card stack" aria-label="Cancelled items">
                <h2>Cancelled items</h2>
                {d.cancellations.map(c => (
                  <div key={c.id}>
                    {row(`${c.qty}× ${c.itemName}`, money(c.amount))}
                    <div className="small">{reasonText(c)}{c.kitchenStarted && ' · kitchen had started'}</div>
                    <div className="small muted">{at(c.createdAt)} · {c.cancelledBy} · approved by {c.approvedBy}</div>
                  </div>
                ))}
              </section>
            )}
          </div>
          {modal === 'void' && <VoidModal bill={d.bill} onClose={() => setModal(null)} />}
          {modal === 'refund' && <RefundModal bill={d.bill} kitchenStarted={d.kitchenStarted} onClose={() => setModal(null)} />}
        </div>
      )}
    </QueryState>
  );
}
