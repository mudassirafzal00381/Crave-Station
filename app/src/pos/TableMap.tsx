// The tables with their state in colour and words, and the open takeaway and
// delivery orders. One tap opens the order on the order screen.
import { useTables } from '../data/queries';
import type { Bill } from '../data/types';
import { computeBill } from '../lib/bill';
import { lateness } from '../lib/kitchen';
import { useBrand } from '../state/brand';
import { placeKey, useCart, type Place } from '../state/cart';
import { Drawer } from '../ui/Drawer';
import { QueryState } from '../ui/QueryState';
import { useMoney } from '../ui/money';
import { useNow } from '../ui/useNow';
import type { OpenOrders } from './useOpenOrders';

const minutes = (since: string, now: number) => {
  const m = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  return Number.isNaN(m) ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export function TableMap({ open, onPick, onPayBill, onClose }: { open: OpenOrders; onPick: (p: Place) => void; onPayBill: (b: Bill) => void; onClose: () => void }) {
  const tables = useTables();
  const money = useMoney();
  const now = useNow(10_000);
  const { kitchenLateMinutes } = useBrand();
  const parked = useCart(s => s.parked);
  const here = useCart(s => placeKey(s));
  const unsentHere = useCart(s => s.lines.length);
  const unsent = (key: string) => (key === here ? unsentHere : parked[key]?.lines.length ?? 0);
  const late = new Set(open.board.filter(t => lateness(t, kitchenLateMinutes, now) === 'late').map(t => t.orderId));
  const ready = new Set(open.ready.map(t => t.orderId));
  const others = open.groups.filter(g => g.orderType !== 'Dine-in');
  const otherBills = open.bills.filter(b => b.orderType !== 'Dine-in');

  return (
    <Drawer title="Tables and open orders" side="left" onClose={onClose}>
      <div className="stack">
        <QueryState isLoading={tables.isLoading} error={tables.error} onRetry={() => void tables.refetch()}>
          <div className="table-grid">
            {(tables.data ?? []).map(t => {
              const g = open.group(String(t.id));
              const bill = open.billOfTable(t.id);
              const state = g ? 'occupied' : bill ? 'billed' : t.status === 'occupied' ? 'occupied' : t.status === 'reserved' ? 'reserved' : 'free';
              const text = { occupied: 'Occupied', billed: 'Bill printed', reserved: 'Reserved', free: 'Free' }[state];
              const ids = g?.orders.map(o => o.id) ?? [];
              const waiting = unsent(`table ${t.id}`);
              return (
                <button key={t.id} type="button" className={`table-tile ${state}`} aria-label={`Table ${t.id}, ${text.toLowerCase()}`}
                  onClick={() => onPick({ orderType: 'Dine-in', tableId: t.id, billKey: null })}>
                  <span className="num">{t.id}</span>
                  <span className="state">{text}</span>
                  {ids.some(i => ready.has(i)) && <span className="badge badge-green">Food ready</span>}
                  {ids.some(i => late.has(i)) && <span className="badge badge-red">Late</span>}
                  {g && <span>{money(computeBill({ lines: g.lines }).sub)} · {minutes(g.orders[0]!.createdAt, now)}</span>}
                  {bill && <span>{g ? 'Bill printed: ' : ''}{money(bill.total)}</span>}
                  {waiting > 0 && <span className="badge badge-amber">{waiting} not sent</span>}
                </button>
              );
            })}
          </div>
        </QueryState>
        <h3>Takeaway and delivery</h3>
        {!others.length && !otherBills.length && <p className="muted">No open takeaway or delivery order.</p>}
        <div className="open-list">
          {others.map(g => {
            const ids = g.orders.map(o => o.id);
            return (
              <button key={g.billKey} type="button" className="open-order" data-testid="open-order" onClick={() => onPick({ orderType: g.orderType, tableId: null, billKey: g.billKey })}>
                <strong>{open.title({ orderType: g.orderType, tableId: null, orderIds: ids })}</strong>
                <span>{[g.orders[0]?.customerPhone, minutes(g.orders[0]!.createdAt, now)].filter(Boolean).join(' · ')}</span>
                {ids.some(i => ready.has(i)) && <span className="badge badge-green">Food ready</span>}
                {ids.some(i => late.has(i)) && <span className="badge badge-red">Late</span>}
                <strong className="right">{money(computeBill({ lines: g.lines }).sub)}</strong>
              </button>
            );
          })}
          {otherBills.map(b => (
            <button key={b.id} type="button" className="open-order" data-testid="unpaid-bill" onClick={() => onPayBill(b)}>
              <strong>{open.title(b)}</strong><span>{b.customerPhone}</span><span className="badge badge-blue">Bill printed, not paid</span>
              <strong className="right">{money(b.total)}</strong>
            </button>
          ))}
        </div>
      </div>
    </Drawer>
  );
}
