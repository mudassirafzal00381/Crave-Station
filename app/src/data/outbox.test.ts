// The outbox without a real server: what is kept, in which order it is sent,
// and what happens after a lost answer, a refusal and a crash.
import { createBill, fetchActiveOrders, fetchBillDetail, fetchBills, payBill, setClient, submitOrder, type NewOrder } from './api';
import { kitchenDone, setOutboxUser, submit, sync, useOutbox, type Entry } from './outbox';
import { addMovement, fetchShift, openShift } from './staffcash';
import { fakeDb, type Answer, type Call } from '../test/fakeDb';
import { localDb, saveSnapshot } from '../lib/localdb';
import { useNet } from '../lib/net';
import type { Profile } from './types';

const ALI: Profile = { userId: 'u1', username: 'ali', name: 'ALI', role: 'cashier', active: true, permissions: ['orders', 'cash'] };
const order: NewOrder = { orderType: 'Takeaway', tableId: null, lines: [{ name: 'Burger', qty: 2, price: 55_000, itemId: 1 }], note: '', customerPhone: '', customerAddress: '' };
const cash = { discount: 0, discountReason: { code: '', text: '' }, deliveryCharge: 0, perHead: 0, taxPercent: 16, serviceChargePercent: 0 };
const LOST: Answer = { data: null, error: { message: 'NoInternetError: No internet connection' } };

let answer: (e: Entry & { data: Record<string, unknown> }) => Answer;
let calls: Call[];
const pushed = () => calls.filter(c => c.table === 'sync_push').map(c => (c.payload as { p_entry: Entry }).p_entry);
const net = (reachable: boolean) => useNet.setState({ reachable, needsSignIn: false });
const statuses = async () => (await localDb.outbox.orderBy('seq').toArray()).map(e => [e.kind, e.status]);
const key = () => crypto.randomUUID();
/** An order that is already on its way: nobody prints its kitchen ticket here any more. */
const sell = async (pay = true) => {
  const k = key();
  const o = await submitOrder(order, k);
  if (o.paperNo) await kitchenDone(k, true);
  const bk = key();
  const bill = await createBill({ ...cash, key: bk, orders: [o], payments: pay ? [{ method: 'cash', amount: 127_600 }] : null });
  return { o, bill, k, bk };
};

beforeEach(async () => {
  await Promise.all([localDb.outbox.clear(), localDb.device.clear(), localDb.snapshots.clear()]);
  localStorage.setItem('crave-app-auth', JSON.stringify({ user: { id: 'u1' }, access_token: 'x' }));
  setOutboxUser(null);
  setOutboxUser(ALI);
  net(true);
  useOutbox.setState({ busy: false, signIn: false });
  answer = e => ({ data: e.kind === 'order' ? { id: e.data.id, items: e.data.lines, total: 1100, order_type: 'Takeaway', status: 'pending' }
    : e.kind === 'bill' ? { id: e.key, invoice_no: `20261213-${String(e.data.device_no).slice(2)}`, device_no: e.data.device_no, total: 1276, status: 'paid', items: [] } : { id: e.key }, error: null });
  const fake = fakeDb(c => (c.table === 'register_device' ? { data: { series: 'A', now: new Date().toISOString(), last_no: 0 }, error: null }
    : c.table === 'sync_push' ? answer((c.payload as { p_entry: never }).p_entry) : LOST));
  calls = fake.calls;
  setClient(fake.db);
  await sync();
  // Every test starts on a device that has been online once.
  await submit('cash', key(), () => ({ label: 'x', amount: 0, data: {} }));
  await localDb.outbox.clear();
  calls.length = 0;
});

describe('without internet', () => {
  it('order, bill and payment work, with numbers of this device, and nothing is sent', async () => {
    net(false);
    const a = await sell(), b = await sell(false);
    expect([a.o.paperNo, b.o.paperNo]).toEqual(['A1', 'A2']);
    expect(a.bill).toMatchObject({ id: a.bk, deviceNo: 'A-0001', invoiceNo: '', total: 127_600, tax: 17_600, status: 'paid', cashier: 'ALI' });
    expect(a.o.id).toMatch(/^ORD\d{13}A$/);
    expect(a.o.id).not.toBe(b.o.id);
    expect(calls).toHaveLength(0);
    // The screens: the paid order is gone, the other one waits for its money.
    await saveSnapshot('orders', []); await saveSnapshot('unpaid', []); await saveSnapshot('bills', []);
    expect((await fetchActiveOrders()).map(o => [o.id, o.billId])).toEqual([[b.o.id, b.bk]]);
    expect((await fetchBills({ status: 'open' })).map(x => x.deviceNo)).toEqual(['A-0002']);
    await payBill(key(), b.bill, [{ method: 'card', amount: 127_600 }]);
    expect(await fetchBills({ status: 'open' })).toEqual([]);
    expect((await fetchBills()).map(x => [x.deviceNo, x.status, x.methods])).toEqual([['A-0002', 'paid', ['card']], ['A-0001', 'paid', ['cash']]]);
    expect(await fetchBillDetail(b.bk)).toMatchObject({ bill: { status: 'paid' }, payments: [{ method: 'card', amount: 127_600, receivedBy: 'ALI' }], orderNo: 'A2' });
    expect(await statuses()).toEqual([['order', 'waiting'], ['bill', 'waiting'], ['order', 'waiting'], ['bill', 'waiting'], ['payment', 'waiting']]);
  });

  it('a bill paid in parts stays open until the last part', async () => {
    net(false);
    const s = await sell(false);
    await saveSnapshot('orders', []); await saveSnapshot('unpaid', []); await saveSnapshot('bills', []);
    const half = await payBill(key(), s.bill, [{ method: 'cash', amount: 100_000 }]);
    expect(half).toMatchObject({ status: 'open', paidTotal: 100_000 });
    expect((await fetchBills({ status: 'open' })).map(x => x.paidTotal)).toEqual([100_000]);
    expect((await fetchActiveOrders()).map(o => o.billId)).toEqual([s.bk]);
    expect(await payBill(key(), half, [{ method: 'card', amount: 27_600 }])).toMatchObject({ status: 'paid', paidTotal: 127_600, methods: ['cash', 'card'] });
    expect(await fetchBills({ status: 'open' })).toEqual([]);
    expect(await fetchActiveOrders()).toEqual([]);
    expect(await fetchBillDetail(s.bk)).toMatchObject({ bill: { status: 'paid' }, payments: [{ amount: 100_000 }, { amount: 27_600 }] });
    net(true);
    await sync(); await sync();
    expect(pushed().filter(e => e.kind === 'payment').map(e => e.data.payments)).toEqual([[expect.objectContaining({ amount: 1000, part: true })], [expect.not.objectContaining({ part: true })]]);
  });

  it('sent once and in order when the internet is back; afterwards the number of the server shows', async () => {
    net(false);
    const s = await sell();
    await saveSnapshot('orders', []);
    net(true);
    await sync(); await sync();
    expect(pushed().map(e => [e.kind, e.offline, e.key])).toEqual([['order', true, s.k], ['bill', true, s.bk]]);
    expect(pushed()[0]!.data).toMatchObject({ id: s.o.id, printed: true, paper_no: 'A1' });
    expect(pushed()[1]!.data).toMatchObject({ order_ids: [s.o.id], device_no: 'A-0001', expected_total: 1276, tax_percent: 16 });
    expect(await statuses()).toEqual([['order', 'sent'], ['bill', 'sent']]);
    net(false);
    expect((await fetchBillDetail(s.bk))?.bill).toMatchObject({ invoiceNo: '20261213-0001', deviceNo: 'A-0001' });
  });

  it('an order waits while its kitchen ticket is being printed', async () => {
    net(false);
    const k = key();
    await submitOrder(order, k);
    net(true);
    await sync();
    expect(pushed()).toHaveLength(0);
    await kitchenDone(k, false);
    await sync();
    expect(pushed()[0]!.data.printed).toBe(false);
  });

  it('a shift can be opened, and an expense belongs to it', async () => {
    net(false);
    await saveSnapshot('shift', { tillId: 1, till: 'Counter', shift: null, elsewhere: null });
    await openShift({ key: key(), opening: 500_000, note: '' });
    expect((await fetchShift()).shift).toMatchObject({ openedByName: 'ALI', openingCash: 500_000, canClose: false });
    await addMovement({ key: key(), kind: 'expense', amount: 9_900, category: 'Gas', reason: 'Cylinder' });
    await expect(addMovement({ key: key(), kind: 'withdrawal', amount: 1, category: '', reason: 'x' }, 'approval')).rejects.toThrow(/manager can approve this only with internet/);
    expect(await statuses()).toEqual([['shift', 'waiting'], ['cash', 'waiting']]);
  });

  it('a new device that was never online cannot sell yet', async () => {
    await localDb.device.clear();
    net(false);
    await expect(submitOrder(order, key())).rejects.toThrow(/Connect it to the internet once/);
  });
});

describe('a bad connection', () => {
  it('a lost answer: the cashier goes on with a receipt, and the same key is sent again', async () => {
    const good = answer;
    answer = e => (e.kind === 'bill' ? LOST : good(e));
    const { bill, bk } = await sell();
    expect(bill).toMatchObject({ deviceNo: 'A-0001', invoiceNo: '', status: 'paid' });
    answer = good;
    await sync();
    expect(new Set(pushed().filter(e => e.kind === 'bill').map(e => e.key))).toEqual(new Set([bk]));
    expect((await statuses()).at(-1)).toEqual(['bill', 'sent']);
  });

  it('the connection ends in the middle: the rest stays in order', async () => {
    net(false);
    await sell(); await sell();
    net(true);
    const good = answer;
    let n = 0;
    answer = e => (++n > 2 ? LOST : good(e));
    await sync();
    expect(await statuses()).toEqual([['order', 'sent'], ['bill', 'sent'], ['order', 'waiting'], ['bill', 'waiting']]);
    answer = good;
    await sync();
    expect((await statuses()).every(s => s[1] === 'sent')).toBe(true);
    expect(pushed().map(e => e.kind)).toEqual(['order', 'bill', 'order', 'order', 'bill']);
  });

  it('an entry of a page that died while sending is sent again by the next page', async () => {
    net(false);
    const k = key();
    await submitOrder(order, k);
    await localDb.outbox.where('key').equals(k).modify({ status: 'sending', offline: false, holdUntil: 0, startedAt: Date.now() - 60_000 });
    net(true);
    await sync();
    expect(await statuses()).toEqual([['order', 'sent']]);
  });
});

describe('a refusal', () => {
  const refuse = (message: string): Answer => ({ data: null, error: { message, code: 'P0001' } });

  it('with internet: the screen shows it, nothing stays behind and the bill number is free again', async () => {
    const o = await submitOrder(order, key());
    const good = answer;
    answer = () => refuse('The total has changed');
    const make = () => createBill({ ...cash, key: key(), orders: [o], payments: null });
    await expect(make()).rejects.toThrow('The total has changed');
    expect(await statuses()).toEqual([['order', 'sent']]);
    answer = good;
    expect((await make()).deviceNo).toBe('A-0001');
  });

  it('after working offline: it stays with its reason, what hangs on it waits, the rest goes on, and it can be tried again', async () => {
    net(false);
    const bad = await sell(); await sell();
    net(true);
    const good = answer;
    answer = e => (e.key === bad.k ? refuse('No shift is open on Counter. Open the shift first.') : good(e));
    await sync();
    expect(await statuses()).toEqual([['order', 'failed'], ['bill', 'waiting'], ['order', 'sent'], ['bill', 'sent']]);
    const [first, second] = await localDb.outbox.orderBy('seq').toArray();
    expect(first).toMatchObject({ error: 'No shift is open on Counter. Open the shift first.', tries: 1 });
    expect(second!.error).toBe('Waits for Order A1');
    answer = good;
    await sync();
    expect((await statuses()).every(s => s[1] === 'sent')).toBe(true);
  });

  it('an ended sign-in is no refusal: everything waits', async () => {
    net(false);
    await sell();
    net(true);
    answer = () => ({ data: null, error: { message: 'JWT expired', code: 'PGRST303' } });
    await sync();
    expect(await statuses()).toEqual([['order', 'waiting'], ['bill', 'waiting']]);
    expect(useOutbox.getState().signIn).toBe(true);
  });

  it('a kitchen account sends nothing', async () => {
    net(false);
    await sell();
    setOutboxUser({ ...ALI, role: 'kitchen', permissions: [] });
    net(true);
    await sync();
    expect(pushed()).toHaveLength(0);
  });
});
