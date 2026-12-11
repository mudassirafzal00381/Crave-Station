import { Link } from 'react-router-dom';
import { groupBills } from '../data/api';
import { useOpenBills, useOrders, useRecentSales } from '../data/queries';
import { computeBill } from '../lib/bill';
import { QueryState } from '../ui/QueryState';
import { useMoney } from '../ui/money';

export function BillingPage() {
  const orders = useOrders();
  const bills = useOpenBills();
  const sales = useRecentSales();
  const money = useMoney();
  const groups = groupBills(orders.data ?? [], bills.data ?? []);
  return (
    <div className="stack">
      <h1>Billing</h1>
      <QueryState isLoading={orders.isLoading || bills.isLoading} error={orders.error || bills.error} onRetry={() => { void orders.refetch(); void bills.refetch(); }}>
        {groups.length === 0 && <div className="card muted center">No open bills.</div>}
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
          {groups.map(g => (
            <Link key={g.billKey} to={`/billing/${encodeURIComponent(g.billKey)}`} className="card stack" style={{ color: 'inherit', textDecoration: 'none' }} data-testid="open-bill">
              <div className="row between">
                <strong>{g.orderType === 'Dine-in' ? `Table ${g.tableId}` : `${g.orderType} · ${g.billKey}`}</strong>
                {g.orders.length > 1 && <span className="badge badge-blue">{g.orders.length} orders</span>}
              </div>
              <span className="small muted">{g.lines.reduce((a, l) => a + l.qty, 0)} items · {g.orders.map(o => o.status).join(', ') || 'open'}</span>
              <span className="total-row"><span>Subtotal</span><span>{money(computeBill({ lines: g.lines }).sub)}</span></span>
              <span className="btn btn-success btn-lg">Open bill</span>
            </Link>
          ))}
        </div>
      </QueryState>
      <div className="card stack">
        <h2>Recent receipts</h2>
        <QueryState isLoading={sales.isLoading} error={sales.error}>
          <table className="list">
            <thead><tr><th>Invoice</th><th>Type</th><th className="right">Total</th><th></th></tr></thead>
            <tbody>
              {(sales.data ?? []).map(s => (
                <tr key={s.id}>
                  <td>{s.invoiceNo}</td>
                  <td>{s.orderType === 'Dine-in' ? `Table ${s.tableId}` : s.orderType}</td>
                  <td className="right">{money(s.total)}</td>
                  <td className="right"><Link className="btn btn-ghost" to={`/receipt/${encodeURIComponent(s.id)}`}>Reprint</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </QueryState>
      </div>
    </div>
  );
}
