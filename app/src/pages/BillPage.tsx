// Makes the bill of a table, takeaway or delivery. Once made it can never be
// changed: printed bills wait as "unpaid", corrections are void or refund.
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createBill, groupBills, newKey } from '../data/api';
import { billNumber } from '../data/local';
import { orderLabel } from '../data/mappers';
import { refreshBilling, useOrders } from '../data/queries';
import type { Order, Reason } from '../data/types';
import { computeBill, lineTotal } from '../lib/bill';
import { parseRupeesInput } from '../lib/money';
import { emptyPayment, planPayment } from '../lib/payments';
import { reasonReady } from '../lib/reasons';
import { useBrand } from '../state/brand';
import { ApprovalModal } from '../ui/ApprovalModal';
import { Button } from '../ui/Button';
import { CancelOrderModal } from '../ui/CancelOrderModal';
import { Field, Input } from '../ui/Field';
import { PaymentFields } from '../ui/PaymentFields';
import { QueryState } from '../ui/QueryState';
import { ReasonFields } from '../ui/ReasonFields';
import { useMoney } from '../ui/money';
import { toast, toastError } from '../ui/toast';

export function BillPage() {
  const { billKey = '' } = useParams();
  const orders = useOrders();
  const brand = useBrand();
  const money = useMoney();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [key] = useState(newKey); // one per bill screen: pressing twice makes one bill
  const [discount, setDiscount] = useState('');
  const [reason, setReason] = useState<Reason>({ code: '', text: '' });
  const [delivery, setDelivery] = useState('');
  const [perHeadRate, setPerHeadRate] = useState('');
  const [persons, setPersons] = useState('1');
  const [pay, setPay] = useState(emptyPayment);
  const [approving, setApproving] = useState<'pay' | 'print' | null>(null);
  const [cancelling, setCancelling] = useState<Order | null>(null);

  const group = groupBills(orders.data ?? []).find(g => g.billKey === billKey);
  const discountPaisa = parseRupeesInput(discount);
  const t = computeBill({
    lines: group?.lines ?? [], discount: discountPaisa, deliveryCharge: parseRupeesInput(delivery),
    perHead: parseRupeesInput(perHeadRate) * Math.max(0, Math.floor(Number(persons) || 0)),
    taxPercent: brand.taxPercent, serviceChargePercent: brand.serviceChargePercent,
  });
  const plan = planPayment(pay, t.total);
  const discountTooBig = discountPaisa > t.sub;
  const needsManager = t.discount * 100 > brand.discountApprovalPercent * t.sub;
  const billProblem = discountTooBig ? 'Discount is more than the subtotal.'
    : t.discount > 0 && !reasonReady(reason) ? 'Choose the reason for the discount.' : null;

  const make = useMutation({
    mutationFn: ({ mode, approvalId }: { mode: 'pay' | 'print'; approvalId?: string }) => createBill({
      key, orders: group!.orders, discount: t.discount, discountReason: reason, deliveryCharge: t.delivery,
      perHead: t.perHead, taxPercent: brand.taxPercent, serviceChargePercent: brand.serviceChargePercent, payments: mode === 'pay' ? plan.parts : null, approvalId,
    }),
    onSuccess: async bill => {
      toast(bill.status === 'open' ? `Bill ${billNumber(bill)} made — not paid yet` : 'Payment recorded ✓');
      navigate(bill.status === 'open' ? `/bills/${bill.id}` : `/receipt/${bill.id}`, { replace: true, state: { fresh: true } });
      await refreshBilling(qc);
    },
  });
  const start = (mode: 'pay' | 'print') => {
    if (needsManager) setApproving(mode);
    else make.mutate({ mode }, { onError: toastError });
  };

  const row = (label: string, value: string, testId?: string) => (
    <div className="bill-row"><span>{label}</span><span data-testid={testId}>{value}</span></div>
  );

  return (
    <QueryState isLoading={orders.isLoading} error={orders.error} onRetry={() => void orders.refetch()}>
      {!group ? (
        <div className="card stack">
          <h1>Nothing to bill here</h1>
          <p className="muted">This order is already billed, cancelled, or was never opened. Its bill is in the bill history.</p>
          <div className="row"><Button onClick={() => navigate('/billing')}>Back to billing</Button><Button onClick={() => navigate('/bills')}>Bill history</Button></div>
        </div>
      ) : (
        <div className="bill-layout">
          <section className="card stack" aria-label="Bill">
            <h1>{orderLabel(group)} — bill</h1>
            {group.orders.length > 1 && <span className="badge badge-blue">{group.orders.length} orders merged</span>}
            {group.orders[0]?.customerPhone && <div className="small">📞 {group.orders[0].customerPhone} {group.orders[0].customerAddress}</div>}
            <div>
              {t.lines.map((l, i) => (
                <div key={i} className="bill-row">
                  <span>{l.qty}× {l.name}{l.modifiers?.length ? <span className="mods"> + {l.modifiers.map(m => m.name).join(', ')}</span> : null}</span>
                  <span>{money(lineTotal(l))}</span>
                </div>
              ))}
            </div>
            <hr style={{ borderColor: 'var(--border)', width: '100%' }} />
            {row('Subtotal', money(t.sub), 'bill-sub')}
            {t.discount > 0 && row('Discount', '−' + money(t.discount), 'bill-discount')}
            {brand.serviceChargePercent > 0 && row(`Service charge (${brand.serviceChargePercent}%)`, money(t.service))}
            {row(`Tax (${brand.taxPercent}%)`, money(t.tax))}
            {t.perHead > 0 && row('Per head', money(t.perHead))}
            {t.delivery > 0 && row('Delivery charges', money(t.delivery), 'bill-delivery')}
            <div className="total-row"><span>TOTAL</span><span data-testid="bill-total">{money(t.total)}</span></div>
            <div className="row wrap">
              {group.orders.map(o => !o.paperNo && (
                <Button key={o.id} variant="danger" onClick={() => setCancelling(o)}>
                  Cancel items{group.orders.length > 1 ? ` (${o.time || o.id})` : ''}
                </Button>
              ))}
            </div>
          </section>

          <section className="card stack" aria-label="Payment">
            <Field label={`Discount (${brand.currencySymbol})`}>
              <Input inputMode="decimal" value={discount} onChange={e => setDiscount(e.target.value)} placeholder="0" aria-invalid={discountTooBig} />
            </Field>
            {t.discount > 0 && (
              <>
                <ReasonFields kind="discount" value={reason} onChange={setReason} />
                {needsManager && <div className="banner small">Above {brand.discountApprovalPercent}%: a manager has to approve this discount.</div>}
              </>
            )}
            <Field label={`Delivery charge (${brand.currencySymbol})`}>
              <Input inputMode="decimal" value={delivery} onChange={e => setDelivery(e.target.value)} placeholder="0" />
            </Field>
            {group.orderType === 'Dine-in' && (
              <div className="row">
                <Field label="Per-head rate"><Input inputMode="decimal" value={perHeadRate} onChange={e => setPerHeadRate(e.target.value)} placeholder="0" /></Field>
                <Field label="Persons"><Input inputMode="numeric" value={persons} onChange={e => setPersons(e.target.value)} /></Field>
              </div>
            )}
            {t.total > 0 && <PaymentFields form={pay} plan={plan} onChange={setPay} />}
            {billProblem && <div className="small error">{billProblem}</div>}
            <Button variant="success" size="xl" block busy={make.isPending} disabled={!!plan.problem || !!billProblem} onClick={() => start('pay')}>
              Settle & show receipt
            </Button>
            <Button size="lg" block disabled={make.isPending || !!billProblem || t.total === 0} onClick={() => start('print')}>Make bill, take payment later</Button>
          </section>
        </div>
      )}
      {approving && (
        <ApprovalModal title="Approve discount" action="discount" target={key} amount={t.discount} withReason={false} confirmLabel="Approve and make bill"
          run={async approvalId => { await make.mutateAsync({ mode: approving, approvalId }); }} onClose={() => setApproving(null)}>
          <p>Discount of <strong>{money(t.discount)}</strong> ({Math.round(t.discount * 100 / t.sub)}%) on {money(t.sub)}.</p>
        </ApprovalModal>
      )}
      {cancelling && <CancelOrderModal order={cancelling} onClose={() => setCancelling(null)} />}
    </QueryState>
  );
}
