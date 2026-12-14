// What the windows "Tables" and "Takeaway and delivery" both show of an order.
import { lateness } from '../lib/kitchen';
import { useBrand } from '../state/brand';
import { useNow } from '../ui/useNow';
import type { OpenOrders } from './useOpenOrders';

const minutes = (since: string, now: number) => {
  const m = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  return Number.isNaN(m) ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export function useOrderStates(open: OpenOrders) {
  const now = useNow(10_000);
  const { kitchenLateMinutes } = useBrand();
  const late = new Set(open.board.filter(t => lateness(t, kitchenLateMinutes, now) === 'late').map(t => t.orderId));
  const ready = new Set(open.ready.map(t => t.orderId));
  return {
    age: (since: string) => minutes(since, now),
    badges: (ids: string[]) => (
      <>
        {ids.some(i => ready.has(i)) && <span className="badge badge-green">Food ready</span>}
        {ids.some(i => late.has(i)) && <span className="badge badge-red">Late</span>}
      </>
    ),
  };
}
