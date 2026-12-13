import { useMemo } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { billNumber } from '../data/local';
import { useBill } from '../data/queries';
import { dateTimeText } from '../lib/businessDate';
import { printHtml } from '../lib/print';
import { billHtml } from '../lib/receipt';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { QueryState } from '../ui/QueryState';
import { toastError } from '../ui/toast';

/** Receipt of a bill. Opened again later it is marked DUPLICATE. */
export function ReceiptPage() {
  const { billId = '' } = useParams();
  const fresh = !!(useLocation().state as { fresh?: boolean } | null)?.fresh;
  const detail = useBill(billId);
  const brand = useBrand();
  const d = detail.data;
  const html = useMemo(() => (d ? billHtml({ brand, detail: d, duplicate: !fresh, printedAt: dateTimeText(new Date(), brand.timezone) }) : ''), [d, brand, fresh]);

  return (
    <QueryState isLoading={detail.isLoading} error={detail.error} onRetry={() => void detail.refetch()}>
      {!d ? <div className="card">Receipt not found.</div> : (
        <div className="stack" style={{ alignItems: 'center' }}>
          <h1>Receipt {billNumber(d.bill)}</h1>
          <iframe title="Receipt preview" className="receipt-frame" sandbox="allow-same-origin" srcDoc={html} data-testid="receipt-frame" />
          <div className="row wrap" style={{ justifyContent: 'center' }}>
            <Button variant="primary" size="lg" onClick={() => void printHtml(html, 'receipt').catch(toastError)}>Print receipt</Button>
            <Link className="btn btn-ghost btn-lg" to={`/bills/${d.bill.id}`}>Bill details</Link>
            <Link className="btn btn-ghost btn-lg" to="/tables">Tables</Link>
            <Link className="btn btn-accent btn-lg" to="/order">New order</Link>
          </div>
        </div>
      )}
    </QueryState>
  );
}
