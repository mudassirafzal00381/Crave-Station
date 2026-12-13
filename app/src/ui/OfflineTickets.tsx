// Without internet the kitchen gets no order from the server. The PC that
// prints the kitchen tickets prints it at once; any other device offers to
// print it on its own printer, and somebody carries it to the kitchen.
import { useEffect, useRef, useState } from 'react';
import { useMenu, useStations } from '../data/queries';
import { kitchenDone } from '../data/outbox';
import { orderLabel } from '../data/mappers';
import type { Order } from '../data/types';
import { kitchenHtml, kitchenTarget } from '../lib/kitchenPrint';
import { offlineTickets } from '../lib/offlineTicket';
import { kitchenQueue, printHtml } from '../lib/print';
import { useBrand } from '../state/brand';
import { Button } from './Button';
import { Modal } from './Modal';
import { useOfflineTickets } from './offlineTicketQueue';
import { toast, toastError } from './toast';

export function OfflineTickets() {
  const job = useOfflineTickets(s => s.jobs[0]);
  const done = useOfflineTickets(s => s.done);
  return job ? <TicketJob key={job.key} id={job.key} order={job.order} onDone={() => done(job.key)} /> : null;
}

function TicketJob({ id, order, onDone }: { id: string; order: Order; onDone: () => void }) {
  const brand = useBrand();
  const menu = useMenu();
  const stations = useStations();
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const ready = !!menu.data && !stations.isLoading;

  const print = async () => {
    setBusy(true);
    try {
      for (const t of offlineTickets(order, menu.data!, stations.data ?? [])) await printHtml(kitchenHtml(t, brand), kitchenTarget(t));
      await kitchenDone(id, true);
      toast(`Kitchen ticket ${order.paperNo} printed`);
      onDone();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const skip = async () => { await kitchenDone(id, false); onDone(); };

  useEffect(() => {
    if (!ready || started.current || !kitchenQueue.get()) return;
    started.current = true;
    void print();
  });

  return (
    <Modal title={`Kitchen ticket ${order.paperNo}`} onClose={() => void skip()}>
      <div className="stack">
        <p><strong>No internet: the kitchen has not received this order ({orderLabel(order)}).</strong> Print the ticket here and take it to the kitchen.</p>
        <p className="small muted">If the kitchen already has this order on its screen or on paper, do not print it again.</p>
        <Button variant="primary" size="xl" block busy={busy} disabled={!ready} onClick={() => void print()}>Print kitchen ticket</Button>
        <Button size="lg" block disabled={busy} onClick={() => void skip()}>Do not print</Button>
      </div>
    </Modal>
  );
}
