// Owner / manager: the figures of a business day, closing the day, and voids,
// refunds, discounts and cancelled items per cashier per day.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { closeDay } from '../data/api';
import { refreshBilling, useCashierReport, useDay, useDayCloses } from '../data/queries';
import { PAYMENT_LABEL } from '../data/types';
import { getBusinessDate } from '../lib/businessDate';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { QueryState } from '../ui/QueryState';
import { StockReports } from '../ui/StockReports';
import { useMoney } from '../ui/money';
import { toast } from '../ui/toast';

function CloseDayModal({ date, onClose }: { date: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const close = useMutation({
    mutationFn: () => closeDay(date, note),
    onSuccess: async () => { toast(`Day ${date} closed ✓`); onClose(); await refreshBilling(qc); },
  });
  return (
    <Modal title={`Close ${date}`} onClose={onClose}>
      <div className="stack">
        <p>The figures of this day are saved and can never be changed. Anything sold after this counts for the next day.</p>
        <Field label="Note (optional)"><Input value={note} maxLength={500} onChange={e => setNote(e.target.value)} /></Field>
        {close.error && <div className="error-box" role="alert">{close.error.message}</div>}
        <Button variant="primary" size="lg" block busy={close.isPending} onClick={() => close.mutate()}>Close the day</Button>
      </div>
    </Modal>
  );
}

export default function ReportsPage() {
  const brand = useBrand();
  const money = useMoney();
  const today = getBusinessDate(new Date(), brand.businessDayCutoffHour, brand.timezone);
  const [date, setDate] = useState('');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [closing, setClosing] = useState(false);
  const day = useDay(date);
  const closes = useDayCloses();
  const report = useCashierReport(from, to);
  const d = day.data;
  const row = (label: string, value: string | number, testId?: string) => <div className="bill-row"><span>{label}</span><strong data-testid={testId}>{value}</strong></div>;
  const cell = (n: number, total: number) => (n ? <>{n} <span className="small muted">({money(total)})</span></> : '—');

  return (
    <div className="stack">
      <h1>Reports</h1>
      <section className="card stack" aria-label="Business day">
        <div className="row between wrap" style={{ alignItems: 'end' }}>
          <h2>Business day {d?.businessDate}</h2>
          <div className="row" style={{ alignItems: 'end' }}>
            <Field label="Show day"><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
            {date && <Button onClick={() => setDate('')}>Current day</Button>}
          </div>
        </div>
        <QueryState isLoading={day.isLoading} error={day.error} onRetry={() => void day.refetch()}>
          {d && (
            <>
              <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 24 }}>
                <div>
                  {row('Bills', d.billsCount, 'day-bills')}
                  {row('Subtotal', money(d.subtotal))}
                  {row('Discounts', '−' + money(d.discounts))}
                  {d.serviceCharge > 0 && row('Service charge', money(d.serviceCharge))}
                  {d.tax > 0 && row('Tax', money(d.tax))}
                  {d.otherCharges > 0 && row('Delivery and per head', money(d.otherCharges))}
                  {row('Sales', money(d.netSales), 'day-sales')}
                </div>
                <div>
                  {row(`Refunds (${d.refundsCount})`, money(d.refundsTotal), 'day-refunds')}
                  {row(`Voids (${d.voidsCount})`, money(d.voidsTotal))}
                  {row(`Cancelled items (${d.cancelledCount})`, money(d.cancelledTotal))}
                </div>
                <div>
                  {d.payments.map(p => <div key={p.method}>{row(`${PAYMENT_LABEL[p.method]} (after refunds)`, money(p.amount))}</div>)}
                  {row('Cash that should be in the drawer', money(d.expectedCash), 'day-cash')}
                </div>
              </div>
              {d.closed ? <span className="badge badge-green">This day is closed</span> : (
                <div className="row wrap">
                  <Button variant="primary" size="lg" disabled={d.openBills > 0} onClick={() => setClosing(true)}>Close this day</Button>
                  {d.openBills > 0 && <span className="small error">{d.openBills} unpaid bill(s): take the payment or void them first.</span>}
                </div>
              )}
            </>
          )}
        </QueryState>
      </section>

      <section className="card stack" aria-label="Per cashier" style={{ overflowX: 'auto' }}>
        <h2>Voids, refunds and discounts per cashier</h2>
        <div className="row wrap">
          <Field label="From"><Input type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} onChange={e => setTo(e.target.value)} /></Field>
        </div>
        <QueryState isLoading={report.isLoading} error={report.error} onRetry={() => void report.refetch()}>
          {(report.data ?? []).length === 0 ? <p className="muted">Nothing in these days.</p> : (
            <table className="list">
              <thead><tr><th>Day</th><th>Cashier</th><th>Voids</th><th>Refunds</th><th>Discounts</th><th>Cancelled items</th></tr></thead>
              <tbody>
                {report.data!.map((r, i) => (
                  <tr key={i} data-testid="cashier-row">
                    <td>{r.date}</td><td>{r.userName}</td><td>{cell(r.voids, r.voidsTotal)}</td><td>{cell(r.refunds, r.refundsTotal)}</td>
                    <td>{cell(r.discounts, r.discountsTotal)}</td><td>{cell(r.cancelled, r.cancelledTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </QueryState>
      </section>

      <StockReports from={from} to={to} />

      <section className="card stack" aria-label="Closed days" style={{ overflowX: 'auto' }}>
        <h2>Closed days</h2>
        <QueryState isLoading={closes.isLoading} error={closes.error} onRetry={() => void closes.refetch()}>
          {(closes.data ?? []).length === 0 ? <p className="muted">No day has been closed yet.</p> : (
            <table className="list">
              <thead><tr><th>Day</th><th>Bills</th><th className="right">Sales</th><th className="right">Refunds</th><th className="right">Cash</th><th>Closed by</th><th>Note</th></tr></thead>
              <tbody>
                {closes.data!.map(c => (
                  <tr key={c.businessDate}>
                    <td>{c.businessDate}</td><td>{c.billsCount}</td><td className="right">{money(c.netSales)}</td><td className="right">{money(c.refundsTotal)}</td>
                    <td className="right">{money(c.expectedCash)}</td><td>{c.closedBy}</td><td>{c.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </QueryState>
      </section>
      {closing && d && <CloseDayModal date={d.businessDate} onClose={() => setClosing(false)} />}
    </div>
  );
}
