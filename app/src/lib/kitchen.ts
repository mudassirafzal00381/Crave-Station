// Rules of the kitchen screens. Pure functions (tested), no prices anywhere.
import type { OrderType } from '../data/types';

export type TicketStatus = 'new' | 'preparing' | 'ready' | 'served' | 'cancelled';
export interface TicketLine { name: string; qty: number; modifiers: string[]; details: string; cancelled?: number }

/** What a screen or a paper ticket says about the order. */
export interface TicketHead {
  dayNo: number; orderId: string; stationId: number | null; stationName: string; orderType: OrderType; tableId: number | null;
  customerPhone: string; customerAddress: string; note: string; waiter: string; isAddOn: boolean;
}
/** The work of one station for one order. */
export interface Ticket extends TicketHead {
  id: number; status: TicketStatus; lines: TicketLine[];
  /** When it was ordered, in the clock of this device. */
  since: number;
}

const NEXT: Partial<Record<TicketStatus, TicketStatus | 'cleared'>> = { new: 'preparing', preparing: 'ready', ready: 'served', cancelled: 'cleared' };
export const nextStatus = (s: TicketStatus) => NEXT[s] ?? null;

/** "#12 · Table 3" / "#12 · Takeaway". */
export const ticketTitle = (t: Pick<TicketHead, 'dayNo' | 'orderType' | 'tableId'>) =>
  `#${t.dayNo} · ${t.orderType === 'Dine-in' ? `Table ${t.tableId ?? ''}` : t.orderType}`;

/** Unfinished food only: 'soon' from half of the limit, 'late' from the limit on. */
export function lateness(t: Pick<Ticket, 'status' | 'since'>, lateMinutes: number, now = Date.now()): '' | 'soon' | 'late' {
  if (t.status !== 'new' && t.status !== 'preparing') return '';
  const minutes = (now - t.since) / 60_000;
  return minutes >= lateMinutes ? 'late' : minutes >= lateMinutes / 2 ? 'soon' : '';
}

/** 0:07, 12:30, 1:05:00 */
export function elapsed(since: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - since) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** Finished tickets at the end, otherwise oldest first. */
export const sortTickets = (list: Ticket[]) =>
  [...list].sort((a, b) => Number(a.status === 'ready') - Number(b.status === 'ready') || a.since - b.since || a.id - b.id);

/** One ticket per order whose stations are all done. */
export function readyOrders(list: Ticket[]): Ticket[] {
  const orders = new Map<string, Ticket[]>();
  for (const t of list) if (t.status !== 'cancelled') orders.set(t.orderId, [...(orders.get(t.orderId) ?? []), t]);
  return [...orders.values()].filter(ts => ts.every(t => t.status === 'ready')).map(ts => ts[0]!);
}
