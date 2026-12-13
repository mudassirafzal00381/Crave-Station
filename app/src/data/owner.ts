// Owner dashboard and reports (migrations 0022 and 0023). Every figure comes
// finished from the database; nothing is added up here. Read-only, except for
// marking an alert as seen and switching phone messages on or off.
import type { QueryClient } from '@tanstack/react-query';
import { deviceLabel } from '../lib/device';
import { toPaisa } from '../lib/money';
import type { Unit } from '../lib/units';
import type { Report } from '../lib/report';
import { supabase } from '../lib/supabase';
import { call, client } from './api';

type Raw = Record<string, unknown>;
const str = (v: unknown) => (v == null ? '' : String(v));
const paisaOrNull = (v: unknown) => (v == null ? null : toPaisa(v));
const list = (v: unknown) => (Array.isArray(v) ? (v as Raw[]) : []);

export type AlertKind = 'cash_shortage' | 'void' | 'refund' | 'large_discount' | 'offline_price' | 'offline_removed' | 'failed_login' | 'recovery_code' | 'backup_failed';
export interface DashboardAlert { id: number; kind: AlertKind; message: string; at: string; seen: boolean; billId: string | null; shiftDay: string | null }
export interface Activity { id: number; at: string; who: string; role: string; action: string; record: string; amount: number | null; details: string }
export interface Point { key: string; sales: number; bills: number }
/** Money in paisa. null = this role may not see it. */
export interface Dashboard {
  from: string; to: string; today: string; at: string;
  sales: number; orders: number; bills: number; average: number; openBills: number; discounts: number; tax: number; refunds: number; refundsCount: number; expenses: number;
  foodCost: number | null; losses: number | null; profit: number | null; noRecipe: number; drawerCash: number | null;
  cash: number; card: number; online: number; easypaisa: number; jazzcash: number;
  hours: Point[]; days: Point[]; months: Point[];
  topItems: { name: string; qty: number; sales: number }[];
  shifts: { id: number; till: string; by: string; openedAt: string; openingCash: number; expectedCash: number | null }[];
  lowStock: { id: number; name: string; unit: Unit; stock: number; minLevel: number; negative: boolean }[] | null;
  dues: { id: number; name: string; balance: number }[] | null; duesTotal: number | null;
  alerts: DashboardAlert[]; activity: Activity[];
}

/** Both days empty: the current business day. */
export async function fetchDashboard(from: string, to: string): Promise<Dashboard> {
  const r = (await call('owner_dashboard', { p_from: from || null, p_to: to || null })) as Raw;
  const pay = (r.payments ?? {}) as Raw;
  const points = (v: unknown, key: string): Point[] => list(v).map(x => ({ key: str(x[key]), sales: toPaisa(x.sales), bills: Number(x.bills) }));
  return {
    from: str(r.from), to: str(r.to), today: str(r.today), at: str(r.generated_at),
    sales: toPaisa(r.sales), orders: Number(r.orders), bills: Number(r.bills), average: toPaisa(r.average), openBills: Number(r.open_bills), discounts: toPaisa(r.discounts),
    tax: toPaisa(r.tax), refunds: toPaisa(r.refunds), refundsCount: Number(r.refunds_count), expenses: toPaisa(r.expenses),
    foodCost: paisaOrNull(r.food_cost), losses: paisaOrNull(r.losses), profit: paisaOrNull(r.profit), noRecipe: Number(r.no_recipe ?? 0), drawerCash: paisaOrNull(r.drawer_cash),
    cash: toPaisa(pay.cash), card: toPaisa(pay.card), online: toPaisa(pay.online), easypaisa: toPaisa(pay.easypaisa), jazzcash: toPaisa(pay.jazzcash),
    hours: points(r.hours, 'hour'), days: points(r.days, 'day'), months: points(r.months, 'month'),
    topItems: list(r.top_items).map(x => ({ name: str(x.name), qty: Number(x.qty), sales: toPaisa(x.sales) })),
    shifts: list(r.shifts).map(x => ({ id: Number(x.id), till: str(x.till), by: str(x.by), openedAt: str(x.opened_at), openingCash: toPaisa(x.opening_cash), expectedCash: paisaOrNull(x.expected_cash) })),
    lowStock: r.low_stock == null ? null : list(r.low_stock).map(x => ({ id: Number(x.id), name: str(x.name), unit: x.unit as Unit, stock: Number(x.stock), minLevel: Number(x.min_level), negative: x.status === 'negative' })),
    dues: r.dues == null ? null : list(r.dues).map(x => ({ id: Number(x.id), name: str(x.name), balance: toPaisa(x.balance) })), duesTotal: paisaOrNull(r.dues_total),
    alerts: list(r.alerts).map(x => ({ id: Number(x.id), kind: x.kind as AlertKind, message: str(x.message), at: str(x.at), seen: !!x.seen, billId: (x.bill_id as string | null) ?? null, shiftDay: (x.shift_day as string | null) ?? null })),
    activity: list(r.activity).map(x => ({ id: Number(x.id), at: str(x.at), who: str(x.who), role: str(x.role), action: str(x.action), record: str(x.record), amount: paisaOrNull(x.amount), details: str(x.details) })),
  };
}

export async function fetchReport(name: string, from: string, to: string): Promise<Report> {
  return (await call('owner_report', { p_report: name, p_from: from, p_to: to })) as Report;
}

/** Plain data for a file; only the owner, and written to the audit log. */
export async function fetchExport(name: string, from: string, to: string): Promise<Report> {
  return (await call('owner_export', { p_what: name, p_from: from, p_to: to })) as Report;
}

const LIVE_TABLES = ['bills', 'payments', 'bill_adjustments', 'cash_sessions', 'cash_movements', 'expense_ledger', 'owner_alerts', 'goods_receipts', 'supplier_payments', 'stock_losses'];

/** Listens for changes and asks for new totals, at most about twice a second. */
export function watchOwner(qc: QueryClient, key: readonly unknown[], onLive: (live: boolean) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const changed = () => {
    timer ??= setTimeout(() => { timer = null; void qc.invalidateQueries({ queryKey: key }); }, 400);
  };
  let channel = client().channel('owner');
  for (const table of LIVE_TABLES) channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, changed);
  channel.subscribe(status => {
    onLive(status === 'SUBSCRIBED');
    // Also after a reconnect: whatever was missed is read now.
    if (status === 'SUBSCRIBED') changed();
  });
  return () => { if (timer) clearTimeout(timer); void client().removeChannel(channel); };
}

// ── Messages to the phone ──────────────────────────────────────────────────
export async function savePushSubscription(subscription: PushSubscriptionJSON): Promise<void> {
  await call('save_push_subscription', { p_subscription: subscription, p_device: deviceLabel() });
}
export async function removePushSubscription(endpoint: string): Promise<void> {
  await call('remove_push_subscription', { p_endpoint: endpoint });
}
/** null = the owner has not set up messages on the server yet. */
export async function fetchPushKey(): Promise<string | null> {
  const r = await supabase.functions.invoke('push-alerts', { body: { action: 'key' } });
  return r.error ? null : ((r.data as { key?: string } | null)?.key ?? null);
}
export async function sendTestPush(): Promise<number> {
  const r = await supabase.functions.invoke('push-alerts', { body: { action: 'test' } });
  if (r.error) throw new Error('The test message could not be sent');
  return Number((r.data as { sent?: number }).sent ?? 0);
}
