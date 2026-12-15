// The order: what is sent already, what is new, the total and the two buttons
// that are always in view.
import { useState } from 'react';
import type { BillGroup } from '../data/api';
import { billNumber } from '../data/local';
import type { Bill, MenuData, Order, OrderLine } from '../data/types';
import { computeBill, lineTotal } from '../lib/bill';
import { modifierGroupsFor } from '../lib/menuRules';
import { useBrand } from '../state/brand';
import { useCart } from '../state/cart';
import { Button } from '../ui/Button';
import { CancelOrderModal } from '../ui/CancelOrderModal';
import { Field, Input } from '../ui/Field';
import { useMoney } from '../ui/money';
import { toastUndo } from '../ui/toast';
import { totalsOf } from './posLogic';

/** What was done last, for the empty screen. */
export type LastDone = { kind: 'sent'; title: string; total: number; billKey: string; orderId: string }
  | { kind: 'paid'; billId: string; number: string; total: number; change: number } | { kind: 'printed'; billId: string; number: string; total: number; part: boolean; change: number };

export interface CartPanelProps {
  menu: MenuData | undefined; title: string; group: BillGroup | undefined; bill: Bill | undefined; last: LastDone | null;
  problem: string | null; canSend: boolean; canPay: boolean; sending: boolean;
  onSend: () => void; onPay: () => void; onPayBill: (b: Bill) => void; onPayLast: () => void; onPrintAgain: (billId: string) => void;
  /** Open orders, one tap away while the order on the screen is empty. */
  /** Phone and address of a delivery, once they are known. */
  onCustomer: () => void;
  openNow: { key: string; name: string; about: string; total: number; ready: boolean; onOpen: () => void }[];
  onAgain: (lines: OrderLine[]) => void; onEdit: (index: number) => void; onNew: () => void; onClear: () => void;
}

const Extra = ({ l }: { l: OrderLine }) => (
  <>
    {l.modifiers?.length ? <span className="mods">+ {l.modifiers.map(m => m.name).join(', ')}</span> : null}
    {l.desc && <span className="mods">↳ {l.desc}</span>}
    {l.note && <span className="mods">✎ {l.note}</span>}
  </>
);

function Line({ l, index, hasExtras, onEdit }: { l: OrderLine; index: number; hasExtras: boolean; onEdit: () => void }) {
  const money = useMoney();
  const cart = useCart.getState;
  const remove = () => {
    const { key } = cart();
    cart().remove(index);
    toastUndo(`${l.name} removed`, () => { if (cart().key === key) cart().insert(index, l); });
  };
  return (
    <div className="cart-line" data-testid="cart-line">
      <div className="row between top"><strong className="grow" dir="auto">{l.name}</strong><strong>{money(lineTotal(l))}</strong></div>
      <Extra l={l} />
      <div className="line-buttons">
        <Button onClick={() => (l.qty === 1 ? remove() : cart().changeQty(index, -1))} aria-label={`Less ${l.name}`}>−</Button>
        <span className="count" aria-label="Quantity">{l.qty}</span>
        <Button onClick={() => cart().changeQty(index, 1)} aria-label={`More ${l.name}`}>+</Button>
        <Button className="grow" onClick={onEdit} aria-label={`Change ${l.name}`}>✎ {hasExtras ? 'Extras' : 'Note'}</Button>
        <Button variant="danger" onClick={remove} aria-label={`Remove ${l.name}`}>Remove</Button>
      </div>
    </div>
  );
}

export function CartPanel(p: CartPanelProps) {
  const cart = useCart();
  const brand = useBrand();
  const money = useMoney();
  const [cancelling, setCancelling] = useState<Order | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const sentLines = p.group ? computeBill({ lines: p.group.lines }).lines : [];
  const t = totalsOf([...(p.group?.lines ?? []), ...cart.lines], cart.extras, brand);
  const empty = !cart.lines.length && !p.group && !p.bill;
  const extrasOf = (l: OrderLine) => { const i = p.menu?.items.find(x => x.id === l.itemId); return !!i && (i.variants.length > 0 || modifierGroupsFor(p.menu!, i).length > 0); };
  const atPlace = cart.tableId != null || !!cart.billKey;

  return (
    <div className="cart-panel" data-testid="cart">
      <div className="cart-head">
        <h2>{p.title}</h2>
        {cart.lines.length > 0 ? <Button variant="ghost" onClick={p.onClear}>Clear</Button> : atPlace && <Button variant="ghost" onClick={p.onNew}>New order</Button>}
      </div>
      <div className="cart-lines">
        {cart.orderType === 'Delivery' && !cart.billKey && cart.customerPhone && cart.customerAddress && (
          <div className="row between customer">
            <span className="grow" dir="auto">Deliver to: <strong>{cart.customerPhone}</strong> · {cart.customerAddress}</span>
            <Button onClick={p.onCustomer}>Change</Button>
          </div>
        )}
        {p.bill && (
          <div className="bill-box">
            <div className="row between"><strong>Bill {billNumber(p.bill)} printed</strong><strong>{money(p.bill.total)}</strong></div>
            <Button variant="success" size="lg" block onClick={() => p.onPayBill(p.bill!)}>Take payment</Button>
          </div>
        )}
        {p.group && (
          <section aria-label="Sent already" className="sent">
            <h3>Sent to the kitchen ✓</h3>
            {p.group.orders[0]?.customerPhone && <div>{p.group.orders[0].customerPhone} {p.group.orders[0].customerAddress}</div>}
            {sentLines.map((l, i) => (
              <div key={i} className="sent-line"><div className="row between top"><span className="grow" dir="auto">{l.qty}× {l.name}</span><span>{money(lineTotal(l))}</span></div><Extra l={l} /></div>
            ))}
            <div className="row wrap">
              <Button onClick={() => p.onAgain(sentLines)}>Same again</Button>
              {p.group.orders.map(o => !o.paperNo && (
                <Button key={o.id} variant="danger" onClick={() => setCancelling(o)}>Cancel items{p.group!.orders.length > 1 ? ` (${o.time || o.id})` : ''}</Button>
              ))}
            </div>
          </section>
        )}
        {p.group && cart.lines.length > 0 && <h3>New, not sent yet</h3>}
        {cart.lines.map((l, i) => <Line key={i} l={l} index={i} hasExtras={extrasOf(l)} onEdit={() => p.onEdit(i)} />)}
        {empty && p.last && (
          <div className="last-done stack" data-testid="last-done">
            {p.last.kind === 'sent' && <><strong>✓ Sent: {p.last.title}</strong><span>{money(p.last.total)} — not paid yet</span><Button variant="success" size="lg" block onClick={p.onPayLast}>Pay this order</Button></>}
            {p.last.kind === 'paid' && <><strong>✓ Paid: bill {p.last.number}</strong><span>{money(p.last.total)}</span>{p.last.change > 0 && <span className="change">Change <strong data-testid="last-change">{money(p.last.change)}</strong></span>}</>}
            {p.last.kind === 'printed' && <><strong>✓ Bill {p.last.number} {p.last.part ? 'partly paid' : 'printed'}</strong><span>{money(p.last.total)} — not paid yet</span>{p.last.change > 0 && <span className="change">Change <strong data-testid="last-change">{money(p.last.change)}</strong></span>}</>}
            {p.last.kind !== 'sent' && <Button block onClick={() => p.onPrintAgain((p.last as { billId: string }).billId)}>Print again</Button>}
          </div>
        )}
        {!cart.lines.length && !p.group && <p className="muted center">Tap the items of the menu.</p>}
        {empty && cart.last && <Button block size="lg" onClick={() => p.onAgain(cart.last!.lines)}>↻ Repeat last order</Button>}
        {empty && !atPlace && p.openNow.length > 0 && (
          <section className="open-list" aria-label="Open orders">
            <h3>Open orders</h3>
            {p.openNow.map(o => (
              <button key={o.key} type="button" className="open-order" data-testid="open-now" onClick={o.onOpen}>
                <strong>{o.name}</strong>{o.ready && <span className="badge badge-green">Food ready</span>}<strong className="right">{money(o.total)}</strong>
                <span className="about muted" dir="auto">{o.about}</span>
              </button>
            ))}
          </section>
        )}
        {cart.lines.length > 0 && (
          <div className="stack">
            {cart.orderType === 'Takeaway' && <Field label="Customer phone (optional)"><Input inputMode="tel" value={cart.customerPhone} onChange={e => cart.setField('customerPhone', e.target.value)} /></Field>}
            {noteOpen || cart.note
              ? <Field label="Kitchen note"><Input value={cart.note} autoFocus={noteOpen} onChange={e => cart.setField('note', e.target.value)} maxLength={300} /></Field>
              : <Button variant="ghost" onClick={() => setNoteOpen(true)}>+ Note for the whole order</Button>}
          </div>
        )}
      </div>
      <div className="cart-foot">
        <div className="sums">
          <span>Subtotal <b data-testid="cart-subtotal">{money(t.sub)}</b></span>
          <span>Discount <b>{money(t.discount)}</b></span>
          <span>Tax <b>{money(t.tax)}</b></span>
          {t.service > 0 && <span>Service <b>{money(t.service)}</b></span>}
          {t.perHead > 0 && <span>Per head <b>{money(t.perHead)}</b></span>}
          {t.delivery > 0 && <span>Delivery <b>{money(t.delivery)}</b></span>}
        </div>
        <div className="total-row"><span>Total</span><span data-testid="cart-total">{money(t.total)}</span></div>
        {p.problem && cart.lines.length > 0 && <div className="error">{p.problem}</div>}
        <div className="main-buttons">
          <Button variant="primary" size="xl" busy={p.sending} disabled={!p.canSend} onClick={p.onSend}>Send to kitchen</Button>
          <Button variant="success" size="xl" disabled={!p.canPay || p.sending} onClick={p.onPay}>Pay</Button>
        </div>
      </div>
      {cancelling && <CancelOrderModal order={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  );
}
