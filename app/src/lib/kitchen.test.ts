import { elapsed, lateness, nextStatus, readyOrders, sortTickets, ticketTitle, type Ticket } from './kitchen';

const now = 1_000_000_000;
const ticket = (id: number, over: Partial<Ticket> = {}): Ticket => ({
  id, dayNo: id, orderId: `O${id}`, stationId: null, stationName: '', orderType: 'Takeaway', tableId: null, customerPhone: '', customerAddress: '', note: '', waiter: '',
  isAddOn: false, status: 'new', lines: [], since: now - id * 60_000, ...over,
});

it('new → preparing → ready → served; a cancelled ticket is only cleared', () => {
  expect((['new', 'preparing', 'ready', 'served', 'cancelled'] as const).map(nextStatus)).toEqual(['preparing', 'ready', 'served', null, 'cleared']);
});
it('turns late at the limit, half way it warns, finished food is never late', () => {
  const at = (minutes: number, status: Ticket['status'] = 'new') => lateness({ status, since: now - minutes * 60_000 }, 10, now);
  expect([at(4.9), at(5), at(9.9), at(10), at(60, 'preparing'), at(60, 'ready'), at(60, 'cancelled')]).toEqual(['', 'soon', 'soon', 'late', 'late', '', '']);
});
it('shows the waiting time', () => {
  expect([0, 7, 750, 3900].map(s => elapsed(now - s * 1000, now))).toEqual(['0:00', '0:07', '12:30', '1:05:00']);
  expect(elapsed(now + 5000, now)).toBe('0:00');
});
it('oldest first, finished ones last', () => {
  expect(sortTickets([ticket(1), ticket(9, { status: 'ready' }), ticket(5)]).map(t => t.id)).toEqual([5, 1, 9]);
});
it('an order is ready when all its stations are; cancelled stations do not count', () => {
  const list = [ticket(1, { orderId: 'A', status: 'ready' }), ticket(2, { orderId: 'A', status: 'preparing' }), ticket(3, { orderId: 'B', status: 'ready' }),
    ticket(4, { orderId: 'B', status: 'cancelled' }), ticket(5, { orderId: 'C', status: 'cancelled' })];
  expect(readyOrders(list).map(t => t.orderId)).toEqual(['B']);
});
it('names an order the way staff call it', () => {
  expect(ticketTitle(ticket(12, { orderType: 'Dine-in', tableId: 3 }))).toBe('#12 · Table 3');
  expect(ticketTitle(ticket(12))).toBe('#12 · Takeaway');
});
