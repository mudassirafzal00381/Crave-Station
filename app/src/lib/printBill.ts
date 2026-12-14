// The receipt of a bill on the receipt printer.
import { fetchBillDetail } from '../data/api';
import type { Brand } from './brand';
import { dateTimeText } from './businessDate';
import { printHtml } from './print';
import { billHtml } from './receipt';

/** duplicate: printed before, so it is marked DUPLICATE. An unpaid bill prints as an invoice. */
export async function printBill(id: string, brand: Brand, duplicate = false): Promise<void> {
  const detail = await fetchBillDetail(id);
  if (!detail) throw new Error('The receipt did not print: the bill was not found');
  await printHtml(billHtml({ brand, detail, duplicate, printedAt: dateTimeText(new Date(), brand.timezone) }), 'receipt');
}
