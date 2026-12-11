import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { groupBills, newSaleId, settleBill } from '../data/api';
import { keys, useOpenBills, useOrders } from '../data/queries';
import { PAYMENT_METHODS, type PaymentMethod } from '../data/types';
import { computeBill, lineTotal } from '../lib/bill';
import { dateTimeText } from '../lib/businessDate';
import { parseRupeesInput } from '../lib/money';
import { printHtml } from '../lib/print';
import { buildReceiptHtml } from '../lib/receipt';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { QueryState } from '../ui/QueryState';
import { useMoney } from '../ui/money';
import { toast, toastError } from '../ui/toast';

const QUICK_CASH = [500, 1000, 2000, 5000];

export function BillPage() {
  const { billKey = '' } = useParams();
  const orders = useOrders();
  const bills = useOpenBills();
  const brand = useBrand();
  const { profile } = useAuth();
  const money = useMoney();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [saleId] = useState(() => newSaleId());
  const [discount, setDiscount] = useState('');
  const [delivery, setDelivery] = useState('');
  const [perHeadRate, setPerHeadRate] = useState('');
  const [persons, setPersons] = useState('1');
  const [cash, setCash] = useState('');
  const [payment, setPayment] = useState<PaymentMethod>('Cash');

  const group = groupBills(orders.data ?? [], bills.data ?? []).find(g => g.billKey === billKey);
  const perHead = parseRupeesInput(perHeadRate) * Math.max(0, Math.floor(Number(persons) || 0));
  const input = {
    discount: parseRupeesInput(discount), deliveryCharge: parseRupeesInput(delivery), perHead,
    cashReceived: payment === 'Cash' ? parseRupeesInput(cash) : 0,
  };
  const t = computeBill({ lines: group?.lines ?? [], ...input, taxPercent: brand.taxPercent, serviceChargePercent: brand.serviceChargePercent });
  const cashier = profile?.name || profile?.username || '';
  const discountTooBig = input.discount > t.sub;
  const cashShort = payment === 'Cash' && input.cashReceived > 0 && input.cashReceived < t.total;

  const settle = useMutation({
    mutationFn: () => settleBill({ saleId, group: group!, brand, payment, cashier, ...input }),
    onSuccess: async sale => {
      toast('Payment recorded ✓');
      await Promise.all([keys.orders, keys.bills, keys.tables, keys.sales].map(k => qc.invalidateQueries({ queryKey: k })));
      navigate(`/receipt/${encodeURIComponent(sale.id)}`, { replace: true, state: { fresh: true, cashReceived: input.cashReceived } });
    },
    onError: toastError,
  });

  const printInvoice = () => {
    if (!group) return;
    const html = buildReceiptHtml({
      brand, kind: 'invoice',
      bill: {
        invoiceNo: saleId, dateText: dateTimeText(new Date(), brand.timezone), orderType: group.orderType, table: group.tableId,
        orderIds: group.orders.map(o => o.id).join(' + '), cashier, lines: group.lines, ...input,
        customerPhone: group.orders[0]?.customerPhone, customerAddress: group.orders[0]?.customerAddress,
      },
    });
    void printHtml(html, 'receipt').catch(toastError);
  };

  const row = (label: string, value: string, testId?: string) => (
    <div className="bill-row"><span>{label}</span><span data-testid={testId}>{value}</span></div>
  );

  return (
    <QueryState isLoading={orders.isLoading || bills.isLoading} error={orders.error || bills.error}>
      {!group ? (
        <div className="card stack">
          <h1>Bill not found</h1>
          <p className="muted">This bill is already settled or was never opened.</p>
          <Button onClick={() => navigate('/billing')}>Back to billing</Button>
        </div>
      ) : (
        <div className="bill-layout">
          <section className="card stack" aria-label="Bill">
            <h1>{group.orderType === 'Dine-in' ? `Table ${group.tableId}` : group.orderType} — bill</h1>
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
            {payment === 'Cash' && t.cash > 0 && row(t.change >= 0 ? 'Change' : 'Balance due', money(Math.abs(t.change)), 'bill-change')}
          </section>

          <section className="card stack" aria-label="Payment">
            <Field label={`Discount (${brand.currencySymbol})`}>
              <Input inputMode="decimal" value={discount} onChange={e => setDiscount(e.target.value)} placeholder="0" aria-invalid={discountTooBig} />
            </Field>
            {discountTooBig && <div className="small error">Discount is more than the subtotal; it will be limited to the subtotal.</div>}
            <Field label={`Delivery charge (${brand.currencySymbol})`}>
              <Input inputMode="decimal" value={delivery} onChange={e => setDelivery(e.target.value)} placeholder="0" />
            </Field>
            {group.orderType === 'Dine-in' && (
              <div className="row">
                <Field label="Per-head rate"><Input inputMode="decimal" value={perHeadRate} onChange={e => setPerHeadRate(e.target.value)} placeholder="0" /></Field>
                <Field label="Persons"><Input inputMode="numeric" value={persons} onChange={e => setPersons(e.target.value)} /></Field>
              </div>
            )}
            <div className="stack" style={{ gap: 6 }}>
              <span className="small muted">Payment method</span>
              <div className="row">
                {PAYMENT_METHODS.map(m => <Button key={m} size="lg" className="grow" selected={payment === m} onClick={() => setPayment(m)}>{m}</Button>)}
              </div>
            </div>
            {payment === 'Cash' && (
              <>
                <Field label={`Cash received (${brand.currencySymbol})`}>
                  <Input inputMode="decimal" value={cash} onChange={e => setCash(e.target.value)} placeholder="0" />
                </Field>
                <div className="row wrap">
                  <Button onClick={() => setCash(String(t.total / 100))}>Exact</Button>
                  {QUICK_CASH.map(a => <Button key={a} onClick={() => setCash(String(a))}>{a.toLocaleString()}</Button>)}
                </div>
                {cashShort && <div className="small error">Cash received is less than the total.</div>}
              </>
            )}
            <Button size="lg" block onClick={printInvoice}>Print customer invoice (unpaid)</Button>
            <Button variant="success" size="xl" block busy={settle.isPending} disabled={cashShort || t.lines.length === 0} onClick={() => settle.mutate()}>
              Settle & show receipt
            </Button>
          </section>
        </div>
      )}
    </QueryState>
  );
}
