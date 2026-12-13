// Kitchen tickets, paper tickets and stations (migrations 0020 and 0021).
import type { QueryClient } from '@tanstack/react-query';
import type { Tables } from '../lib/database.types';
import { deviceLabel } from '../lib/device';
import type { Ticket, TicketHead, TicketLine, TicketStatus } from '../lib/kitchen';
import { check } from '../lib/supabase';
import { call, client } from './api';
import { cached } from './cached';
import { orderTypeOf } from './mappers';

export interface PaperTicket extends TicketHead {
  id: number; ticketId: number; kind: 'kot' | 'cancel'; duplicate: boolean; lines: TicketLine[]; reason: string; createdBy: string;
  createdAt: string; orderedAt: string; printedAt: string | null; printer: string; error: string;
}
export interface Station { id: number; name: string; active: boolean; categories: number[] }

const linesOf = (j: unknown): TicketLine[] => (Array.isArray(j) ? j : []).map((l: Record<string, unknown>) => ({
  name: String(l.name ?? ''), qty: Number(l.qty), cancelled: Number(l.cancelled ?? 0), details: String(l.details ?? ''),
  modifiers: Array.isArray(l.modifiers) ? l.modifiers.map(String) : [],
}));

type HeadRow = Pick<Tables<'kitchen_board'>, 'day_no' | 'order_id' | 'station_id' | 'station_name' | 'order_type' | 'table_id' | 'customer_phone'
  | 'customer_address' | 'note' | 'waiter' | 'is_add_on'>;
const headOf = (r: HeadRow): TicketHead => ({
  dayNo: Number(r.day_no), orderId: r.order_id ?? '', stationId: r.station_id == null ? null : Number(r.station_id), stationName: r.station_name ?? '',
  orderType: orderTypeOf(r.order_type), tableId: r.table_id == null ? null : Number(r.table_id), customerPhone: r.customer_phone ?? '',
  customerAddress: r.customer_address ?? '', note: r.note ?? '', waiter: r.waiter ?? '', isAddOn: !!r.is_add_on,
});

/** Tickets still to be made, picked up or (cancelled) seen. */
export async function fetchBoard(): Promise<Ticket[]> {
  const rows = check(await client().from('kitchen_board').select('*').order('id'));
  const now = Date.now();
  return rows.map(r => ({ ...headOf(r), id: Number(r.id), status: r.status as TicketStatus, lines: linesOf(r.items), since: now - Number(r.age_seconds) * 1000 }));
}

export async function moveTicket(id: number, status: TicketStatus | 'cleared'): Promise<void> {
  await call('set_ticket_status', { p_ticket_id: id, p_status: status, p_device: deviceLabel() });
}

/** All stations of the order at once. */
export async function serveOrder(orderId: string): Promise<void> {
  await call('set_order_status', { p_order_id: orderId, p_status: 'served', p_device: deviceLabel() });
}

const paperFromRow = (r: Tables<'kitchen_print_list'>): PaperTicket => ({
  ...headOf(r), id: Number(r.id), ticketId: Number(r.ticket_id), kind: r.kind === 'cancel' ? 'cancel' : 'kot', duplicate: !!r.duplicate,
  lines: linesOf(r.lines), reason: r.reason ?? '', createdBy: r.created_by_name ?? '', createdAt: r.created_at ?? '', orderedAt: r.ordered_at ?? '',
  printedAt: r.printed_at, printer: r.printer_device ?? '', error: r.error ?? '',
});

/** The paper tickets of the last day, newest first. */
export async function fetchPapers(): Promise<PaperTicket[]> {
  return check(await client().from('kitchen_print_list').select('*').order('id', { ascending: false }).limit(100)).map(paperFromRow);
}

/** Tickets a printer refused, as long as they are tried again (claim_kitchen_prints: 2 hours). */
export async function fetchPrintProblems(): Promise<PaperTicket[]> {
  return check(await client().from('kitchen_print_list').select('*').is('printed_at', null).neq('error', '')
    .gte('created_at', new Date(Date.now() - 2 * 3_600_000).toISOString()).order('id')).map(paperFromRow);
}

/** Number of the newest paper ticket: a PC that starts to print begins after it. */
export async function newestPaper(): Promise<number> {
  return Number(check(await client().from('kitchen_prints').select('id').order('id', { ascending: false }).limit(1))[0]?.id ?? 0);
}

/** Takes the waiting tickets for this PC; nobody else gets them. skip: stations it does not print, 0 = none. */
export async function claimPapers(after: number, skip: number[]): Promise<PaperTicket[]> {
  const rows = await call('claim_kitchen_prints', { p_device: deviceLabel(), p_after: after, p_skip: skip });
  return ((rows ?? []) as Tables<'kitchen_print_list'>[]).map(paperFromRow);
}

export async function finishPaper(id: number, error = ''): Promise<void> {
  await call('finish_kitchen_print', { p_id: id, p_error: error, p_device: deviceLabel() });
}

/** cancelId: that CANCEL ticket again; null = what is left of the order. here: this device prints it. */
export async function reprint(ticketId: number, cancelId: number | null, here: boolean): Promise<PaperTicket> {
  return paperFromRow(await call('reprint_kitchen_ticket', { p_ticket_id: ticketId, p_cancel_id: cancelId, p_here: here, p_device: deviceLabel() }) as Tables<'kitchen_print_list'>);
}

export const fetchStations = () => cached('stations', loadStations);
async function loadStations(): Promise<Station[]> {
  const [stations, cats] = await Promise.all([client().from('kitchen_stations').select('*').order('id'), client().from('kitchen_station_categories').select('*')]);
  const list = check(cats);
  return check(stations).map(s => ({ id: s.id, name: s.name, active: s.active, categories: list.filter(c => c.station_id === s.id).map(c => c.category_id) }));
}

export async function saveStation(s: Omit<Station, 'id'> & { id: number | null }): Promise<void> {
  await call('save_kitchen_station', { p_id: s.id, p_name: s.name, p_active: s.active, p_categories: s.categories, p_device: deviceLabel() });
}

/** The database calls on every change of a ticket. Polling stays as a safety net. */
export function watchKitchen(qc: QueryClient, kitchen: readonly unknown[], orders: readonly unknown[]): () => void {
  const changed = () => { void qc.invalidateQueries({ queryKey: kitchen }); void qc.invalidateQueries({ queryKey: orders }); };
  const channel = client().channel('kitchen')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'kitchen_tickets' }, changed)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'kitchen_prints' }, changed)
    // Also after a reconnect: whatever was missed is read now.
    .subscribe(status => { if (status === 'SUBSCRIBED') changed(); });
  return () => { void client().removeChannel(channel); };
}
