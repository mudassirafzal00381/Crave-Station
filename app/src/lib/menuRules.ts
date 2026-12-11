// Menu rules shared by the order and menu screens (pure, tested).
import type { MenuData, MenuItem, ModifierGroup } from '../data/types';

export function modifierGroupsFor(menu: MenuData, item: MenuItem): ModifierGroup[] {
  return menu.modifierGroups.filter(g => g.active && g.categories.includes(item.category) && g.options.some(o => o.active));
}

/** Price of an option for a size code ('' = item without sizes). */
export function optionPrice(prices: Record<string, number>, sizeCode: string): number {
  return prices[sizeCode] ?? prices[''] ?? 0;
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
