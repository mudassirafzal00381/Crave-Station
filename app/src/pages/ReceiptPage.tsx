import { useMemo } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useSale } from '../data/queries';
import { dateTimeText } from '../lib/businessDate';
import { printHtml } from '../lib/print';
import { buildReceiptHtml } from '../lib/receipt';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { QueryState } from '../ui/QueryState';
import { toastError } from '../ui/toast';

/**
 * Receipt of a recorded sale. Shown right after settling; opened again from
 * Billing → Recent receipts it is marked DUPLICATE.
 */
export function ReceiptPage() {
  const { saleId = '' } = useParams();
  const loc = useLocation();
  const state = (loc.state ?? {}) as { fresh?: boolean; cashReceived?: number };
  const sale = useSale(saleId);
  const brand = useBrand();
  const s = sale.data;
  const html = useMemo(() => {
    if (!s) return '';
    const created = s.createdAt ? new Date(s.createdAt) : new Date();
    return buildReceiptHtml({
      brand, duplicate: !state.fresh, reprintedAt: dateTimeText(new Date(), brand.timezone),
      logoUrl: brand.logo.startsWith('https://') ? brand.logo : undefined,
      bill: {
        invoiceNo: s.invoiceNo, dateText: dateTimeText(created, brand.timezone), orderType: s.orderType, table: s.tableId,
        cashier: s.waiter, customerPhone: s.customerPhone, customerAddress: s.customerAddress, lines: s.lines,
        discount: s.discount, perHead: s.perHead, deliveryCharge: s.deliveryCharge, payment: s.payment,
        cashReceived: state.fresh ? state.cashReceived : undefined,
        recorded: { tax: s.tax, service: s.serviceCharge, total: s.total },
      },
    });
  }, [s, brand, state.fresh, state.cashReceived]);

  return (
    <QueryState isLoading={sale.isLoading} error={sale.error}>
      {!s ? <div className="card">Receipt not found.</div> : (
        <div className="stack" style={{ alignItems: 'center' }}>
          <h1>Receipt {s.invoiceNo}</h1>
          <iframe title="Receipt preview" className="receipt-frame" sandbox="allow-same-origin" srcDoc={html} data-testid="receipt-frame" />
          <div className="row wrap" style={{ justifyContent: 'center' }}>
            <Button variant="primary" size="lg" onClick={() => void printHtml(html, 'receipt').catch(toastError)}>Print receipt</Button>
            <Link className="btn btn-ghost btn-lg" to="/tables">Tables</Link>
            <Link className="btn btn-accent btn-lg" to="/order">New order</Link>
          </div>
        </div>
      )}
    </QueryState>
  );
}
