// Bill history: every bill stays in this list for good, with its refunds,
// voids and discounts. There is no delete or edit anywhere.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { billNumber } from '../data/local';
import { orderLabel } from '../data/mappers';
import { useBills } from '../data/queries';
import { shortTime } from '../lib/businessDate';
import { methodsText } from '../lib/payments';
import { useBrand } from '../state/brand';
import { BillStatusBadge } from '../ui/BillStatusBadge';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { QueryState } from '../ui/QueryState';
import { useMoney } from '../ui/money';
import { Table } from '../ui/Table';

export function BillsPage() {
  const { profile } = useAuth();
  const brand = useBrand();
  const money = useMoney();
  const [date, setDate] = useState('');
  const [search, setSearch] = useState('');
  const bills = useBills(date);
  const q = search.trim().toLowerCase();
  const list = (bills.data ?? []).filter(b => !q || [b.invoiceNo, b.deviceNo, b.cashier, orderLabel(b), b.customerPhone].some(x => x.toLowerCase().includes(q)));
  return (
    <div className="stack">
      <h1>Bill history</h1>
      <div className="row wrap" style={{ alignItems: 'end' }}>
        <Field label="Business day"><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
        <div className="grow"><Field label="Find"><Input type="search" placeholder="Bill number, table, cashier, phone" value={search} onChange={e => setSearch(e.target.value)} /></Field></div>
        {date && <Button onClick={() => setDate('')}>Latest bills</Button>}
      </div>
      {profile?.role === 'cashier' && <p className="small muted">Cashiers see the bills of the last 24 hours.</p>}
      <QueryState isLoading={bills.isLoading} error={bills.error} onRetry={() => void bills.refetch()}>
        <div className="card">
          {list.length === 0 ? <p className="muted center">No bills found.</p> : (
            <Table>
              <thead><tr><th>Bill</th><th>Time</th><th>Type</th><th>Cashier</th><th>Paid by</th><th className="right">Discount</th><th className="right">Total</th><th>Status</th></tr></thead>
              <tbody>
                {list.map(b => (
                  <tr key={b.id} data-testid="bill-row">
                    <td><Link className="btn btn-ghost" to={`/bills/${b.id}`}>{billNumber(b)}</Link>{b.deviceNo && <div className="small muted">{b.invoiceNo ? b.deviceNo : 'not sent yet'}</div>}</td>
                    <td>{b.businessDate}<br /><span className="small muted">{b.createdAt && shortTime(new Date(b.createdAt), brand.timezone)}</span></td>
                    <td>{orderLabel(b)}</td>
                    <td>{b.cashier}</td>
                    <td>{methodsText(b.methods)}</td>
                    <td className="right">{b.discount ? money(b.discount) : ''}</td>
                    <td className="right">{money(b.total)}{b.refundedTotal > 0 && <div className="small muted">−{money(b.refundedTotal)} refunded</div>}</td>
                    <td><BillStatusBadge bill={b} />{b.status === 'open' && b.paidTotal > 0 && <div className="small">{money(b.total - b.paidTotal)} to pay</div>}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      </QueryState>
    </div>
  );
}
