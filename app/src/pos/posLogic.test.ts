import type { Bill, Deal, MenuData, MenuItem, ModifierGroup, OrderLine } from '../data/types';
import { bestSellers, dealLine, extrasProblem, favouriteTiles, itemLine, modifiersOf, needsWindow, sameAgain, searchTiles, toggleExtra, totalsOf, typedQty } from './posLogic';

const item = (id: number, name: string, over: Partial<MenuItem> = {}): MenuItem =>
  ({ id, name, category: 'Burgers', price: 50000, salePrice: 0, description: '', img: '', available: true, variants: [], priceTbd: false, favourite: false, updatedAt: '', ...over });
const extras = (over: Partial<ModifierGroup> = {}): ModifierGroup => ({
  id: 1, name: 'Toppings', minSelect: 0, maxSelect: null, categories: ['Pizzas'], sort: 1, active: true,
  options: ['Cheese', 'Olives'].map((name, i) => ({ id: i + 1, groupId: 1, name, sort: i, active: true, priceTbd: false, prices: { '': 5000, L: 20000 } })), ...over,
} as ModifierGroup);
const L = { code: 'L', label: 'Large', price: 170000 }, S = { code: 'S', label: 'Small', price: 55000 };
const tikka = item(1, 'Chicken Tikka Pizza', { category: 'Pizzas', variants: [S, L] });
const deal: Deal = { id: 1, name: 'Deal 1', category: 'Deals', price: 80000, available: true, items: ['Burger + Drink'], priceTbd: false, favourite: true, updatedAt: '', components: [] };
const menu = { items: [tikka, item(2, 'Zinger Burger'), item(3, 'Fries', { favourite: true }), item(4, 'Old Wrap', { available: false })], deals: [deal], modifierGroups: [extras()] } as unknown as MenuData;
const line = (over: Partial<OrderLine>): OrderLine => ({ name: 'x', qty: 1, price: 1, ...over });
const bill = (lines: OrderLine[], status = 'paid') => ({ lines, status }) as Bill;

it('first group: the stars, then what sold most, without doubles and without what is out of stock', () => {
  const best = bestSellers([bill([line({ itemId: 2, qty: 5 }), line({ itemId: 3, qty: 2 }), line({ itemId: 4, qty: 9 }), line({})]), bill([line({ itemId: 1, qty: 50 })], 'void')]);
  expect(best).toEqual(['i4', 'i2', 'i3']);
  expect(favouriteTiles(menu, best).map(t => t.key)).toEqual(['i3', 'd1', 'i2']);
});

it('search: every word, in any order, big or small letters', () => {
  expect(searchTiles(menu, ' pizza TIKKA ').map(t => t.key)).toEqual(['i1']);
  expect(searchTiles(menu, 'deal 1').map(t => t.key)).toEqual(['d1']);
  expect(searchTiles(menu, 'tikka burger')).toEqual([]);
});

it('a window opens for sizes and for extras that have to be chosen, not for optional extras', () => {
  expect(needsWindow(menu, tikka)).toBe(true);
  expect(needsWindow(menu, menu.items[1]!)).toBe(false);
  const must = { ...menu, modifierGroups: [extras({ categories: ['Burgers'], minSelect: 1 })] } as MenuData;
  expect(needsWindow(must, menu.items[1]!)).toBe(true);
});

it('extras: one tap on, one tap off, "choose one" changes over, limits are named', () => {
  const g = extras(), one = extras({ maxSelect: 1, minSelect: 1 });
  expect([...toggleExtra(g, new Set([1]), 2)]).toEqual([1, 2]);
  expect([...toggleExtra(g, new Set([1]), 1)]).toEqual([]);
  expect([...toggleExtra(one, new Set([1]), 2)]).toEqual([2]);
  expect(extrasProblem([one], new Set())).toBe('Toppings: choose at least 1');
  expect(extrasProblem([one], new Set([1, 2]))).toBe('Toppings: choose at most 1');
  expect(extrasProblem([one], new Set([1]))).toBeNull();
});

it('a line has the price of its size with the extras of that size', () => {
  const mods = modifiersOf([extras()], new Set([1]), 'L');
  expect(itemLine(tikka, L, mods, 2, ' no onions ')).toEqual({ name: 'Chicken Tikka Pizza (Large)', qty: 2, price: 190000, itemId: 1, size: 'Large', modifiers: [{ group: 'Toppings', name: 'Cheese', price: 20000 }], note: 'no onions' });
  expect(itemLine(item(9, 'Sale', { salePrice: 30000 }), null, []).price).toBe(30000);
  expect(dealLine(menu, deal, [])).toMatchObject({ name: 'Deal: Deal 1', price: 80000, dealId: 1, desc: 'Burger + Drink' });
});

it('same again: today\'s prices; what is gone or incomplete is named', () => {
  const mods = modifiersOf([extras()], new Set([1]), 'L');
  const r = sameAgain(menu, [
    { ...itemLine(tikka, L, mods, 2), price: 1 }, line({ name: 'Old Wrap', itemId: 4 }), line({ name: 'Pizza without size', itemId: 1 }),
    line({ name: 'Unknown extra', itemId: 2, modifiers: [{ group: 'Toppings', name: 'Gold', price: 1 }] }), line({ name: 'Deal: Deal 1', dealId: 1, qty: 3 }),
  ]);
  expect(r.lines.map(l => [l.name, l.qty, l.price])).toEqual([['Chicken Tikka Pizza (Large)', 2, 190000], ['Deal: Deal 1', 3, 80000]]);
  expect(r.missing).toEqual(['Old Wrap', 'Pizza without size', 'Unknown extra']);
});

it('number keys make a quantity of at most two digits', () => {
  expect(typedQty('', '2')).toEqual({ text: '2', qty: 2 });
  expect(typedQty('1', '2')).toEqual({ text: '12', qty: 12 });
  expect(typedQty('', '0').qty).toBe(0);
  expect(typedQty('12', '3').qty).toBe(23);
});

it('the total follows what is typed in the PAY window', () => {
  const t = totalsOf([line({ price: 100000, qty: 2 })], { discount: '200', reason: { code: '', text: '' }, delivery: '50', perHead: '10', persons: '3' }, { taxPercent: 0, serviceChargePercent: 0 });
  expect([t.sub, t.discount, t.delivery, t.perHead, t.total]).toEqual([200000, 20000, 5000, 3000, 188000]);
});
