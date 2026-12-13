// Cash shifts, permissions and employees (migrations 0018 and 0019). Money is
// in paisa here. What a role may do is checked by the database on every call.
import { deviceLabel } from '../lib/device';
import { toPaisa, toRupees } from '../lib/money';
import { check } from '../lib/supabase';
import { call, client } from './api';
import { read } from './cached';
import { LOCAL_SHIFT, movementsWith, overlay, shiftWith } from './local';
import { submit } from './outbox';
import type { Permission, Role } from './types';

const device = () => ({ p_device: deviceLabel() });
type Raw = Record<string, unknown>;
const str = (v: unknown) => (v == null ? '' : String(v));
const paisaOrNull = (v: unknown) => (v == null ? null : toPaisa(v));

// ── Tills and the open shift ───────────────────────────────────────────────
export interface Till { id: number; name: string; active: boolean }
export async function fetchTills(): Promise<Till[]> {
  return check(await client().from('tills').select('id, name, active').order('id'));
}
export async function saveTill(t: { id: number | null; name: string; active: boolean }): Promise<void> {
  await call('save_till', { p_id: t.id, p_name: t.name, p_active: t.active, ...device() });
}
export async function setDeviceTill(tillId: number): Promise<void> {
  await call('set_device_till', { p_till_id: tillId, ...device() });
}

export interface OpenShift { id: number; openedBy: string; openedByName: string; openedAt: string; openingCash: number; canClose: boolean }
/** elsewhere: the own shift that is still open on another till. */
export interface TillState { tillId: number; till: string; shift: OpenShift | null; elsewhere: string | null }
export const fetchShift = async (): Promise<TillState> => overlay(await read('shift', loadShift), shiftWith);
async function loadShift(): Promise<TillState> {
  const r = (await call('current_shift', device())) as Raw;
  const s = r.shift as Raw | null;
  return {
    tillId: Number(r.till_id), till: str(r.till), elsewhere: (r.elsewhere as string | null) ?? null,
    shift: s && {
      id: Number(s.id), openedBy: str(s.opened_by), openedByName: str(s.opened_by_name), openedAt: str(s.opened_at), openingCash: toPaisa(s.opening_cash), canClose: !!s.can_close,
    },
  };
}
export async function openShift(a: { key: string; opening: number; note: string }): Promise<void> {
  await submit('shift', a.key, () => ({ label: 'Opening of the shift', amount: a.opening, data: { opening: toRupees(a.opening), note: a.note } }));
}

// ── Cash out of the drawer ─────────────────────────────────────────────────
export const EXPENSE_CATEGORIES = ['Gas', 'Fuel', 'Groceries', 'Cleaning', 'Repairs', 'Electricity and water', 'Delivery', 'Staff food', 'Other'];
export type MoveKind = 'expense' | 'supplier' | 'withdrawal' | 'drop';
export const MOVE_LABEL: Record<MoveKind, string> = { expense: 'Expense', supplier: 'Paid to supplier', withdrawal: 'Taken by the owner', drop: 'To the safe or bank' };
export interface Movement {
  id: number; kind: MoveKind; amount: number; category: string; reason: string; approvedBy: string; createdBy: string; at: string; reversalOf: number | null;
  /** Made by a supplier or salary payment: it is cancelled there. */ fromElsewhere: boolean;
}
export async function fetchMovements(shiftId: number): Promise<Movement[]> {
  return overlay(shiftId === LOCAL_SHIFT ? { value: [], at: Number.MAX_SAFE_INTEGER } : await read(`movements:${shiftId}`, () => loadMovements(shiftId)), movementsWith);
}
async function loadMovements(shiftId: number): Promise<Movement[]> {
  const rows = check(await client().from('cash_movements').select('*').eq('cash_session_id', shiftId).order('id', { ascending: false }));
  return rows.map(r => ({
    id: r.id, kind: r.kind as MoveKind, amount: toPaisa(r.amount), category: r.category, reason: r.reason_text, approvedBy: r.approved_by_name, createdBy: r.created_by_name,
    at: r.created_at, reversalOf: r.reversal_of, fromElsewhere: r.kind === 'supplier' || r.category.startsWith('Salary'),
  }));
}
export async function addMovement(m: { key: string; kind: 'expense' | 'withdrawal' | 'drop'; amount: number; category: string; reason: string }, approvalId?: string): Promise<void> {
  // A withdrawal needs the PIN of a manager, and only the server can check it.
  await submit('cash', m.key, () => ({
    label: m.category || MOVE_LABEL[m.kind], amount: m.amount, data: { kind: m.kind, amount: toRupees(m.amount), category: m.category, reason: m.reason },
  }), approvalId);
}
export async function reverseMovement(id: number, reason: string): Promise<void> {
  await call('reverse_cash_movement', { p_id: id, p_reason: reason, ...device() });
}

// ── Closing, sign-off, summary ─────────────────────────────────────────────
/** Pakistani notes and coins, in rupees. */
export const NOTES = [5000, 1000, 500, 100, 50, 20, 10, 5, 2, 1];
export interface Figures {
  openingCash: number; cashSales: number; cashRefunds: number; cardSales: number; onlineSales: number; expenses: number; supplierPaid: number; withdrawals: number;
  expectedCash: number; countedCash: number | null; /** < 0: short. */ difference: number | null;
}
export interface Shift extends Figures {
  id: number; till: string; businessDate: string; open: boolean; openedBy: string; openedByName: string; openedAt: string; closedBy: string; closedByName: string; closedAt: string | null;
  openingNote: string; closingNote: string; counts: Record<string, number> | null; flagged: boolean; reviewedBy: string; reviewNote: string;
}
const figures = (r: Raw): Figures => ({
  openingCash: toPaisa(r.opening_cash), cashSales: toPaisa(r.cash_sales), cashRefunds: toPaisa(r.cash_refunds), cardSales: toPaisa(r.card_sales), onlineSales: toPaisa(r.online_sales),
  expenses: toPaisa(r.expenses), supplierPaid: toPaisa(r.supplier_paid), withdrawals: toPaisa(r.withdrawals), expectedCash: toPaisa(r.expected_cash),
  countedCash: paisaOrNull(r.counted_cash), difference: paisaOrNull(r.difference),
});
const shiftFromJson = (r: Raw): Shift => ({
  ...figures(r), id: Number(r.id), till: str(r.till), businessDate: str(r.business_date), open: r.status === 'open', openedBy: str(r.opened_by), openedByName: str(r.opened_by_name),
  openedAt: str(r.opened_at), closedBy: str(r.closed_by), closedByName: str(r.closed_by_name), closedAt: (r.closed_at as string | null) ?? null, openingNote: str(r.opening_note),
  closingNote: str(r.closing_note), counts: (r.denominations as Record<string, number> | null) ?? null, flagged: !!r.flagged, reviewedBy: str(r.reviewed_by_name), reviewNote: str(r.review_note),
});
/** counts: { "5000": 2 }, notes and coins; empty = only the total was typed. */
export async function closeShift(a: { id: number; counted: number; counts: Record<string, number>; note: string }): Promise<Shift> {
  return shiftFromJson((await call('close_shift', {
    p_id: a.id, p_counted: toRupees(a.counted), p_counts: Object.keys(a.counts).length ? a.counts : null, p_note: a.note, ...device(),
  })) as Raw);
}
export async function reviewShift(id: number, note: string): Promise<void> {
  await call('review_shift', { p_id: id, p_note: note, ...device() });
}
export interface CashReport { businessDate: string; shifts: Shift[]; totals: Figures & { openShifts: number }; waiting: { date: string; count: number }[] }
export async function fetchCashReport(date?: string): Promise<CashReport> {
  const r = (await call('cash_report', date ? { p_date: date } : {})) as Raw;
  const t = r.totals as Raw;
  return {
    businessDate: str(r.business_date), shifts: (r.shifts as Raw[]).map(shiftFromJson), totals: { ...figures(t), openShifts: Number(t.open_shifts) },
    waiting: (r.waiting as Raw[]).map(w => ({ date: str(w.business_date), count: Number(w.count) })),
  };
}

export interface OwnerAlert { id: number; message: string; at: string; date: string }
export async function fetchAlerts(): Promise<OwnerAlert[]> {
  const rows = check(await client().from('owner_alerts').select('id, message, created_at').eq('kind', 'cash_shortage').is('seen_at', null).order('id'));
  return rows.map(r => ({ id: r.id, message: r.message, at: r.created_at, date: /on (\d{4}-\d{2}-\d{2}):/.exec(r.message)?.[1] ?? '' }));
}
export async function seenAlert(id: number): Promise<void> {
  await call('seen_alert', { p_id: id, ...device() });
}

// ── Permissions ────────────────────────────────────────────────────────────
export interface RolePermission { role: Role; permission: Permission; allowed: boolean; locked: boolean }
export async function fetchPermissions(): Promise<RolePermission[]> {
  return check(await client().from('role_permissions').select('role, permission, allowed, locked')) as RolePermission[];
}
export async function setPermission(p: RolePermission): Promise<void> {
  await call('set_role_permission', { p_role: p.role, p_permission: p.permission, p_allowed: p.allowed, ...device() });
}

// ── Employees ──────────────────────────────────────────────────────────────
export interface Employee { id: number; name: string; phone: string; cnic: string; designation: string; address: string; salary: number; active: boolean; advance: number }
export async function fetchEmployees(): Promise<Employee[]> {
  return check(await client().from('employee_list').select('*').order('name')).map(r => ({
    id: Number(r.id), name: r.name ?? '', phone: r.phone ?? '', cnic: r.cnic ?? '', designation: r.designation ?? '', address: r.address ?? '', salary: toPaisa(r.salary),
    active: r.active !== false, advance: toPaisa(r.advance_balance),
  }));
}
export async function saveEmployee(e: Omit<Employee, 'id' | 'advance'> & { id?: number }): Promise<void> {
  await call('save_employee', {
    p_employee: { id: e.id ?? null, name: e.name, phone: e.phone, cnic: e.cnic, designation: e.designation, address: e.address, salary: toRupees(e.salary), active: e.active }, ...device(),
  });
}

export type Attendance = 'present' | 'late' | 'absent';
export interface AttendanceRow { employeeId: number; date: string; status: Attendance }
/** month: 'YYYY-MM' */
export async function fetchAttendance(month: string): Promise<AttendanceRow[]> {
  const rows = check(await client().from('staff_attendance').select('employee_id, work_date, status').gte('work_date', `${month}-01`).lte('work_date', `${month}-${lastDay(month)}`));
  return rows.map(r => ({ employeeId: r.employee_id, date: r.work_date, status: r.status as Attendance }));
}
const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
export async function markAttendance(employeeId: number, date: string, status: Attendance): Promise<void> {
  await call('mark_attendance', { p_employee_id: employeeId, p_date: date, p_status: status, ...device() });
}

export type StaffPayKind = 'salary' | 'advance' | 'settlement';
export const STAFF_METHODS = { cash: 'Cash', bank: 'Bank transfer', cheque: 'Cheque' } as const;
export type StaffMethod = keyof typeof STAFF_METHODS;
export interface StaffPayment {
  id: number; employeeId: number; kind: StaffPayKind; month: string; amount: number; deducted: number; method: string; fromTill: boolean; note: string; by: string; date: string; reversalOf: number | null;
}
export async function fetchStaffPayments(by: { month?: string; employeeId?: number }): Promise<StaffPayment[]> {
  let q = client().from('staff_payments').select('*');
  if (by.month) q = q.eq('salary_month', `${by.month}-01`);
  if (by.employeeId) q = q.eq('employee_id', by.employeeId);
  return check(await q.order('id', { ascending: false }).limit(500)).map(r => ({
    id: r.id, employeeId: r.employee_id, kind: r.kind as StaffPayKind, month: (r.salary_month ?? '').slice(0, 7), amount: toPaisa(r.amount), deducted: toPaisa(r.advance_deducted),
    method: r.method, fromTill: r.from_till, note: r.reason_text, by: r.paid_by_name, date: r.business_date, reversalOf: r.reversal_of,
  }));
}
export async function payStaff(p: {
  key: string; employeeId: number; kind: StaffPayKind; month?: string; amount: number; deduct?: number; method?: StaffMethod; fromTill?: boolean; note: string;
}): Promise<void> {
  await call('pay_staff', {
    p_key: p.key, p_payment: {
      employee_id: p.employeeId, kind: p.kind, month: p.month ?? null, amount: toRupees(p.amount), deduct: toRupees(p.deduct ?? 0), method: p.method ?? '',
      from_till: p.method === 'cash' && !!p.fromTill, note: p.note,
    }, ...device(),
  });
}
export async function reverseStaffPayment(id: number, reason: string): Promise<void> {
  await call('reverse_staff_payment', { p_id: id, p_reason: reason, ...device() });
}
