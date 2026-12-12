import { useMutation, useQueryClient } from '@tanstack/react-query';
import { nextKitchenStatus, setOrderStatus } from '../data/api';
import { orderLabel } from '../data/mappers';
import { keys, useOrders } from '../data/queries';
import type { Order, OrderStatus } from '../data/types';
import { dateTimeText } from '../lib/businessDate';
import { printHtml } from '../lib/print';
import { buildKotHtml } from '../lib/receipt';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { QueryState } from '../ui/QueryState';
import { toast, toastError } from '../ui/toast';

const STATUS_TEXT: Record<OrderStatus, string> = {
  pending: 'New', confirmed: 'New', preparing: 'Preparing', ready: 'Ready', completed: 'Done', rejected: 'Rejected', cancelled: 'Cancelled',
};
const ACTION_TEXT: Partial<Record<OrderStatus, string>> = { preparing: 'Start preparing', ready: 'Mark ready ✓' };

function minutesSince(iso: string): number | null {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, Math.round((Date.now() - t) / 60_000)) : null;
}

/** Kitchen tickets list: every open order, oldest first. */
export function KitchenPage() {
  const orders = useOrders();
  const brand = useBrand();
  const qc = useQueryClient();
  const move = useMutation({
    mutationFn: ({ id, status }: { id: string; status: OrderStatus }) => setOrderStatus(id, status),
    onSuccess: (_d, v) => { toast(`Order ${v.id} → ${STATUS_TEXT[v.status]}`); void qc.invalidateQueries({ queryKey: keys.orders }); },
    onError: toastError,
  });
  const reprint = (o: Order) =>
    printHtml(buildKotHtml({ brand, order: o, duplicate: true, printedAt: dateTimeText(new Date(), brand.timezone) }), 'kitchen').catch(toastError);

  const list = (orders.data ?? []).filter(o => ['pending', 'confirmed', 'preparing', 'ready'].includes(o.status));
  return (
    <div className="stack">
      <div className="row between"><h1>Kitchen tickets</h1><span className="muted">{list.length} open</span></div>
      <QueryState isLoading={orders.isLoading} error={orders.error} onRetry={() => void orders.refetch()}>
        {list.length === 0 && <div className="card center muted">No open tickets ✓</div>}
        <div className="kitchen-grid">
          {list.map(o => {
            const next = nextKitchenStatus(o.status);
            const mins = minutesSince(o.createdAt);
            return (
              <article key={o.id} className={`card ticket ${o.status}`} data-testid="kitchen-ticket" aria-label={`Ticket ${o.id}`}>
                <div className="row between">
                  <h2 style={{ margin: 0 }}>{orderLabel(o).toUpperCase()}</h2>
                  <span className={`badge ${o.status === 'ready' ? 'badge-green' : o.status === 'preparing' ? 'badge-blue' : 'badge-amber'}`}>{STATUS_TEXT[o.status]}</span>
                </div>
                <div className="tiny muted">#{o.id} · {o.time}{mins != null ? ` · ${mins} min` : ''} · {o.waiter}{o.isAddOn ? ' · ADD-ON' : ''}</div>
                {o.orderType === 'Delivery' && o.customerPhone && <div className="small">📞 {o.customerPhone}</div>}
                <div style={{ margin: '8px 0' }}>
                  {o.lines.map((l, i) => (
                    <div key={i} className="ticket-line">
                      {l.qty}× {l.name}
                      {l.modifiers?.map(m => <div key={m.name} className="mods">+ {m.name}</div>)}
                      {l.desc && <div className="mods">↳ {l.desc}</div>}
                    </div>
                  ))}
                </div>
                {o.note && <div className="banner small">⚠ {o.note}</div>}
                <div className="row" style={{ marginTop: 10 }}>
                  {next && <Button variant={next === 'ready' ? 'success' : 'primary'} size="lg" className="grow" busy={move.isPending && move.variables?.id === o.id}
                    onClick={() => move.mutate({ id: o.id, status: next })}>{ACTION_TEXT[next]}</Button>}
                  <Button size="lg" onClick={() => void reprint(o)}>Print KOT</Button>
                </div>
              </article>
            );
          })}
        </div>
      </QueryState>
    </div>
  );
}
