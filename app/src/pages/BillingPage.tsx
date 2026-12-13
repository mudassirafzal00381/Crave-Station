import { Link } from 'react-router-dom';
import { groupBills } from '../data/api';
import { billNumber } from '../data/local';
import { orderLabel } from '../data/mappers';
import { useOrders, useUnpaidBills } from '../data/queries';
import { computeBill } from '../lib/bill';
import { QueryState } from '../ui/QueryState';
import { useMoney } from '../ui/money';

const cards = { gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' };
const plain = { color: 'inherit', textDecoration: 'none' };

export function BillingPage() {
  const orders = useOrders();
  const unpaid = useUnpaidBills();
  const money = useMoney();
  const groups = groupBills(orders.data ?? []);
  const bills = unpaid.data ?? [];
  return (
    <div className="stack">
      <div className="row between wrap">
        <h1>Billing</h1>
        <Link className="btn btn-ghost" to="/bills">Bill history</Link>
      </div>
      <QueryState isLoading={unpaid.isLoading} error={unpaid.error} onRetry={() => void unpaid.refetch()}>
        {bills.length > 0 && (
          <section className="stack" aria-label="Unpaid bills">
            <h2>Waiting for payment</h2>
            <div className="grid" style={cards}>
              {bills.map(b => (
                <Link key={b.id} to={`/bills/${b.id}`} className="card stack" style={plain} data-testid="unpaid-bill">
                  <div className="row between"><strong>{orderLabel(b)}</strong><span className="badge badge-amber">Not paid</span></div>
                  <span className="small muted">Bill {billNumber(b)}</span>
                  <span className="total-row"><span>Total</span><span>{money(b.total)}</span></span>
                  <span className="btn btn-success btn-lg">Take payment</span>
                </Link>
              ))}
            </div>
          </section>
        )}
      </QueryState>
      <QueryState isLoading={orders.isLoading} error={orders.error} onRetry={() => void orders.refetch()}>
        <section className="stack" aria-label="Orders to bill">
          <h2>Orders to bill</h2>
          {groups.length === 0 && <div className="card muted center">No open orders.</div>}
          <div className="grid" style={cards}>
            {groups.map(g => (
              <Link key={g.billKey} to={`/billing/${encodeURIComponent(g.billKey)}`} className="card stack" style={plain} data-testid="open-bill">
                <div className="row between">
                  <strong>{g.orderType === 'Dine-in' ? `Table ${g.tableId}` : `${g.orderType} · ${g.billKey}`}</strong>
                  {g.orders.length > 1 && <span className="badge badge-blue">{g.orders.length} orders</span>}
                </div>
                <span className="small muted">{g.lines.reduce((a, l) => a + l.qty, 0)} items · {g.orders.map(o => o.status).join(', ')}</span>
                <span className="total-row"><span>Subtotal</span><span>{money(computeBill({ lines: g.lines }).sub)}</span></span>
                <span className="btn btn-success btn-lg">Make bill</span>
              </Link>
            ))}
          </div>
        </section>
      </QueryState>
    </div>
  );
}
