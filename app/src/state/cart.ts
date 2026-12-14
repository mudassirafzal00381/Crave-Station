// The order on the order screen. Kept in memory (zustand) and mirrored to
// IndexedDB (Dexie), so a reload or a closed browser does not lose it.
// What is not sent yet belongs to a place: a table, or takeaway or delivery.
// Going to another place puts it aside; coming back brings it out again.
import { create } from 'zustand';
import { lineKey } from '../lib/bill';
import { loadDraft, saveDraft } from '../lib/localdb';
import type { OrderLine, OrderType, Reason } from '../data/types';

/** What the cashier typed and has not sent. */
export interface Basket {
  lines: OrderLine[];
  note: string;
  customerPhone: string;
  customerAddress: string;
  /** Idempotency key: pressing Send again after a lost connection makes no second order. */
  key: string;
}
/** Changes to the bill, typed in the PAY window. */
export interface BillExtras { discount: string; reason: Reason; delivery: string; perHead: string; persons: string }
/** What is on the screen: a table, an open takeaway or delivery order (billKey), or a new order. */
export interface Place { orderType: OrderType; tableId: number | null; billKey: string | null }

export interface CartState extends Basket, Place {
  extras: BillExtras;
  parked: Record<string, Basket>;
  /** The newest order of this device, for "Repeat last". */
  last: { orderType: OrderType; lines: OrderLine[] } | null;
  /** The line the number keys change. */
  touched: number;
}

interface CartActions {
  newKey(): void;
  setOrderType(t: OrderType): void;
  /** Another table or type. move: the unsent items go along, otherwise they wait where they were. */
  go(to: Place, move?: boolean): void;
  add(line: OrderLine): void;
  addAll(lines: OrderLine[]): void;
  changeQty(index: number, delta: number): void;
  setQty(index: number, qty: number): void;
  replaceLine(index: number, line: OrderLine): void;
  remove(index: number): void;
  insert(index: number, line: OrderLine): void;
  /** Empties the order but stays where it is. */
  clear(): void;
  setField(f: 'note' | 'customerPhone' | 'customerAddress', v: string): void;
  setExtras(p: Partial<BillExtras>): void;
  /** The items are on their way to the kitchen; the screen stays with this place. */
  sent(place: Place): void;
  /** An empty screen for the next customer. */
  reset(): void;
  /** Takes the newest step back (Undo). */
  bringBack(s: CartState): void;
  restore(): Promise<void>;
}

const emptyBasket = (): Basket => ({ lines: [], note: '', customerPhone: '', customerAddress: '', key: crypto.randomUUID() });
const noExtras = (): BillExtras => ({ discount: '', reason: { code: '', text: '' }, delivery: '', perHead: '', persons: '1' });
export const newOrderOf = (orderType: OrderType): Place => ({ orderType, tableId: null, billKey: null });
export const emptyCart = (): CartState => ({ ...emptyBasket(), ...newOrderOf('Takeaway'), extras: noExtras(), parked: {}, last: null, touched: -1 });

const DRAFT_KEY = 'cart';
const PARTS = ['lines', 'note', 'customerPhone', 'customerAddress', 'key', 'orderType', 'tableId', 'billKey', 'extras', 'parked', 'last', 'touched'] as const;
/** The data without the functions: for the disk and for Undo. */
export const cartData = (s: CartState): CartState => Object.fromEntries(PARTS.map(k => [k, s[k]])) as unknown as CartState;

export const placeKey = (p: Place) => (p.tableId != null ? `table ${p.tableId}` : p.billKey ? `order ${p.billKey}` : p.orderType);
const basketOf = (s: Basket): Basket => ({ lines: s.lines, note: s.note, customerPhone: s.customerPhone, customerAddress: s.customerAddress, key: s.key });

/** Pure: adds a line, merging with an identical one (same item, size, extras and note). */
export function addLine(lines: OrderLine[], line: OrderLine): OrderLine[] {
  const i = sameLine(lines, line);
  return i === -1 ? [...lines, line] : lines.map((l, n) => (n === i ? { ...l, qty: l.qty + line.qty } : l));
}
const sameLine = (lines: OrderLine[], line: OrderLine) => {
  const k = lineKey(line);
  return lines.findIndex(l => lineKey(l) === k && l.price === line.price);
};

let restored = false;

export const useCart = create<CartState & CartActions>((set, get) => {
  const update = (patch: Partial<CartState>) => { set(patch); void saveDraft(DRAFT_KEY, cartData(get())); };
  return {
    ...emptyCart(),
    newKey: () => update({ key: crypto.randomUUID() }),
    setOrderType: t => update({ ...newOrderOf(t) }),
    go: (to, move = false) => {
      const s = get();
      const [from, target] = [placeKey(s), placeKey(to)];
      if (from === target) return;
      const { [target]: there = emptyBasket(), ...parked } = s.parked;
      const mine = basketOf(s);
      if (!move && mine.lines.length) parked[from] = mine;
      const next: Basket = !move ? there : {
        lines: mine.lines.reduce(addLine, there.lines), note: [there.note, mine.note].filter(Boolean).join(' '),
        customerPhone: mine.customerPhone || there.customerPhone, customerAddress: mine.customerAddress || there.customerAddress, key: crypto.randomUUID(),
      };
      update({ ...to, ...next, parked, extras: noExtras(), touched: next.lines.length - 1 });
    },
    add: line => {
      const lines = addLine(get().lines, line);
      update({ lines, touched: sameLine(lines, line) });
    },
    addAll: more => { const lines = more.reduce(addLine, get().lines); update({ lines, touched: lines.length - 1 }); },
    changeQty: (index, delta) => update({
      lines: get().lines.map((l, i) => (i === index ? { ...l, qty: l.qty + delta } : l)).filter(l => l.qty > 0), touched: index,
    }),
    setQty: (index, qty) => update({ lines: get().lines.map((l, i) => (i === index ? { ...l, qty } : l)), touched: index }),
    replaceLine: (index, line) => update({ lines: get().lines.map((l, i) => (i === index ? line : l)), touched: index }),
    remove: index => update({ lines: get().lines.filter((_, i) => i !== index), touched: get().lines.length - 2 }),
    insert: (index, line) => update({ lines: [...get().lines.slice(0, index), line, ...get().lines.slice(index)], touched: index }),
    clear: () => update({ lines: [], note: '', customerPhone: '', customerAddress: '', extras: noExtras(), touched: -1 }),
    setField: (f, v) => update({ [f]: v } as Partial<CartState>),
    setExtras: p => update({ extras: { ...get().extras, ...p } }),
    sent: place => { const s = get(); update({ ...emptyBasket(), ...place, last: { orderType: s.orderType, lines: s.lines }, touched: -1 }); },
    reset: () => update({ ...emptyBasket(), ...newOrderOf('Takeaway'), extras: noExtras(), touched: -1 }),
    bringBack: s => update(s),
    restore: async () => {
      if (restored) return;
      restored = true;
      const d = await loadDraft<Partial<CartState>>(DRAFT_KEY);
      // Items tapped before the disk answered win.
      if (d && Array.isArray(d.lines) && !get().lines.length) set({ ...emptyCart(), ...d });
    },
  };
});
