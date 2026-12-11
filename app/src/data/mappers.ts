// Row ↔ domain conversion. Rows hold rupees (NUMERIC) and loose JSON; the
// domain holds integer paisa and checked shapes. Pure functions (tested).
import type { Json, Tables } from '../lib/database.types';
import { toPaisa, toRupees } from '../lib/money';
import type {
  Deal, DealComponent, DiningTable, MenuItem, Modifier, OpenBill, Order, OrderLine, OrderStatus,
  OrderType, Sale, Variant,
} from './types';
import { ORDER_TYPES } from './types';

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));
const isObj = (v: unknown): v is { [k: string]: unknown } => !!v && typeof v === 'object' && !Array.isArray(v);

export function orderTypeOf(v: unknown): OrderType {
  return ORDER_TYPES.includes(v as OrderType) ? (v as OrderType) : 'Dine-in';
}

const STATUSES: OrderStatus[] = ['pending', 'confirmed', 'preparing', 'ready', 'completed', 'rejected'];
export function statusOf(v: unknown): OrderStatus {
  return STATUSES.includes(v as OrderStatus) ? (v as OrderStatus) : 'pending';
}

function modifierFromJson(m: unknown): Modifier | null {
  if (!isObj(m) || !m.name) return null;
  return { group: m.group == null ? undefined : str(m.group), name: str(m.name), price: toPaisa(m.price) };
}

/** One stored line (rupees) → domain line (paisa). Bad entries → null. */
export function lineFromJson(j: unknown): OrderLine | null {
  if (!isObj(j) || !j.name) return null;
  const qty = Number(j.qty);
  const line: OrderLine = { name: str(j.name), qty: Number.isFinite(qty) && qty > 0 ? qty : 1, price: toPaisa(j.price) };
  if (j.desc) line.desc = str(j.desc);
  if (j.itemId != null && Number.isFinite(Number(j.itemId))) line.itemId = Number(j.itemId);
  if (j.dealId != null && Number.isFinite(Number(j.dealId))) line.dealId = Number(j.dealId);
  if (j.size) line.size = str(j.size);
  const mods = Array.isArray(j.modifiers) ? j.modifiers.map(modifierFromJson).filter((m): m is Modifier => !!m) : [];
  if (mods.length) line.modifiers = mods;
  return line;
}

export function linesFromJson(j: Json | null | undefined): OrderLine[] {
  return Array.isArray(j) ? j.map(lineFromJson).filter((l): l is OrderLine => !!l) : [];
}

/** Domain line → stored JSON in the legacy shape (rupees), see orderLineFromCart(). */
export function lineToJson(l: OrderLine): Json {
  const out: { [k: string]: Json } = { name: l.name, qty: l.qty, price: toRupees(l.price), desc: l.desc ?? '' };
  if (l.itemId != null) out.itemId = l.itemId;
  if (l.dealId != null) out.dealId = l.dealId;
  if (l.size) out.size = l.size;
  if (l.modifiers?.length) {
    out.modifiers = l.modifiers.map(m => ({ group: m.group ?? '', name: m.name, price: toRupees(m.price) }));
  }
  return out;
}

export function variantsFromJson(j: Json | null): Variant[] {
  if (!Array.isArray(j)) return [];
  return j.flatMap(v => (isObj(v) && v.label ? [{ code: str(v.code), label: str(v.label), price: toPaisa(v.price) }] : []));
}

export function variantsToJson(vs: Variant[]): Json {
  return vs.map(v => ({ code: v.code, label: v.label, price: toRupees(v.price) }));
}

export function menuItemFromRow(r: Tables<'menu_items'>): MenuItem {
  return {
    id: Number(r.id), name: r.name, category: r.cat ?? '', price: toPaisa(r.price), salePrice: toPaisa(r.discount),
    description: r.desc_text ?? '', img: r.img ?? '', available: r.available !== false,
    variants: variantsFromJson(r.variants), priceTbd: !!r.price_tbd, updatedAt: r.updated_at,
  };
}

/** Price the cashier charges for an item without sizes. */
export function effectivePrice(i: Pick<MenuItem, 'price' | 'salePrice'>): number {
  return i.salePrice > 0 ? i.salePrice : i.price;
}

export function dealComponentFromRow(r: Tables<'deal_components'>): DealComponent {
  return {
    id: Number(r.id), dealId: Number(r.deal_id), menuItemId: r.menu_item_id == null ? null : Number(r.menu_item_id),
    category: r.category, sizeCode: r.size_code, qty: r.qty, label: r.label, sort: r.sort, active: r.active,
  };
}

export function dealFromRow(r: Tables<'deals'>, components: DealComponent[] = []): Deal {
  return {
    id: Number(r.id), name: r.name, category: r.category ?? '', price: toPaisa(r.price), available: r.available !== false,
    items: Array.isArray(r.items) ? r.items.map(x => str(x)).filter(Boolean) : [],
    priceTbd: !!r.price_tbd, components: components.filter(c => c.dealId === Number(r.id)), updatedAt: r.updated_at,
  };
}

export function tableFromRow(r: Tables<'tables'>): DiningTable {
  return { id: Number(r.id), status: r.status ?? 'available', persons: r.persons ?? 0, seats: r.seats ?? 4, updatedAt: r.updated_at };
}

export function orderFromRow(r: Tables<'orders'>): Order {
  return {
    id: r.id, tableId: r.table_id == null ? null : Number(r.table_id), lines: linesFromJson(r.items),
    status: statusOf(r.status), note: r.note ?? '', time: r.time ?? '', waiter: r.waiter ?? '',
    isAddOn: !!r.is_add_on, total: toPaisa(r.total), orderType: orderTypeOf(r.order_type),
    customerPhone: r.customer_phone ?? '', customerAddress: r.customer_address ?? '',
    createdAt: r.created_at ?? '', updatedAt: r.updated_at,
  };
}

export function openBillFromRow(r: Tables<'unpaid_bills'>): OpenBill {
  return {
    billKey: r.bill_key, orderId: r.order_id ?? '', lines: linesFromJson(r.items), time: r.time ?? '',
    addOnTickets: r.add_on_tickets ?? 0, updatedAt: r.updated_at,
  };
}

export function saleFromRow(r: Tables<'sales_ledger'>): Sale {
  return {
    id: r.id, invoiceNo: r.invoice_no || r.id, date: r.date ?? '', tableId: r.table_id == null ? null : Number(r.table_id),
    orderType: orderTypeOf(r.order_type), lines: linesFromJson(r.items), total: toPaisa(r.total),
    payment: r.payment ?? 'Cash', waiter: r.waiter ?? '', discount: toPaisa(r.discount), perHead: toPaisa(r.per_head),
    deliveryCharge: toPaisa(r.delivery_charge), tax: toPaisa(r.tax), serviceCharge: toPaisa(r.service_charge),
    customerPhone: r.customer_phone ?? '', customerAddress: r.customer_address ?? '', createdAt: r.created_at ?? '',
  };
}

/** "Table 3", "Takeaway", "Delivery" */
export function orderLabel(o: Pick<Order, 'orderType' | 'tableId'>): string {
  return o.orderType === 'Dine-in' ? `Table ${o.tableId ?? ''}` : o.orderType;
}
