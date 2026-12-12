// Runs behind every screen: listens for kitchen changes, and prints the waiting
// kitchen tickets when this PC was chosen for that.
import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { claimPapers, finishPaper, watchKitchen } from '../data/kitchen';
import { keys, LIVE_MS } from '../data/queries';
import type { Brand } from '../lib/brand';
import { kitchenHtml, kitchenTarget } from '../lib/kitchenPrint';
import { kitchenQueue, printHtml } from '../lib/print';
import { useBrand } from '../state/brand';
import { toastError } from './toast';

// One after the other, so that an order never comes out after its CANCEL ticket.
let line: Promise<unknown> = Promise.resolve();

async function printWaiting(brand: Brand): Promise<number> {
  const queue = kitchenQueue.get();
  if (!queue) return 0;
  const papers = await claimPapers(queue.after, queue.skip);
  for (const p of papers) {
    let error = '';
    try {
      await printHtml(kitchenHtml(p, brand), kitchenTarget(p));
    } catch (e) {
      error = (e as Error).message || 'The printer did not print';
      toastError(e);
    }
    // No answer reaches the database: the ticket comes out again, marked DUPLICATE.
    await finishPaper(p.id, error).catch(() => undefined);
  }
  return papers.length;
}

export function KitchenLive() {
  const qc = useQueryClient();
  const brand = useBrand();
  useEffect(() => watchKitchen(qc, keys.kitchen, keys.orders), [qc]);
  useQuery({
    queryKey: [...keys.kitchen, 'queue'],
    queryFn: () => {
      const run = line.then(() => printWaiting(brand));
      line = run.catch(() => undefined);
      return run;
    },
    refetchInterval: LIVE_MS, refetchIntervalInBackground: true, staleTime: 0,
  });
  return null;
}
