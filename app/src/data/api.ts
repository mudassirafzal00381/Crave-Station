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
import { shortTime } from '../lib/businessDate';
import { deviceLabel } from '../lib/device';
import { loadSnapshot, saveSnapshot } from '../lib/localdb';
import { isNoInternet, isOnline, NoInternetError } from '../lib/net';
import { toPaisa, toRupees } from '../lib/money';
import { check, checkMaybe, supabase, type Db } from '../lib/supabase';
import { cached, read } from './cached';
import { billNumber, withPayments, billsWith, detailWith, ordersWith, overlay, ownBill, tablesWith } from './local';
import { dayRule, localEntries, submit, type Entry } from './outbox';
import {
  adjustmentFromRow, billFromRow, cancellationFromRow, cashierReportFromRow, dayFromJson, dealComponentFromRow, dealFromRow,
  lineToJson, menuItemFromRow, orderFromRow, paymentFromRow, tableFromRow, variantsToJson,
} from './mappers';
import type {
  ApprovalAction, Approver, Bill, BillDetail, CashierReportRow, DayFigures, DealComponent, DiningTable, MenuData, MenuItem,
  ModifierGroup, Order, OrderLine, OrderType, Payment, PaymentMethod, PaymentPart, Permission, Profile, Reason, Role,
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
  return cached(`profile:${userId}`, () => profileRow(userId));
}
async function profileRow(userId: string): Promise<Profile | null> {
  const row = checkMaybe(await db.from('profiles').select('user_id, username, name, role, active').eq('user_id', userId).maybeSingle());
  if (!row) return null;
  // The owner is not in the table: always everything.
  const allowed = row.role === 'owner' ? [] : check(await db.from('role_permissions').select('permission').eq('role', row.role).eq('allowed', true));
  return { userId: row.user_id, username: row.username, name: row.name, role: row.role as Role, active: row.active, permissions: allowed.map(p => p.permission as Permission) };
}

export async function fetchSecuritySettings(): Promise<unknown> {
  return cached('security', async () => {
    const row = checkMaybe(await db.from('settings').select('value').eq('key', 'security').is('deleted_at', null).maybeSingle());
    return row?.value ?? null;
  });
}

export async function fetchBrandRow(signedIn: boolean) {
  if (signedIn) return cached('settings', async () => checkMaybe(await db.from('business_settings').select('*').eq('id', 1).maybeSingle()));
  return cached('brand', async () => checkMaybe(await db.from('business_settings').select('id, name, tagline, logo_url, theme').eq('id', 1).maybeSingle()));
}

export async function saveBrandRow(row: TablesUpdate<'business_settings'>): Promise<void> {
  check(await db.from('business_settings').update(row).eq('id', 1).select('id'));
}

// ── Menu ───────────────────────────────────────────────────────────────────
export const fetchMenu = () => cached('menu', loadMenu);
async function loadMenu(): Promise<MenuData> {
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
  return {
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

export async function saveMenuItem(i: Omit<MenuItem, 'updatedAt' | 'favourite'> & { isNew: boolean }): Promise<void> {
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

/** The star of an item or deal (migration 0030). */
export async function setFavourite(a: { kind: 'item' | 'deal'; id: number; favourite: boolean }): Promise<void> {
  const row = { favourite: a.favourite };
  check(a.kind === 'item' ? await db.from('menu_items').update(row).eq('id', a.id).select('id') : await db.from('deals').update(row).eq('id', a.id).select('id'));
}

export async function retireDeal(id: number): Promise<void> {
  check(await db.from('deals').update({ deleted_at: nowIso() }).eq('id', id).select('id'));
}

// ── Tables and orders ──────────────────────────────────────────────────────
export async function fetchTables(): Promise<DiningTable[]> {
  return overlay(await read('tables', async () =>
    check(await db.from('tables').select('*').is('deleted_at', null).order('id')).map(tableFromRow)), tablesWith);
}

/**
 * As many tables as the settings say. New numbers are added, extra ones are
 * only hidden (rule 3), and never while somebody sits there.
 */
export async function setTableCount(count: number): Promise<void> {
  const rows = check(await db.from('tables').select('id, status, deleted_at').order('id'));
  const byId = new Map(rows.map(r => [Number(r.id), r]));
  const extra = rows.filter(r => Number(r.id) > count && !r.deleted_at);
  const taken = new Set([...await fetchActiveOrders(), ...await fetchBills({ status: 'open' })].map(o => o.tableId));
  const busy = extra.filter(r => (r.status ?? 'available') !== 'available' || taken.has(Number(r.id)));
  if (busy.length) throw new Error(`Table ${busy.map(r => r.id).join(', ')} is in use. Finish the order first, then remove the table.`);
  const numbers = Array.from({ length: count }, (_, i) => i + 1);
  const fresh = numbers.filter(n => !byId.has(n));
  const back = numbers.filter(n => byId.get(n)?.deleted_at);
  if (fresh.length) check(await db.from('tables').insert(fresh.map(id => ({ id, status: 'available', persons: 0, seats: 4, updated_at: null }))).select('id'));
  if (back.length) check(await db.from('tables').update({ deleted_at: null, status: 'available' }).in('id', back).select('id'));
  if (extra.length) check(await db.from('tables').update({ deleted_at: new Date().toISOString() }).in('id', extra.map(r => Number(r.id))).select('id'));
}

export async function fetchActiveOrders(): Promise<Order[]> {
  return overlay(await read('orders', async () =>
    check(await db.from('orders').select('*').is('deleted_at', null).neq('status', 'completed').order('created_at', { ascending: true })).map(orderFromRow)), ordersWith);
}

export interface NewOrder {
  orderType: OrderType; tableId: number | null; lines: OrderLine[]; note: string; customerPhone: string; customerAddress: string;
}

export function validateNewOrder(o: NewOrder): string | null {
  if (!o.lines.length) return 'Add items first';
  if (o.orderType === 'Dine-in' && o.tableId == null) return 'Select a table first';
  if (o.orderType === 'Delivery' && !o.customerPhone.trim()) return 'Enter the customer phone number';
  if (o.orderType === 'Delivery' && !o.customerAddress.trim()) return 'Enter the delivery address';
  if (o.lines.some(l => !(l.qty > 0) || l.price < 0)) return 'Check the quantities';
  return null;
}

/** What the cashier typed for one line goes to the kitchen with the description of the line. */
const withNote = ({ note, ...l }: OrderLine): OrderLine => (note?.trim() ? { ...l, desc: [l.desc, note.trim()].filter(Boolean).join(' — ') } : l);

/** The key was already used for a different cart: the first send had arrived after all. */
export class AlreadySentError extends Error {
  order: Order;
  constructor(order: Order) {
    super(`Your first send had already reached the kitchen (order ${order.id}). Remove those items and send only the extra ones.`);
    this.order = order;
  }
}

/**
 * Sends an order to the kitchen. Repeating it with the same key returns the same
 * order. Without internet it is kept on this device and has a paperNo.
 */
export async function submitOrder(o: NewOrder, key: string): Promise<Order> {
  const problem = validateNewOrder(o);
  if (problem) throw new Error(problem);
  o = { ...o, lines: o.lines.map(withNote) };
  const tableId = o.orderType === 'Dine-in' ? o.tableId : null;
  const delivery = o.orderType === 'Delivery';
  const total = computeBill({ lines: o.lines }).sub;
  const open = tableId == null ? [] : await localOrders();
  const { entry, answer } = await submit('order', key, s => {
    const order: Order = {
      id: s.orderId, tableId, lines: o.lines, status: 'pending', note: o.note, time: shortTime(new Date(s.madeAt), dayRule.timezone), waiter: s.madeByName,
      isAddOn: tableId != null && open.some(x => x.tableId === tableId && !x.billId), total, orderType: o.orderType, customerPhone: delivery ? o.customerPhone.trim() : '',
      customerAddress: delivery ? o.customerAddress.trim() : '', billId: null, createdAt: s.madeAt, updatedAt: s.madeAt,
    };
    return {
      label: 'Order', amount: total, order,
      data: {
        id: s.orderId, order_type: o.orderType, table_id: tableId, note: o.note, customer_phone: o.customerPhone, customer_address: o.customerAddress,
        lines: o.lines.map(lineToJson),
      },
    };
  });
  const order = answer ? orderFromRow(answer as Tables<'orders'>) : entry.order!;
  if (order.total !== total || order.lines.length !== o.lines.length) throw new AlreadySentError(order);
  return order;
}

/** The open orders as far as this device knows them, without asking the server. */
async function localOrders(): Promise<Order[]> {
  const old = await loadSnapshot<Order[]>('orders');
  return ordersWith(old?.value ?? [], await localEntries(old?.savedAt ?? 0));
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
/** part: the rest is paid later (0032); without it the database refuses less than the total. */
const paymentsJson = (parts: PaymentPart[], part: boolean) =>
  parts.map(p => ({ ...(part ? { part } : {}), method: p.method, amount: toRupees(p.amount), tendered: p.tendered ? toRupees(p.tendered) : null, reference: p.reference ?? '' }));
const asBill = (j: unknown) => billFromRow(j as Tables<'bill_list'>);

export interface NewBill {
  key: string; orders: Order[]; discount: number; discountReason: Reason; deliveryCharge: number; perHead: number;
  taxPercent: number; serviceChargePercent: number;
  /** null = print the bill now and take the money later. */
  payments: PaymentPart[] | null;
  approvalId?: string;
}

const localPayments = (key: string, parts: PaymentPart[], by: string, at: string): Payment[] =>
  parts.map((p, i) => ({ id: `${key}-${i}`, method: p.method, amount: p.amount, tendered: p.tendered ?? null, reference: p.reference ?? '', receivedBy: by, createdAt: at }));

/** The database works the total out again and refuses the bill when the screen showed another one. */
export async function createBill(b: NewBill): Promise<Bill> {
  const first = b.orders[0];
  if (!first) throw new Error('Nothing to bill');
  const t = computeBill({
    lines: b.orders.flatMap(o => o.lines), discount: b.discount, deliveryCharge: b.deliveryCharge, perHead: b.perHead, taxPercent: b.taxPercent,
    serviceChargePercent: b.serviceChargePercent,
  });
  const paid = (b.payments ?? []).reduce((a, p) => a + p.amount, 0);
  const part = b.payments !== null && paid < t.total;
  const { entry, answer } = await submit('bill', b.key, s => {
    const payments = localPayments(b.key, b.payments ?? [], s.madeByName, s.madeAt);
    const bill: Bill = {
      id: b.key, invoiceNo: '', deviceNo: s.billNo, businessDate: s.businessDate, orderType: first.orderType, tableId: first.tableId, orderIds: b.orders.map(o => o.id),
      lines: t.lines, subtotal: t.sub, discount: t.discount, serviceChargePercent: b.serviceChargePercent, serviceCharge: t.service, taxPercent: b.taxPercent, tax: t.tax,
      perHead: t.perHead, deliveryCharge: t.delivery, total: t.total, customerPhone: first.customerPhone, customerAddress: first.customerAddress, cashier: s.madeByName,
      createdAt: s.madeAt, status: b.payments && !part ? 'paid' : 'open', paidTotal: paid, refundedTotal: 0, methods: payments.map(p => p.method),
    };
    return {
      label: s.billNo, amount: t.total,
      bill: { bill, payments, adjustments: [], cancellations: [], kitchenStarted: false, orderNo: b.orders.map(o => o.paperNo).filter(Boolean).join(', ') },
      data: {
        device_no: s.billNo, order_ids: bill.orderIds, discount: toRupees(t.discount), discount_reason_code: b.discountReason.code,
        discount_reason_text: b.discountReason.text, delivery_charge: toRupees(t.delivery), per_head: toRupees(t.perHead),
        expected_total: toRupees(t.total), tax_percent: b.taxPercent, service_charge_percent: b.serviceChargePercent,
        payments: b.payments ? paymentsJson(b.payments, part) : null,
      },
    };
  }, b.approvalId);
  return answer ? asBill(answer) : entry.bill!.bill;
}

/** Pays the bill, or a part of what is left of it. Gives the bill back as it is now. */
export async function payBill(key: string, bill: Bill, parts: PaymentPart[]): Promise<Bill> {
  const now = parts.reduce((a, p) => a + p.amount, 0);
  const part = bill.paidTotal + now < bill.total;
  await submit('payment', key, s => ({
    // The table is free when all is paid.
    label: billNumber(bill), amount: now, tableId: part ? null : bill.tableId, payments: localPayments(key, parts, s.madeByName, s.madeAt),
    data: { bill_id: bill.id, payments: paymentsJson(parts, part) },
  }));
  return withPayments(bill, parts);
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

/** Newest first. date: one business day; status 'open' = printed but not paid. Without internet: the latest ones this device knows. */
export async function fetchBills(f: { date?: string; status?: string } = {}): Promise<Bill[]> {
  const load = async () => {
    let q = db.from('bill_list').select('*');
    if (f.date) q = q.eq('business_date', f.date);
    if (f.status) q = q.eq('status', f.status);
    return check(await q.order('created_at', { ascending: false }).limit(f.date ? 1000 : 100)).map(billFromRow);
  };
  const put = (bills: Bill[], entries: Entry[]) => billsWith(bills, entries, f);
  if (!f.date) return overlay(await read(f.status === 'open' ? 'unpaid' : 'bills', load), put);
  if (isOnline()) {
    const at = Date.now();
    try { return put(await load(), await localEntries(at)); } catch (e) { if (!isNoInternet(e)) throw e; }
  }
  const old = await loadSnapshot<Bill[]>('bills');
  return put(old?.value ?? [], await localEntries(old?.savedAt ?? 0));
}

export async function fetchBillDetail(id: string): Promise<BillDetail | null> {
  if (isOnline()) {
    const at = Date.now();
    try {
      const d = await loadBillDetail(id);
      if (d) { await saveSnapshot(`bill:${id}`, d, at); return detailWith(d, await localEntries(at)); }
      return (await ownBill(id))?.detail ?? null; // made here, not sent yet
    } catch (e) { if (!isNoInternet(e)) throw e; }
  }
  const [seen, own] = [await loadSnapshot<BillDetail>(`bill:${id}`), await ownBill(id)];
  if (own && own.sentAt >= (seen?.savedAt ?? 0)) return detailWith(own.detail, await localEntries(own.sentAt));
  if (seen) return detailWith(seen.value, await localEntries(seen.savedAt));
  // Only in the list: enough to print it and to take the money, as long as it is not paid.
  const unpaid = await loadSnapshot<Bill[]>('unpaid');
  const bill = unpaid?.value.find(b => b.id === id);
  if (!bill) throw new NoInternetError('No internet connection: this bill is not on this device');
  return detailWith({ bill, payments: [], adjustments: [], cancellations: [], kitchenStarted: false, orderNo: '' }, await localEntries(unpaid!.savedAt));
}

async function loadBillDetail(id: string): Promise<BillDetail | null> {
  const row = checkMaybe(await db.from('bill_list').select('*').eq('id', id).maybeSingle());
  if (!row) return null;
  const bill = billFromRow(row);
  const [pays, adjs, cancels, orders, tickets] = await Promise.all([
    db.from('payments').select('*').eq('bill_id', id).order('created_at'),
    db.from('bill_adjustments').select('*').eq('bill_id', id).order('created_at'),
    db.from('order_cancellations').select('*').in('order_id', bill.orderIds).order('created_at'),
    db.from('orders').select('id, kitchen_started_at').in('id', bill.orderIds),
    db.from('kitchen_tickets').select('day_no').in('order_id', bill.orderIds).order('day_no'),
  ]);
  return {
    bill, payments: check(pays).map(paymentFromRow), adjustments: check(adjs).map(adjustmentFromRow),
    cancellations: check(cancels).map(cancellationFromRow), kitchenStarted: check(orders).some(o => !!o.kitchen_started_at),
    orderNo: [...new Set(check(tickets).map(t => t.day_no))].join(', '),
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
