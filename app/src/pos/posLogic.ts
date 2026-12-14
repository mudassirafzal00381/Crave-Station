// Rules of the order screen. Pure functions (tested).
import { effectivePrice } from '../data/mappers';
import type { Bill, Deal, MenuData, MenuItem, Modifier, ModifierGroup, OrderLine, Variant } from '../data/types';
import { computeBill, unitPrice, type BillTotals } from '../lib/bill';
import type { Brand } from '../lib/brand';
import { parseRupeesInput } from '../lib/money';
import type { BillExtras } from '../state/cart';
import { dealChoices, dealText, modifierGroupsFor, optionPrice } from '../lib/menuRules';

export type Tile = { kind: 'item'; key: string; item: MenuItem } | { kind: 'deal'; key: string; deal: Deal };
export const itemTile = (item: MenuItem): Tile => ({ kind: 'item', key: `i${item.id}`, item });
export const dealTile = (deal: Deal): Tile => ({ kind: 'deal', key: `d${deal.id}`, deal });
const isFavourite = (t: Tile) => (t.kind === 'item' ? t.item : t.deal).favourite;
const isAvailable = (t: Tile) => (t.kind === 'item' ? t.item : t.deal).available;

/** Keys of what was sold most on these bills, best first. */
export function bestSellers(bills: Bill[], count = 16): string[] {
  const sold = new Map<string, number>();
  for (const b of bills) {
    if (b.status === 'void') continue;
    for (const l of b.lines) {
      const key = l.itemId != null ? `i${l.itemId}` : l.dealId != null ? `d${l.dealId}` : '';
      if (key) sold.set(key, (sold.get(key) ?? 0) + l.qty);
    }
  }
  return [...sold].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, count).map(([k]) => k);
}

/** The first group on the screen: everything with a star, then the best sellers. */
export function favouriteTiles(menu: MenuData, best: string[]): Tile[] {
  const all = [...menu.items.map(itemTile), ...menu.deals.map(dealTile)];
  const starred = all.filter(isFavourite);
  return [...starred, ...best.flatMap(k => all.filter(t => t.key === k && !isFavourite(t) && isAvailable(t)))];
}

/** Every word typed has to be in the name. */
export function searchTiles(menu: MenuData, text: string): Tile[] {
  const words = text.trim().toLowerCase().split(/\s+/);
  const fits = (name: string) => words.every(w => name.toLowerCase().includes(w));
  return [...menu.items.filter(i => fits(i.name)).map(itemTile), ...menu.deals.filter(d => fits(d.name)).map(dealTile)];
}

/** The chosen extras of an item, priced for a size. */
export const modifiersOf = (groups: ModifierGroup[], picked: ReadonlySet<number>, size: string): Modifier[] =>
  groups.flatMap(g => g.options.filter(o => picked.has(o.id)).map(o => ({ group: g.name, name: o.name, price: optionPrice(o.prices, size) })));

/** Why the extras are not complete yet. */
export function extrasProblem(groups: ModifierGroup[], picked: ReadonlySet<number>): string | null {
  for (const g of groups) {
    const n = g.options.filter(o => picked.has(o.id)).length;
    if (g.maxSelect && n > g.maxSelect) return `${g.name}: choose at most ${g.maxSelect}`;
    if (n < g.minSelect) return `${g.name}: choose at least ${g.minSelect}`;
  }
  return null;
}

/** One tap on an extra: on or off; in a "choose one" group the other one goes off. */
export function toggleExtra(g: ModifierGroup, picked: ReadonlySet<number>, id: number): Set<number> {
  const next = new Set(picked);
  if (next.delete(id)) return next;
  if (g.maxSelect === 1) for (const o of g.options) next.delete(o.id);
  return next.add(id);
}

export function itemLine(item: MenuItem, variant: Variant | null, modifiers: Modifier[], qty = 1, note = ''): OrderLine {
  return {
    name: variant ? `${item.name} (${variant.label})` : item.name, qty, price: unitPrice(variant ? variant.price : effectivePrice(item), modifiers),
    itemId: item.id, size: variant?.label, modifiers: modifiers.length ? modifiers : undefined, note: note.trim() || undefined,
  };
}

export function dealLine(menu: MenuData, deal: Deal, choices: NonNullable<OrderLine['choices']>, qty = 1, note = ''): OrderLine {
  return {
    name: `Deal: ${deal.name}`, qty, price: deal.price, dealId: deal.id, desc: dealText(menu, deal, choices),
    choices: choices.length ? choices : undefined, note: note.trim() || undefined,
  };
}

/** Does a tap open a window first? Sizes and extras that must be chosen do; optional extras do not. */
export const needsWindow = (menu: MenuData, item: MenuItem) =>
  item.variants.length > 0 || modifierGroupsFor(menu, item).some(g => g.minSelect > 0);

/** The same things once more, at the prices of today. missing: what has to be chosen by hand. */
export function sameAgain(menu: MenuData, lines: OrderLine[]): { lines: OrderLine[]; missing: string[] } {
  const out: OrderLine[] = [], missing: string[] = [];
  for (const l of lines) {
    const line = l.dealId != null ? againDeal(menu, l) : againItem(menu, l);
    if (line) out.push(line); else missing.push(l.name);
  }
  return { lines: out, missing };
}

function againDeal(menu: MenuData, l: OrderLine): OrderLine | null {
  const deal = menu.deals.find(d => d.id === l.dealId && d.available);
  if (!deal) return null;
  const asked = dealChoices(menu, deal);
  if (!l.choices && asked.some(c => c.items.length)) return null;
  return dealLine(menu, deal, l.choices ?? asked.map(c => ({ componentId: c.componentId, itemId: null })), l.qty, l.note);
}

function againItem(menu: MenuData, l: OrderLine): OrderLine | null {
  const item = menu.items.find(i => i.id === l.itemId && i.available);
  const variant = item?.variants.find(v => v.label === l.size) ?? null;
  if (!item || (item.variants.length > 0 && !variant)) return null;
  const groups = modifierGroupsFor(menu, item);
  const picked = new Set((l.modifiers ?? []).flatMap(m => groups.filter(g => !m.group || g.name === m.group).flatMap(g => g.options.filter(o => o.active && o.name === m.name).map(o => o.id))));
  if (picked.size !== (l.modifiers?.length ?? 0) || extrasProblem(groups, picked)) return null;
  return itemLine(item, variant, modifiersOf(groups, picked, variant?.code ?? ''), l.qty, l.note ?? l.desc);
}

/** Number keys: "1", "2" soon after each other is 12. 0 alone does nothing. */
export function typedQty(before: string, digit: string): { text: string; qty: number } {
  const text = (before + digit).replace(/^0+/, '').slice(-2);
  return { text, qty: Number(text) || 0 };
}

/** The bill of these lines with what was typed in the PAY window. */
export const totalsOf = (lines: OrderLine[], x: BillExtras, brand: Pick<Brand, 'taxPercent' | 'serviceChargePercent'>): BillTotals => computeBill({
  lines, discount: parseRupeesInput(x.discount), deliveryCharge: parseRupeesInput(x.delivery),
  perHead: parseRupeesInput(x.perHead) * Math.max(0, Math.floor(Number(x.persons) || 0)),
  taxPercent: brand.taxPercent, serviceChargePercent: brand.serviceChargePercent,
});
