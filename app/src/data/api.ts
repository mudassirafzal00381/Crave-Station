// Every database read and write of the app goes through this file, so the
// later "Database foundation" phase can move to new tables in one place.
//
// Legacy tables (orders, tables, unpaid_bills, sales_ledger, menu_*, deals)
// carry the sync_guard trigger (migration 0001):
//  * INSERT must send updated_at = null for a new row.
//  * UPDATE that sends updated_at is applied only if it equals the row's
//    current value (optimistic lock); a stale write returns no row.
//  * Rows are never deleted: deleted_at marks a tombstone.
import type { Json, TablesUpdate } from '../lib/database.types';
import { computeBill } from '../lib/bill';
import type { Brand } from '../lib/brand';
import { getBusinessDate, shortTime } from '../lib/businessDate';
import { saveSnapshot } from '../lib/localdb';
import { toRupees } from '../lib/money';
import { check, checkMaybe, supabase, type Db } from '../lib/supabase';
import {
  dealComponentFromRow, dealFromRow, lineToJson, linesFromJson, menuItemFromRow, openBillFromRow, orderFromRow,
  saleFromRow, tableFromRow, variantsToJson,
} from './mappers';
import type {
  Category, DealComponent, DiningTable, MenuData, MenuItem, ModifierGroup, OpenBill, Order, OrderLine, OrderStatus,
  OrderType, Profile, Role, Sale,
} from './types';

let db: Db = supabase;
/** Tests swap the client. */
export function setClient(c: Db): void { db = c; }

const nowIso = () => new Date().toISOString();

/** 'ORD1765500000000' / 'SL1765500000000123' — same formats as the legacy app. */
export const newOrderId = (now = Date.now()) => 'ORD' + now;
export const newSaleId = (now = Date.now(), rnd = Math.random()) => 'SL' + now + String(Math.floor(rnd * 1000)).padStart(3, '0');

// ── Profile / settings ─────────────────────────────────────────────────────
export async function fetchProfile(userId: string): Promise<Profile | null> {
  const row = checkMaybe(await db.from('profiles').select('user_id, username, name, role, active').eq('user_id', userId).maybeSingle());
  if (!row) return null;
  return { userId: row.user_id, username: row.username, name: row.name, role: row.role as Role, active: row.active };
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

// ── Tables, orders, open bills ─────────────────────────────────────────────
export async function fetchTables(): Promise<DiningTable[]> {
  return check(await db.from('tables').select('*').is('deleted_at', null).order('id')).map(tableFromRow);
}

export async function fetchActiveOrders(): Promise<Order[]> {
  const rows = check(await db.from('orders').select('*').is('deleted_at', null).neq('status', 'completed')
    .order('created_at', { ascending: true }));
  return rows.map(orderFromRow);
}

export async function fetchOpenBills(): Promise<OpenBill[]> {
  return check(await db.from('unpaid_bills').select('*').is('deleted_at', null)).map(openBillFromRow);
}

export interface NewOrder {
  orderType: OrderType; tableId: number | null; lines: OrderLine[]; note: string;
  customerPhone: string; customerAddress: string; waiter: string; timeZone?: string;
}

export function validateNewOrder(o: NewOrder): string | null {
  if (!o.lines.length) return 'Add items first';
  if (o.orderType === 'Dine-in' && o.tableId == null) return 'Select a table first';
  if (o.orderType === 'Delivery' && !o.customerPhone.trim()) return 'Enter the customer phone number';
  if (o.lines.some(l => !(l.qty > 0) || l.price < 0)) return 'Check the quantities';
  return null;
}

/** Bill key: the table number for dine-in, the order id otherwise (legacy rule). */
export const billKeyFor = (type: OrderType, tableId: number | null, orderId: string) =>
  type === 'Dine-in' ? String(tableId) : orderId;

/**
 * Sends an order to the kitchen: inserts the order, opens or extends the
 * unpaid bill (dine-in add-ons go onto the table's open bill) and marks the
 * table occupied. Returns the saved order.
 */
export async function submitOrder(o: NewOrder, now = new Date()): Promise<Order> {
  const problem = validateNewOrder(o);
  if (problem) throw new Error(problem);
  const id = newOrderId(now.getTime());
  const billKey = billKeyFor(o.orderType, o.tableId, id);
  const time = shortTime(now, o.timeZone);
  const sub = computeBill({ lines: o.lines }).sub;
  const itemsJson = o.lines.map(lineToJson);

  const existing = checkMaybe(await db.from('unpaid_bills').select('*').eq('bill_key', billKey).maybeSingle());
  const isAddOn = o.orderType === 'Dine-in' && !!existing && existing.deleted_at === null;

  const inserted = check(await db.from('orders').insert({
    id, table_id: o.orderType === 'Dine-in' ? o.tableId : null, items: itemsJson, status: 'pending', note: o.note,
    time, waiter: o.waiter, is_add_on: isAddOn, total: toRupees(sub), order_type: o.orderType,
    customer_phone: o.orderType === 'Delivery' ? o.customerPhone.trim() : '',
    customer_address: o.orderType === 'Delivery' ? o.customerAddress.trim() : '',
    updated_at: null,
  }).select('*').single());

  await upsertOpenBill(billKey, id, itemsJson, time, isAddOn);

  if (o.orderType === 'Dine-in' && o.tableId != null) {
    check(await db.from('tables').update({ status: 'occupied' }).eq('id', o.tableId).select('id'));
  }
  return orderFromRow(inserted);
}

/** Adds lines to the bill with an optimistic lock; retries if another device wrote first. */
async function upsertOpenBill(billKey: string, orderId: string, items: Json[], time: string, isAddOn: boolean): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = checkMaybe(await db.from('unpaid_bills').select('*').eq('bill_key', billKey).maybeSingle());
    if (!cur) {
      const res = await db.from('unpaid_bills').insert({ bill_key: billKey, order_id: orderId, items, time, add_on_tickets: 0, updated_at: null }).select('bill_key');
      if (!res.error && res.data?.length) return;
      if (res.error && res.error.code !== '23505') throw new Error(res.error.message);
      continue; // someone else created it meanwhile
    }
    const live = cur.deleted_at === null;
    const patch = live && isAddOn
      ? { items: [...(Array.isArray(cur.items) ? cur.items : []), ...items], add_on_tickets: (cur.add_on_tickets ?? 0) + 1, updated_at: cur.updated_at }
      : { items, order_id: orderId, time, add_on_tickets: 0, deleted_at: null, updated_at: cur.updated_at };
    const rows = check(await db.from('unpaid_bills').update(patch).eq('bill_key', billKey).select('bill_key'));
    if (rows.length) return;
  }
  throw new Error('The bill was changed on another device. Please try again.');
}

const KITCHEN_FLOW: Record<OrderStatus, OrderStatus | null> = {
  pending: 'preparing', confirmed: 'preparing', preparing: 'ready', ready: null, completed: null, rejected: null,
};
export const nextKitchenStatus = (s: OrderStatus) => KITCHEN_FLOW[s];

export async function setOrderStatus(id: string, status: OrderStatus): Promise<void> {
  const rows = check(await db.from('orders').update({ status }).eq('id', id).is('deleted_at', null).select('id'));
  if (!rows.length) throw new Error('Order not found (already billed?)');
}

// ── Billing ────────────────────────────────────────────────────────────────
export interface BillGroup { billKey: string; orderType: OrderType; tableId: number | null; orders: Order[]; lines: OrderLine[] }

/**
 * Open bills ready to settle. Dine-in orders of one table merge into one bill
 * (legacy rule); the unpaid_bills row is used when its orders are gone.
 */
export function groupBills(orders: Order[], bills: OpenBill[]): BillGroup[] {
  const groups = new Map<string, BillGroup>();
  for (const o of orders) {
    if (o.status === 'completed' || o.status === 'rejected') continue;
    const key = billKeyFor(o.orderType, o.tableId, o.id);
    const g = groups.get(key) ?? { billKey: key, orderType: o.orderType, tableId: o.tableId, orders: [], lines: [] };
    g.orders.push(o);
    g.lines.push(...o.lines);
    groups.set(key, g);
  }
  for (const b of bills) {
    if (groups.has(b.billKey) || !b.lines.length) continue;
    const isTable = /^\d+$/.test(b.billKey);
    groups.set(b.billKey, {
      billKey: b.billKey, orderType: isTable ? 'Dine-in' : 'Takeaway', tableId: isTable ? Number(b.billKey) : null,
      orders: [], lines: b.lines,
    });
  }
  return [...groups.values()];
}

export interface Settlement {
  saleId: string; group: BillGroup; brand: Brand; payment: string; cashier: string;
  discount: number; deliveryCharge: number; perHead: number; cashReceived: number;
}

/**
 * Settles a bill: records the sale (sales_ledger), closes its orders and the
 * open bill (tombstones), and frees the table. The sale id is created once
 * per bill screen, so pressing Settle twice cannot record two sales.
 */
export async function settleBill(s: Settlement, now = new Date()): Promise<Sale> {
  const g = s.group;
  const t = computeBill({
    lines: g.lines, discount: s.discount, deliveryCharge: s.deliveryCharge, perHead: s.perHead,
    cashReceived: s.cashReceived, taxPercent: s.brand.taxPercent, serviceChargePercent: s.brand.serviceChargePercent,
  });
  if (!t.lines.length) throw new Error('This bill has no items');
  if (s.payment === 'Cash' && s.cashReceived > 0 && s.cashReceived < t.total) throw new Error('Cash received is less than the total');
  const first = g.orders[0];
  const res = await db.from('sales_ledger').insert({
    id: s.saleId, invoice_no: s.saleId, date: getBusinessDate(now, s.brand.businessDayCutoffHour, s.brand.timezone),
    table_id: g.orderType === 'Dine-in' ? g.tableId : null, order_type: g.orderType, items: t.lines.map(lineToJson),
    total: toRupees(t.total), payment: s.payment, waiter: first?.waiter || s.cashier,
    discount: toRupees(t.discount), per_head: toRupees(t.perHead), delivery_charge: toRupees(t.delivery),
    tax: toRupees(t.tax), service_charge: toRupees(t.service),
    customer_phone: first?.customerPhone ?? '', customer_address: first?.customerAddress ?? '',
    closed: 0, closeout_id: '', updated_at: null,
  }).select('*');
  if (res.error && res.error.code !== '23505') throw new Error(res.error.message); // 23505: already recorded (retry)

  const stamp = now.toISOString();
  const ids = g.orders.map(o => o.id);
  if (ids.length) check(await db.from('orders').update({ status: 'completed', deleted_at: stamp }).in('id', ids).select('id'));
  check(await db.from('unpaid_bills').update({ deleted_at: stamp }).eq('bill_key', g.billKey).is('deleted_at', null).select('bill_key'));
  if (g.orderType === 'Dine-in' && g.tableId != null) {
    check(await db.from('tables').update({ status: 'available', persons: 0, reserved_for: '', reserved_time: '' }).eq('id', g.tableId).select('id'));
  }
  const row = res.data?.[0] ?? check(await db.from('sales_ledger').select('*').eq('id', s.saleId).single());
  return saleFromRow(row);
}

export async function fetchSale(id: string): Promise<Sale | null> {
  const row = checkMaybe(await db.from('sales_ledger').select('*').eq('id', id).maybeSingle());
  return row ? saleFromRow(row) : null;
}

export async function fetchRecentSales(limit = 30): Promise<Sale[]> {
  return check(await db.from('sales_ledger').select('*').is('deleted_at', null).order('created_at', { ascending: false }).limit(limit)).map(saleFromRow);
}

export { linesFromJson, type Category };
