// React Query hooks: one cache for the whole app; screens that change often
// (tables, orders, bills) refresh every few seconds so several tablets agree.
import { useQuery } from '@tanstack/react-query';
import { fetchActiveOrders, fetchMenu, fetchOpenBills, fetchRecentSales, fetchSale, fetchTables } from './api';

export const LIVE_MS = 5_000;

export const keys = {
  menu: ['menu'] as const,
  tables: ['tables'] as const,
  orders: ['orders'] as const,
  bills: ['bills'] as const,
  sale: (id: string) => ['sale', id] as const,
  sales: ['sales'] as const,
};

export const useMenu = () => useQuery({ queryKey: keys.menu, queryFn: fetchMenu, staleTime: 60_000 });
export const useTables = () => useQuery({ queryKey: keys.tables, queryFn: fetchTables, refetchInterval: LIVE_MS });
export const useOrders = () => useQuery({ queryKey: keys.orders, queryFn: fetchActiveOrders, refetchInterval: LIVE_MS });
export const useOpenBills = () => useQuery({ queryKey: keys.bills, queryFn: fetchOpenBills, refetchInterval: LIVE_MS });
export const useSale = (id: string) => useQuery({ queryKey: keys.sale(id), queryFn: () => fetchSale(id) });
export const useRecentSales = () => useQuery({ queryKey: keys.sales, queryFn: () => fetchRecentSales() });
