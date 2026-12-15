import type { Bill, BillStatus } from '../data/types';

const LOOK: Record<BillStatus, [string, string]> = {
  open: ['Not paid', 'badge-amber'],
  paid: ['Paid', 'badge-green'],
  partially_refunded: ['Part refunded', 'badge-blue'],
  refunded: ['Refunded', 'badge-blue'],
  void: ['Void', 'badge-red'],
};

export function BillStatusBadge({ bill }: { bill: Pick<Bill, 'status' | 'paidTotal'> }) {
  const [text, cls] = bill.status === 'open' && bill.paidTotal > 0 ? ['Partly paid', 'badge-amber'] : LOOK[bill.status];
  return <span className={`badge ${cls}`} data-testid="bill-status">{text}</span>;
}
