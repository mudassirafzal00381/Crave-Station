// The paper tickets of the last day: printed or not, with a preview of exactly
// what the paper says, and the printer setup of this device.
import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { finishPaper, reprint, type PaperTicket } from '../data/kitchen';
import { keys, useKitchenPapers } from '../data/queries';
import { dateTimeText } from '../lib/businessDate';
import { ticketTitle } from '../lib/kitchen';
import { kitchenHtml, kitchenTarget } from '../lib/kitchenPrint';
import { printHtml } from '../lib/print';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { PrintersCard } from '../ui/PrintersCard';
import { QueryState } from '../ui/QueryState';
import { KitchenNav } from '../ui/SubNav';
import { toast, toastError } from '../ui/toast';

const stateOf = (p: PaperTicket): [string, string] =>
  p.printedAt ? ['Printed', 'badge-green'] : p.error ? ['Not printed', 'badge-red'] : ['Waiting', 'badge-amber'];

function Preview({ paper, onClose }: { paper: PaperTicket; onClose: () => void }) {
  const brand = useBrand();
  const qc = useQueryClient();
  const html = useMemo(() => kitchenHtml(paper, brand), [paper, brand]);
  const again = useMutation({
    mutationFn: async (here: boolean) => {
      const copy = await reprint(paper.ticketId, paper.kind === 'cancel' ? paper.id : null, here);
      if (!here) return;
      // Without an answer the kitchen printer would print it as well.
      let error = '';
      try { await printHtml(kitchenHtml(copy, brand), kitchenTarget(copy)); } catch (e) { error = (e as Error).message; throw e; } finally { await finishPaper(copy.id, error); }
    },
    onSuccess: (_d, here) => { toast(here ? 'Printed here (DUPLICATE)' : 'Sent to the kitchen printer (DUPLICATE)'); onClose(); },
    onError: toastError,
    onSettled: () => qc.invalidateQueries({ queryKey: keys.kitchen }),
  });
  return (
    <Modal title={`${paper.kind === 'cancel' ? 'CANCEL ticket' : 'Kitchen ticket'} ${ticketTitle(paper)}`} onClose={onClose}>
      <div className="stack" style={{ alignItems: 'center' }}>
        <iframe title="Ticket preview" className="receipt-frame" style={{ height: '50vh' }} sandbox="allow-same-origin" srcDoc={html} data-testid="ticket-frame" />
        {paper.error && !paper.printedAt && <div className="error-box small">{paper.error}</div>}
        <div className="row wrap" style={{ justifyContent: 'center' }}>
          <Button variant="primary" size="lg" busy={again.isPending} onClick={() => again.mutate(false)}>Print again in the kitchen</Button>
          <Button size="lg" busy={again.isPending} onClick={() => again.mutate(true)}>Print on this device</Button>
        </div>
      </div>
    </Modal>
  );
}

export function KitchenPapersPage() {
  const papers = useKitchenPapers();
  const brand = useBrand();
  const [open, setOpen] = useState<PaperTicket | null>(null);
  return (
    <div className="stack">
      <KitchenNav />
      <h1>Paper tickets</h1>
      <PrintersCard />
      <QueryState isLoading={papers.isLoading} error={papers.error} onRetry={() => void papers.refetch()}>
        {papers.data?.length === 0 && <div className="card center muted">No tickets in the last 24 hours.</div>}
        <div className="stack">
          {papers.data?.map(p => {
            const [text, badge] = stateOf(p);
            return (
              <div key={p.id} className="card row between wrap" data-testid="paper-ticket">
                <span className="grow">
                  <span className="row wrap" style={{ gap: 6 }}>
                    {p.kind === 'cancel' && <span className="badge badge-red">CANCEL</span>}
                    <strong>{ticketTitle(p)}</strong>
                    {p.stationName && <span className="badge">{p.stationName}</span>}
                    {p.duplicate && <span className="badge">DUPLICATE</span>}
                    <span className={`badge ${badge}`}>{text}</span>
                  </span>
                  <span className="small">{p.lines.map(l => `${l.qty}× ${l.name}`).join(', ')}</span><br />
                  <span className="tiny muted">{dateTimeText(new Date(p.createdAt), brand.timezone)} · {p.createdBy}{p.printedAt && p.printer ? ` · ${p.printer}` : ''}{!p.printedAt && p.error ? ` · ${p.error}` : ''}</span>
                </span>
                <Button onClick={() => setOpen(p)}>Show</Button>
              </div>
            );
          })}
        </div>
      </QueryState>
      {open && <Preview paper={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
