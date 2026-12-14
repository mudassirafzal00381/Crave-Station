// Row ↔ domain conversion. Rows hold rupees (NUMERIC) and loose JSON; the
// domain holds integer paisa and checked shapes. Pure functions (tested).
import type { Json, Tables } from '../lib/database.types';
import { toPaisa, toRupees } from '../lib/money';
import type {
  Adjustment, Bill, BillStatus, Cancellation, CashierReportRow, DayFigures, Deal, DealComponent, DiningTable, MenuItem,
  Modifier, Order, OrderLine, OrderStatus, OrderType, Payment, PaymentMethod, Variant,
} from './types';
import { ORDER_TYPES, PAYMENT_METHODS } from './types';

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));
const isObj = (v: unknown): v is { [k: string]: unknown } => !!v && typeof v === 'object' && !Array.isArray(v);

export function orderTypeOf(v: unknown): OrderType {
  return ORDER_TYPES.includes(v as OrderType) ? (v as OrderType) : 'Dine-in';
}

const STATUSES: OrderStatus[] = ['pending', 'confirmed', 'preparing', 'ready', 'completed', 'rejected', 'cancelled'];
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
  if (l.choices?.length) out.choices = l.choices.map(c => ({ componentId: c.componentId, itemId: c.itemId }));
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
    variants: variantsFromJson(r.variants), priceTbd: !!r.price_tbd, favourite: !!r.favourite, updatedAt: r.updated_at,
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
    priceTbd: !!r.price_tbd, favourite: !!r.favourite, components: components.filter(c => c.dealId === Number(r.id)), updatedAt: r.updated_at,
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
    billId: r.bill_id, createdAt: r.created_at ?? '', updatedAt: r.updated_at,
  };
}

const methodOf = (v: unknown): PaymentMethod => (PAYMENT_METHODS.includes(v as PaymentMethod) ? (v as PaymentMethod) : 'cash');

export function billFromRow(r: Tables<'bill_list'>): Bill {
  return {
    id: r.id ?? '', invoiceNo: r.invoice_no ?? '', deviceNo: r.device_no ?? '', businessDate: r.business_date ?? '', orderType: orderTypeOf(r.order_type),
    tableId: r.table_id == null ? null : Number(r.table_id), orderIds: r.order_ids ?? [], lines: linesFromJson(r.items),
    subtotal: toPaisa(r.subtotal), discount: toPaisa(r.discount),
    serviceChargePercent: Number(r.service_charge_percent) || 0, serviceCharge: toPaisa(r.service_charge),
    taxPercent: Number(r.tax_percent) || 0, tax: toPaisa(r.tax), perHead: toPaisa(r.per_head),
    deliveryCharge: toPaisa(r.delivery_charge), total: toPaisa(r.total),
    customerPhone: r.customer_phone ?? '', customerAddress: r.customer_address ?? '', cashier: r.cashier_name ?? '',
    createdAt: r.created_at ?? '', status: (r.status ?? 'open') as BillStatus, paidTotal: toPaisa(r.paid_total),
    refundedTotal: toPaisa(r.refunded_total), methods: (r.methods ?? []).map(methodOf),
  };
}

export function paymentFromRow(r: Tables<'payments'>): Payment {
  return {
    id: r.id, method: methodOf(r.method), amount: toPaisa(r.amount), tendered: r.tendered == null ? null : toPaisa(r.tendered),
    reference: r.reference, receivedBy: r.received_by_name, createdAt: r.created_at,
  };
}

export function adjustmentFromRow(r: Tables<'bill_adjustments'>): Adjustment {
  return {
    id: r.id, type: r.type as Adjustment['type'], amount: toPaisa(r.amount), percent: Number(r.percent) || 0,
    reasonCode: r.reason_code, reasonText: r.reason_text, requestedBy: r.requested_by_name, approvedBy: r.approved_by_name,
    createdAt: r.created_at,
  };
}

export function cancellationFromRow(r: Tables<'order_cancellations'>): Cancellation {
  return {
    id: r.id, orderId: r.order_id, itemName: r.item_name, qty: Number(r.qty), amount: toPaisa(r.amount),
    kitchenStarted: r.kitchen_started, wholeOrder: r.whole_order, reasonCode: r.reason_code, reasonText: r.reason_text,
    cancelledBy: r.cancelled_by_name, approvedBy: r.approved_by_name, createdAt: r.created_at,
  };
}

/** day_summary() result or a day_closes row (same column names). */
export function dayFromJson(j: unknown): DayFigures {
  const r = isObj(j) ? j : {};
  const n = (k: string) => Number(r[k]) || 0;
  const pay = isObj(r.payments) ? r.payments : {};
  return {
    businessDate: str(r.business_date), billsCount: n('bills_count'), openBills: n('open_bills'), subtotal: toPaisa(r.subtotal),
    discounts: toPaisa(r.discounts), serviceCharge: toPaisa(r.service_charge), tax: toPaisa(r.tax), otherCharges: toPaisa(r.other_charges),
    netSales: toPaisa(r.net_sales), refundsCount: n('refunds_count'), refundsTotal: toPaisa(r.refunds_total),
    voidsCount: n('voids_count'), voidsTotal: toPaisa(r.voids_total), cancelledCount: n('cancelled_count'),
    cancelledTotal: toPaisa(r.cancelled_total), expectedCash: toPaisa(r.expected_cash),
    payments: PAYMENT_METHODS.filter(k => pay[k] != null).map(k => ({ method: k, amount: toPaisa(pay[k]) })),
    closed: r.closed === true || r.closed_by_name != null, closedBy: str(r.closed_by_name), note: str(r.note),
  };
}

export function cashierReportFromRow(r: Tables<'report_cashier_adjustments'>): CashierReportRow {
  return {
    date: r.business_date ?? '', userId: r.user_id, userName: r.user_name ?? '', voids: r.voids_count ?? 0, voidsTotal: toPaisa(r.voids_total),
    refunds: r.refunds_count ?? 0, refundsTotal: toPaisa(r.refunds_total), discounts: r.discounts_count ?? 0,
    discountsTotal: toPaisa(r.discounts_total), cancelled: r.cancelled_count ?? 0, cancelledTotal: toPaisa(r.cancelled_total),
  };
}

/** "Table 3", "Takeaway", "Delivery" */
export function orderLabel(o: Pick<Order, 'orderType' | 'tableId'>): string {
  return o.orderType === 'Dine-in' ? `Table ${o.tableId ?? ''}` : o.orderType;
}
