import type { OrderLine } from '../data/types';
import { loadDraft } from '../lib/localdb';
import { cartData, emptyCart, newOrderOf, placeKey, useCart, type CartState, type Place } from './cart';

const line = (name: string, over: Partial<OrderLine> = {}): OrderLine => ({ name, qty: 1, price: 100, itemId: name.length, ...over });
const table = (tableId: number): Place => ({ orderType: 'Dine-in', tableId, billKey: null });
const cart = useCart.getState;
const names = () => cart().lines.map(l => `${l.qty} ${l.name}`);
beforeEach(() => { useCart.setState(emptyCart()); });

it('the same item again raises the quantity; another note is another line', () => {
  cart().add(line('Fries')); cart().add(line('Fries')); cart().add(line('Fries', { note: 'no salt' }));
  expect(names()).toEqual(['2 Fries', '1 Fries']);
  expect(cart().touched).toBe(1);
});

it('going to another table keeps the items for when one comes back', () => {
  cart().go(table(1)); cart().add(line('Burger'));
  const key = cart().key;
  cart().go(table(2));
  expect([names(), Object.keys(cart().parked)]).toEqual([[], ['table 1']]);
  cart().add(line('Tea'));
  cart().go(table(1));
  expect([names(), cart().key, cart().parked['table 2']!.lines.length]).toEqual([['1 Burger'], key, 1]);
});

it('or takes them along, joined with what was waiting there', () => {
  cart().go(table(2)); cart().add(line('Tea')); cart().go(newOrderOf('Takeaway'));
  cart().add(line('Tea')); cart().add(line('Burger'));
  cart().go(table(2), true);
  expect([names(), placeKey(cart()), cart().parked]).toEqual([['2 Tea', '1 Burger'], 'table 2', {}]);
});

it('after sending: an empty order with a new key, at the same place, and the order to repeat', () => {
  cart().add(line('Burger'));
  const key = cart().key;
  cart().sent({ orderType: 'Takeaway', tableId: null, billKey: 'ORD1' });
  expect([names(), placeKey(cart()), cart().last!.lines[0]!.name]).toEqual([[], 'order ORD1', 'Burger']);
  expect(cart().key).not.toBe(key);
  cart().reset();
  expect([cart().billKey, cart().last!.lines.length]).toEqual([null, 1]);
});

it('remove and clear can be taken back', () => {
  cart().add(line('Burger')); cart().add(line('Tea'));
  const tea = cart().lines[0]!;
  cart().remove(0);
  cart().insert(0, tea);
  expect(names()).toEqual(['1 Burger', '1 Tea']);
  const before = cartData(cart());
  cart().clear();
  expect(names()).toEqual([]);
  cart().bringBack(before);
  expect(names()).toEqual(['1 Burger', '1 Tea']);
  cart().changeQty(0, -1);
  expect(names()).toEqual(['1 Tea']);
});

it('everything is on the disk at once, and comes back', async () => {
  cart().go(table(4)); cart().add(line('Burger', { note: 'well done' })); cart().setExtras({ discount: '50' });
  await vi.waitFor(async () => expect(await loadDraft<CartState>('cart')).toMatchObject({ tableId: 4, lines: [{ note: 'well done' }], extras: { discount: '50' } }));
  useCart.setState(emptyCart());
  await cart().restore();
  expect([names(), cart().tableId, cart().extras.discount]).toEqual([['1 Burger'], 4, '50']);
});
