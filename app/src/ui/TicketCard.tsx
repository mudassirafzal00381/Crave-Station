// One kitchen ticket with its buttons: on the kitchen screen and in the kitchen drawer of the till.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { moveTicket, reprint } from '../data/kitchen';
import { keys } from '../data/queries';
import { elapsed, lateness, nextStatus, type Ticket, type TicketStatus } from '../lib/kitchen';
import { Button } from './Button';
import { toast, toastError } from './toast';

const STATUS: Record<TicketStatus, [text: string, badge: string]> = {
  new: ['New', 'badge-amber'], preparing: ['Preparing', 'badge-blue'], ready: ['Ready', 'badge-green'], served: ['Served', ''], cancelled: ['CANCELLED', 'badge-red'],
};
const ACTION: Partial<Record<TicketStatus, string>> = { new: 'Start preparing', preparing: 'Mark ready ✓', ready: 'Served ✓', cancelled: 'OK, seen' };

export function TicketCard({ t, now, lateMinutes }: { t: Ticket; now: number; lateMinutes: number }) {
  const qc = useQueryClient();
  const move = useMutation({
    mutationFn: () => moveTicket(t.id, nextStatus(t.status)!),
    onError: toastError,
    onSettled: () => qc.invalidateQueries({ queryKey: keys.kitchen }),
  });
  const again = useMutation({ mutationFn: () => reprint(t.id, null, false), onSuccess: () => toast('Sent to the kitchen printer (DUPLICATE)'), onError: toastError });
  const late = lateness(t, lateMinutes, now);
  const [text, badge] = STATUS[t.status];
  return (
    <article className={`card ticket ${t.status} ${late}`} data-testid="kitchen-ticket" data-late={late} aria-label={`Order ${t.dayNo}${t.stationName ? ` ${t.stationName}` : ''}`}>
      <div className="row between">
        <h2 style={{ margin: 0 }}>{t.orderType === 'Dine-in' ? `TABLE ${t.tableId ?? ''}` : t.orderType.toUpperCase()}</h2>
        <span className="ticket-time" aria-label="Waiting time">{elapsed(t.since, now)}</span>
      </div>
      <div className="row wrap small" style={{ gap: 6 }}>
        <span className={`badge ${badge}`}>{text}</span>
        <strong>#{t.dayNo}</strong>
        {t.stationName && <span className="badge">{t.stationName}</span>}
        {t.isAddOn && <span className="badge badge-amber">ADD-ON</span>}
        {late === 'late' && <span className="badge badge-red">LATE</span>}
        <span className="muted">{t.waiter}</span>
      </div>
      {(t.customerPhone || t.customerAddress) && <div className="small">{[t.customerPhone, t.customerAddress].filter(Boolean).join(' · ')}</div>}
      <div style={{ margin: '8px 0' }}>
        {t.lines.map((l, i) => {
          const gone = l.cancelled ?? 0;
          return (
            <div key={i} className="ticket-line">
              {l.qty > gone && <div>{l.qty - gone}× {l.name}</div>}
              {gone > 0 && <div className="ticket-cancelled"><s>{gone}× {l.name}</s> CANCELLED</div>}
              {l.qty > gone && l.modifiers.map(m => <div key={m} className="mods">+ {m}</div>)}
              {l.qty > gone && l.details && <div className="mods">↳ {l.details}</div>}
            </div>
          );
        })}
      </div>
      {t.note && <div className="banner small"><strong>Note:</strong> {t.note}</div>}
      <div className="row" style={{ marginTop: 10 }}>
        <Button variant={t.status === 'new' ? 'primary' : t.status === 'cancelled' ? 'danger' : 'success'} size="lg" className="grow" busy={move.isPending} onClick={() => move.mutate()}>{ACTION[t.status]}</Button>
        {t.status !== 'cancelled' && <Button size="lg" busy={again.isPending} onClick={() => again.mutate()}>Print again</Button>}
      </div>
    </article>
  );
}
