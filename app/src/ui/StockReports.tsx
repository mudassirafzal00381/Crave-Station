// Reports of Phase 6B: purchases by supplier, dues, losses by reason, stocktakes.
import type { ReactNode } from 'react';
import { LOSS_KINDS } from '../data/purchasing';
import { useStockReport } from '../data/queries';
import { reasonLabel } from '../lib/reasons';
import { formatQty } from '../lib/units';
import { useMoney } from './money';
import { QueryState } from './QueryState';
import { Table } from './Table';

function ReportTable({ title, head, rows, empty }: { title: string; head: string[]; rows: ReactNode[][]; empty: string }) {
  return (
    <section className="card stack" aria-label={title}>
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="muted">{empty}</p> : (
        <Table>
          <thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </Table>
      )}
    </section>
  );
}

export function StockReports({ from, to }: { from: string; to: string }) {
  const money = useMoney();
  const report = useStockReport(from, to);
  const r = report.data;
  const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
  const none = 'Nothing in these days.';
  return (
    <QueryState isLoading={report.isLoading} error={report.error} onRetry={() => void report.refetch()}>
      {r && (
        <>
          <h2>Stock and purchases, {from === to ? from : `${from} to ${to}`}</h2>
          <ReportTable title="Purchases by supplier" empty={none} head={['Supplier', 'Deliveries', 'Bought', 'Paid']} rows={[
            ...r.purchases.map(p => [p.name, p.receipts, money(p.total), money(p.paid)]),
            ...(r.purchases.length > 1 ? [[<strong>Total</strong>, sum(r.purchases.map(p => p.receipts)), <strong>{money(sum(r.purchases.map(p => p.total)))}</strong>, <strong>{money(sum(r.purchases.map(p => p.paid)))}</strong>]] : []),
          ]} />
          <ReportTable title="Supplier dues today" empty="Nothing is owed." head={['Supplier', 'Phone', 'We owe', 'Last payment']} rows={[
            ...r.dues.map(d => [d.name, d.phone, d.balance < 0 ? `${money(-d.balance)} in advance` : money(d.balance), d.lastPaid ?? '—']),
            ...(r.dues.length > 1 ? [[<strong>Total owed</strong>, '', <strong>{money(sum(r.dues.map(d => Math.max(0, d.balance))))}</strong>, '']] : []),
          ]} />
          <ReportTable title="Wastage and other losses by reason" empty={none} head={['Kind', 'Reason', 'Records', 'Cost']} rows={[
            ...r.losses.map(l => [LOSS_KINDS[l.kind], reasonLabel(l.reason), l.records, money(l.value)]),
            ...(r.losses.length > 1 ? [[<strong>Total</strong>, '', sum(r.losses.map(l => l.records)), <strong>{money(sum(r.losses.map(l => l.value)))}</strong>]] : []),
          ]} />
          <ReportTable title="Stocktake differences" empty={none} head={['Ingredient', 'Difference', 'Value']}
            rows={r.differences.map(d => [d.name, `${d.qty > 0 ? '+' : ''}${formatQty(d.qty, d.unit)}`, <span className={d.value < 0 ? 'error' : ''}>{money(d.value)}</span>])} />
          <ReportTable title="Closed stocktakes" empty={none} head={['No.', 'Day', 'Closed by', 'Approved by', 'Missing', 'Too much']}
            rows={r.stocktakes.map(s => [s.id, s.date, s.closedBy, s.approvedBy, money(s.missing), money(s.extra)])} />
        </>
      )}
    </QueryState>
  );
}
