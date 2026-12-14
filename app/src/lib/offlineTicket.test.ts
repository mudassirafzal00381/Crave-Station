import { offlineTickets } from './offlineTicket';
import { kitchenHtml } from './kitchenPrint';
import { buildDefaults } from './brand';
import type { MenuData, Order } from '../data/types';

const item = (id: number, name: string, category: string) => ({ id, name, category, price: 0, salePrice: 0, description: '', img: '', available: true, variants: [], priceTbd: false, favourite: false, updatedAt: '' });
const part = (id: number, menuItemId: number | null, category: string | null, qty: number, label: string) => ({ id, dealId: 9, menuItemId, category, sizeCode: null, qty, label, sort: id, active: true });
const menu = {
  categories: [{ id: 1, name: 'Pizza' }, { id: 2, name: 'Fryer' }, { id: 3, name: 'Drinks' }], sizes: [], modifierGroups: [],
  items: [item(11, 'Tikka Pizza', 'Pizza'), item(12, 'Fajita Pizza', 'Pizza'), item(21, 'Fries', 'Fryer'), item(31, 'Cola', 'Drinks')],
  deals: [{ id: 9, name: 'Family', category: 'Deals', price: 0, available: true, items: [], priceTbd: false, favourite: false, updatedAt: '', components: [part(1, null, 'Pizza', 2, 'Any pizza'), part(2, 21, null, 1, 'Fries')] }],
} as MenuData;
const stations = [{ id: 5, name: 'Pizza oven', active: true, categories: [1] }, { id: 6, name: 'Fry', active: true, categories: [2] }, { id: 7, name: 'Old', active: false, categories: [3] }];
const order: Order = {
  id: 'ORD1', tableId: 4, lines: [], status: 'pending', note: 'no onion <b>', time: '', waiter: 'ALI', isAddOn: false, total: 0, orderType: 'Dine-in', customerPhone: '',
  customerAddress: '', billId: null, paperNo: 'A7', createdAt: '2026-12-13T08:00:00Z', updatedAt: '',
};

it('one ticket per station, as the database makes them', () => {
  const t = offlineTickets({ ...order, lines: [
    { name: 'Tikka Pizza', itemId: 11, qty: 1, price: 0, modifiers: [{ name: 'Extra cheese', price: 0 }] }, { name: 'Cola', itemId: 31, qty: 2, price: 0 },
    { name: 'Deal: Family', dealId: 9, qty: 1, price: 0, desc: 'whole text', choices: [{ componentId: 1, itemId: 11 }, { componentId: 1, itemId: 12 }] },
  ] }, menu, stations);
  expect(t.map(x => [x.stationName, x.stationId, x.lines.map(l => [l.qty, l.name, l.modifiers.join(), l.details])])).toEqual([
    ['Pizza oven', 5, [[1, 'Tikka Pizza', 'Extra cheese', ''], [1, 'Deal: Family', '', '2× Any pizza: Tikka Pizza, Fajita Pizza']]],
    ['', null, [[2, 'Cola', '', '']]],
    ['Fry', 6, [[1, 'Deal: Family', '', 'Fries']]],
  ]);
  const html = kitchenHtml(t[0]!, buildDefaults());
  expect(html).toContain('#A7');
  expect(html).toContain('no onion &lt;b&gt;');
});

it('no stations: everything on one ticket with the text of the deal', () => {
  const t = offlineTickets({ ...order, lines: [{ name: 'Deal: Family', dealId: 9, qty: 1, price: 0, desc: 'whole text' }] }, menu, []);
  expect(t).toHaveLength(1);
  expect(t[0]!.lines).toEqual([{ name: 'Deal: Family', qty: 1, modifiers: [], details: 'whole text' }]);
});
