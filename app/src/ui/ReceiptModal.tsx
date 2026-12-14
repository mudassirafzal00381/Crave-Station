import { useMemo } from 'react';
import { billNumber } from '../data/local';
import type { BillDetail } from '../data/types';
import { dateTimeText } from '../lib/businessDate';
import { printHtml } from '../lib/print';
import { billHtml } from '../lib/receipt';
import { useBrand } from '../state/brand';
import { Button } from './Button';
import { Modal } from './Modal';
import { toastError } from './toast';

/** A receipt opened again: exactly what the paper says, marked DUPLICATE. */
export function ReceiptModal({ detail, onClose }: { detail: BillDetail; onClose: () => void }) {
  const brand = useBrand();
  const html = useMemo(() => billHtml({ brand, detail, duplicate: true, printedAt: dateTimeText(new Date(), brand.timezone) }), [brand, detail]);
  return (
    <Modal title={`Receipt ${billNumber(detail.bill)}`} onClose={onClose}
      footer={<Button variant="primary" size="lg" block onClick={() => void printHtml(html, 'receipt').catch(toastError)}>Print receipt</Button>}>
      <iframe title="Receipt preview" className="receipt-frame" sandbox="allow-same-origin" srcDoc={html} data-testid="receipt-frame" />
    </Modal>
  );
}
