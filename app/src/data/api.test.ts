import {
  AlreadySentError, billKeyFor, createBill, fetchOrderItems, groupBills, nextKitchenStatus, refundBill, requestApproval, setClient,
  submitOrder, validateNewOrder, type NewOrder,
} from './api';
import { fakeDb, type Call } from '../test/fakeDb';
import type { Order } from './types';

const pizza = { name: 'Fajita Pizza (Large 12")', qty: 2, price: 150000, itemId: 102, size: 'Large 12"', modifiers: [{ group: 'Crust', name: 'Stuffed', price: 20000 }] };
const base: NewOrder = { orderType: 'Dine-in', tableId: 3, lines: [pizza], note: 'less spicy', customerPhone: '', customerAddress: '' };
const orderRow = (over: Record<string, unknown> = {}) => ({
  id: 'ORD1', table_id: 3, items: [{ name: 'x', qty: 2, price: 1500 }], status: 'pending', total: 3000, order_type: 'Dine-in', bill_id: null, updated_at: 't0', ...over,
});
const answer = (data: unknown) => ({ data, error: null });
const payload = (c?: Call) => c?.payload as Record<string, unknown>;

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
  it('sends the lines in rupees with the key and the device, and writes no table itself', async () => {
    const { db, calls } = fakeDb(() => answer(orderRow()));
    setClient(db);
    const o = await submitOrder(base, 'key-1');
    expect(o.total).toBe(300000);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ table: 'create_order', op: 'rpc' });
    const p = payload(calls[0]);
    expect(p.p_key).toBe('key-1');
    expect(p.p_device).toMatch(/^Device /);
    expect(p.p_order).toMatchObject({ order_type: 'Dine-in', table_id: 3, note: 'less spicy', lines: [{ itemId: 102, price: 1500, qty: 2, modifiers: [{ group: 'Crust', name: 'Stuffed', price: 200 }] }] });
  });
  it('tells the cashier when an earlier send had arrived with other items', async () => {
    setClient(fakeDb(() => answer(orderRow({ total: 999 }))).db);
    await expect(submitOrder(base, 'key-1')).rejects.toBeInstanceOf(AlreadySentError);
  });
  it('refuses an invalid order before touching the database', async () => {
    const { db, calls } = fakeDb(() => undefined);
    setClient(db);
    await expect(submitOrder({ ...base, lines: [] }, 'k')).rejects.toThrow(/items/);
    expect(calls).toHaveLength(0);
  });
});

describe('orders to bill', () => {
  const ord = (id: string, over: Partial<Order> = {}): Order => ({
    id, tableId: 3, lines: [{ name: 'A', qty: 1, price: 100000 }], status: 'ready', note: '', time: '', waiter: 'Ali', isAddOn: false,
    total: 100000, orderType: 'Dine-in', customerPhone: '', customerAddress: '', billId: null, createdAt: '', updatedAt: '', ...over,
  });
  it('merges dine-in orders of one table; takeaway stays apart; billed orders are left out', () => {
    const groups = groupBills([ord('O1'), ord('O2', { isAddOn: true }), ord('T1', { orderType: 'Takeaway', tableId: null }), ord('O3', { tableId: 4, billId: 'b1' })]);
    expect(groups.map(g => [g.billKey, g.orders.length, g.lines.length])).toEqual([['3', 2, 2], ['T1', 1, 1]]);
  });
  it('kitchen flow: new → preparing → ready', () => {
    expect(nextKitchenStatus('pending')).toBe('preparing');
    expect(nextKitchenStatus('preparing')).toBe('ready');
    expect(nextKitchenStatus('ready')).toBeNull();
  });
  it('items left to cancel = ordered minus cancelled', async () => {
    setClient(fakeDb(c => (c.table === 'order_items'
      ? answer([{ id: 1, name: 'A', qty: 3, unit_price: 100, modifiers: [{ name: 'Cheese' }] }, { id: 2, name: 'B', qty: 1, unit_price: 50, modifiers: [] }])
      : answer([{ order_item_id: 1, qty: 1 }, { order_item_id: 2, qty: 1 }]))).db);
    expect(await fetchOrderItems('O1')).toEqual([{ id: 1, name: 'A', qty: 2, price: 10000, modifiers: 'Cheese' }]);
  });
});

describe('bills', () => {
  it('sends choices and the expected total in rupees; no payments = bill to pay later', async () => {
    const { db, calls } = fakeDb(() => answer({ id: 'b1', invoice_no: '20261212-0001', total: 1900.5, status: 'open', items: [] }));
    setClient(db);
    const bill = await createBill({ key: 'k', orderIds: ['O1'], discount: 10000, discountReason: { code: 'promotion', text: '' }, deliveryCharge: 50, perHead: 0, expectedTotal: 190050, payments: null });
    expect(bill).toMatchObject({ invoiceNo: '20261212-0001', total: 190050, status: 'open' });
    expect(payload(calls[0])).toMatchObject({
      p_key: 'k', p_payments: null, p_approval: null,
      p_bill: { order_ids: ['O1'], discount: 100, discount_reason_code: 'promotion', delivery_charge: 0.5, expected_total: 1900.5 },
    });
  });
  it('shows the text of a database refusal', async () => {
    setClient(fakeDb(() => ({ data: null, error: { message: 'Manager approval is needed', code: '42501' } })).db);
    await expect(refundBill({ key: 'k', billId: 'b', amount: 100, method: 'cash', reason: { code: 'other', text: 'x' }, approvalId: 'a' })).rejects.toThrow('Manager approval is needed');
  });
  it('a wrong or locked PIN gives no approval', async () => {
    const ask = () => requestApproval({ approverId: 'm', pin: '1', action: 'refund', target: 'b', maxAmount: 100 });
    for (const [status, text] of [['wrong_pin', /Wrong PIN/], ['locked', /Too many/], ['not_allowed', /cannot approve/]] as const) {
      setClient(fakeDb(() => answer({ status })).db);
      await expect(ask()).rejects.toThrow(text);
    }
    setClient(fakeDb(() => answer({ status: 'ok', approval_id: 'ap1' })).db);
    expect(await ask()).toBe('ap1');
  });
});
