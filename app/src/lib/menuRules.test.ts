import type { Deal, MenuData, MenuItem, ModifierGroup } from '../data/types';
import { dealChoices, dealText, modifierGroupsFor, optionPrice, priceTbdCount } from './menuRules';

const item = (id: number, name: string, category: string, over: Partial<MenuItem> = {}): MenuItem =>
  ({ id, name, category, price: 50000, salePrice: 0, description: '', img: '', available: true, variants: [], priceTbd: false, favourite: false, updatedAt: '', ...over });
const L = [{ code: 'L', label: 'Large', price: 170000 }];
const group = (id: number, categories: string[], active = true, optionActive = true): ModifierGroup => ({
  id, name: `G${id}`, minSelect: 0, maxSelect: 1, categories, sort: id, active,
  options: [{ id: id * 10, groupId: id, name: 'Extra Cheese', sort: 1, active: optionActive, priceTbd: true, prices: { '': 5000, L: 20000 } }],
});
const part = (id: number, over: Partial<Deal['components'][number]>) =>
  ({ id, dealId: 1, menuItemId: null, category: null, sizeCode: null, qty: 1, label: '', sort: id, active: true, ...over });
const deal: Deal = { id: 1, name: 'Family', category: 'Deals', price: 300000, available: true, items: ['as printed'], priceTbd: true, favourite: false, updatedAt: '',
  components: [part(1, { category: 'Pizzas', sizeCode: 'L', qty: 2, label: 'Large Pizza' }), part(2, { menuItemId: 9, label: 'Drink' })] };
const menu = {
  items: [item(1, 'Tikka', 'Pizzas', { variants: L }), item(2, 'Fajita', 'Pizzas', { variants: L }), item(3, 'Small only', 'Pizzas'),
    item(4, 'Sold out', 'Pizzas', { variants: L, available: false }), item(9, 'Drink', 'Drinks', { priceTbd: true }),
    item(10, 'Only in deals', 'Deals', { priceTbd: true, available: false })],
  deals: [deal], modifierGroups: [group(1, ['Pizzas']), group(2, ['Burgers']), group(3, ['Pizzas'], false), group(4, ['Pizzas'], true, false)],
} as unknown as MenuData;

it('offers only extras that are switched on and belong to the category', () => {
  expect(modifierGroupsFor(menu, menu.items[0]!).map(g => g.id)).toEqual([1]);
});
it('an extra costs what its size says, else the general price, else nothing', () => {
  expect([optionPrice({ '': 5000, L: 20000 }, 'L'), optionPrice({ '': 5000 }, 'L'), optionPrice({}, 'L'), optionPrice({ L: 0, '': 5000 }, 'L')]).toEqual([20000, 5000, 0, 0]);
});
it('a deal asks once per free piece and offers only what is there in that size', () => {
  const c = dealChoices(menu, deal);
  expect(c.map(x => x.label)).toEqual(['Large Pizza (1 of 2)', 'Large Pizza (2 of 2)']);
  expect(c[0]!.items.map(i => i.name)).toEqual(['Tikka', 'Fajita']);
});
it('writes what the customer chose on ticket and receipt', () => {
  expect(dealText(menu, deal, [{ componentId: 1, itemId: 1 }, { componentId: 1, itemId: 2 }])).toBe('2× Large Pizza: Tikka, Fajita + Drink');
  expect(dealText(menu, { ...deal, components: [] }, [])).toBe('as printed');
});
it('counts what still has no final price, without what is switched off', () => {
  expect(priceTbdCount(menu)).toEqual({ items: 1, deals: 1, options: 3, total: 5 });
});
