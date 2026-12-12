// React Query hooks: one cache for the whole app; screens that change often
// (tables, orders, open bills) refresh every few seconds so several tablets agree.
import { useQuery, type QueryClient } from '@tanstack/react-query';
import {
  fetchActiveOrders, fetchApprovers, fetchBillDetail, fetchBills, fetchCashierReport, fetchDay, fetchDayCloses, fetchMenu,
  fetchOrderItems, fetchTables,
} from './api';

export const LIVE_MS = 5_000;

export const keys = {
  menu: ['menu'] as const,
  tables: ['tables'] as const,
  orders: ['orders'] as const,
  bills: ['bills'] as const,
  reports: ['reports'] as const,
  approvers: ['approvers'] as const,
};

/** After anything that changes orders or money. */
export const refreshBilling = (qc: QueryClient) =>
  Promise.all([keys.orders, keys.bills, keys.tables, keys.reports].map(queryKey => qc.invalidateQueries({ queryKey })));

export const useMenu = () => useQuery({ queryKey: keys.menu, queryFn: fetchMenu, staleTime: 60_000 });
export const useTables = () => useQuery({ queryKey: keys.tables, queryFn: fetchTables, refetchInterval: LIVE_MS });
export const useOrders = () => useQuery({ queryKey: keys.orders, queryFn: fetchActiveOrders, refetchInterval: LIVE_MS });
export const useOrderItems = (orderId: string) => useQuery({ queryKey: [...keys.orders, 'items', orderId], queryFn: () => fetchOrderItems(orderId) });
/** Printed bills that are not paid yet. */
export const useUnpaidBills = () => useQuery({ queryKey: [...keys.bills, 'open'], queryFn: () => fetchBills({ status: 'open' }), refetchInterval: LIVE_MS });
export const useBills = (date: string) => useQuery({ queryKey: [...keys.bills, 'list', date], queryFn: () => fetchBills({ date: date || undefined }) });
export const useBill = (id: string) => useQuery({ queryKey: [...keys.bills, 'one', id], queryFn: () => fetchBillDetail(id) });
export const useApprovers = () => useQuery({ queryKey: keys.approvers, queryFn: fetchApprovers });
export const useDay = (date: string) => useQuery({ queryKey: [...keys.reports, 'day', date], queryFn: () => fetchDay(date || undefined) });
export const useDayCloses = () => useQuery({ queryKey: [...keys.reports, 'closes'], queryFn: fetchDayCloses });
export const useCashierReport = (from: string, to: string) =>
  useQuery({ queryKey: [...keys.reports, 'cashier', from, to], queryFn: () => fetchCashierReport(from, to), enabled: !!from && !!to });
