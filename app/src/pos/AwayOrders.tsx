// The open takeaway and delivery orders, most of the business of the shop. A
// card says what was ordered, for a delivery also the phone number and the
// address, so the cashier finds the order of the customer at the counter.
import { billNumber } from '../data/local';
import type { Bill, OrderLine } from '../data/types';
import { computeBill } from '../lib/bill';
import type { Place } from '../state/cart';
import { Drawer } from '../ui/Drawer';
import { useMoney } from '../ui/money';
import { useOrderStates } from './orderStates';
import type { OpenOrders } from './useOpenOrders';

const SHOWN = 8;
function Items({ lines }: { lines: OrderLine[] }) {
  const more = lines.length - SHOWN;
  return (
    <span className="away-items">
      {lines.slice(0, more > 0 ? SHOWN : undefined).map((l, i) => <span key={i} dir="auto"><strong>{l.qty}×</strong> {l.name}</span>)}
      {more > 0 && <span className="muted">and {more} more</span>}
    </span>
  );
}

const Customer = ({ phone, address }: { phone: string; address: string }) => (phone || address ? (
  <span className="away-customer">
    {phone && <span>Phone: <strong>{phone}</strong></span>}
    {address && <span dir="auto">Address: <strong>{address}</strong></span>}
  </span>
) : null);

export function AwayOrders({ open, onPick, onPayBill, onClose }: { open: OpenOrders; onPick: (p: Place) => void; onPayBill: (b: Bill) => void; onClose: () => void }) {
  const money = useMoney();
  const { age, badges } = useOrderStates(open);
  const kinds = (['Takeaway', 'Delivery'] as const).map(type => {
    const groups = open.groups.filter(g => g.orderType === type), bills = open.bills.filter(b => b.orderType === type);
    return { type, groups, bills, count: groups.length + bills.length };
  });
  return (
    <Drawer title="Takeaway and delivery" side="left" onClose={onClose}>
      <nav className="jump" aria-label="Jump to">
        {kinds.map(({ type, count }) => (
          <button key={type} type="button" className="btn" aria-label={`Show ${type}, ${count} open`}
            onClick={() => document.getElementById(`open-${type}`)?.scrollIntoView({ block: 'start' })}>{type} <span className="badge">{count}</span></button>
        ))}
      </nav>
      <div className="away-grid">
        {kinds.map(({ type, groups, bills, count }) => (
          <section key={type} id={`open-${type}`} className={`away ${type.toLowerCase()}`} aria-label={`${type} orders`}>
            <h3>{type} <span className="badge">{count}</span></h3>
            {!count && <p className="muted">No open {type.toLowerCase()} order.</p>}
            {groups.map(g => {
              const ids = g.orders.map(o => o.id);
              const first = g.orders[0]!;
              return (
                <button key={g.billKey} type="button" className="away-order" data-testid="open-order" onClick={() => onPick({ orderType: type, tableId: null, billKey: g.billKey })}>
                  <span className="row between"><strong className="title">{open.title({ orderType: type, tableId: null, orderIds: ids })}</strong><strong className="title price">{money(computeBill({ lines: g.lines }).sub)}</strong></span>
                  <Customer phone={first.customerPhone} address={first.customerAddress} />
                  <Items lines={g.lines} />
                  <span className="row wrap"><span className="muted">{age(first.createdAt)}</span>{badges(ids)}</span>
                </button>
              );
            })}
            {bills.map(b => (
              <button key={b.id} type="button" className="away-order" data-testid="unpaid-bill" onClick={() => onPayBill(b)}>
                <span className="row between"><strong className="title">{open.title(b)}</strong><strong className="title price">{money(b.total - b.paidTotal)}</strong></span>
                <Customer phone={b.customerPhone} address={b.customerAddress} />
                <Items lines={b.lines} />
                <span className="row wrap"><span className="muted">Bill {billNumber(b)}</span><span className="badge badge-blue">{b.paidTotal > 0 ? 'Partly paid, this is left' : 'Bill printed, not paid'}</span></span>
              </button>
            ))}
          </section>
        ))}
      </div>
    </Drawer>
  );
}
