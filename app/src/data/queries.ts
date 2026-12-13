// React Query hooks: one cache for the whole app; screens that change often
// (tables, orders, open bills) refresh every few seconds so several tablets agree.
import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query';
import {
  fetchActiveOrders, fetchApprovers, fetchBillDetail, fetchBills, fetchCashierReport, fetchDay, fetchDayCloses, fetchMenu,
  fetchOrderItems, fetchTables,
} from './api';
import {
  fetchCountLines, fetchExpiring, fetchLosses, fetchLossItems, fetchOrderLines, fetchPurchaseOrders, fetchReceiptItems, fetchReceipts, fetchStatement,
  fetchStockReport, fetchStocktakes, fetchSuppliers, type LossKind,
} from './purchasing';
import { fetchCosts, fetchGaps, fetchIngredients, fetchMoves, fetchRecipes } from './stock';
import { fetchAlerts, fetchAttendance, fetchCashReport, fetchEmployees, fetchMovements, fetchPermissions, fetchShift, fetchStaffPayments, fetchTills } from './staffcash';
import { fetchDashboard, fetchReport } from './owner';
import { fetchBoard, fetchPapers, fetchPrintProblems, fetchStations } from './kitchen';
import { fetchDevices } from './devices';
import { fetchBackupStatus, fetchMySession, fetchSecurity } from './security';
import { formatQty } from '../lib/units';

export const LIVE_MS = 5_000;

export const keys = {
  menu: ['menu'] as const,
  tables: ['tables'] as const,
  orders: ['orders'] as const,
  bills: ['bills'] as const,
  reports: ['reports'] as const,
  approvers: ['approvers'] as const,
  stock: ['stock'] as const,
  shift: ['shift'] as const,
  payroll: ['payroll'] as const,
  kitchen: ['kitchen'] as const,
  owner: ['owner'] as const,
  security: ['security'] as const,
};

/** After anything that changes orders or money. */
export const refreshBilling = (qc: QueryClient) =>
  Promise.all([keys.orders, keys.bills, keys.tables, keys.reports, keys.stock, keys.shift, keys.kitchen].map(queryKey => qc.invalidateQueries({ queryKey })));

export const useMenu = () => useQuery({ queryKey: keys.menu, queryFn: fetchMenu, staleTime: 60_000 });
export const useTables = () => useQuery({ queryKey: keys.tables, queryFn: fetchTables, refetchInterval: LIVE_MS });
export const useOrders = () => useQuery({ queryKey: keys.orders, queryFn: fetchActiveOrders, refetchInterval: LIVE_MS });
export const useOrderItems = (orderId: string) => useQuery({ queryKey: [...keys.orders, 'items', orderId], queryFn: () => fetchOrderItems(orderId) });
/** Ingredients with their stock (owner / manager). */
export const useIngredients = (enabled = true) =>
  useQuery({ queryKey: [...keys.stock, 'levels'], queryFn: fetchIngredients, refetchInterval: 60_000, enabled });
export const useMoves = (id: number) => useQuery({ queryKey: [...keys.stock, 'moves', id], queryFn: () => fetchMoves(id) });
export const useGaps = () => useQuery({ queryKey: [...keys.stock, 'gaps'], queryFn: fetchGaps });
export const useCosts = () => useQuery({ queryKey: [...keys.stock, 'costs'], queryFn: fetchCosts });
export const useExpiring = () => useQuery({ queryKey: [...keys.stock, 'expiring'], queryFn: fetchExpiring });
export const useSuppliers = () => useQuery({ queryKey: [...keys.stock, 'suppliers'], queryFn: fetchSuppliers });
export const useStatement = (id: number) => useQuery({ queryKey: [...keys.stock, 'statement', id], queryFn: () => fetchStatement(id) });
export const usePurchaseOrders = () => useQuery({ queryKey: [...keys.stock, 'orders'], queryFn: fetchPurchaseOrders });
export const useOrderLines = (id: number) => useQuery({ queryKey: [...keys.stock, 'order-lines', id], queryFn: () => fetchOrderLines(id) });
export const useReceipts = () => useQuery({ queryKey: [...keys.stock, 'receipts'], queryFn: () => fetchReceipts() });
export const useReceiptItems = (id: number) => useQuery({ queryKey: [...keys.stock, 'receipt-items', id], queryFn: () => fetchReceiptItems(id) });
export const useLossItems = () => useQuery({ queryKey: [...keys.stock, 'loss-items'], queryFn: fetchLossItems });
export const useLosses = (kind: LossKind) => useQuery({ queryKey: [...keys.stock, 'losses', kind], queryFn: () => fetchLosses(kind, formatQty) });
export const useStocktakes = () => useQuery({ queryKey: [...keys.stock, 'stocktakes'], queryFn: fetchStocktakes });
export const useCountLines = (id: number) => useQuery({ queryKey: [...keys.stock, 'count', id], queryFn: () => fetchCountLines(id) });
export const useStockReport = (from: string, to: string) =>
  useQuery({ queryKey: [...keys.stock, 'report', from, to], queryFn: () => fetchStockReport(from, to), enabled: !!from && !!to });
export const useRecipes = (kind: 'item' | 'extra', id: number) =>
  useQuery({ queryKey: [...keys.stock, 'recipes', kind, id], queryFn: () => fetchRecipes(kind, id), staleTime: 0, gcTime: 0 });
/** Printed bills that are not paid yet. */
export const useUnpaidBills = () => useQuery({ queryKey: [...keys.bills, 'open'], queryFn: () => fetchBills({ status: 'open' }), refetchInterval: LIVE_MS });
export const useBills = (date: string) => useQuery({ queryKey: [...keys.bills, 'list', date], queryFn: () => fetchBills({ date: date || undefined }) });
export const useBill = (id: string) => useQuery({ queryKey: [...keys.bills, 'one', id], queryFn: () => fetchBillDetail(id) });
export const useApprovers = () => useQuery({ queryKey: keys.approvers, queryFn: fetchApprovers });
/** The till of this device and its open shift. */
export const useShift = (enabled = true) => useQuery({ queryKey: [...keys.shift, 'current'], queryFn: fetchShift, refetchInterval: 15_000, enabled });
export const useTills = () => useQuery({ queryKey: [...keys.shift, 'tills'], queryFn: fetchTills });
export const useMovements = (shiftId: number) => useQuery({ queryKey: [...keys.shift, 'moves', shiftId], queryFn: () => fetchMovements(shiftId) });
export const useCashReport = (date: string) => useQuery({ queryKey: [...keys.shift, 'report', date], queryFn: () => fetchCashReport(date || undefined), refetchInterval: 30_000 });
/** Realtime asks again at every change; once a minute is for a lost connection and for the next day. */
export const useDashboard = (from: string, to: string) =>
  useQuery({ queryKey: [...keys.owner, 'dashboard', from, to], queryFn: () => fetchDashboard(from, to), refetchInterval: 60_000, placeholderData: keepPreviousData });
/** A report stays still while it is read. */
export const useReport = (name: string, from: string, to: string) =>
  useQuery({ queryKey: ['owner-report', name, from, to], queryFn: () => fetchReport(name, from, to), placeholderData: keepPreviousData, refetchOnWindowFocus: false });
export const useBackupStatus = () => useQuery({ queryKey: [...keys.security, 'backup'], queryFn: fetchBackupStatus, refetchInterval: 5 * 60_000 });
export const useMySession = () => useQuery({ queryKey: [...keys.security, 'me'], queryFn: fetchMySession });
export const useSecurity = () => useQuery({ queryKey: [...keys.security, 'devices'], queryFn: fetchSecurity });
export const useAlerts = () => useQuery({ queryKey: [...keys.shift, 'alerts'], queryFn: fetchAlerts, refetchInterval: 60_000 });
export const useEmployees = () => useQuery({ queryKey: [...keys.payroll, 'list'], queryFn: fetchEmployees });
export const useStaffPayments = (month: string) => useQuery({ queryKey: [...keys.payroll, 'payments', month], queryFn: () => fetchStaffPayments({ month }) });
export const useEmployeePayments = (id: number) => useQuery({ queryKey: [...keys.payroll, 'employee', id], queryFn: () => fetchStaffPayments({ employeeId: id }) });
export const useAttendance = (month: string) => useQuery({ queryKey: [...keys.payroll, 'attendance', month], queryFn: () => fetchAttendance(month) });
export const usePermissions = () => useQuery({ queryKey: ['permissions'], queryFn: fetchPermissions });
/** Open kitchen tickets. The database announces changes (KitchenLive); this is the safety net. */
export const useKitchenBoard = () => useQuery({ queryKey: [...keys.kitchen, 'board'], queryFn: fetchBoard, refetchInterval: LIVE_MS });
export const useKitchenPapers = () => useQuery({ queryKey: [...keys.kitchen, 'papers'], queryFn: fetchPapers, refetchInterval: 15_000 });
export const usePrintProblems = () => useQuery({ queryKey: [...keys.kitchen, 'problems'], queryFn: fetchPrintProblems, refetchInterval: 15_000 });
export const useStations = () => useQuery({ queryKey: [...keys.kitchen, 'stations'], queryFn: fetchStations, staleTime: 60_000 });
export const useDevices = () => useQuery({ queryKey: [...keys.reports, 'devices'], queryFn: fetchDevices });
export const useDay = (date: string) => useQuery({ queryKey: [...keys.reports, 'day', date], queryFn: () => fetchDay(date || undefined) });
export const useDayCloses = () => useQuery({ queryKey: [...keys.reports, 'closes'], queryFn: fetchDayCloses });
export const useCashierReport = (from: string, to: string) =>
  useQuery({ queryKey: [...keys.reports, 'cashier', from, to], queryFn: () => fetchCashierReport(from, to), enabled: !!from && !!to });
