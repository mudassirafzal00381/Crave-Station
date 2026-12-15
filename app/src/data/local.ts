// Puts the entries of this device (data/outbox.ts) on top of what the server
// said last, so that every screen shows them at once, also without internet.
// Each function changes nothing when the server already knows the entry.
import { localEntries, localEntry, type Entry } from './outbox';
import type { Read } from './cached';
import type { Movement, TillState } from './staffcash';
import type { Bill, BillDetail, DiningTable, Order } from './types';

export const billNumber = (b: Pick<Bill, 'invoiceNo' | 'deviceNo'>) => b.invoiceNo || b.deviceNo;
/** The shift that was opened on this device and is not on the server yet. */
export const LOCAL_SHIFT = 0;

/** An open bill after one more payment: paid, or still open when that was a part. */
export function withPayments(b: Bill, payments: { method: Bill['methods'][number]; amount: number }[]): Bill {
  const paidTotal = b.paidTotal + payments.reduce((a, p) => a + p.amount, 0);
  return { ...b, status: paidTotal >= b.total ? 'paid' : 'open', paidTotal, methods: [...new Set([...b.methods, ...payments.map(p => p.method)])] };
}
const isPart = (e: Entry) => (e.data.payments as { part?: boolean }[] | undefined)?.some(p => p.part) ?? false;

export function ordersWith(orders: Order[], entries: Entry[]): Order[] {
  const list = new Map(orders.map(o => [o.id, o]));
  const billed = (id: string, bill: Bill) => {
    const o = list.get(id);
    if (!o) return;
    if (bill.status === 'open') list.set(id, { ...o, billId: bill.id });
    else list.delete(id);
  };
  for (const e of entries) {
    if (e.order && !list.has(e.order.id)) list.set(e.order.id, e.order);
    if (e.bill) for (const id of e.bill.bill.orderIds) billed(id, e.bill.bill);
    if (e.kind === 'payment' && !isPart(e)) for (const o of [...list.values()]) if (o.billId === e.data.bill_id) list.delete(o.id);
  }
  return [...list.values()];
}

/** Newest first, as the server gives them. */
export function billsWith(bills: Bill[], entries: Entry[], f: { date?: string; status?: string } = {}): Bill[] {
  const list = new Map(bills.map(b => [b.id, b]));
  for (const e of entries) {
    if (e.bill && !list.has(e.key)) list.set(e.key, e.bill.bill);
    const b = e.kind === 'payment' ? list.get(String(e.data.bill_id)) : undefined;
    if (b?.status === 'open') list.set(b.id, withPayments(b, e.payments ?? []));
  }
  return [...list.values()].filter(b => (!f.date || b.businessDate === f.date) && (!f.status || b.status === f.status))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** A table is taken while it has an order or an unpaid bill; paying here sets it free. */
export function tablesWith(tables: DiningTable[], entries: Entry[]): DiningTable[] {
  const status = new Map<number, string>();
  for (const e of entries) {
    if (e.order?.tableId != null) status.set(e.order.tableId, 'occupied');
    const b = e.bill?.bill;
    if (b?.tableId != null && b.status !== 'open') status.set(b.tableId, 'available');
    if (e.kind === 'payment' && e.tableId != null) status.set(e.tableId, 'available');
  }
  return status.size ? tables.map(t => (status.has(t.id) ? { ...t, status: status.get(t.id)! } : t)) : tables;
}

export function shiftWith(state: TillState, entries: Entry[]): TillState {
  const e = state.shift ? undefined : entries.find(x => x.kind === 'shift');
  if (!e) return state;
  return { ...state, shift: { id: LOCAL_SHIFT, openedBy: e.madeBy, openedByName: e.madeByName, openedAt: e.madeAt, openingCash: e.amount, canClose: false } };
}

export function movementsWith(moves: Movement[], entries: Entry[]): Movement[] {
  const mine = entries.filter(e => e.kind === 'cash').map(e => ({
    id: -(e.seq ?? 0), kind: 'expense' as const, amount: e.amount, category: String(e.data.category ?? ''), reason: String(e.data.reason ?? ''), approvedBy: '',
    createdBy: e.madeByName, at: e.madeAt, reversalOf: null, fromElsewhere: true,
  }));
  return [...mine.reverse(), ...moves];
}

/** value of a read + the entries it does not contain yet. */
export async function overlay<T>(r: Read<T>, put: (value: T, entries: Entry[]) => T): Promise<T> {
  return put(r.value, await localEntries(r.at));
}

/** A bill with the payments that were taken here. */
export function detailWith(d: BillDetail, entries: Entry[]): BillDetail {
  if (d.bill.status !== 'open') return d;
  const more = entries.filter(x => x.kind === 'payment' && x.data.bill_id === d.bill.id).flatMap(e => e.payments ?? []);
  return more.length ? { ...d, bill: withPayments(d.bill, more), payments: [...d.payments, ...more] } : d;
}
/** The bill as it was made on this device. */
export const ownBill = async (id: string): Promise<{ detail: BillDetail; sentAt: number } | null> => {
  const e = await localEntry(id);
  return e?.bill ? { detail: e.bill, sentAt: e.sentAt } : null;
};
