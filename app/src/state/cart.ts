// The order being built on the Take Order screen. Kept in memory (zustand)
// and mirrored to IndexedDB (Dexie) so a reload does not lose it.
import { create } from 'zustand';
import { lineKey } from '../lib/bill';
import { clearDraft, loadDraft, saveDraft } from '../lib/localdb';
import type { OrderLine, OrderType } from '../data/types';

export interface CartState {
  orderType: OrderType;
  tableId: number | null;
  lines: OrderLine[];
  note: string;
  customerPhone: string;
  customerAddress: string;
  /** Idempotency key: pressing Send again after a lost connection makes no second order. */
  key: string;
}

interface CartActions {
  newKey(): void;
  setOrderType(t: OrderType): void;
  setTable(id: number | null): void;
  add(line: OrderLine): void;
  changeQty(index: number, delta: number): void;
  setLineNote(index: number, desc: string): void;
  remove(index: number): void;
  setField(f: 'note' | 'customerPhone' | 'customerAddress', v: string): void;
  reset(): void;
  restore(): Promise<void>;
}

export const emptyCart = (): CartState => ({
  orderType: 'Dine-in', tableId: null, lines: [], note: '', customerPhone: '', customerAddress: '', key: crypto.randomUUID(),
});

const DRAFT_KEY = 'cart';
const persist = (s: CartState) => {
  const { orderType, tableId, lines, note, customerPhone, customerAddress, key } = s;
  void saveDraft(DRAFT_KEY, { orderType, tableId, lines, note, customerPhone, customerAddress, key });
};

/** Pure: adds a line, merging with an identical one (same item, size, modifiers). */
export function addLine(lines: OrderLine[], line: OrderLine): OrderLine[] {
  const k = lineKey(line);
  const i = lines.findIndex(l => lineKey(l) === k && l.price === line.price);
  if (i === -1) return [...lines, line];
  return lines.map((l, idx) => (idx === i ? { ...l, qty: l.qty + line.qty } : l));
}

export const useCart = create<CartState & CartActions>((set, get) => {
  const update = (patch: Partial<CartState>) => { set(patch); persist(get()); };
  return {
    ...emptyCart(),
    newKey: () => update({ key: crypto.randomUUID() }),
    setOrderType: t => update({ orderType: t, tableId: t === 'Dine-in' ? get().tableId : null }),
    setTable: id => update({ tableId: id, orderType: id != null ? 'Dine-in' : get().orderType }),
    add: line => update({ lines: addLine(get().lines, line) }),
    changeQty: (index, delta) => update({
      lines: get().lines.map((l, i) => (i === index ? { ...l, qty: l.qty + delta } : l)).filter(l => l.qty > 0),
    }),
    setLineNote: (index, desc) => update({ lines: get().lines.map((l, i) => (i === index ? { ...l, desc } : l)) }),
    remove: index => update({ lines: get().lines.filter((_, i) => i !== index) }),
    setField: (f, v) => update({ [f]: v } as Partial<CartState>),
    reset: () => { set(emptyCart()); void clearDraft(DRAFT_KEY); },
    restore: async () => {
      const d = await loadDraft<CartState>(DRAFT_KEY);
      if (d && Array.isArray(d.lines)) set({ ...emptyCart(), ...d });
    },
  };
});
