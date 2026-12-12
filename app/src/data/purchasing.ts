// Suppliers, purchases, stock losses and stocktakes (migrations 0016 and 0017).
// Owner and manager only, except entering a loss: cashier and kitchen may do
// that, but the database never tells them a cost. Money is in paisa here,
// quantities in the base unit; prices are paisa per kg / litre / piece.
import type { Json } from '../lib/database.types';
import { deviceLabel } from '../lib/device';
import { toPaisa, toRupees } from '../lib/money';
import { check } from '../lib/supabase';
import { costPerBase, costPerBig, unitOf, type Unit } from '../lib/units';
import { call, client } from './api';
import type { Reason } from './types';

const device = () => ({ p_device: deviceLabel() });
const num = (v: unknown) => Number(v) || 0;

// ── Suppliers ──────────────────────────────────────────────────────────────
export interface Supplier {
  id: number; name: string; phone: string; address: string; note: string; active: boolean;
  openingBalance: number; purchased: number; paid: number; /** > 0: we owe them. */ balance: number; lastPaid: string | null;
}
export async function fetchSuppliers(): Promise<Supplier[]> {
  return check(await client().from('supplier_accounts').select('*').order('name')).map(r => ({
    id: num(r.id), name: r.name ?? '', phone: r.phone ?? '', address: r.address ?? '', note: r.note ?? '', active: r.active !== false,
    openingBalance: toPaisa(r.opening_balance), purchased: toPaisa(r.purchased), paid: toPaisa(r.paid), balance: toPaisa(r.balance), lastPaid: r.last_paid,
  }));
}
export async function saveSupplier(s: { id?: number; name: string; phone: string; address: string; note: string; active: boolean; openingBalance?: number }): Promise<void> {
  await call('save_supplier', {
    p_supplier: { id: s.id ?? null, name: s.name, phone: s.phone, address: s.address, note: s.note, active: s.active, opening_balance: toRupees(s.openingBalance ?? 0) }, ...device(),
  });
}

export interface StatementLine {
  lineNo: number; kind: 'opening' | 'receipt' | 'receipt_cancelled' | 'payment' | 'payment_reversed'; refId: number; at: string; description: string; amount: number; balance: number;
}
/** Newest first; the balance is the one after that line. */
export async function fetchStatement(supplierId: number): Promise<StatementLine[]> {
  return check(await client().from('supplier_statement').select('*').eq('supplier_id', supplierId).order('line_no', { ascending: false }).limit(300)).map(r => ({
    lineNo: num(r.line_no), kind: r.kind as StatementLine['kind'], refId: num(r.ref_id), at: r.at ?? '', description: r.description ?? '', amount: toPaisa(r.amount), balance: toPaisa(r.balance),
  }));
}

export const SUPPLIER_METHODS = { cash: 'Cash', bank: 'Bank transfer', easypaisa: 'Easypaisa', jazzcash: 'JazzCash', cheque: 'Cheque' } as const;
export type SupplierMethod = keyof typeof SUPPLIER_METHODS;
/** fromTill: the cash comes out of the drawer of this till, so out of the open shift. */
export interface PaymentInput { amount: number; method: SupplierMethod; reference: string; fromTill: boolean }
const paymentJson = (p: PaymentInput) => ({ amount: toRupees(p.amount), method: p.method, reference: p.reference, from_till: p.method === 'cash' && p.fromTill });

export async function paySupplier(p: PaymentInput & { key: string; supplierId: number; receiptId?: number; note: string }): Promise<void> {
  await call('pay_supplier', { p_key: p.key, p_payment: { ...paymentJson(p), supplier_id: p.supplierId, receipt_id: p.receiptId ?? null, note: p.note }, ...device() });
}
export async function reversePayment(id: number, reason: string): Promise<void> {
  await call('reverse_supplier_payment', { p_id: id, p_reason: reason, ...device() });
}

// ── Purchase orders and receipts ───────────────────────────────────────────
/** price = paisa per kg / litre / piece. */
export interface PurchaseLine { ingredientId: number; unit: Unit; qty: number; price: number; expiryDate?: string }
const lineJson = (l: PurchaseLine) => ({ ingredient_id: l.ingredientId, qty: l.qty, price: costPerBase(l.price, l.unit), ...(l.expiryDate ? { expiry_date: l.expiryDate } : {}) });

export type OrderState = 'waiting' | 'partial' | 'received' | 'closed' | 'cancelled';
export interface PurchaseOrder {
  id: number; supplierId: number; supplierName: string; state: OrderState; expectedDate: string | null; note: string; reason: string; createdBy: string; date: string;
  total: number; receivedTotal: number; shortLines: number;
}
export async function fetchPurchaseOrders(): Promise<PurchaseOrder[]> {
  return check(await client().from('purchase_order_list').select('*').order('id', { ascending: false }).limit(200)).map(r => ({
    id: num(r.id), supplierId: num(r.supplier_id), supplierName: r.supplier_name ?? '', state: r.state as OrderState, expectedDate: r.expected_date, note: r.note ?? '',
    reason: r.reason_text ?? '', createdBy: r.created_by_name ?? '', date: r.business_date ?? '', total: toPaisa(r.total), receivedTotal: toPaisa(r.received_total), shortLines: num(r.short_lines),
  }));
}
export interface OrderedLine {
  ingredientId: number; name: string; unit: Unit; ordered: number; received: number; /** < 0: short. */ difference: number; orderPrice: number | null; receivedPrice: number | null;
}
export async function fetchOrderLines(orderId: number): Promise<OrderedLine[]> {
  return check(await client().from('purchase_order_lines').select('*').eq('purchase_order_id', orderId).order('line_no')).map(r => {
    const unit = unitOf(r.unit);
    return {
      ingredientId: num(r.ingredient_id), name: r.name ?? '', unit, ordered: num(r.ordered), received: num(r.received), difference: num(r.difference),
      orderPrice: r.order_price == null ? null : costPerBig(r.order_price, unit), receivedPrice: r.received_price == null ? null : costPerBig(r.received_price, unit),
    };
  });
}
export async function createPurchaseOrder(o: { key: string; supplierId: number; expectedDate: string; note: string; lines: PurchaseLine[] }): Promise<void> {
  await call('create_purchase_order', { p_key: o.key, p_order: { supplier_id: o.supplierId, expected_date: o.expectedDate, note: o.note, lines: o.lines.map(lineJson) }, ...device() });
}
export async function finishPurchaseOrder(id: number, status: 'closed' | 'cancelled', reason: string): Promise<void> {
  await call('finish_purchase_order', { p_id: id, p_status: status, p_reason: reason, ...device() });
}

export type PaymentStatus = 'unpaid' | 'partial' | 'paid' | 'cancelled';
export interface Receipt {
  id: number; orderId: number | null; supplierId: number; supplierName: string; invoiceNo: string; note: string; total: number; due: number; status: PaymentStatus;
  receivedBy: string; date: string; cancelReason: string;
}
export async function fetchReceipts(by: { orderId?: number; supplierId?: number } = {}): Promise<Receipt[]> {
  let q = client().from('goods_receipt_list').select('*');
  if (by.orderId) q = q.eq('purchase_order_id', by.orderId);
  if (by.supplierId) q = q.eq('supplier_id', by.supplierId);
  return check(await q.order('id', { ascending: false }).limit(200)).map(r => ({
    id: num(r.id), orderId: r.purchase_order_id, supplierId: num(r.supplier_id), supplierName: r.supplier_name ?? '', invoiceNo: r.invoice_no ?? '', note: r.note ?? '',
    total: toPaisa(r.total), due: toPaisa(r.due), status: r.payment_status as PaymentStatus, receivedBy: r.received_by_name ?? '', date: r.business_date ?? '', cancelReason: r.cancel_reason ?? '',
  }));
}
export interface ReceiptItem { id: number; ingredientId: number; qty: number; unitPrice: number; amount: number; expiryDate: string | null }
export async function fetchReceiptItems(receiptId: number): Promise<ReceiptItem[]> {
  return check(await client().from('goods_receipt_items').select('*').eq('goods_receipt_id', receiptId).order('line_no')).map(r => ({
    id: r.id, ingredientId: r.ingredient_id, qty: num(r.qty), unitPrice: num(r.unit_price), amount: toPaisa(r.amount), expiryDate: r.expiry_date,
  }));
}
export async function receiveGoods(g: { key: string; orderId?: number; supplierId: number; invoiceNo: string; note: string; lines: PurchaseLine[]; payment?: PaymentInput }): Promise<void> {
  await call('receive_goods', {
    p_key: g.key, ...device(),
    p_receipt: {
      order_id: g.orderId ?? null, supplier_id: g.supplierId, invoice_no: g.invoiceNo, note: g.note, lines: g.lines.map(lineJson),
      ...(g.payment ? { payment: paymentJson(g.payment) } : {}),
    },
  });
}
export async function cancelReceipt(id: number, reason: string): Promise<void> {
  await call('cancel_goods_receipt', { p_id: id, p_reason: reason, ...device() });
}

export interface Batch { id: number; name: string; unit: Unit; supplierName: string; receivedOn: string; expiryDate: string; left: number; daysLeft: number }
export async function fetchExpiring(): Promise<Batch[]> {
  return check(await client().from('expiring_batches').select('*').order('expiry_date')).map(r => ({
    id: num(r.id), name: r.name ?? '', unit: unitOf(r.unit), supplierName: r.supplier_name ?? '', receivedOn: r.received_on ?? '', expiryDate: r.expiry_date ?? '',
    left: num(r.left_qty), daysLeft: num(r.days_left),
  }));
}

// ── Losses ─────────────────────────────────────────────────────────────────
export const LOSS_KINDS = { wastage: 'Wastage', expired: 'Expired', damaged: 'Damaged', staff_meal: 'Staff meals', complimentary: 'Complimentary' } as const;
export type LossKind = keyof typeof LOSS_KINDS;
export interface LossItem { id: number; name: string; unit: Unit; category: string }
export async function fetchLossItems(): Promise<LossItem[]> {
  return ((await call('list_loss_items')) as { id: number; name: string; unit: string; category: string }[] | null ?? []).map(i => ({ ...i, unit: unitOf(i.unit) }));
}
export type LossLine = { ingredientId: number; qty: number } | { menuItemId: number; size: string; qty: number };
export interface LossInput { kind: LossKind; reason: Reason; person: string; lines: LossLine[] }
/** null = saved; otherwise the target the manager has to approve, then send it again with the approval. */
export async function recordLoss(key: string, l: LossInput, approvalId?: string): Promise<string | null> {
  const r = (await call('record_stock_loss', {
    p_key: key, ...device(), ...(approvalId ? { p_approval: approvalId } : {}),
    p_loss: {
      kind: l.kind, reason_code: l.reason.code, reason_text: l.reason.text, person: l.person,
      lines: l.lines.map(x => ('ingredientId' in x ? { ingredient_id: x.ingredientId, qty: x.qty } : { menu_item_id: x.menuItemId, size: x.size, qty: x.qty })),
    },
  })) as { status: string; target?: string };
  return r.status === 'approval_required' ? r.target! : null;
}
export interface LossRecord { id: number; reasonCode: string; reasonText: string; person: string; cost: number; recordedBy: string; approvedBy: string; createdAt: string; items: string[] }
export async function fetchLosses(kind: LossKind, formatQty: (qty: number, unit: Unit) => string): Promise<LossRecord[]> {
  const rows = check(await client().from('stock_losses').select('*').eq('kind', kind).order('id', { ascending: false }).limit(100));
  const items = rows.length ? check(await client().from('stock_loss_items').select('*').in('stock_loss_id', rows.map(r => r.id)).order('id')) : [];
  return rows.map(r => ({
    id: r.id, reasonCode: r.reason_code, reasonText: r.reason_text, person: r.person, cost: toPaisa(r.total_cost), recordedBy: r.recorded_by_name, approvedBy: r.approved_by_name, createdAt: r.created_at,
    items: items.filter(i => i.stock_loss_id === r.id).map(i => (i.unit ? `${formatQty(num(i.qty), unitOf(i.unit))} ${i.name}` : `${num(i.qty)}× ${i.name}`)),
  }));
}

// ── Stocktake ──────────────────────────────────────────────────────────────
export interface Stocktake {
  id: number; status: 'open' | 'closed' | 'cancelled'; note: string; startedBy: string; createdAt: string; closedBy: string; approvedBy: string; date: string | null;
  reasonCode: string; reasonText: string; missing: number; extra: number;
}
export async function fetchStocktakes(): Promise<Stocktake[]> {
  return check(await client().from('stocktakes').select('*').order('id', { ascending: false }).limit(100)).map(r => ({
    id: r.id, status: r.status as Stocktake['status'], note: r.note, startedBy: r.started_by_name, createdAt: r.created_at, closedBy: r.closed_by_name, approvedBy: r.approved_by_name,
    date: r.business_date, reasonCode: r.reason_code, reasonText: r.reason_text, missing: toPaisa(r.missing_value), extra: toPaisa(r.extra_value),
  }));
}
export interface CountLine { ingredientId: number; name: string; unit: Unit; category: string; counted: number | null; system: number | null; difference: number | null; value: number | null }
const maybe = (v: number | null) => (v == null ? null : Number(v));
export async function fetchCountLines(stocktakeId: number): Promise<CountLine[]> {
  return check(await client().from('stocktake_sheet').select('*').eq('stocktake_id', stocktakeId).order('category').order('name')).map(r => ({
    ingredientId: num(r.ingredient_id), name: r.name ?? '', unit: unitOf(r.unit), category: r.category ?? '', counted: maybe(r.counted_qty), system: maybe(r.system_qty),
    difference: maybe(r.difference), value: r.value == null ? null : toPaisa(r.value),
  }));
}
export async function startStocktake(key: string, ingredientIds: number[] | null, note: string): Promise<void> {
  await call('start_stocktake', { p_key: key, p_ingredient_ids: ingredientIds as Json, p_note: note, ...device() });
}
export async function saveCount(stocktakeId: number, ingredientId: number, counted: number | null): Promise<void> {
  await call('save_stock_counts', { p_id: stocktakeId, p_counts: [{ ingredient_id: ingredientId, counted }], ...device() });
}
export async function closeStocktake(id: number, reason: Reason, approvalId: string): Promise<void> {
  await call('close_stocktake', { p_id: id, p_reason_code: reason.code, p_reason_text: reason.text, p_approval: approvalId, ...device() });
}
export async function cancelStocktake(id: number, reason: string): Promise<void> {
  await call('cancel_stocktake', { p_id: id, p_reason: reason, ...device() });
}

// ── Reports ────────────────────────────────────────────────────────────────
export interface StockReport {
  purchases: { name: string; receipts: number; total: number; paid: number }[];
  dues: { id: number; name: string; phone: string; balance: number; lastPaid: string | null }[];
  losses: { kind: LossKind; reason: string; records: number; value: number }[];
  stocktakes: { id: number; date: string; closedBy: string; approvedBy: string; missing: number; extra: number }[];
  differences: { name: string; unit: Unit; qty: number; value: number }[];
}
type R = Record<string, unknown>;
export async function fetchStockReport(from: string, to: string): Promise<StockReport> {
  const r = (await call('stock_report', { p_from: from, p_to: to })) as Record<keyof StockReport, R[]>;
  return {
    purchases: r.purchases.map(x => ({ name: String(x.name), receipts: num(x.receipts), total: toPaisa(x.total as number), paid: toPaisa(x.paid as number) })),
    dues: r.dues.map(x => ({ id: num(x.id), name: String(x.name), phone: String(x.phone ?? ''), balance: toPaisa(x.balance as number), lastPaid: (x.last_paid as string | null) ?? null })),
    losses: r.losses.map(x => ({ kind: x.kind as LossKind, reason: String(x.reason), records: num(x.records), value: toPaisa(x.value as number) })),
    stocktakes: r.stocktakes.map(x => ({ id: num(x.id), date: String(x.business_date), closedBy: String(x.closed_by_name), approvedBy: String(x.approved_by_name), missing: toPaisa(x.missing_value as number), extra: toPaisa(x.extra_value as number) })),
    differences: r.differences.map(x => ({ name: String(x.name), unit: unitOf(x.unit), qty: num(x.qty), value: toPaisa(x.value as number) })),
  };
}
