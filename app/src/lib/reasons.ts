// Reasons offered in the dropdowns. The code is stored with the void, refund,
// discount or cancellation; 'other' needs free text (the database checks it).
import type { ApprovalAction, Reason } from '../data/types';

const LABEL: Record<string, string> = {
  customer_left: 'Customer left',
  customer_changed_mind: 'Customer changed mind',
  customer_complaint: 'Customer complaint',
  wrong_items: 'Wrong items entered',
  wrong_table: 'Wrong table or order type',
  kitchen_mistake: 'Kitchen mistake',
  item_unavailable: 'Item not available',
  duplicate: 'Entered twice',
  late_delivery: 'Late delivery',
  overcharged: 'Charged too much',
  regular_customer: 'Regular customer',
  promotion: 'Promotion / offer',
  staff_or_family: 'Staff or family',
  imported: 'Imported from the old system',
  other: 'Other (write the reason)',
};

export const REASONS: Record<ApprovalAction, string[]> = {
  void: ['customer_left', 'wrong_items', 'wrong_table', 'duplicate', 'item_unavailable', 'other'],
  refund: ['customer_complaint', 'wrong_items', 'kitchen_mistake', 'late_delivery', 'overcharged', 'other'],
  discount: ['regular_customer', 'promotion', 'customer_complaint', 'late_delivery', 'staff_or_family', 'other'],
  cancel: ['customer_changed_mind', 'customer_left', 'wrong_items', 'item_unavailable', 'kitchen_mistake', 'other'],
};

export const reasonLabel = (code: string) => LABEL[code] ?? code.replace(/_/g, ' ');
export const reasonReady = (r: Reason) => !!r.code && (r.code !== 'other' || !!r.text.trim());
export const reasonText = (r: { reasonCode: string; reasonText: string }) =>
  r.reasonCode === 'other' ? r.reasonText : reasonLabel(r.reasonCode) + (r.reasonText ? ` — ${r.reasonText}` : '');
