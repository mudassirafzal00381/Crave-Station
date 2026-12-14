// Orders the kitchen has finished. ReadyWatch runs behind every selling screen:
// a sound and a message for each new one, and a warning when a kitchen ticket
// did not print. ReadyOrders is the list in the kitchen drawer.
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { serveOrder } from '../data/kitchen';
import { keys, useKitchenBoard, usePrintProblems } from '../data/queries';
import type { OrderType } from '../data/types';
import { readyOrders, ticketTitle, type Ticket } from '../lib/kitchen';
import { chime } from '../lib/sound';
import { Button } from './Button';
import { toast, toastError } from './toast';

const DONE: Record<OrderType, string> = { 'Dine-in': 'Served ✓', Takeaway: 'Handed over ✓', Delivery: 'Sent out ✓' };

export function ReadyWatch() {
  const board = useKitchenBoard();
  const problems = usePrintProblems().data ?? [];
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!board.data) return;
    const now = readyOrders(board.data);
    const fresh = known.current ? now.filter(t => !known.current!.has(t.orderId)) : [];
    known.current = new Set(now.map(t => t.orderId));
    if (!fresh.length) return;
    chime('ready');
    for (const t of fresh) toast(`${ticketTitle(t)} is ready`);
  }, [board.data]);
  if (!problems.length) return null;
  return (
    <div className="error-box row between wrap" role="alert" data-testid="print-problem">
      <span className="grow"><strong>{problems.length} kitchen ticket{problems.length > 1 ? 's' : ''} not printed.</strong> Check the paper, cable and power of the kitchen printer. It is tried again every minute.</span>
      <Link className="btn" to="/kitchen/tickets">Show</Link>
    </div>
  );
}

export function ReadyOrders({ ready }: { ready: Ticket[] }) {
  const qc = useQueryClient();
  const serve = useMutation({ mutationFn: serveOrder, onError: toastError, onSettled: () => qc.invalidateQueries({ queryKey: keys.kitchen }) });
  return (
    <section className="stack" aria-label="Ready orders">
      <h3>Ready to hand out ({ready.length})</h3>
      {!ready.length && <p className="muted">Nothing is waiting.</p>}
      {ready.map(t => (
        <div key={t.orderId} className="ready-order" data-testid="ready-order">
          <span className="grow"><strong>{ticketTitle(t)}</strong>{t.customerPhone && <span> {t.customerPhone}</span>}</span>
          <Button variant="success" busy={serve.isPending && serve.variables === t.orderId} aria-label={`${ticketTitle(t)}: ${DONE[t.orderType]}`}
            onClick={() => serve.mutate(t.orderId)}>{DONE[t.orderType]}</Button>
        </div>
      ))}
    </section>
  );
}
