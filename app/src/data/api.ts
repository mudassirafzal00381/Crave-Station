// Every database read and write of the app goes through this file.
//
// Orders, bills, payments, refunds, voids and day closes are written only by
// database functions (migration 0012). The app sends what the cashier chose
// plus an idempotency key; prices, tax and totals are decided by the database.
//
// Legacy tables that are still edited directly (menu_*, deals, tables) carry the sync_guard trigger (migration 0001):
//  * INSERT must send updated_at = null for a new row.
//  * UPDATE that sends updated_at is applied only if it equals the row's
//    current value (optimistic lock); a stale write returns no row.
//  * Rows are never deleted: deleted_at marks a tombstone.
import type { Database, Json, Tables, TablesUpdate } from '../lib/database.types';
import { computeBill } from '../lib/bill';
import { deviceLabel } from '../lib/device';
import { saveSnapshot } from '../lib/localdb';
import { toPaisa, toRupees } from '../lib/money';
import { check, checkMaybe, supabase, type Db } from '../lib/supabase';
import {
  adjustmentFromRow, billFromRow, cancellationFromRow, cashierReportFromRow, dayFromJson, dealComponentFromRow, dealFromRow,
  lineToJson, menuItemFromRow, orderFromRow, paymentFromRow, tableFromRow, variantsToJson,
} from './mappers';
import type {
  ApprovalAction, Approver, Bill, BillDetail, CashierReportRow, DayFigures, DealComponent, DiningTable, MenuData, MenuItem,
  ModifierGroup, Order, OrderLine, OrderStatus, OrderType, PaymentMethod, PaymentPart, Permission, Profile, Reason, Role,
} from './types';

let db: Db = supabase;
/** Tests swap the client. */
export function setClient(c: Db): void { db = c; }
/** For the other data files (stock.ts). */
export const client = () => db;

const nowIso = () => new Date().toISOString();

/** A new idempotency key: the same key sent twice makes one order, bill or payment. */
export const newKey = () => crypto.randomUUID();

type Fn = keyof Database['public']['Functions'];
/** Calls a database function; its error text is written for the cashier. */
export async function call(fn: Fn, args: Record<string, unknown> = {}): Promise<unknown> {
  return checkMaybe(await db.rpc(fn, args as never) as { data: unknown; error: { message: string; code?: string } | null });
}

// ── Profile / settings ─────────────────────────────────────────────────────
export async function fetchProfile(userId: string): Promise<Profile | null> {
  const row = checkMaybe(await db.from('profiles').select('user_id, username, name, role, active').eq('user_id', userId).maybeSingle());
  if (!row) return null;
  // The owner is not in the table: always everything.
  const allowed = row.role === 'owner' ? [] : check(await db.from('role_permissions').select('permission').eq('role', row.role).eq('allowed', true));
  return { userId: row.user_id, username: row.username, name: row.name, role: row.role as Role, active: row.active, permissions: allowed.map(p => p.permission as Permission) };
}

export async function fetchSecuritySettings(): Promise<unknown> {
  const row = checkMaybe(await db.from('settings').select('value').eq('key', 'security').is('deleted_at', null).maybeSingle());
  return row?.value ?? null;
}

export async function fetchBrandRow(signedIn: boolean) {
  if (signedIn) return checkMaybe(await db.from('business_settings').select('*').eq('id', 1).maybeSingle());
  return checkMaybe(await db.from('business_settings').select('id, name, tagline, logo_url, theme').eq('id', 1).maybeSingle());
}

export async function saveBrandRow(row: TablesUpdate<'business_settings'>): Promise<void> {
  check(await db.from('business_settings').update(row).eq('id', 1).select('id'));
}

// ── Menu ───────────────────────────────────────────────────────────────────
export async function fetchMenu(): Promise<MenuData> {
  const [cats, items, deals, sizes, groups, options, prices, comps] = await Promise.all([
    db.from('menu_categories').select('*').is('deleted_at', null).order('id'),
    db.from('menu_items').select('*').is('deleted_at', null).order('id'),
    db.from('deals').select('*').is('deleted_at', null).order('id'),
    db.from('menu_sizes').select('*').order('sort'),
    db.from('modifier_groups').select('*').order('sort'),
    db.from('modifier_options').select('*').order('sort'),
    db.from('modifier_option_prices').select('*'),
    db.from('deal_components').select('*').order('sort'),
  ]);
  const priceMap = new Map<number, Record<string, number>>();
  for (const p of check(prices)) {
    const m = priceMap.get(p.option_id) ?? {};
    m[p.size_code] = Math.round(Number(p.price) * 100);
    priceMap.set(p.option_id, m);
  }
  const optionRows = check(options);
  const components = check(comps).map(dealComponentFromRow);
  const menu: MenuData = {
    categories: check(cats).map(c => ({ id: c.id, name: c.name })),
    items: check(items).map(menuItemFromRow),
    deals: check(deals).map(d => dealFromRow(d, components)),
    sizes: check(sizes).map(s => ({ code: s.code, label: s.label, inches: s.inches, sort: s.sort, active: s.active })),
    modifierGroups: check(groups).map(g => ({
      id: g.id, name: g.name, minSelect: g.min_select, maxSelect: g.max_select, categories: g.categories ?? [],
      sort: g.sort, active: g.active,
      options: optionRows.filter(o => o.group_id === g.id).map(o => ({
        id: o.id, groupId: o.group_id, name: o.name, sort: o.sort, active: o.active, priceTbd: o.price_tbd,
        prices: priceMap.get(o.id) ?? {},
      })),
    })),
  };
  void saveSnapshot('menu', menu);
  return menu;
}

// Menu admin (owner / manager; RLS refuses everyone else).
export async function saveCategory(c: { id?: number; name: string; oldName?: string }): Promise<void> {
  const name = c.name.trim();
  if (!name) throw new Error('Category name is required');
  if (c.id == null) {
    // A tombstoned category with the same name comes back instead of a duplicate.
    const old = checkMaybe(await db.from('menu_categories').select('id, updated_at').eq('name', name).maybeSingle());
    if (old) {
      check(await db.from('menu_categories').update({ deleted_at: null }).eq('id', old.id).select('id'));
      return;
    }
    check(await db.from('menu_categories').insert({ name, updated_at: null }).select('id'));
    return;
  }
  check(await db.from('menu_categories').update({ name }).eq('id', c.id).select('id'));
  if (c.oldName && c.oldName !== name) {
    check(await db.from('menu_items').update({ cat: name }).eq('cat', c.oldName).select('id'));
  }
}

export async function retireCategory(id: number): Promise<void> {
  check(await db.from('menu_categories').update({ deleted_at: nowIso() }).eq('id', id).select('id'));
}

export async function saveMenuItem(i: Omit<MenuItem, 'updatedAt'> & { isNew: boolean }): Promise<void> {
  const row = {
    name: i.name.trim(), cat: i.category, price: toRupees(i.price), discount: toRupees(i.salePrice),
    desc_text: i.description, img: i.img, available: i.available, variants: variantsToJson(i.variants),
    price_tbd: i.priceTbd,
  };
  if (!row.name) throw new Error('Item name is required');
  if (i.isNew) check(await db.from('menu_items').insert({ id: i.id, ...row, updated_at: null }).select('id'));
  else check(await db.from('menu_items').update(row).eq('id', i.id).select('id'));
}

export async function retireMenuItem(id: number): Promise<void> {
  check(await db.from('menu_items').update({ deleted_at: nowIso() }).eq('id', id).select('id'));
}

export async function saveSize(s: { code: string; label: string; inches: number | null; sort: number; active: boolean }, isNew: boolean) {
  const code = s.code.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,4}$/.test(code)) throw new Error('Size code: 1–4 letters or digits');
  if (isNew) check(await db.from('menu_sizes').insert({ ...s, code }).select('code'));
  else check(await db.from('menu_sizes').update({ label: s.label, inches: s.inches, sort: s.sort, active: s.active }).eq('code', code).select('code'));
}

export async function saveModifierGroup(g: Omit<ModifierGroup, 'options' | 'id'> & { id?: number }): Promise<number> {
  const row = { name: g.name.trim(), min_select: g.minSelect, max_select: g.maxSelect, categories: g.categories, sort: g.sort, active: g.active };
  if (!row.name) throw new Error('Group name is required');
  if (g.id == null) return check(await db.from('modifier_groups').insert(row).select('id').single()).id;
  check(await db.from('modifier_groups').update(row).eq('id', g.id).select('id'));
  return g.id;
}

export async function saveModifierOption(o: {
  id?: number; groupId: number; name: string; sort: number; active: boolean; priceTbd: boolean; prices: Record<string, number>;
}): Promise<void> {
  const row = { group_id: o.groupId, name: o.name.trim(), sort: o.sort, active: o.active, price_tbd: o.priceTbd };
  if (!row.name) throw new Error('Option name is required');
  const id = o.id == null
    ? check(await db.from('modifier_options').insert(row).select('id').single()).id
    : (check(await db.from('modifier_options').update(row).eq('id', o.id).select('id')), o.id);
  const priceRows = Object.entries(o.prices).map(([size_code, p]) => ({ option_id: id, size_code, price: toRupees(p) }));
  if (priceRows.length) check(await db.from('modifier_option_prices').upsert(priceRows, { onConflict: 'option_id,size_code' }).select('option_id'));
}

export type DealComponentDraft = Pick<DealComponent, 'menuItemId' | 'category' | 'sizeCode' | 'qty' | 'label'> & { id?: number };

export async function saveDeal(d: {
  id: number; isNew: boolean; name: string; category: string; price: number; available: boolean; priceTbd: boolean;
  components: DealComponentDraft[]; removedComponentIds: number[];
}): Promise<void> {
  const name = d.name.trim();
  if (!name) throw new Error('Deal name is required');
  const items = d.components.map(c => `${c.qty > 1 ? c.qty + '× ' : ''}${c.label}`) as Json;
  const row = { name, category: d.category, price: toRupees(d.price), available: d.available, price_tbd: d.priceTbd, items };
  if (d.isNew) check(await db.from('deals').insert({ id: d.id, ...row, updated_at: null }).select('id'));
  else check(await db.from('deals').update(row).eq('id', d.id).select('id'));
  for (const [idx, comp] of d.components.entries()) {
    const crow = {
      deal_id: d.id, menu_item_id: comp.menuItemId, category: comp.menuItemId == null ? comp.category : null,
      size_code: comp.sizeCode || null, qty: comp.qty, label: comp.label, sort: idx, active: true,
    };
    if (comp.id == null) check(await db.from('deal_components').insert(crow).select('id'));
    else check(await db.from('deal_components').update(crow).eq('id', comp.id).select('id'));
  }
  for (const id of d.removedComponentIds) {
    check(await db.from('deal_components').update({ active: false }).eq('id', id).select('id'));
  }
}

export async function retireDeal(id: number): Promise<void> {
  check(await db.from('deals').update({ deleted_at: nowIso() }).eq('id', id).select('id'));
}

// ── Tables and orders ──────────────────────────────────────────────────────
export async function fetchTables(): Promise<DiningTable[]> {
  return check(await db.from('tables').select('*').is('deleted_at', null).order('id')).map(tableFromRow);
}

export async function fetchActiveOrders(): Promise<Order[]> {
  const rows = check(await db.from('orders').select('*').is('deleted_at', null).neq('status', 'completed')
    .order('created_at', { ascending: true }));
  return rows.map(orderFromRow);
}

export interface NewOrder {
  orderType: OrderType; tableId: number | null; lines: OrderLine[]; note: string; customerPhone: string; customerAddress: string;
}

export function validateNewOrder(o: NewOrder): string | null {
  if (!o.lines.length) return 'Add items first';
  if (o.orderType === 'Dine-in' && o.tableId == null) return 'Select a table first';
  if (o.orderType === 'Delivery' && !o.customerPhone.trim()) return 'Enter the customer phone number';
  if (o.lines.some(l => !(l.qty > 0) || l.price < 0)) return 'Check the quantities';
  return null;
}

/** The key was already used for a different cart: the first send had arrived after all. */
export class AlreadySentError extends Error {
  order: Order;
  constructor(order: Order) {
    super(`Your first send had already reached the kitchen (order ${order.id}). Remove those items and send only the extra ones.`);
    this.order = order;
  }
}

/** Sends an order to the kitchen. Repeating it with the same key returns the same order. */
export async function submitOrder(o: NewOrder, key: string): Promise<Order> {
  const problem = validateNewOrder(o);
  if (problem) throw new Error(problem);
  const row = await call('create_order', {
    p_key: key, p_device: deviceLabel(),
    p_order: {
      order_type: o.orderType, table_id: o.orderType === 'Dine-in' ? o.tableId : null, note: o.note,
      customer_phone: o.customerPhone, customer_address: o.customerAddress, lines: o.lines.map(lineToJson),
    },
  });
  const order = orderFromRow(row as Tables<'orders'>);
  if (order.total !== computeBill({ lines: o.lines }).sub || order.lines.length !== o.lines.length) throw new AlreadySentError(order);
  return order;
}

const KITCHEN_FLOW: Partial<Record<OrderStatus, OrderStatus>> = { pending: 'preparing', confirmed: 'preparing', preparing: 'ready' };
export const nextKitchenStatus = (s: OrderStatus): OrderStatus | null => KITCHEN_FLOW[s] ?? null;

export async function setOrderStatus(id: string, status: OrderStatus): Promise<void> {
  await call('set_order_status', { p_order_id: id, p_status: status, p_device: deviceLabel() });
}

export interface OrderItemLeft { id: number; name: string; qty: number; price: number; modifiers: string }

/** Items of an order that are not cancelled, with the id needed to cancel them. */
export async function fetchOrderItems(orderId: string): Promise<OrderItemLeft[]> {
  const [items, cancels] = await Promise.all([
    db.from('order_items').select('*').eq('order_id', orderId).order('line_no'),
    db.from('order_cancellations').select('*').eq('order_id', orderId),
  ]);
  const gone = new Map<number, number>();
  for (const c of check(cancels)) gone.set(c.order_item_id, (gone.get(c.order_item_id) ?? 0) + Number(c.qty));
  return check(items).map(i => ({
    id: i.id, name: i.name, qty: Number(i.qty) - (gone.get(i.id) ?? 0), price: toPaisa(i.unit_price),
    modifiers: (Array.isArray(i.modifiers) ? i.modifiers : []).map(m => String((m as { name?: unknown })?.name ?? '')).filter(Boolean).join(', '),
  })).filter(i => i.qty > 0);
}

/** items null = the whole order. */
export async function cancelOrderItems(a: {
  key: string; orderId: string; items: { id: number; qty: number }[] | null; reason: Reason; approvalId: string;
}): Promise<void> {
  await call('cancel_order_items', {
    p_key: a.key, p_order_id: a.orderId, p_items: a.items?.map(i => ({ order_item_id: i.id, qty: i.qty })) ?? null,
    p_reason_code: a.reason.code, p_reason_text: a.reason.text, p_approval: a.approvalId, p_device: deviceLabel(),
  });
}

/** Key of a bill still to be made: the table number for dine-in, the order id otherwise. */
export const billKeyFor = (type: OrderType, tableId: number | null, orderId: string) =>
  type === 'Dine-in' ? String(tableId) : orderId;

export interface BillGroup { billKey: string; orderType: OrderType; tableId: number | null; orders: Order[]; lines: OrderLine[] }

/** Orders not billed yet; dine-in orders of one table merge into one bill. */
export function groupBills(orders: Order[]): BillGroup[] {
  const groups = new Map<string, BillGroup>();
  for (const o of orders) {
    if (o.billId || ['completed', 'rejected', 'cancelled'].includes(o.status)) continue;
    const key = billKeyFor(o.orderType, o.tableId, o.id);
    const g = groups.get(key) ?? { billKey: key, orderType: o.orderType, tableId: o.tableId, orders: [], lines: [] };
    g.orders.push(o);
    g.lines.push(...o.lines);
    groups.set(key, g);
  }
  return [...groups.values()];
}

// ── Manager approval ───────────────────────────────────────────────────────
export async function fetchApprovers(): Promise<Approver[]> {
  const rows = (await call('list_approvers')) as { user_id: string; name: string; role: string; needs_pin: boolean }[] | null;
  return (rows ?? []).map(r => ({ userId: r.user_id, name: r.name, role: r.role as Role, needsPin: r.needs_pin }));
}

const PIN_PROBLEM: Record<string, string> = {
  wrong_pin: 'Wrong PIN', locked: 'Too many wrong PINs. Wait 5 minutes and try again.', not_allowed: 'This person cannot approve',
};

/** The manager's PIN → a one-time approval for exactly this action, record and amount. */
export async function requestApproval(a: { approverId: string; pin: string; action: ApprovalAction; target: string; maxAmount: number }): Promise<string> {
  const r = (await call('request_approval', {
    p_approver: a.approverId, p_pin: a.pin, p_action: a.action, p_target: a.target, p_max_amount: toRupees(a.maxAmount), p_device: deviceLabel(),
  })) as { status: string; approval_id?: string };
  if (r.status !== 'ok' || !r.approval_id) throw new Error(PIN_PROBLEM[r.status] ?? 'Approval failed');
  return r.approval_id;
}

export async function setApprovalPin(newPin: string, currentPin: string): Promise<void> {
  const r = (await call('set_approval_pin', { p_new: newPin, p_current: currentPin })) as { status: string };
  if (r.status !== 'ok') throw new Error(PIN_PROBLEM[r.status] ?? 'Could not save the PIN');
}

// ── Bills ──────────────────────────────────────────────────────────────────
const paymentsJson = (parts: PaymentPart[]) =>
  parts.map(p => ({ method: p.method, amount: toRupees(p.amount), tendered: p.tendered ? toRupees(p.tendered) : null, reference: p.reference ?? '' }));
const asBill = (j: unknown) => billFromRow(j as Tables<'bill_list'>);

export interface NewBill {
  key: string; orderIds: string[]; discount: number; discountReason: Reason; deliveryCharge: number; perHead: number;
  /** The total on the screen; the database refuses the bill when it finds another one. */
  expectedTotal: number;
  /** null = print the bill now and take the money later. */
  payments: PaymentPart[] | null;
  approvalId?: string;
}

export async function createBill(b: NewBill): Promise<Bill> {
  return asBill(await call('create_bill', {
    p_key: b.key, p_payments: b.payments ? paymentsJson(b.payments) : null, p_approval: b.approvalId ?? null, p_device: deviceLabel(),
    p_bill: {
      order_ids: b.orderIds, discount: toRupees(b.discount), discount_reason_code: b.discountReason.code,
      discount_reason_text: b.discountReason.text, delivery_charge: toRupees(b.deliveryCharge), per_head: toRupees(b.perHead),
      expected_total: toRupees(b.expectedTotal),
    },
  }));
}

export async function payBill(key: string, billId: string, parts: PaymentPart[]): Promise<Bill> {
  return asBill(await call('pay_bill', { p_key: key, p_bill_id: billId, p_payments: paymentsJson(parts), p_device: deviceLabel() }));
}

export async function voidBill(a: { key: string; billId: string; reopen: boolean; reason: Reason; approvalId: string }): Promise<Bill> {
  return asBill(await call('void_bill', {
    p_key: a.key, p_bill_id: a.billId, p_reopen: a.reopen, p_reason_code: a.reason.code, p_reason_text: a.reason.text,
    p_approval: a.approvalId, p_device: deviceLabel(),
  }));
}

export async function refundBill(a: { key: string; billId: string; amount: number; method: PaymentMethod; reason: Reason; approvalId: string;
  /** Was the food already made? Then it is waste instead of back in stock. Asked when the whole bill is refunded. */
  foodPrepared?: boolean;
}): Promise<Bill> {
  return asBill(await call('refund_bill', {
    p_key: a.key, p_bill_id: a.billId, p_amount: toRupees(a.amount), p_method: a.method, p_reason_code: a.reason.code,
    p_reason_text: a.reason.text, p_approval: a.approvalId, p_device: deviceLabel(),
    ...(a.foodPrepared === undefined ? {} : { p_food_prepared: a.foodPrepared }),
  }));
}

/** Newest first. date: one business day; status 'open' = printed but not paid. */
export async function fetchBills(f: { date?: string; status?: string } = {}): Promise<Bill[]> {
  let q = db.from('bill_list').select('*');
  if (f.date) q = q.eq('business_date', f.date);
  if (f.status) q = q.eq('status', f.status);
  return check(await q.order('created_at', { ascending: false }).limit(f.date ? 1000 : 100)).map(billFromRow);
}

export async function fetchBillDetail(id: string): Promise<BillDetail | null> {
  const row = checkMaybe(await db.from('bill_list').select('*').eq('id', id).maybeSingle());
  if (!row) return null;
  const bill = billFromRow(row);
  const [pays, adjs, cancels, orders] = await Promise.all([
    db.from('payments').select('*').eq('bill_id', id).order('created_at'),
    db.from('bill_adjustments').select('*').eq('bill_id', id).order('created_at'),
    db.from('order_cancellations').select('*').in('order_id', bill.orderIds).order('created_at'),
    db.from('orders').select('id, kitchen_started_at').in('id', bill.orderIds),
  ]);
  return {
    bill, payments: check(pays).map(paymentFromRow), adjustments: check(adjs).map(adjustmentFromRow),
    cancellations: check(cancels).map(cancellationFromRow), kitchenStarted: check(orders).some(o => !!o.kitchen_started_at),
  };
}

// ── Reports and day close (owner / manager) ────────────────────────────────
/** No date = the business day that is running now. */
export async function fetchDay(date?: string): Promise<DayFigures> {
  return dayFromJson(await call('day_summary', { p_date: date ?? null }));
}

export async function closeDay(date: string, note: string): Promise<DayFigures> {
  return dayFromJson(await call('close_day', { p_date: date, p_note: note, p_device: deviceLabel() }));
}

export async function fetchDayCloses(): Promise<DayFigures[]> {
  return check(await db.from('day_closes').select('*').order('business_date', { ascending: false }).limit(60)).map(dayFromJson);
}

export async function fetchCashierReport(from: string, to: string): Promise<CashierReportRow[]> {
  return check(await db.from('report_cashier_adjustments').select('*').gte('business_date', from).lte('business_date', to)
    .order('business_date', { ascending: false })).map(cashierReportFromRow);
}
