// 80 mm customer receipt and kitchen order ticket (port of renderer/receipt.js).
// Pure functions: data in, HTML string out. Every value is escaped with esc().
import type { Brand } from './brand';
import { clampPercent, computeBill, lineTotal } from './bill';
import { esc } from './escape';
import { formatMoney } from './money';
import { dateTimeText } from './businessDate';
import type { TicketHead, TicketLine } from './kitchen';
import { PAYMENT_LABEL, type BillDetail, type OrderLine, type OrderType } from '../data/types';
import { printLogo } from './printLogo';

const STYLE = `
  @page { size: 80mm auto; margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, Helvetica, sans-serif; font-size: 12px; font-weight: 600; color: #000;
         background: #fff; width: 80mm; padding: 3mm 4mm 10mm 4mm; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  .c { text-align: center; } .b { font-weight: 900; }
  .hr { border-top: 1px dashed #000; margin: 5px 0; } .hr2 { border-top: 2px solid #000; margin: 5px 0; }
  .row { display: flex; justify-content: space-between; gap: 6px; padding: 1px 0; }
  .row > span:last-child { text-align: right; white-space: nowrap; }
  .brand { font-size: 20px; font-weight: 900; letter-spacing: 1px; line-height: 1.15; }
  .small { font-size: 10px; } .tiny { font-size: 9px; }
  .dup { border: 3px solid #000; font-size: 18px; font-weight: 900; letter-spacing: 4px; text-align: center; padding: 2px; margin: 4px 0; }
  .mod { font-size: 11px; font-weight: 600; padding-left: 12px; display: flex; justify-content: space-between; }
  .kot-big { font-size: 22px; font-weight: 900; letter-spacing: 1px; text-align: center; margin: 4px 0; }
  .kot-no { font-size: 34px; font-weight: 900; text-align: center; line-height: 1.1; }
  .cancel { background: #000; color: #fff; font-size: 26px; font-weight: 900; text-align: center; padding: 6px 0; margin-bottom: 4px; }
  .kot-item { font-size: 15px; font-weight: 900; margin: 5px 0 1px; display: flex; gap: 6px; }
  .kot-qty { min-width: 30px; font-size: 18px; white-space: nowrap; }
  .kot-mod { font-size: 14px; font-weight: 900; padding-left: 36px; overflow-wrap: anywhere; }
  .note { border: 2px solid #000; padding: 4px 6px; margin-top: 6px; font-size: 12px; }
  img.logo { max-height: 70px; max-width: 60mm; display: block; margin: 0 auto 4px; }`;

/** Only black and white: a thermal printer has no grey and no colours. */
const RECEIPT_STYLE = `
  img.logo { max-height: 100px; max-width: 64mm; margin-bottom: 5px; } .brand { font-size: 26px; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .pill { display: inline-block; background: #000; color: #fff; border-radius: 99px; padding: 2px 14px 3px; font-size: 11px; font-weight: 800; letter-spacing: 1px; }
  .addr { font-size: 11px; margin-top: 5px; } .call { font-size: 18px; font-weight: 900; letter-spacing: 1px; margin-top: 2px; } .call svg { width: 15px; height: 15px; vertical-align: -1px; }
  .wave { display: block; width: 100%; height: 7px; margin: 7px 0; }
  .ticket { display: flex; border: 2px solid #000; border-radius: 10px; overflow: hidden; margin-bottom: 6px; }
  .ticket > div { flex: 1; min-width: 0; padding: 5px 10px 6px; } .ticket small { display: block; font-size: 9px; font-weight: 800; letter-spacing: .5px; } .ticket b { display: block; font-size: 19px; font-weight: 900; line-height: 1.15; }
  .ticket > .no { flex: none; max-width: 50%; background: #000; color: #fff; text-align: center; overflow-wrap: anywhere; } .ticket .no b { font-size: 24px; line-height: 1; }
  .meta { font-size: 11px; } .meta > span:last-child { font-weight: 800; } .to { border-left: 4px solid #000; padding: 2px 0 2px 7px; margin-top: 4px; font-size: 12px; overflow-wrap: anywhere; }
  .bar { display: flex; justify-content: space-between; background: #000; color: #fff; border-radius: 6px; padding: 3px 9px; margin: 8px 0 2px; font-size: 10px; font-weight: 800; letter-spacing: 1px; }
  .line { display: flex; gap: 8px; padding: 6px 0; border-bottom: 1px dotted #000; break-inside: avoid; } .line .what { flex: 1; min-width: 0; }
  .qty { flex: none; align-self: flex-start; min-width: 32px; text-align: center; border: 2px solid #000; border-radius: 7px; font-size: 13px; font-weight: 900; line-height: 20px; padding: 0 3px; white-space: nowrap; }
  .name { font-size: 13px; font-weight: 800; padding-top: 2px; } .name > span:first-child { min-width: 0; overflow-wrap: anywhere; } .what .mod { padding-left: 0; }
  .sums { padding: 6px 0 4px; }
  .grand { display: flex; justify-content: space-between; align-items: center; gap: 8px; background: #000; color: #fff; border-radius: 10px; padding: 7px 11px; margin-bottom: 5px; font-weight: 900; }
  .grand span:first-child { font-size: 15px; letter-spacing: 2px; } .grand span:last-child { font-size: 23px; line-height: 1.1; white-space: nowrap; }
  .thanks { text-align: center; font-size: 13px; font-weight: 800; padding: 0 4mm; margin-bottom: 5px; }
  .status { display: flex; justify-content: space-between; align-items: center; gap: 8px; border: 2px solid #000; border-radius: 8px; padding: 3px 11px; margin-bottom: 4px; font-size: 11px; font-weight: 800; } .status b { font-size: 17px; font-weight: 900; letter-spacing: 1px; }
  .unit { font-size: 12px; font-weight: 700; padding-top: 1px; } .due { font-size: 15px; font-weight: 900; }
  .dev { text-align: center; font-size: 10px; border-top: 1px dotted #000; padding-top: 5px; margin-top: 5px; }`;
const WAVE = `<svg class="wave" viewBox="0 0 240 7" preserveAspectRatio="none" aria-hidden="true"><path d="M0 1${' l5 5 l5 -5'.repeat(24)}" fill="none" stroke="#000" stroke-width="1.6"/></svg>`;
const PHONE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#000" d="M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>';
/** Who made the software; small at the bottom of every receipt (owner, 2026-12-14). */
const DEVELOPER = { name: 'Mudassir Afzal', phone: '03255775600' };

export function orderTypeLabel(type: OrderType | string | undefined, table?: number | string | null): string {
  const t = type || 'Dine-in';
  if (t === 'Dine-in') return 'DINE-IN' + (table != null && table !== '' ? ' · TABLE ' + table : '');
  return String(t).toUpperCase();
}

export interface ReceiptBill {
  invoiceNo: string; /** The number of the device, when the bill also has one of the server. */ deviceNo?: string; dateText: string; orderType: OrderType; table?: number | null; orderNo?: string;
  cashier: string; customerPhone?: string; customerAddress?: string; lines: OrderLine[];
  discount?: number; perHead?: number; deliveryCharge?: number;
  /** What was paid, one per method and time; given: the cash handed over, when it was more. */
  payments?: { label: string; amount: number; given?: number | null }[];
  refunded?: number; taxPercent?: number; serviceChargePercent?: number;
  /** Amounts saved with a sale: a reprint shows these, not today's rates. */
  recorded?: { tax: number; service: number; total: number };
}

/** kind 'receipt' (paid) | 'invoice' (unpaid estimate); duplicate = reprint. */
export function buildReceiptHtml(opts: {
  brand: Brand; bill: ReceiptBill; kind?: 'receipt' | 'invoice'; duplicate?: boolean; mark?: string; reprintedAt?: string; logoUrl?: string;
}): string {
  const { brand, bill } = opts;
  const sym = brand.currencySymbol || 'Rs';
  const taxPct = clampPercent(bill.taxPercent ?? brand.taxPercent);
  const scPct = clampPercent(bill.serviceChargePercent ?? brand.serviceChargePercent);
  const t = computeBill({
    lines: bill.lines, discount: bill.discount, perHead: bill.perHead, deliveryCharge: bill.deliveryCharge,
    taxPercent: taxPct, serviceChargePercent: scPct,
  });
  const rec = bill.recorded;
  if (rec) {
    t.tax = rec.tax; t.service = rec.service; t.total = rec.total;
  }
  const payments = bill.payments ?? [];
  const paid = payments.reduce((a, p) => a + p.amount, 0);
  const given = payments.reduce((a, p) => a + (p.given || p.amount), 0);
  const balance = opts.mark ? 0 : Math.max(0, t.total - paid);
  const taxLabel = rec ? 'Tax' : `Tax (${esc(taxPct)}%)`;
  const scLabel = rec ? 'Service charge' : `Service charge (${esc(scPct)}%)`;
  const invoice = opts.kind === 'invoice';
  const status = opts.mark ?? (invoice ? (paid > 0 ? 'PARTIAL' : 'UNPAID') : bill.refunded ? 'PARTLY REFUNDED' : 'PAID');
  const m = (p: number) => esc(formatMoney(p, sym));

  const itemsHtml = t.lines.map(i => {
    const mods = (i.modifiers ?? []).map(md =>
      `<div class="mod"><span>+ ${esc(md.name)}</span> <span>${md.price ? m(md.price) : ''}</span></div>`).join('');
    return `<div class="line">
      <span class="qty">${esc(i.qty)} ×</span>
      <div class="what"><div class="row name"><span>${esc(i.name)}</span> <span>${m(lineTotal(i))}</span></div>
      <div class="unit">${m(i.price)} each</div>
      ${mods}
      ${i.desc ? `<div class="mod"><span>↳ ${esc(i.desc)}</span></div>` : ''}</div>
    </div>`;
  }).join('');
  const pieces = t.lines.reduce((n, l) => n + l.qty, 0);
  const row = (label: string, value: string, cls = '') => `<div class="row ${cls}"><span>${label}</span> <span>${value}</span></div>`;

  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>${esc((invoice ? 'Invoice ' : 'Receipt ') + (bill.invoiceNo || ''))}</title>
<style>${STYLE}${RECEIPT_STYLE}</style></head><body>
  ${opts.duplicate ? '<div class="dup">DUPLICATE</div>' : ''}
  ${opts.mark ? `<div class="dup">${esc(opts.mark)}</div>` : ''}
  <div class="c">
    ${opts.logoUrl ? `<img class="logo" src="${esc(opts.logoUrl)}" alt="${esc(brand.name)}">` : `<div class="brand">${esc(brand.name)}</div>`}
    ${brand.tagline ? `<div><span class="pill">${esc(brand.tagline)}</span></div>` : ''}
    ${brand.address ? `<div class="addr">${esc(brand.address)}</div>` : ''}
    ${brand.phone ? `<div class="call">${PHONE_ICON} <span class="sr">Tel:</span> ${esc(brand.phone)}</div>` : ''}
  </div>
  ${WAVE}
  <div class="ticket">
    <div><small>${invoice ? 'CUSTOMER INVOICE' : 'SALES RECEIPT'}</small> <b>${esc(orderTypeLabel(bill.orderType, bill.table))}</b></div>
    ${bill.orderNo ? `<div class="no"><small>Order no.</small> <b>${esc(bill.orderNo)}</b></div>` : ''}
  </div>
  ${row('Invoice #', esc(bill.invoiceNo), 'meta')}
  ${bill.deviceNo ? row('Device no.', esc(bill.deviceNo), 'meta') : ''}
  ${row('Date', esc(bill.dateText), 'meta')}
  ${row('Cashier', esc(bill.cashier), 'meta')}
  ${bill.customerPhone ? row('Customer', esc(bill.customerPhone), 'meta') : ''}
  ${bill.customerAddress ? `<div class="to"><b>Deliver to:</b> ${esc(bill.customerAddress)}</div>` : ''}
  <div class="bar"><span>${pieces} ITEM${pieces === 1 ? '' : 'S'}</span> <span>TOTAL PRICE</span></div>
  ${itemsHtml}
  <div class="sums">
  ${row('Subtotal', m(t.sub))}
  ${t.discount ? row('Discount', `-${m(t.discount)}`) : ''}
  ${(rec ? t.service : scPct) ? row(scLabel, m(t.service)) : ''}
  ${t.tax || (!rec && taxPct) ? row(taxLabel, m(t.tax)) : ''}
  ${t.perHead ? row('Per head', m(t.perHead)) : ''}
  ${t.delivery ? row('Delivery charges', m(t.delivery)) : ''}
  </div>
  <div class="grand"><span>TOTAL</span> <span>${m(t.total)}</span></div>
  <div class="status"><span>Payment status</span> <b>${esc(status)}</b></div>
  ${payments.length ? row('Payment method', esc([...new Set(payments.map(p => p.label))].join(' + ')), 'b') : ''}
  ${payments.length > 1 ? payments.map(p => row(`Paid by ${esc(p.label)}`, m(p.given || p.amount))).join('') : ''}
  ${payments.length ? row('Paid amount', m(given), 'b') : ''}
  ${given > paid || (paid > 0 && !balance) ? row('Change', m(given - paid), 'b') : ''}
  ${balance ? row('Balance to pay', m(balance), 'due') : ''}
  ${bill.refunded ? row('Refunded', `-${m(bill.refunded)}`, 'b') : ''}
  ${WAVE}
  ${brand.receiptFooter ? `<div class="thanks">${esc(brand.receiptFooter)}</div>` : ''}
  ${opts.duplicate ? `<div class="c tiny">Reprinted ${esc(opts.reprintedAt ?? '')}</div>` : ''}
  <div class="dev">Software by <b>${esc(DEVELOPER.name)}: ${esc(DEVELOPER.phone)}</b></div>
</body></html>`;
}

/** Receipt (paid) or customer bill (unpaid) of a recorded bill, with the amounts saved with it. */
export function billHtml(opts: { brand: Brand; detail: BillDetail; duplicate?: boolean; printedAt?: string }): string {
  const { brand, detail: { bill, payments } } = opts;
  const received = payments.filter(p => p.amount > 0);
  return buildReceiptHtml({
    brand, kind: bill.status === 'open' ? 'invoice' : 'receipt', duplicate: opts.duplicate, reprintedAt: opts.printedAt,
    mark: bill.status === 'void' ? 'VOID' : bill.status === 'refunded' ? 'REFUNDED' : undefined,
    logoUrl: printLogo(brand),
    bill: {
      invoiceNo: bill.invoiceNo || bill.deviceNo, deviceNo: bill.invoiceNo ? bill.deviceNo : undefined, dateText: dateTimeText(bill.createdAt ? new Date(bill.createdAt) : new Date(), brand.timezone),
      orderType: bill.orderType, table: bill.tableId, orderNo: opts.detail.orderNo, cashier: bill.cashier, customerPhone: bill.customerPhone,
      customerAddress: bill.customerAddress, lines: bill.lines, discount: bill.discount, perHead: bill.perHead,
      deliveryCharge: bill.deliveryCharge, payments: received.map(p => ({ label: PAYMENT_LABEL[p.method], amount: p.amount, given: p.tendered })), refunded: bill.refundedTotal,
      recorded: { tax: bill.tax, service: bill.serviceCharge, total: bill.total },
    },
  });
}

/** dayNo: 12, or A7 when it was taken without internet. */
export interface KitchenPaper extends Omit<TicketHead, 'dayNo' | 'orderId'> {
  orderId?: string;
  dayNo: number | string;
  kind: 'kot' | 'cancel'; duplicate: boolean; lines: TicketLine[]; reason: string; createdBy: string;
}

/** Kitchen order ticket or CANCEL ticket: no prices, big type, extras spelled out. */
export function buildKitchenTicketHtml(opts: { brand: Brand; paper: KitchenPaper; orderedAt: string; printedAt: string }): string {
  const p = opts.paper;
  const cancel = p.kind === 'cancel';
  const row = (label: string, value: string) => (value ? `<div class="row small"><span>${label}</span><span class="b">${esc(value)}</span></div>` : '');
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>${cancel ? 'CANCEL' : 'KOT'} #${esc(p.dayNo)}</title>
<style>${STYLE}</style></head><body>
  ${p.duplicate ? '<div class="dup">REPRINT</div>' : ''}
  ${cancel ? '<div class="cancel">*** CANCEL ***</div><div class="c b">DO NOT MAKE THESE ITEMS</div>' : `<div class="c b small" style="letter-spacing:2px">${esc(opts.brand.name)}</div>
  <div class="c b">KITCHEN ORDER TICKET</div>`}
  <div class="hr2"></div>
  <div class="c b small">ORDER NUMBER</div>
  <div class="kot-no">#${esc(p.dayNo)}</div>
  <div class="kot-big">${esc(orderTypeLabel(p.orderType, p.tableId))}</div>
  ${p.stationName ? `<div class="c b" style="font-size:16px">${esc(p.stationName.toUpperCase())}</div>` : ''}
  ${p.isAddOn ? '<div class="c b" style="border:2px solid #000;margin:2px 0">ADD-ON ORDER</div>' : ''}
  ${row('Date and time', opts.orderedAt)}
  ${row(cancel ? 'Cancelled by' : 'Taken by', cancel ? p.createdBy : p.waiter)}
  ${row('Reason', cancel ? p.reason : '')}
  ${row('Phone', p.customerPhone)}
  ${p.customerAddress ? `<div class="small b">Address: ${esc(p.customerAddress)}</div>` : ''}
  <div class="hr"></div>
  ${p.lines.map(l => `
    <div class="kot-item"><span class="kot-qty">${cancel ? 'CANCEL ' : ''}${esc(l.qty)}×</span><span>${esc(l.name)}</span></div>
    ${l.modifiers.map(m => `<div class="kot-mod">+ ${esc(m)}</div>`).join('')}
    ${l.details ? `<div class="kot-mod">↳ ${esc(l.details)}</div>` : ''}`).join('')}
  ${p.note && !cancel ? `<div class="note"><div class="b small">SPECIAL INSTRUCTIONS</div><div>${esc(p.note)}</div></div>` : ''}
  <div class="hr2"></div>
  <div class="c tiny">Printed ${esc(opts.printedAt)}</div>
</body></html>`;
}
