// On top of every selling screen: orders the kitchen has finished, with a sound
// and a message when a new one is ready, and kitchen tickets that did not print.
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { serveOrder } from '../data/kitchen';
import { keys, useKitchenBoard, usePrintProblems } from '../data/queries';
import type { OrderType } from '../data/types';
import { readyOrders, ticketTitle } from '../lib/kitchen';
import { chime } from '../lib/sound';
import { Button } from './Button';
import { toast, toastError } from './toast';

const DONE: Record<OrderType, string> = { 'Dine-in': 'Served ✓', Takeaway: 'Handed over ✓', Delivery: 'Sent out ✓' };

export function ReadyOrders() {
  const qc = useQueryClient();
  const board = useKitchenBoard();
  const problems = usePrintProblems().data ?? [];
  const ready = readyOrders(board.data ?? []);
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
  const serve = useMutation({ mutationFn: serveOrder, onError: toastError, onSettled: () => qc.invalidateQueries({ queryKey: keys.kitchen }) });

  return (
    <>
      {problems.length > 0 && (
        <div className="error-box row between wrap" role="alert" data-testid="print-problem" style={{ marginBottom: 12 }}>
          <span><strong>{problems.length} kitchen ticket{problems.length > 1 ? 's' : ''} not printed.</strong> Check the paper, cable and power of the kitchen printer. It is tried again every minute.</span>
          <Link className="btn" to="/kitchen/tickets">Show</Link>
        </div>
      )}
      {ready.length > 0 && (
        <section className="ready-bar" aria-label="Ready orders">
          <strong>Ready</strong>
          {ready.map(t => (
            <span key={t.orderId} className="ready-order" data-testid="ready-order">
              <span><strong>{ticketTitle(t)}</strong>{t.customerPhone && <span className="small"> {t.customerPhone}</span>}</span>
              <Button variant="success" busy={serve.isPending && serve.variables === t.orderId} aria-label={`${ticketTitle(t)}: ${DONE[t.orderType]}`}
                onClick={() => serve.mutate(t.orderId)}>{DONE[t.orderType]}</Button>
            </span>
          ))}
        </section>
      )}
    </>
  );
}
