// Domain types used by the screens. Money fields are integer paisa.
export type Role = 'owner' | 'manager' | 'cashier' | 'kitchen';
export const ROLES: Role[] = ['owner', 'manager', 'cashier', 'kitchen'];

export type OrderType = 'Dine-in' | 'Takeaway' | 'Delivery';
export const ORDER_TYPES: OrderType[] = ['Dine-in', 'Takeaway', 'Delivery'];

/** Legacy order statuses (kept so the legacy screens still understand rows). */
export type OrderStatus = 'pending' | 'confirmed' | 'preparing' | 'ready' | 'completed' | 'rejected' | 'cancelled';

export interface Modifier { group?: string; name: string; price: number }

export interface OrderLine {
  name: string;
  qty: number;
  price: number;         // unit price incl. modifiers, paisa
  desc?: string;
  itemId?: number;
  dealId?: number;
  size?: string;         // size label, e.g. 'Large 12"'
  modifiers?: Modifier[];
  /** Deals: the item chosen for each piece of a part like "any Large pizza"; null = not on the list. */
  choices?: { componentId: number; itemId: number | null }[];
  /** Typed by the cashier for this line; joined to desc when the order is sent. */
  note?: string;
}

export interface Variant { code: string; label: string; price: number }

export interface Category { id: number; name: string }

export interface MenuItem {
  id: number;
  name: string;
  category: string;
  price: number;          // paisa
  salePrice: number;      // paisa; legacy `discount` column = discounted price, 0 = none
  description: string;
  img: string;
  available: boolean;
  variants: Variant[];
  priceTbd: boolean;
  /** Marked with a star: in the first group of the order screen. */
  favourite: boolean;
  updatedAt: string;
}

export interface MenuSize { code: string; label: string; inches: number | null; sort: number; active: boolean }

export interface ModifierOption {
  id: number; groupId: number; name: string; sort: number; active: boolean; priceTbd: boolean;
  prices: Record<string, number>;  // size code ('' = no size) → paisa
}

export interface ModifierGroup {
  id: number; name: string; minSelect: number; maxSelect: number; categories: string[];
  sort: number; active: boolean; options: ModifierOption[];
}

export interface DealComponent {
  id: number; dealId: number; menuItemId: number | null; category: string | null;
  sizeCode: string | null; qty: number; label: string; sort: number; active: boolean;
}

export interface Deal {
  id: number; name: string; category: string; price: number; available: boolean;
  items: string[]; priceTbd: boolean; favourite: boolean; components: DealComponent[]; updatedAt: string;
}

export interface MenuData {
  categories: Category[];
  items: MenuItem[];
  deals: Deal[];
  sizes: MenuSize[];
  modifierGroups: ModifierGroup[];
}

export interface DiningTable { id: number; status: string; persons: number; seats: number; updatedAt: string }

export interface Order {
  id: string;
  tableId: number | null;
  lines: OrderLine[];
  status: OrderStatus;
  note: string;
  time: string;
  waiter: string;
  isAddOn: boolean;
  total: number;
  orderType: OrderType;
  customerPhone: string;
  customerAddress: string;
  /** Set once the order is on a bill (printed or paid). */
  billId: string | null;
  /** Number for the kitchen when it was taken without internet: A7. */
  paperNo?: string;
  createdAt: string;
  updatedAt: string;
}

export type PaymentMethod = 'cash' | 'card' | 'online' | 'easypaisa' | 'jazzcash';
export const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'card', 'jazzcash', 'online', 'easypaisa'];
export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash', card: 'Card', jazzcash: 'JazzCash', online: 'Bank transfer', easypaisa: 'Easypaisa',
};

/** Worked out by the database from payments and adjustments, never stored. */
export type BillStatus = 'open' | 'paid' | 'partially_refunded' | 'refunded' | 'void';

/** A bill never changes after it is made; corrections are adjustments. */
export interface Bill {
  id: string;
  /** Number of the server, without gaps; '' until the bill has arrived there. */
  invoiceNo: string;
  /** Number of the device that made it: A-0012. '' on bills from before migration 0024. */
  deviceNo: string;
  businessDate: string; orderType: OrderType; tableId: number | null; orderIds: string[];
  lines: OrderLine[]; subtotal: number; discount: number; serviceChargePercent: number; serviceCharge: number;
  taxPercent: number; tax: number; perHead: number; deliveryCharge: number; total: number;
  customerPhone: string; customerAddress: string; cashier: string; createdAt: string;
  status: BillStatus; paidTotal: number; refundedTotal: number; methods: PaymentMethod[];
}

export interface Payment {
  id: string; method: PaymentMethod; amount: number; tendered: number | null; reference: string;
  receivedBy: string; createdAt: string;
}

export interface Adjustment {
  id: string; type: 'void' | 'refund' | 'discount'; amount: number; percent: number; reasonCode: string; reasonText: string;
  requestedBy: string; approvedBy: string; createdAt: string;
}

export interface Cancellation {
  id: number; orderId: string; itemName: string; qty: number; amount: number; kitchenStarted: boolean; wholeOrder: boolean;
  reasonCode: string; reasonText: string; cancelledBy: string; approvedBy: string; createdAt: string;
}

export interface BillDetail {
  bill: Bill; payments: Payment[]; adjustments: Adjustment[]; cancellations: Cancellation[];
  /** The kitchen had started at least one of its orders. */
  kitchenStarted: boolean;
  /** Short number(s) of the day, as on the kitchen ticket: "12" or "12, 15". */
  orderNo: string;
}

/** One payment part as sent to the database. */
export interface PaymentPart { method: PaymentMethod; amount: number; tendered?: number; reference?: string }

export interface Reason { code: string; text: string }

export type ApprovalAction = 'void' | 'refund' | 'discount' | 'cancel' | 'stock_loss' | 'stocktake' | 'withdrawal';
export interface Approver { userId: string; name: string; role: Role; needsPin: boolean }

export interface DayFigures {
  businessDate: string; billsCount: number; openBills: number; subtotal: number; discounts: number; serviceCharge: number;
  tax: number; otherCharges: number; netSales: number; refundsCount: number; refundsTotal: number; voidsCount: number;
  voidsTotal: number; cancelledCount: number; cancelledTotal: number; payments: { method: PaymentMethod; amount: number }[];
  expectedCash: number; closed: boolean; closedBy: string; note: string;
}

export interface CashierReportRow {
  date: string; userId: string | null; userName: string; voids: number; voidsTotal: number; refunds: number; refundsTotal: number;
  discounts: number; discountsTotal: number; cancelled: number; cancelledTotal: number;
}

export type Permission = 'orders' | 'cash' | 'losses' | 'menu' | 'recipes' | 'purchases' | 'stock' | 'costs' | 'reports' | 'cash_review' | 'payroll' | 'staff' | 'settings' | 'owner_settings';
export interface Profile { userId: string; username: string; name: string; role: Role; active: boolean; permissions: Permission[] }
