// What the kitchen is doing, beside the order screen: ready orders on top, then
// every open ticket, oldest first.
import { sortTickets } from '../lib/kitchen';
import { useBrand } from '../state/brand';
import { Drawer } from '../ui/Drawer';
import { ReadyOrders } from '../ui/ReadyOrders';
import { TicketCard } from '../ui/TicketCard';
import { useNow } from '../ui/useNow';
import type { OpenOrders } from './useOpenOrders';

export function KitchenDrawer({ open, onClose }: { open: OpenOrders; onClose: () => void }) {
  const now = useNow();
  const { kitchenLateMinutes } = useBrand();
  const cooking = sortTickets(open.board.filter(t => t.status !== 'ready'));
  return (
    <Drawer title="Kitchen" side="right" onClose={onClose}>
      <div className="stack">
        <ReadyOrders ready={open.ready} />
        <h3>In the kitchen ({cooking.length})</h3>
        {!cooking.length && <p className="muted">No open tickets ✓</p>}
        <div className="kitchen-grid">{cooking.map(t => <TicketCard key={t.id} t={t} now={now} lateMinutes={kitchenLateMinutes} />)}</div>
      </div>
    </Drawer>
  );
}
