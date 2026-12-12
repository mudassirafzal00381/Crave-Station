// Purchases (owner / manager): orders with ordered against received, deliveries
// with invoice and payment status, suppliers with their running balance.
// Receipts and payments never change; a mistake is taken back with a new row.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { newKey } from '../data/api';
import {
  cancelReceipt, createPurchaseOrder, finishPurchaseOrder, paySupplier, receiveGoods, reversePayment, saveSupplier, SUPPLIER_METHODS,
  type OrderState, type PaymentStatus, type PurchaseOrder, type Receipt, type StatementLine, type Supplier, type SupplierMethod,
} from '../data/purchasing';
import { keys, useIngredients, useOrderLines, usePurchaseOrders, useReceiptItems, useReceipts, useStatement, useSuppliers } from '../data/queries';
import type { Ingredient } from '../data/stock';
import { dateTimeText } from '../lib/businessDate';
import { parseRupeesInput } from '../lib/money';
import { draftTotal, emptyLine, priceText, readLines, type DraftLine } from '../lib/purchaseLines';
import { bigUnit, costPerBig, formatQty } from '../lib/units';
import { useBrand } from '../state/brand';
import { Button } from '../ui/Button';
import { Check, Field, Input, Select } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { useMoney } from '../ui/money';
import { DifferenceText, PurchaseLines } from '../ui/PurchaseLines';
import { QueryState } from '../ui/QueryState';
import { ReasonPrompt } from '../ui/ReasonPrompt';
import { StockNav } from '../ui/StockNav';
import { toast } from '../ui/toast';

const useRefresh = () => {
  const qc = useQueryClient();
  // A payment from the till also moves the open shift.
  return () => Promise.all([keys.stock, keys.shift].map(queryKey => qc.invalidateQueries({ queryKey })));
};
const useSave = <T,>(fn: (v: T) => Promise<unknown>, done: () => void) => {
  const refresh = useRefresh();
  return useMutation({ mutationFn: fn, onSuccess: () => { toast('Saved ✓'); done(); void refresh(); } });
};

const ORDER_BADGE: Record<OrderState, [string, string]> = {
  waiting: ['badge-blue', 'Waiting'], partial: ['badge-amber', 'Short'], received: ['badge-green', 'Received'], closed: ['', 'Closed short'], cancelled: ['', 'Cancelled'],
};
const PAY_BADGE: Record<PaymentStatus, [string, string]> = {
  unpaid: ['badge-red', 'Unpaid'], partial: ['badge-amber', 'Part paid'], paid: ['badge-green', 'Paid'], cancelled: ['', 'Cancelled'],
};

interface DraftPayment { amount: string; method: SupplierMethod; reference: string; fromTill: boolean }
function PaymentFields({ value, onChange }: { value: DraftPayment; onChange: (v: DraftPayment) => void }) {
  return (
    <div className="row wrap" style={{ alignItems: 'end' }}>
      <div className="grow"><Field label="Amount paid (Rs.)"><Input inputMode="decimal" value={value.amount} onChange={e => onChange({ ...value, amount: e.target.value })} /></Field></div>
      <Field label="Paid by">
        <Select value={value.method} onChange={e => onChange({ ...value, method: e.target.value as SupplierMethod })}>
          {Object.entries(SUPPLIER_METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </Field>
      <div className="grow"><Field label="Payment reference (optional)"><Input value={value.reference} maxLength={100} onChange={e => onChange({ ...value, reference: e.target.value })} /></Field></div>
      {value.method === 'cash' && <Check label="Cash taken from the till" checked={value.fromTill} onChange={e => onChange({ ...value, fromTill: e.target.checked })} />}
    </div>
  );
}
const noPayment: DraftPayment = { amount: '', method: 'cash', reference: '', fromTill: false };

// ── New order ──────────────────────────────────────────────────────────────
function SupplierSelect({ suppliers, value, onChange }: { suppliers: Supplier[]; value: number; onChange: (id: number) => void }) {
  return (
    <Field label="Supplier">
      <Select value={value || ''} onChange={e => onChange(Number(e.target.value))}>
        <option value="">— choose the supplier —</option>
        {suppliers.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </Select>
    </Field>
  );
}

function OrderModal({ suppliers, ingredients, onClose }: { suppliers: Supplier[]; ingredients: Ingredient[]; onClose: () => void }) {
  const [key] = useState(newKey);
  const [supplierId, setSupplierId] = useState(0);
  const [expectedDate, setExpectedDate] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([emptyLine]);
  const byId = new Map(ingredients.map(i => [i.id, i]));
  const ready = readLines(lines, byId);
  const save = useSave(createPurchaseOrder, onClose);
  return (
    <Modal title="New purchase order" onClose={onClose} wide>
      <div className="stack">
        <SupplierSelect suppliers={suppliers} value={supplierId} onChange={setSupplierId} />
        <PurchaseLines lines={lines} ingredients={ingredients} byId={byId} onChange={setLines} />
        <div className="row wrap">
          <Field label="Expected on (optional)"><Input type="date" value={expectedDate} onChange={e => setExpectedDate(e.target.value)} /></Field>
          <div className="grow"><Field label="Note (optional)"><Input value={note} maxLength={300} onChange={e => setNote(e.target.value)} /></Field></div>
        </div>
        {ready.problem && <div className="small muted">{ready.problem}</div>}
        {save.error && <div className="error-box" role="alert">{save.error.message}</div>}
        <Button variant="primary" size="lg" block busy={save.isPending} disabled={!supplierId || !!ready.problem}
          onClick={() => save.mutate({ key, supplierId, expectedDate, note, lines: ready.lines })}>Save order</Button>
      </div>
    </Modal>
  );
}

// ── Receive goods (on an order, or bought without one) ─────────────────────
function ReceiveModal({ order, start, suppliers, ingredients, onClose }: {
  order?: PurchaseOrder; start: DraftLine[]; suppliers: Supplier[]; ingredients: Ingredient[]; onClose: () => void;
}) {
  const money = useMoney();
  const [key] = useState(newKey);
  const [supplierId, setSupplierId] = useState(order?.supplierId ?? 0);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState(start);
  const [pay, setPay] = useState(noPayment);
  const byId = new Map(ingredients.map(i => [i.id, i]));
  const ready = readLines(lines, byId);
  const total = draftTotal(lines, byId);
  const paid = parseRupeesInput(pay.amount);
  const payProblem = pay.amount.trim() && !paid ? 'Check the amount paid.' : paid > total ? `The delivery costs only ${money(total)}.` : null;
  const save = useSave(receiveGoods, onClose);
  return (
    <Modal title={order ? `Receive goods: order ${order.id}, ${order.supplierName}` : 'Goods bought without an order'} onClose={onClose} wide>
      <div className="stack">
        {!order && <SupplierSelect suppliers={suppliers} value={supplierId} onChange={setSupplierId} />}
        {order && <p className="muted">Weigh or count what really came. Leave a line empty if it did not come.</p>}
        <PurchaseLines delivery lines={lines} ingredients={ingredients} byId={byId} onChange={setLines} />
        <div className="row wrap">
          <Field label="Supplier invoice number"><Input value={invoiceNo} maxLength={60} onChange={e => setInvoiceNo(e.target.value)} /></Field>
          <div className="grow"><Field label="Note (optional)"><Input value={note} maxLength={300} onChange={e => setNote(e.target.value)} /></Field></div>
        </div>
        <p className="small muted">Paid now? Leave the amount empty if you pay later.</p>
        <PaymentFields value={pay} onChange={setPay} />
        {(ready.problem ?? payProblem) && <div className="small error">{ready.problem ?? payProblem}</div>}
        {save.error && <div className="error-box" role="alert">{save.error.message}</div>}
        <Button variant="primary" size="lg" block busy={save.isPending} disabled={!supplierId || !!ready.problem || !!payProblem}
          onClick={() => save.mutate({ key, orderId: order?.id, supplierId, invoiceNo, note, lines: ready.lines, payment: paid ? { ...pay, amount: paid } : undefined })}>
          Save delivery
        </Button>
        <p className="small muted">The stock and the average cost change at once. A saved delivery can only be cancelled, not edited.</p>
      </div>
    </Modal>
  );
}

function OrderDetail({ order, suppliers, ingredients, onClose }: { order: PurchaseOrder; suppliers: Supplier[]; ingredients: Ingredient[]; onClose: () => void }) {
  const money = useMoney();
  const refresh = useRefresh();
  const lines = useOrderLines(order.id);
  const [step, setStep] = useState<'receive' | 'closed' | 'cancelled' | null>(null);
  const open = order.state === 'waiting' || order.state === 'partial' || order.state === 'received';
  if (step === 'receive' && lines.data) {
    const start = lines.data.filter(l => l.difference < 0).map(l => ({ ingredientId: l.ingredientId, qty: '', price: priceText(l.orderPrice), expiry: '', ordered: -l.difference }));
    return <ReceiveModal order={order} start={start.length ? start : [emptyLine]} suppliers={suppliers} ingredients={ingredients} onClose={onClose} />;
  }
  if (step === 'closed' || step === 'cancelled') {
    return (
      <ReasonPrompt title={step === 'closed' ? `Close order ${order.id}` : `Cancel order ${order.id}`} confirmLabel={step === 'closed' ? 'Close the order' : 'Cancel the order'}
        text={step === 'closed' ? 'Nothing more will come on this order. The missing quantity stays visible.' : 'Nothing was received. The order stays in the list as cancelled.'}
        run={async r => { await finishPurchaseOrder(order.id, step, r); toast('Saved ✓'); await refresh(); }} onClose={onClose} />
    );
  }
  return (
    <Modal title={`Order ${order.id}: ${order.supplierName}`} onClose={onClose} wide>
      <div className="stack">
        <p className="small muted">Ordered on {order.date} by {order.createdBy}{order.expectedDate && `, expected on ${order.expectedDate}`}{order.note && ` · ${order.note}`}{order.reason && ` · ${ORDER_BADGE[order.state][1]}: ${order.reason}`}</p>
        <QueryState isLoading={lines.isLoading} error={lines.error} onRetry={() => void lines.refetch()}>
          <div style={{ overflowX: 'auto' }}><table className="list">
            <thead><tr><th>Ingredient</th><th className="right">Ordered</th><th className="right">Received</th><th>Difference</th><th className="right">Price ordered</th><th className="right">Price paid</th></tr></thead>
            <tbody>{(lines.data ?? []).map(l => (
              <tr key={l.ingredientId} data-testid="order-line">
                <td>{l.name}</td><td className="right">{l.ordered ? formatQty(l.ordered, l.unit) : 'not ordered'}</td><td className="right">{formatQty(l.received, l.unit)}</td>
                <td><DifferenceText qty={l.difference} unit={l.unit} /></td>
                <td className="right small">{l.orderPrice === null ? '—' : `${money(l.orderPrice)} / ${bigUnit(l.unit)}`}</td>
                <td className="right small">{l.receivedPrice === null ? '—' : <span className={l.orderPrice !== null && l.receivedPrice > l.orderPrice ? 'error' : ''}>{money(l.receivedPrice)} / {bigUnit(l.unit)}</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </QueryState>
        {open && (
          <div className="row wrap">
            <Button variant="primary" size="lg" disabled={!lines.data} onClick={() => setStep('receive')}>Receive goods</Button>
            {order.state === 'waiting' ? <Button variant="danger" size="lg" onClick={() => setStep('cancelled')}>Cancel order</Button>
              : <Button size="lg" onClick={() => setStep('closed')}>Close, nothing more comes</Button>}
          </div>
        )}
      </div>
    </Modal>
  );
}

function OrdersTab({ suppliers, ingredients }: { suppliers: Supplier[]; ingredients: Ingredient[] }) {
  const money = useMoney();
  const orders = usePurchaseOrders();
  const [modal, setModal] = useState<'new' | PurchaseOrder | null>(null);
  return (
    <div className="stack">
      <div><Button variant="primary" size="lg" onClick={() => setModal('new')}>+ New order</Button></div>
      <div className="card" style={{ overflowX: 'auto' }}>
        <QueryState isLoading={orders.isLoading} error={orders.error} onRetry={() => void orders.refetch()}>
          {(orders.data ?? []).length === 0 ? <p className="muted">No purchase orders yet.</p> : (
            <table className="list">
              <thead><tr><th>Order</th><th>Supplier</th><th>Date</th><th>Status</th><th className="right">Ordered</th><th className="right">Received</th><th /></tr></thead>
              <tbody>{orders.data!.map(o => (
                <tr key={o.id} data-testid="purchase-order">
                  <td>{o.id}</td><td><strong>{o.supplierName}</strong></td><td className="small">{o.date}</td>
                  <td><span className={`badge ${ORDER_BADGE[o.state][0]}`}>{ORDER_BADGE[o.state][1]}</span>{o.state === 'partial' && <span className="small error"> {o.shortLines} item(s) short</span>}</td>
                  <td className="right">{money(o.total)}</td><td className="right">{money(o.receivedTotal)}</td>
                  <td className="right"><Button onClick={() => setModal(o)}>Open</Button></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </QueryState>
      </div>
      {modal === 'new' && <OrderModal suppliers={suppliers} ingredients={ingredients} onClose={() => setModal(null)} />}
      {modal && modal !== 'new' && <OrderDetail order={modal} suppliers={suppliers} ingredients={ingredients} onClose={() => setModal(null)} />}
    </div>
  );
}

// ── Deliveries ─────────────────────────────────────────────────────────────
function PayModal({ supplier, receipt, onClose }: { supplier: { id: number; name: string; balance?: number }; receipt?: Receipt; onClose: () => void }) {
  const money = useMoney();
  const [key] = useState(newKey);
  const due = receipt?.due ?? Math.max(0, supplier.balance ?? 0);
  const [pay, setPay] = useState({ ...noPayment, amount: priceText(due) });
  const [note, setNote] = useState('');
  const amount = parseRupeesInput(pay.amount);
  const save = useSave(paySupplier, onClose);
  return (
    <Modal title={`Pay ${supplier.name}`} onClose={onClose}>
      <div className="stack">
        <p>{receipt ? `Delivery ${receipt.id}${receipt.invoiceNo && `, invoice ${receipt.invoiceNo}`}` : 'On account: the oldest deliveries are paid first'}. Due: <strong>{money(due)}</strong></p>
        <PaymentFields value={pay} onChange={setPay} />
        <Field label="Note (optional)"><Input value={note} maxLength={300} onChange={e => setNote(e.target.value)} /></Field>
        {!receipt && amount > due && <div className="banner small">{money(amount - due)} more than is due: it is kept as an advance.</div>}
        {save.error && <div className="error-box" role="alert">{save.error.message}</div>}
        <Button variant="primary" size="lg" block busy={save.isPending} disabled={!amount || (!!receipt && amount > receipt.due)}
          onClick={() => save.mutate({ ...pay, amount, key, supplierId: supplier.id, receiptId: receipt?.id, note })}>Save payment</Button>
      </div>
    </Modal>
  );
}

function ReceiptModal({ receipt: r, ingredients, onClose }: { receipt: Receipt; ingredients: Ingredient[]; onClose: () => void }) {
  const money = useMoney();
  const refresh = useRefresh();
  const items = useReceiptItems(r.id);
  const [step, setStep] = useState<'pay' | 'cancel' | null>(null);
  const byId = new Map(ingredients.map(i => [i.id, i]));
  if (step === 'pay') return <PayModal supplier={{ id: r.supplierId, name: r.supplierName }} receipt={r} onClose={onClose} />;
  if (step === 'cancel') {
    return (
      <ReasonPrompt title={`Cancel delivery ${r.id}`} confirmLabel="Cancel this delivery"
        text="The goods leave the stock again and the supplier is not owed this amount. Money already paid for it stays as an advance."
        run={async reason => { await cancelReceipt(r.id, reason); toast('Delivery cancelled'); await refresh(); }} onClose={onClose} />
    );
  }
  return (
    <Modal title={`Delivery ${r.id}: ${r.supplierName}`} onClose={onClose} wide>
      <div className="stack">
        <p className="small muted">{r.date}, received by {r.receivedBy}{r.invoiceNo && ` · Invoice ${r.invoiceNo}`}{r.orderId && ` · Order ${r.orderId}`}{r.note && ` · ${r.note}`}{r.cancelReason && ` · Cancelled: ${r.cancelReason}`}</p>
        <QueryState isLoading={items.isLoading} error={items.error} onRetry={() => void items.refetch()}>
          <div style={{ overflowX: 'auto' }}><table className="list">
            <thead><tr><th>Ingredient</th><th className="right">Quantity</th><th className="right">Price</th><th className="right">Amount</th><th>Expiry</th></tr></thead>
            <tbody>{(items.data ?? []).map(i => {
              const g = byId.get(i.ingredientId);
              return <tr key={i.id}><td>{g?.name}</td><td className="right">{g && formatQty(i.qty, g.unit)}</td><td className="right small">{g && `${money(costPerBig(i.unitPrice, g.unit))} / ${bigUnit(g.unit)}`}</td><td className="right">{money(i.amount)}</td><td className="small">{i.expiryDate ?? '—'}</td></tr>;
            })}</tbody>
          </table></div>
        </QueryState>
        <div className="total-row"><span>Total {money(r.total)}</span><span>Due {money(r.due)}</span></div>
        {r.status !== 'cancelled' && (
          <div className="row wrap">
            {r.due > 0 && <Button variant="primary" size="lg" onClick={() => setStep('pay')}>Pay</Button>}
            <Button variant="danger" size="lg" onClick={() => setStep('cancel')}>Cancel this delivery</Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

function ReceiptsTab({ suppliers, ingredients }: { suppliers: Supplier[]; ingredients: Ingredient[] }) {
  const money = useMoney();
  const receipts = useReceipts();
  const [modal, setModal] = useState<'new' | Receipt | null>(null);
  return (
    <div className="stack">
      <div className="row wrap">
        <Button variant="primary" size="lg" onClick={() => setModal('new')}>+ Bought without an order</Button>
        <span className="small muted">For an order: open it under Orders and press Receive goods.</span>
      </div>
      <div className="card" style={{ overflowX: 'auto' }}>
        <QueryState isLoading={receipts.isLoading} error={receipts.error} onRetry={() => void receipts.refetch()}>
          {(receipts.data ?? []).length === 0 ? <p className="muted">Nothing received yet.</p> : (
            <table className="list">
              <thead><tr><th>No.</th><th>Supplier</th><th>Date</th><th>Invoice</th><th>Payment</th><th className="right">Total</th><th className="right">Due</th><th /></tr></thead>
              <tbody>{receipts.data!.map(r => (
                <tr key={r.id} data-testid="receipt-row">
                  <td>{r.id}</td><td><strong>{r.supplierName}</strong></td><td className="small">{r.date}</td><td className="small">{r.invoiceNo || '—'}</td>
                  <td><span className={`badge ${PAY_BADGE[r.status][0]}`}>{PAY_BADGE[r.status][1]}</span></td>
                  <td className="right">{money(r.total)}</td><td className="right">{money(r.due)}</td>
                  <td className="right"><Button onClick={() => setModal(r)}>Open</Button></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </QueryState>
      </div>
      {modal === 'new' && <ReceiveModal start={[emptyLine]} suppliers={suppliers} ingredients={ingredients} onClose={() => setModal(null)} />}
      {modal && modal !== 'new' && <ReceiptModal receipt={modal} ingredients={ingredients} onClose={() => setModal(null)} />}
    </div>
  );
}

// ── Suppliers ──────────────────────────────────────────────────────────────
function SupplierModal({ supplier: s, onClose }: { supplier: Supplier | null; onClose: () => void }) {
  const [f, setF] = useState({ name: s?.name ?? '', phone: s?.phone ?? '', address: s?.address ?? '', note: s?.note ?? '', active: s?.active ?? true, opening: '' });
  const save = useSave(saveSupplier, onClose);
  return (
    <Modal title={s ? `Edit ${s.name}` : 'New supplier'} onClose={onClose}>
      <div className="stack">
        <Field label="Name"><Input value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Phone (optional)"><Input value={f.phone} maxLength={60} onChange={e => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Address (optional)"><Input value={f.address} maxLength={200} onChange={e => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="Note (optional)"><Input value={f.note} maxLength={300} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        {!s && <Field label="Already owed from before (Rs., cannot be changed later)"><Input inputMode="decimal" value={f.opening} onChange={e => setF({ ...f, opening: e.target.value })} /></Field>}
        {s && <Check label="Still in use" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} />}
        {save.error && <div className="error-box" role="alert">{save.error.message}</div>}
        <Button variant="primary" size="lg" block busy={save.isPending} disabled={!f.name.trim() || (!!f.opening.trim() && !parseRupeesInput(f.opening) && Number(f.opening) !== 0)}
          onClick={() => save.mutate({ id: s?.id, name: f.name.trim(), phone: f.phone, address: f.address, note: f.note, active: f.active, openingBalance: parseRupeesInput(f.opening) })}>Save supplier</Button>
      </div>
    </Modal>
  );
}

const LINE_LABEL: Record<StatementLine['kind'], string> = { opening: 'Owed from before', receipt: 'Delivery', receipt_cancelled: 'Delivery cancelled', payment: 'Payment', payment_reversed: 'Payment taken back' };

function AccountModal({ supplier: s, onClose }: { supplier: Supplier; onClose: () => void }) {
  const money = useMoney();
  const brand = useBrand();
  const refresh = useRefresh();
  const lines = useStatement(s.id);
  const [step, setStep] = useState<'pay' | { paymentId: number } | null>(null);
  if (step === 'pay') return <PayModal supplier={s} onClose={onClose} />;
  if (step) {
    return (
      <ReasonPrompt title="Take back a payment" confirmLabel="Take back the payment" text="For a payment entered by mistake. Both rows stay in the account."
        run={async r => { await reversePayment(step.paymentId, r); toast('Saved ✓'); await refresh(); }} onClose={onClose} />
    );
  }
  return (
    <Modal title={`Account: ${s.name}`} onClose={onClose} wide>
      <div className="stack">
        <div className="row between wrap">
          <strong>{s.balance < 0 ? 'Paid in advance' : 'We owe'}: <span data-testid="supplier-balance">{money(Math.abs(s.balance))}</span></strong>
          <Button variant="primary" size="lg" onClick={() => setStep('pay')}>Pay</Button>
        </div>
        <QueryState isLoading={lines.isLoading} error={lines.error} onRetry={() => void lines.refetch()}>
          {(lines.data ?? []).length === 0 ? <p className="muted">Nothing yet.</p> : (
            <div style={{ overflowX: 'auto' }}><table className="list">
              <thead><tr><th>When</th><th>What</th><th>Details</th><th className="right">Amount</th><th className="right">Balance</th><th /></tr></thead>
              <tbody>{lines.data!.map(l => (
                <tr key={l.lineNo} data-testid="statement-line">
                  <td className="small">{dateTimeText(new Date(l.at), brand.timezone)}</td><td>{LINE_LABEL[l.kind]}{l.kind !== 'opening' && ` ${l.refId}`}</td><td className="small">{l.description}</td>
                  <td className="right">{l.amount > 0 ? '+' : ''}{money(l.amount)}</td><td className="right"><strong>{money(l.balance)}</strong></td>
                  <td>{l.kind === 'payment' && <Button variant="ghost" onClick={() => setStep({ paymentId: l.refId })}>Take back</Button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </QueryState>
      </div>
    </Modal>
  );
}

function SuppliersTab({ suppliers }: { suppliers: Supplier[] }) {
  const money = useMoney();
  const [modal, setModal] = useState<'new' | { kind: 'edit' | 'account'; supplier: Supplier } | null>(null);
  const close = () => setModal(null);
  return (
    <div className="stack">
      <div><Button variant="primary" size="lg" onClick={() => setModal('new')}>+ New supplier</Button></div>
      <div className="card" style={{ overflowX: 'auto' }}>
        {suppliers.length === 0 ? <p className="muted">No suppliers yet.</p> : (
          <table className="list">
            <thead><tr><th>Supplier</th><th className="right">Bought</th><th className="right">Paid</th><th className="right">We owe</th><th>Last payment</th><th /></tr></thead>
            <tbody>{suppliers.map(s => (
              <tr key={s.id} data-testid="supplier-row">
                <td><strong>{s.name}</strong>{!s.active && <span className="badge" style={{ marginLeft: 6 }}>Not in use</span>}<div className="small muted">{s.phone}</div></td>
                <td className="right small">{money(s.purchased)}</td><td className="right small">{money(s.paid)}</td>
                <td className="right"><strong>{money(s.balance)}</strong>{s.balance < 0 && <div className="small muted">advance</div>}</td><td className="small">{s.lastPaid ?? '—'}</td>
                <td><div className="row" style={{ justifyContent: 'flex-end' }}>
                  <Button onClick={() => setModal({ kind: 'account', supplier: s })}>Account</Button>
                  <Button variant="ghost" onClick={() => setModal({ kind: 'edit', supplier: s })}>Edit</Button>
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      {modal === 'new' && <SupplierModal supplier={null} onClose={close} />}
      {modal && modal !== 'new' && modal.kind === 'edit' && <SupplierModal supplier={modal.supplier} onClose={close} />}
      {modal && modal !== 'new' && modal.kind === 'account' && <AccountModal supplier={modal.supplier} onClose={close} />}
    </div>
  );
}

export default function PurchasesPage() {
  const suppliers = useSuppliers();
  const ingredients = useIngredients();
  const [tab, setTab] = useState<'orders' | 'receipts' | 'suppliers'>('orders');
  return (
    <div className="stack">
      <h1>Purchases</h1>
      <StockNav />
      <div className="cat-tabs" role="tablist">
        {([['orders', 'Orders'], ['receipts', 'Deliveries'], ['suppliers', 'Suppliers']] as const).map(([k, l]) => (
          <Button key={k} role="tab" aria-selected={tab === k} selected={tab === k} onClick={() => setTab(k)}>{l}</Button>
        ))}
      </div>
      <QueryState isLoading={suppliers.isLoading || ingredients.isLoading} error={suppliers.error ?? ingredients.error}
        onRetry={() => { void suppliers.refetch(); void ingredients.refetch(); }}>
        {suppliers.data && ingredients.data && (
          <>
            {suppliers.data.length === 0 && tab !== 'suppliers' && <div className="banner">Add your suppliers first (tab Suppliers).</div>}
            {tab === 'orders' && <OrdersTab suppliers={suppliers.data} ingredients={ingredients.data} />}
            {tab === 'receipts' && <ReceiptsTab suppliers={suppliers.data} ingredients={ingredients.data} />}
            {tab === 'suppliers' && <SuppliersTab suppliers={suppliers.data} />}
          </>
        )}
      </QueryState>
    </div>
  );
}
