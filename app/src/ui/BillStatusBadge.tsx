import type { BillStatus } from '../data/types';

const LOOK: Record<BillStatus, [string, string]> = {
  open: ['Not paid', 'badge-amber'],
  paid: ['Paid', 'badge-green'],
  partially_refunded: ['Part refunded', 'badge-blue'],
  refunded: ['Refunded', 'badge-blue'],
  void: ['Void', 'badge-red'],
};

export function BillStatusBadge({ status }: { status: BillStatus }) {
  const [text, cls] = LOOK[status];
  return <span className={`badge ${cls}`} data-testid="bill-status">{text}</span>;
}
