// React Query hooks: one cache for the whole app; screens that change often
// (tables, orders, open bills) refresh every few seconds so several tablets agree.
import { useQuery, type QueryClient } from '@tanstack/react-query';
import {
  fetchActiveOrders, fetchApprovers, fetchBillDetail, fetchBills, fetchCashierReport, fetchDay, fetchDayCloses, fetchMenu,
  fetchOrderItems, fetchTables,
} from './api';
import {
  fetchCountLines, fetchExpiring, fetchLosses, fetchLossItems, fetchOrderLines, fetchPurchaseOrders, fetchReceiptItems, fetchReceipts, fetchStatement,
  fetchStockReport, fetchStocktakes, fetchSuppliers, type LossKind,
} from './purchasing';
import { fetchCosts, fetchGaps, fetchIngredients, fetchMoves, fetchRecipes } from './stock';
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
};

/** After anything that changes orders or money. */
export const refreshBilling = (qc: QueryClient) =>
  Promise.all([keys.orders, keys.bills, keys.tables, keys.reports, keys.stock].map(queryKey => qc.invalidateQueries({ queryKey })));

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
export const useDay = (date: string) => useQuery({ queryKey: [...keys.reports, 'day', date], queryFn: () => fetchDay(date || undefined) });
export const useDayCloses = () => useQuery({ queryKey: [...keys.reports, 'closes'], queryFn: fetchDayCloses });
export const useCashierReport = (from: string, to: string) =>
  useQuery({ queryKey: [...keys.reports, 'cashier', from, to], queryFn: () => fetchCashierReport(from, to), enabled: !!from && !!to });
