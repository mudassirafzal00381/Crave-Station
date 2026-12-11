import { billKeyFor, groupBills, nextKitchenStatus, setClient, settleBill, submitOrder, validateNewOrder, type NewOrder } from './api';
import { normalizeBrand } from '../lib/brand';
import { fakeDb, type Call } from '../test/fakeDb';
import type { Order } from './types';

const pizza = { name: 'Fajita Pizza (Large 12")', qty: 2, price: 150000, itemId: 102, size: 'Large 12"', modifiers: [{ group: 'Crust', name: 'Stuffed', price: 20000 }] };
const base: NewOrder = { orderType: 'Dine-in', tableId: 3, lines: [pizza], note: 'less spicy', customerPhone: '', customerAddress: '', waiter: 'Ali' };
const now = new Date('2026-12-12T09:00:00Z');
const orderRow = (over: Record<string, unknown> = {}) => ({
  id: 'ORD1', table_id: 3, items: [], status: 'pending', note: '', time: '', waiter: 'Ali', is_add_on: false, total: 0,
  order_type: 'Dine-in', customer_phone: '', customer_address: '', created_at: '', updated_at: 't0', deleted_at: null, ...over,
});
const find = (calls: Call[], table: string, op: Call['op']) => calls.filter(c => c.table === table && c.op === op);

describe('validateNewOrder', () => {
  it('needs items, a table for dine-in and a phone for delivery', () => {
    expect(validateNewOrder({ ...base, lines: [] })).toMatch(/items/);
    expect(validateNewOrder({ ...base, tableId: null })).toMatch(/table/);
    expect(validateNewOrder({ ...base, orderType: 'Delivery', tableId: null })).toMatch(/phone/);
    expect(validateNewOrder({ ...base, orderType: 'Takeaway', tableId: null })).toBeNull();
  });
  it('bill key is the table for dine-in, the order id otherwise', () => {
    expect(billKeyFor('Dine-in', 3, 'ORD1')).toBe('3');
    expect(billKeyFor('Takeaway', null, 'ORD1')).toBe('ORD1');
  });
});

describe('submitOrder', () => {
  it('new dine-in: order with updated_at null (sync_guard), new bill, table occupied, rupees in JSON', async () => {
    const { db, calls } = fakeDb(c => (c.table === 'orders' && c.op === 'insert' ? { data: orderRow({ id: (c.payload as { id: string }).id }), error: null }
      : c.table === 'unpaid_bills' && c.op === 'insert' ? { data: [{ bill_key: '3' }], error: null }
      : c.table === 'tables' ? { data: [{ id: 3 }], error: null } : undefined));
    setClient(db);
    const o = await submitOrder(base, now);
    expect(o.id).toBe('ORD' + now.getTime());
    const ins = find(calls, 'orders', 'insert')[0]!.payload as Record<string, unknown>;
    expect(ins.updated_at).toBeNull();
    expect(ins.status).toBe('pending');
    expect(ins.is_add_on).toBe(false);
    expect(ins.total).toBe(3000); // 2 × 1500 rupees (unit price already includes the crust)
    expect((ins.items as { price: number; modifiers: { price: number }[] }[])[0]).toMatchObject({ price: 1500, modifiers: [{ price: 200 }] });
    const bill = find(calls, 'unpaid_bills', 'insert')[0]!.payload as Record<string, unknown>;
    expect(bill).toMatchObject({ bill_key: '3', updated_at: null, add_on_tickets: 0 });
    expect(find(calls, 'tables', 'update')[0]!.payload).toEqual({ status: 'occupied' });
  });

  it('add-on to an open table bill appends items with an optimistic lock', async () => {
    const open = { bill_key: '3', order_id: 'ORD0', items: [{ name: 'Fries', qty: 1, price: 300 }], time: '', add_on_tickets: 0, updated_at: 't1', deleted_at: null };
    const { db, calls } = fakeDb(c => (c.table === 'unpaid_bills' && c.op === 'select' ? { data: open, error: null }
      : c.table === 'orders' ? { data: orderRow({ is_add_on: true }), error: null }
      : c.table === 'unpaid_bills' && c.op === 'update' ? { data: [{ bill_key: '3' }], error: null } : undefined));
    setClient(db);
    await submitOrder(base, now);
    expect((find(calls, 'orders', 'insert')[0]!.payload as { is_add_on: boolean }).is_add_on).toBe(true);
    const upd = find(calls, 'unpaid_bills', 'update')[0]!.payload as { items: unknown[]; add_on_tickets: number; updated_at: string };
    expect(upd.items).toHaveLength(2);
    expect(upd.add_on_tickets).toBe(1);
    expect(upd.updated_at).toBe('t1');
  });

  it('a tombstoned bill row for the table is revived, not re-inserted', async () => {
    const dead = { bill_key: '3', order_id: 'OLD', items: [{ name: 'Old', qty: 1, price: 1 }], add_on_tickets: 2, updated_at: 't2', deleted_at: '2026-12-11' };
    const { db, calls } = fakeDb(c => (c.table === 'unpaid_bills' && c.op === 'select' ? { data: dead, error: null }
      : c.table === 'orders' ? { data: orderRow(), error: null }
      : c.table === 'unpaid_bills' && c.op === 'update' ? { data: [{ bill_key: '3' }], error: null } : undefined));
    setClient(db);
    await submitOrder(base, now);
    expect(find(calls, 'unpaid_bills', 'insert')).toHaveLength(0);
    const upd = find(calls, 'unpaid_bills', 'update')[0]!.payload as Record<string, unknown>;
    expect(upd).toMatchObject({ deleted_at: null, add_on_tickets: 0, updated_at: 't2' });
    expect(upd.items).toHaveLength(1);
    expect((find(calls, 'orders', 'insert')[0]!.payload as { is_add_on: boolean }).is_add_on).toBe(false);
  });

  it('takeaway: bill keyed by order id, no table change', async () => {
    const { db, calls } = fakeDb(c => (c.table === 'orders' ? { data: orderRow({ order_type: 'Takeaway', table_id: null }), error: null }
      : c.table === 'unpaid_bills' && c.op === 'insert' ? { data: [{}], error: null } : undefined));
    setClient(db);
    await submitOrder({ ...base, orderType: 'Takeaway', tableId: null }, now);
    expect((find(calls, 'unpaid_bills', 'insert')[0]!.payload as { bill_key: string }).bill_key).toBe('ORD' + now.getTime());
    expect(find(calls, 'tables', 'update')).toHaveLength(0);
  });

  it('refuses an invalid order before touching the database', async () => {
    const { db, calls } = fakeDb(() => undefined);
    setClient(db);
    await expect(submitOrder({ ...base, lines: [] })).rejects.toThrow(/items/);
    expect(calls).toHaveLength(0);
  });
});

describe('billing', () => {
  const ord = (id: string, over: Partial<Order> = {}): Order => ({
    id, tableId: 3, lines: [{ name: 'A', qty: 1, price: 100000 }], status: 'ready', note: '', time: '', waiter: 'Ali', isAddOn: false,
    total: 100000, orderType: 'Dine-in', customerPhone: '', customerAddress: '', createdAt: '', updatedAt: '', ...over,
  });

  it('merges dine-in orders of one table; takeaway stays apart; orphan bills still show', () => {
    const groups = groupBills(
      [ord('O1'), ord('O2', { isAddOn: true }), ord('T1', { orderType: 'Takeaway', tableId: null })],
      [{ billKey: '7', orderId: 'X', lines: [{ name: 'B', qty: 1, price: 1 }], time: '', addOnTickets: 0, updatedAt: '' }],
    );
    expect(groups.map(g => [g.billKey, g.orders.length, g.lines.length])).toEqual([['3', 2, 2], ['T1', 1, 1], ['7', 0, 1]]);
  });

  it('kitchen flow: new → preparing → ready', () => {
    expect(nextKitchenStatus('pending')).toBe('preparing');
    expect(nextKitchenStatus('preparing')).toBe('ready');
    expect(nextKitchenStatus('ready')).toBeNull();
  });

  it('settle: sale with discount and delivery in rupees, orders/bill tombstoned, table freed', async () => {
    const { db, calls } = fakeDb(c => (c.table === 'sales_ledger' && c.op === 'insert'
      ? { data: [{ ...(c.payload as object), created_at: '2026-12-12T09:00:00Z', deleted_at: null }], error: null } : undefined));
    setClient(db);
    const group = groupBills([ord('O1'), ord('O2')], [])[0]!;
    const brand = normalizeBrand({ name: 'Crave Station', tax_percent: 16 });
    const sale = await settleBill({ saleId: 'SL1', group, brand, payment: 'Cash', cashier: 'Ali', discount: 10000, deliveryCharge: 0, perHead: 0, cashReceived: 300000 }, now);
    const ins = find(calls, 'sales_ledger', 'insert')[0]!.payload as Record<string, unknown>;
    // sub 2000, discount 100 → 1900, tax 16% = 304, total 2204 (rupees)
    expect(ins).toMatchObject({ id: 'SL1', invoice_no: 'SL1', table_id: 3, discount: 100, tax: 304, total: 2204, payment: 'Cash', updated_at: null, date: '2026-12-12' });
    expect(sale.total).toBe(220400);
    const closed = find(calls, 'orders', 'update')[0]!;
    expect(closed.payload).toMatchObject({ status: 'completed' });
    expect((closed.payload as { deleted_at: string }).deleted_at).toBeTruthy();
    expect(closed.filters).toContainEqual(['in', 'id', ['O1', 'O2']]);
    expect(find(calls, 'unpaid_bills', 'update')[0]!.filters).toContainEqual(['eq', 'bill_key', '3']);
    expect(find(calls, 'tables', 'update')[0]!.payload).toMatchObject({ status: 'available', persons: 0 });
  });

  it('settling twice with the same sale id does not fail (23505 = already recorded)', async () => {
    const { db } = fakeDb(c => (c.table === 'sales_ledger' && c.op === 'insert' ? { data: null, error: { message: 'dup', code: '23505' } }
      : c.table === 'sales_ledger' && c.op === 'select' ? { data: { id: 'SL1', total: 1000, items: [] }, error: null } : undefined));
    setClient(db);
    const group = groupBills([ord('T1', { orderType: 'Takeaway', tableId: null })], [])[0]!;
    const sale = await settleBill({ saleId: 'SL1', group, brand: normalizeBrand({}), payment: 'Online Payment', cashier: 'A', discount: 0, deliveryCharge: 0, perHead: 0, cashReceived: 0 }, now);
    expect(sale.id).toBe('SL1');
  });

  it('refuses cash less than the total', async () => {
    const { db } = fakeDb(() => undefined);
    setClient(db);
    const group = groupBills([ord('O1')], [])[0]!;
    await expect(settleBill({ saleId: 'S', group, brand: normalizeBrand({}), payment: 'Cash', cashier: 'A', discount: 0, deliveryCharge: 0, perHead: 0, cashReceived: 50000 }))
      .rejects.toThrow(/less than the total/);
  });
});
