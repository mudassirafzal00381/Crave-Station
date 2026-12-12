// Paper for the kitchen: the HTML of a ticket and the printer it belongs to.
import type { PaperTicket } from '../data/kitchen';
import type { Brand } from './brand';
import { dateTimeText } from './businessDate';
import type { PrintTarget } from './print';
import { buildKitchenTicketHtml } from './receipt';

export const kitchenHtml = (p: PaperTicket, brand: Brand) => buildKitchenTicketHtml({
  brand, paper: p, orderedAt: dateTimeText(new Date(p.orderedAt), brand.timezone), printedAt: dateTimeText(new Date(), brand.timezone),
});
export const kitchenTarget = (p: PaperTicket): PrintTarget => (p.stationId == null ? 'kitchen' : `kitchen_${p.stationId}`);
