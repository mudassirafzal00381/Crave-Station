// Reasons offered in the dropdowns. The code is stored with the void, refund,
// discount or cancellation; 'other' needs free text (the database checks it).
import type { LossKind } from '../data/purchasing';
import type { ApprovalAction, Reason } from '../data/types';

export type ReasonKind = ApprovalAction | LossKind;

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
  spoiled: 'Went bad',
  burnt: 'Burnt or badly made',
  dropped: 'Dropped or spilled',
  overproduced: 'Made too much',
  past_date: 'Past the expiry date',
  bad_storage: 'Stored badly (fridge, freezer)',
  broken_packaging: 'Broken packaging',
  delivery_damage: 'Damaged on delivery',
  duty_meal: 'Meal on duty',
  owner_guest: 'Guest of the owner',
  monthly_count: 'Regular count',
  spot_check: 'Spot check',
  entry_missing: 'An entry was forgotten',
  recipe_wrong: 'The recipe is not right',
  theft_suspected: 'Theft suspected',
  refunded_food: 'Refunded food (from bills)',
  order_cancelled: 'Cancelled after cooking (from orders)',
  other: 'Other (write the reason)',
};

export const REASONS: Record<ReasonKind, string[]> = {
  void: ['customer_left', 'wrong_items', 'wrong_table', 'duplicate', 'item_unavailable', 'other'],
  refund: ['customer_complaint', 'wrong_items', 'kitchen_mistake', 'late_delivery', 'overcharged', 'other'],
  discount: ['regular_customer', 'promotion', 'customer_complaint', 'late_delivery', 'staff_or_family', 'other'],
  cancel: ['customer_changed_mind', 'customer_left', 'wrong_items', 'item_unavailable', 'kitchen_mistake', 'other'],
  wastage: ['spoiled', 'burnt', 'dropped', 'overproduced', 'wrong_items', 'other'],
  expired: ['past_date', 'bad_storage', 'other'],
  damaged: ['broken_packaging', 'delivery_damage', 'dropped', 'bad_storage', 'other'],
  staff_meal: ['duty_meal', 'overproduced', 'other'],
  complimentary: ['customer_complaint', 'regular_customer', 'promotion', 'owner_guest', 'other'],
  stocktake: ['monthly_count', 'spot_check', 'entry_missing', 'recipe_wrong', 'theft_suspected', 'other'],
  stock_loss: [], // the reason is asked before the approval
  withdrawal: [], // written as free text
};

export const reasonLabel = (code: string) => LABEL[code] ?? code.replace(/_/g, ' ');
export const reasonReady = (r: Reason) => !!r.code && (r.code !== 'other' || !!r.text.trim());
export const reasonText = (r: { reasonCode: string; reasonText: string }) =>
  r.reasonCode === 'other' ? r.reasonText : reasonLabel(r.reasonCode) + (r.reasonText ? ` — ${r.reasonText}` : '');
