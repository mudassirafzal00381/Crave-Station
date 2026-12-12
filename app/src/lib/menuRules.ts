// Menu rules shared by the order and menu screens (pure, tested).
import type { Deal, MenuData, MenuItem, ModifierGroup } from '../data/types';

export function modifierGroupsFor(menu: MenuData, item: MenuItem): ModifierGroup[] {
  return menu.modifierGroups.filter(g => g.active && g.categories.includes(item.category) && g.options.some(o => o.active));
}

/** Price of an option for a size code ('' = item without sizes). */
export function optionPrice(prices: Record<string, number>, sizeCode: string): number {
  return prices[sizeCode] ?? prices[''] ?? 0;
}

/** One question per piece of a deal part like "2× any Large pizza", with the items that fit. */
export interface DealChoice { componentId: number; label: string; items: MenuItem[] }
export function dealChoices(menu: MenuData, deal: Deal): DealChoice[] {
  return deal.components.filter(c => c.active && c.menuItemId == null).flatMap(c => {
    const items = menu.items.filter(i => i.available && i.category === c.category && (!c.sizeCode || i.variants.some(v => v.code === c.sizeCode)));
    return Array.from({ length: c.qty }, (_, n) => ({ componentId: c.id, label: c.qty > 1 ? `${c.label} (${n + 1} of ${c.qty})` : c.label, items }));
  });
}

/** What the deal includes, for the ticket and receipt: "2× Large Pizza: Tikka, Fajita + Drink". */
export function dealText(menu: MenuData, deal: Deal, choices: { componentId: number; itemId: number | null }[]): string {
  const parts = deal.components.filter(c => c.active).map(c => {
    const picked = choices.filter(x => x.componentId === c.id && x.itemId != null).map(x => menu.items.find(i => i.id === x.itemId)?.name).filter(Boolean);
    return `${c.qty > 1 ? c.qty + '× ' : ''}${c.label}${picked.length ? ': ' + picked.join(', ') : ''}`;
  });
  return (parts.length ? parts : deal.items).join(' + ');
}

/** PRICE_TBD counts: items, deals and active modifier options with no final price. */
export function priceTbdCount(menu: MenuData) {
  const items = menu.items.filter(i => i.priceTbd).length;
  const deals = menu.deals.filter(d => d.priceTbd).length;
  const options = menu.modifierGroups.reduce((a, g) => a + g.options.filter(o => o.active && o.priceTbd).length, 0);
  return { items, deals, options, total: items + deals + options };
}

/** Device setting: print the KOT automatically when an order is sent. */
export const autoPrintKot = {
  get: () => localStorage.getItem('crave_auto_print_kot') === '1',
  set: (on: boolean) => localStorage.setItem('crave_auto_print_kot', on ? '1' : '0'),
};
