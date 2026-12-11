// Domain types used by the screens. Money fields are integer paisa.
export type Role = 'owner' | 'manager' | 'cashier' | 'kitchen';
export const ROLES: Role[] = ['owner', 'manager', 'cashier', 'kitchen'];

export type OrderType = 'Dine-in' | 'Takeaway' | 'Delivery';
export const ORDER_TYPES: OrderType[] = ['Dine-in', 'Takeaway', 'Delivery'];

/** Legacy order statuses (kept so the legacy screens still understand rows). */
export type OrderStatus = 'pending' | 'confirmed' | 'preparing' | 'ready' | 'completed' | 'rejected';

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
  items: string[]; priceTbd: boolean; components: DealComponent[]; updatedAt: string;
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
  createdAt: string;
  updatedAt: string;
}

export interface OpenBill { billKey: string; orderId: string; lines: OrderLine[]; time: string; addOnTickets: number; updatedAt: string }

export type PaymentMethod = 'Cash' | 'Online Payment';
export const PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'Online Payment'];

export interface Sale {
  id: string; invoiceNo: string; date: string; tableId: number | null; orderType: OrderType;
  lines: OrderLine[]; total: number; payment: string; waiter: string; discount: number;
  perHead: number; deliveryCharge: number; tax: number; serviceCharge: number;
  customerPhone: string; customerAddress: string; createdAt: string;
}

export interface Profile { userId: string; username: string; name: string; role: Role; active: boolean }
