// The order screen: take, send and bill an order without leaving it. Three
// panes on a PC or a tablet held sideways; on a phone the menu with the order
// as a sheet from below. The page itself never scrolls (UI rules in CLAUDE.md).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlreadySentError, submitOrder, validateNewOrder, type NewOrder } from '../data/api';
import { billNumber } from '../data/local';
import { refreshBilling, useBills, useMenu, useShift } from '../data/queries';
import { ORDER_TYPES, type Bill, type Deal, type MenuItem, type Order, type OrderLine, type OrderType } from '../data/types';
import { isArrow } from '../lib/arrows';
import { computeBill } from '../lib/bill';
import { dealChoices, type DealChoice } from '../lib/menuRules';
import { printBill } from '../lib/printBill';
import { AwayOrders } from '../pos/AwayOrders';
import { CartPanel, type CartPanelProps, type LastDone } from '../pos/CartPanel';
import { DealWindow } from '../pos/DealWindow';
import { ItemWindow } from '../pos/ItemWindow';
import { KitchenDrawer } from '../pos/KitchenDrawer';
import { MenuPanel } from '../pos/MenuPanel';
import { PayWindow, type Paid, type Payable } from '../pos/PayWindow';
import { bestSellers, dealLine, itemLine, needsWindow, sameAgain, totalsOf, typedQty, type Tile } from '../pos/posLogic';
import { CustomerWindow, type CustomerNext, HelpWindow, MoveWindow, NoteWindow } from '../pos/SmallWindows';
import { TableMap } from '../pos/TableMap';
import { useOpenOrders } from '../pos/useOpenOrders';
import { useBrand } from '../state/brand';
import { newOrderOf, placeKey, useCart, type Place } from '../state/cart';
import { Button } from '../ui/Button';
import { Drawer } from '../ui/Drawer';
import { useMoney } from '../ui/money';
import { useOfflineTickets } from '../ui/offlineTicketQueue';
import { PriceTbdBanner } from '../ui/PriceTbdBanner';
import { QueryState } from '../ui/QueryState';
import { dropUndo, toast, toastError, toastUndo } from '../ui/toast';
import { layerOpen } from '../ui/useLayer';
import { hasMouse, useWide } from '../ui/useWide';

type Window =
  | { is: 'tables' } | { is: 'away' } | { is: 'customer'; then: CustomerNext } | { is: 'kitchen' } | { is: 'help' }
  | { is: 'item'; item: MenuItem; index?: number }
  | { is: 'note'; index: number }
  | { is: 'deal'; deal: Deal; choices: DealChoice[] }
  | { is: 'move'; to: Place }
  | { is: 'pay'; what: Payable };

const NOTHING: string[] = [];
const placeName = (p: Place) => (p.tableId != null ? `Table ${p.tableId}` : p.orderType);

export function PosPage() {
  const menuQ = useMenu();
  const menu = menuQ.data;
  const shift = useShift();
  const cart = useCart();
  const open = useOpenOrders();
  const newest = useRef(open);
  useEffect(() => { newest.current = open; });
  const brand = useBrand();
  const money = useMoney();
  const qc = useQueryClient();
  const wide = useWide();
  const [win, setWin] = useState<Window | null>(null);
  const [sheet, setSheet] = useState(false);
  const [last, setLast] = useState<LastDone | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const typed = useRef({ text: '', at: 0 });

  useEffect(() => { void useCart.getState().restore(); }, []);

  // What sold most, worked out once: tiles that move under the finger cause mistakes.
  const sold = useBills('').data;
  const [best, setBest] = useState<string[] | null>(null);
  if (sold && !best) setBest(bestSellers(sold));

  const group = open.group(cart.tableId != null ? String(cart.tableId) : cart.billKey);
  const bill = open.billOfTable(cart.tableId);
  const title = group ? open.title({ orderType: group.orderType, tableId: group.tableId, orderIds: group.orders.map(o => o.id) }) : placeName(cart);
  // The takeaway order on the screen was paid or cancelled, here or on another device.
  const gone = !!cart.billKey && open.loaded && !group && !win;
  useEffect(() => { if (gone) useCart.getState().go(newOrderOf('Takeaway')); }, [gone]);

  const close = useCallback(() => setWin(null), []);
  /** Ready for the next thing: no window, no sheet, the keyboard in the search. */
  const ready = () => {
    setWin(null);
    setSheet(false);
    if (hasMouse()) setTimeout(() => { if (!layerOpen()) searchBox.current?.focus({ preventScroll: true }); });
  };

  // ── Building the order ───────────────────────────────────────────────────
  /** A sent takeaway order takes nothing more: new items start the next order. */
  const add = useCallback((l: OrderLine) => {
    const s = useCart.getState();
    if (s.billKey) { s.go(newOrderOf(s.orderType)); toast('New order started'); }
    useCart.getState().add(l);
  }, []);
  const pick = useCallback((t: Tile) => {
    if (!menu) return;
    if (t.kind === 'item') {
      if (needsWindow(menu, t.item)) setWin({ is: 'item', item: t.item });
      else add(itemLine(t.item, null, []));
      return;
    }
    const choices = dealChoices(menu, t.deal);
    if (choices.some(c => c.items.length)) setWin({ is: 'deal', deal: t.deal, choices });
    else add(dealLine(menu, t.deal, choices.map(c => ({ componentId: c.componentId, itemId: null }))));
  }, [menu, add]);
  const again = (lines: OrderLine[]) => {
    if (!menu) return;
    const r = sameAgain(menu, lines);
    if (r.lines.length && cart.billKey) cart.go(newOrderOf(cart.orderType));
    if (r.lines.length) useCart.getState().addAll(r.lines);
    if (r.missing.length) toastError(`Please add again by hand: ${r.missing.join(', ')}`);
  };
  const edit = (index: number) => {
    const item = menu?.items.find(i => i.id === cart.lines[index]?.itemId);
    setWin(item ? { is: 'item', item, index } : { is: 'note', index });
  };
  const clear = () => {
    const before = { lines: cart.lines, note: cart.note, customerPhone: cart.customerPhone, customerAddress: cart.customerAddress, extras: cart.extras };
    const { key } = cart;
    cart.clear();
    toastUndo('Order cleared', () => {
      const now = useCart.getState();
      if (now.key !== key) return;
      if (now.lines.length) now.addAll(before.lines); else now.bringBack({ ...now, ...before });
    });
  };

  // ── Going to a table, a type or an open order ────────────────────────────
  const go = (to: Place, move = false) => {
    if (placeKey(cart) !== placeKey(to)) {
      if (!move && cart.lines.length) toast(`${cart.lines.length} item${cart.lines.length === 1 ? '' : 's'} kept for ${placeName(cart)}`);
      dropUndo();
      cart.go(to, move);
    }
    setLast(null);
    setWin(null);
  };
  const goOrAsk = (to: Place) => {
    if (!cart.lines.length || placeKey(to) === placeKey(cart) || to.billKey) return go(to);
    // Started without a table and the target is empty: the items simply go there.
    const loose = cart.tableId == null && !cart.billKey;
    const busy = !!open.group(String(to.tableId)) || !!open.billOfTable(to.tableId) || !!cart.parked[placeKey(to)];
    if (loose && !busy) go(to, true); else setWin({ is: 'move', to });
  };
  const chooseType = (t: OrderType) => {
    if (t === 'Dine-in') setWin({ is: 'tables' });
    else if (cart.orderType !== t || cart.billKey) goOrAsk(newOrderOf(t));
  };
  const newOrder = () => {
    if (cart.tableId != null || cart.billKey) go(newOrderOf('Takeaway'));
    else if (cart.lines.length) clear();
    setLast(null);
    ready();
  };

  // ── Send and pay ─────────────────────────────────────────────────────────
  const noShift = !!shift.data && !shift.data.shift;
  // Asked in a window when the order goes out, not while it is being typed.
  const needsCustomer = cart.orderType === 'Delivery' && cart.lines.length > 0 && !(cart.customerPhone.trim() && cart.customerAddress.trim());
  const problem = noShift ? 'Open the shift first.' : cart.lines.length && !needsCustomer ? validateNewOrder(cart) : null;
  const toSend = (): { order: NewOrder; key: string } => {
    const { orderType, tableId, lines, note, customerPhone, customerAddress, key } = useCart.getState();
    return { order: { orderType, tableId, lines, note, customerPhone, customerAddress }, key };
  };
  const onSent = (o: Order, key: string) => {
    dropUndo();
    if (o.paperNo) useOfflineTickets.getState().add(key, o);
    useCart.getState().sent({ orderType: o.orderType, tableId: o.tableId, billKey: o.tableId == null ? o.id : null });
  };
  const send = useMutation({
    mutationFn: ({ order, key }: { order: NewOrder; key: string }) => submitOrder(order, key),
    onSuccess: (o, { key }) => {
      onSent(o, key);
      useCart.getState().reset();
      setLast({ kind: 'sent', title: placeName({ ...o, billKey: null }), total: o.total, billKey: o.tableId != null ? String(o.tableId) : o.id, orderId: o.id });
      toast(o.paperNo ? `Order ${o.paperNo} saved on this device` : o.isAddOn ? 'Add-on sent to kitchen ✓' : 'Order sent to kitchen ✓');
      ready();
      void refreshBilling(qc); // not awaited: Send and Pay would stay off until the lists are here
    },
    onError: e => { if (e instanceof AlreadySentError) cart.newKey(); toastError(e); },
  });
  /** True when the order cannot go yet; says why and shows where. */
  const stopped = () => {
    if (cart.orderType === 'Dine-in' && cart.tableId == null) { setWin({ is: 'tables' }); return true; }
    if (!problem) return false;
    if (!wide) setSheet(true);
    toastError(problem);
    return true;
  };
  const sendNow = () => { if (cart.lines.length && !send.isPending && !noShift && !stopped()) { if (needsCustomer) setWin({ is: 'customer', then: 'send' }); else send.mutate(toSend()); } };
  const payOrder = () => setWin({ is: 'pay', what: { title, orders: group?.orders ?? [], unsent: toSend() } });
  const customerDone = (then: CustomerNext) => {
    if (then === 'pay') return payOrder();
    setWin(null);
    if (then === 'send' && !send.isPending) send.mutate(toSend());
  };
  const payBillNow = (b: Bill) => { if (noShift) toastError(problem); else setWin({ is: 'pay', what: { title: open.title(b), orders: [], bill: b } }); };
  const payLast = async () => {
    if (last?.kind !== 'sent') return;
    // The list may be older than the order just sent; a bill made from it would miss items.
    const find = () => { const g = newest.current.group(last.billKey); return g?.orders.some(o => o.id === last.orderId) ? g : undefined; };
    let g = find();
    if (!g) {
      await refreshBilling(qc);
      await new Promise(r => setTimeout(r, 50)); // until the screen has the new list
      if (layerOpen() || useCart.getState().lines.length) return; // something else was begun meanwhile
      g = find();
    }
    if (!g) return toastError('This order is not open any more. Look at Tables or at Takeaway and delivery.');
    setWin({ is: 'pay', what: { title: newest.current.title({ orderType: g.orderType, tableId: g.tableId, orderIds: g.orders.map(o => o.id) }), orders: g.orders } });
  };
  const payNow = () => {
    if (send.isPending || noShift) return;
    if (cart.lines.length) { if (!stopped()) { if (needsCustomer) setWin({ is: 'customer', then: 'pay' }); else payOrder(); } }
    else if (group) setWin({ is: 'pay', what: { title, orders: group.orders } });
    else if (bill) payBillNow(bill);
    else if (last?.kind === 'sent') void payLast();
  };
  const print = (id: string, duplicate = false) => void printBill(id, brand, duplicate).catch(toastError);
  const onPaid = ({ bill: b, change, total }: Paid) => {
    const number = billNumber(b);
    // Items typed for a table while its printed bill is paid stay.
    if (!useCart.getState().lines.length) useCart.getState().reset();
    setLast(b.status === 'open' ? { kind: 'printed', billId: b.id, number, total, part: b.paidTotal > 0, change } : { kind: 'paid', billId: b.id, number, total, change });
    ready();
    // The empty screen first: a print window of the browser would hold it back.
    setTimeout(() => print(b.id), 50);
    void refreshBilling(qc);
  };

  // ── Keys ─────────────────────────────────────────────────────────────────
  const onKey = (e: KeyboardEvent) => {
    const act: Record<string, () => void> = {
      F1: newOrder, F2: () => { setSheet(false); searchBox.current?.focus(); searchBox.current?.select(); },
      F3: () => setWin({ is: 'tables' }), F4: payNow, F6: () => setWin({ is: 'away' }), F8: sendNow, F9: () => setWin({ is: 'kitchen' }),
    };
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (act[e.key]) {
      e.preventDefault();
      if (!layerOpen()) act[e.key]!();
      return;
    }
    if (layerOpen()) return;
    const el = e.target as HTMLElement;
    const inSearch = el === searchBox.current;
    if (el.matches('input, select, textarea') && !(inSearch && !searchBox.current!.value)) return;
    if (/^\d$/.test(e.key) && cart.lines.length) {
      e.preventDefault();
      const now = Date.now();
      const t = typedQty(now - typed.current.at < 900 ? typed.current.text : '', e.key);
      typed.current = { text: t.text, at: now };
      if (t.qty) cart.setQty(cart.lines[cart.touched] ? cart.touched : cart.lines.length - 1, t.qty);
    } else if (e.key === '?') { e.preventDefault(); setWin({ is: 'help' }); }
    else if (isArrow(e.key) && !inSearch && !el.closest('.menu-grid')) { e.preventDefault(); document.querySelector<HTMLElement>('.menu-grid button:not(:disabled)')?.focus(); }
    else if (e.key.length === 1 && e.key !== ' ' && !inSearch) searchBox.current?.focus(); // typing anywhere searches
  };
  const keyHandler = useRef(onKey);
  useEffect(() => { keyHandler.current = onKey; });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  // ── Screen ───────────────────────────────────────────────────────────────
  const total = totalsOf([...(group?.lines ?? []), ...cart.lines], cart.extras, brand).total;
  const count = cart.lines.reduce((a, l) => a + l.qty, 0);
  const canPay = !noShift && (cart.lines.length > 0 || !!group || !!bill || last?.kind === 'sent');
  const canSend = cart.lines.length > 0 && !noShift;
  const isOpen = [...open.groups, ...open.bills];
  const tablesOpen = new Set(isOpen.filter(o => o.orderType === 'Dine-in').map(o => o.tableId)).size;
  const awayOpen = isOpen.filter(o => o.orderType !== 'Dine-in').length;
  const readyIds = new Set(open.ready.map(t => t.orderId));
  // Takeaway and delivery first: most of the business is there.
  const openNow = [...open.groups].sort((a, b) => Number(a.orderType === 'Dine-in') - Number(b.orderType === 'Dine-in')).map(g => ({
    key: g.billKey, name: open.title({ orderType: g.orderType, tableId: g.tableId, orderIds: g.orders.map(o => o.id) }), total: computeBill({ lines: g.lines }).sub,
    about: [g.orders[0]?.customerPhone, g.lines.map(l => `${l.qty}× ${l.name}`).join(', ')].filter(Boolean).join(' · '),
    ready: g.orders.some(o => readyIds.has(o.id)), onOpen: () => goOrAsk({ orderType: g.orderType, tableId: g.tableId, billKey: g.tableId == null ? g.billKey : null }),
  }));
  const panel: CartPanelProps = {
    onCustomer: () => setWin({ is: 'customer', then: 'change' }),
    openNow,
    menu, title, group, bill, last, problem, canSend, canPay, sending: send.isPending,
    onSend: sendNow, onPay: payNow, onPayBill: payBillNow, onPayLast: () => void payLast(), onPrintAgain: id => print(id, true), onAgain: again, onEdit: edit, onNew: newOrder, onClear: clear,
  };
  const barText = count ? `${count} item${count === 1 ? '' : 's'}` : group || bill ? title
    : last?.kind === 'paid' ? `Paid ✓ Change ${money(last.change)}` : last?.kind === 'sent' ? 'Sent ✓' : last ? 'Bill printed ✓' : 'Order is empty';

  return (
    <div className="pos">
      <div className="pos-bar">
        <div className="type-buttons" role="group" aria-label="Order type">
          {ORDER_TYPES.map(t => <Button key={t} selected={cart.orderType === t} onClick={() => chooseType(t)}>{t}</Button>)}
        </div>
        <div className="pos-tools">
          <Button onClick={() => setWin({ is: 'away' })}>Takeaway &amp; Delivery{awayOpen > 0 && <span className="badge badge-blue">{awayOpen} open</span>}</Button>
          <Button onClick={() => setWin({ is: 'tables' })}>Tables{tablesOpen > 0 && <span className="badge badge-blue">{tablesOpen} open</span>}</Button>
          <Button onClick={() => setWin({ is: 'kitchen' })}>Kitchen{open.ready.length > 0 && <span className="badge badge-ready" data-testid="ready-count">{open.ready.length} ready</span>}</Button>
          <Button className="hide-narrow" onClick={newOrder}>New (F1)</Button>
          <Button className="hide-narrow" onClick={() => setWin({ is: 'help' })}>? Keys</Button>
        </div>
      </div>
      {menu && <PriceTbdBanner menu={menu} />}
      <div className="pos-body">
        <QueryState isLoading={menuQ.isLoading} error={menuQ.error} onRetry={() => void menuQ.refetch()}>
          {menu && <MenuPanel menu={menu} best={best ?? NOTHING} searchBox={searchBox} onPick={pick} />}
        </QueryState>
        {wide && <aside className="cart-side" aria-label="Current order"><CartPanel {...panel} /></aside>}
      </div>
      {!wide && (
        <div className="cart-bar">
          <button type="button" className="btn cart-summary" onClick={() => setSheet(true)} aria-label={`Open the order: ${barText}`}>
            <span>{barText} ▲</span>{total > 0 && <strong data-testid="bar-total">{money(total)}</strong>}
          </button>
          <Button variant="primary" size="lg" busy={send.isPending} disabled={!canSend} onClick={sendNow} aria-label="Send to kitchen">Send</Button>
          <Button variant="success" size="lg" disabled={!canPay || send.isPending} onClick={payNow}>Pay</Button>
        </div>
      )}

      {sheet && !wide && <Drawer title="Current order" side="bottom" onClose={() => setSheet(false)}><CartPanel {...panel} /></Drawer>}
      {win?.is === 'tables' && <TableMap open={open} onPick={goOrAsk} onClose={close} />}
      {win?.is === 'away' && <AwayOrders open={open} onPick={goOrAsk} onPayBill={payBillNow} onClose={close} />}
      {win?.is === 'customer' && <CustomerWindow then={win.then} onDone={() => customerDone(win.then)} onClose={close} />}
      {win?.is === 'kitchen' && <KitchenDrawer open={open} onClose={close} />}
      {win?.is === 'help' && <HelpWindow onClose={close} />}
      {win?.is === 'item' && menu && (
        <ItemWindow menu={menu} item={win.item} line={win.index == null ? undefined : cart.lines[win.index]} onClose={close}
          onDone={l => { if (win.index == null) add(l); else cart.replaceLine(win.index, l); close(); }} />
      )}
      {win?.is === 'note' && cart.lines[win.index] && (
        <NoteWindow line={cart.lines[win.index]!} onClose={close} onDone={note => { cart.replaceLine(win.index, { ...cart.lines[win.index]!, note: note || undefined }); close(); }} />
      )}
      {win?.is === 'deal' && menu && <DealWindow deal={win.deal} choices={win.choices} onClose={close} onDone={picked => { add(dealLine(menu, win.deal, picked)); close(); }} />}
      {win?.is === 'move' && <MoveWindow count={count} from={placeName(cart)} to={placeName(win.to)} onClose={close} onGo={move => go(win.to, move)} />}
      {win?.is === 'pay' && <PayWindow what={win.what} onSent={o => { onSent(o, win.what.unsent!.key); void refreshBilling(qc); }} onDone={onPaid} onClose={close} />}
    </div>
  );
}
