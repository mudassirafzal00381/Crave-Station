// The tables with their state in colour and words. One tap opens the table on
// the order screen.
import { useTables } from '../data/queries';
import { computeBill } from '../lib/bill';
import { placeKey, useCart, type Place } from '../state/cart';
import { Drawer } from '../ui/Drawer';
import { QueryState } from '../ui/QueryState';
import { useMoney } from '../ui/money';
import { useOrderStates } from './orderStates';
import type { OpenOrders } from './useOpenOrders';

export function TableMap({ open, onPick, onClose }: { open: OpenOrders; onPick: (p: Place) => void; onClose: () => void }) {
  const tables = useTables();
  const money = useMoney();
  const { age, badges } = useOrderStates(open);
  const parked = useCart(s => s.parked);
  const here = useCart(s => placeKey(s));
  const unsentHere = useCart(s => s.lines.length);
  const unsent = (key: string) => (key === here ? unsentHere : parked[key]?.lines.length ?? 0);

  return (
    <Drawer title="Tables" side="left" onClose={onClose}>
      <QueryState isLoading={tables.isLoading} error={tables.error} onRetry={() => void tables.refetch()}>
        <div className="table-grid">
          {(tables.data ?? []).map(t => {
            const g = open.group(String(t.id));
            const bill = open.billOfTable(t.id);
            const state = g ? 'occupied' : bill ? 'billed' : t.status === 'occupied' ? 'occupied' : t.status === 'reserved' ? 'reserved' : 'free';
            const text = { occupied: 'Occupied', billed: 'Bill printed', reserved: 'Reserved', free: 'Free' }[state];
            const waiting = unsent(`table ${t.id}`);
            return (
              <button key={t.id} type="button" className={`table-tile ${state}`} aria-label={`Table ${t.id}, ${text.toLowerCase()}`}
                onClick={() => onPick({ orderType: 'Dine-in', tableId: t.id, billKey: null })}>
                <span>Table {t.id} <span className="state">{text}</span></span>
                {badges(g?.orders.map(o => o.id) ?? [])}
                {g && <span>{money(computeBill({ lines: g.lines }).sub)} · {age(g.orders[0]!.createdAt)}</span>}
                {bill && <span>{bill.paidTotal > 0 ? 'Left to pay: ' : g ? 'Bill printed: ' : ''}{money(bill.total - bill.paidTotal)}</span>}
                {waiting > 0 && <span className="badge badge-amber">{waiting} not sent</span>}
              </button>
            );
          })}
        </div>
      </QueryState>
    </Drawer>
  );
}
