// 80 mm customer receipt and kitchen order ticket (port of renderer/receipt.js).
// Pure functions: data in, HTML string out. Every value is escaped with esc().
import type { Brand } from './brand';
import { clampPercent, computeBill, lineTotal } from './bill';
import { esc } from './escape';
import { formatMoney } from './money';
import { dateTimeText } from './businessDate';
import { PAYMENT_LABEL, type BillDetail, type OrderLine, type OrderType } from '../data/types';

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
  .item { margin: 3px 0; } .item .row { font-size: 12px; font-weight: 800; }
  .mod { font-size: 11px; font-weight: 600; padding-left: 12px; display: flex; justify-content: space-between; }
  .total { font-size: 16px; font-weight: 900; border-top: 2px solid #000; margin-top: 4px; padding-top: 4px; }
  .kot-big { font-size: 22px; font-weight: 900; letter-spacing: 1px; text-align: center; margin: 4px 0; }
  .kot-item { font-size: 15px; font-weight: 900; margin: 5px 0 1px; display: flex; gap: 6px; }
  .kot-qty { min-width: 30px; font-size: 18px; }
  .kot-mod { font-size: 13px; font-weight: 800; padding-left: 36px; }
  .note { border: 2px solid #000; padding: 4px 6px; margin-top: 6px; font-size: 12px; }
  img.logo { max-height: 70px; max-width: 60mm; display: block; margin: 0 auto 4px; }`;

export function orderTypeLabel(type: OrderType | string | undefined, table?: number | string | null): string {
  const t = type || 'Dine-in';
  if (t === 'Dine-in') return 'DINE-IN' + (table != null && table !== '' ? ' · TABLE ' + table : '');
  return String(t).toUpperCase();
}

export interface ReceiptBill {
  invoiceNo: string; dateText: string; orderType: OrderType; table?: number | null; orderIds?: string;
  cashier: string; customerPhone?: string; customerAddress?: string; lines: OrderLine[];
  discount?: number; perHead?: number; deliveryCharge?: number; cashReceived?: number;
  /** Payment parts (label + amount); a split payment has several. */
  payments?: { label: string; amount: number }[];
  /** Cash part of the payment, for the change; default the whole total. */
  cashDue?: number;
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
    cashReceived: bill.cashReceived, taxPercent: taxPct, serviceChargePercent: scPct,
  });
  const rec = bill.recorded;
  if (rec) {
    t.tax = rec.tax; t.service = rec.service; t.total = rec.total;
  }
  t.change = t.cash ? t.cash - (bill.cashDue ?? t.total) : 0;
  const taxLabel = rec ? 'Tax' : `Tax (${esc(taxPct)}%)`;
  const scLabel = rec ? 'Service charge' : `Service charge (${esc(scPct)}%)`;
  const invoice = opts.kind === 'invoice';
  const m = (p: number) => esc(formatMoney(p, sym));

  const itemsHtml = t.lines.map((i, idx) => {
    const mods = (i.modifiers ?? []).map(md =>
      `<div class="mod"><span>+ ${esc(md.name)}</span><span>${md.price ? m(md.price) : ''}</span></div>`).join('');
    return `<div class="item">
      <div class="row"><span>${idx + 1}. ${esc(i.qty)} × ${esc(i.name)}</span><span>${m(lineTotal(i))}</span></div>
      ${mods}
      ${i.desc ? `<div class="mod"><span>↳ ${esc(i.desc)}</span><span></span></div>` : ''}
      ${i.qty !== 1 ? `<div class="mod tiny"><span>@ ${m(i.price)} each</span><span></span></div>` : ''}
    </div>`;
  }).join('');

  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>${esc((invoice ? 'Invoice ' : 'Receipt ') + (bill.invoiceNo || ''))}</title>
<style>${STYLE}</style></head><body>
  ${opts.duplicate ? '<div class="dup">DUPLICATE</div>' : ''}
  ${opts.mark ? `<div class="dup">${esc(opts.mark)}</div>` : ''}
  <div class="c">
    ${opts.logoUrl ? `<img class="logo" src="${esc(opts.logoUrl)}" alt="">` : ''}
    <div class="brand">${esc(brand.name)}</div>
    ${brand.tagline ? `<div class="small">${esc(brand.tagline)}</div>` : ''}
    ${brand.address ? `<div class="small">${esc(brand.address)}</div>` : ''}
    ${brand.phone ? `<div class="small">Tel: ${esc(brand.phone)}</div>` : ''}
  </div>
  <div class="hr2"></div>
  <div class="c b">${invoice ? 'CUSTOMER INVOICE (UNPAID)' : 'SALES RECEIPT'}</div>
  <div class="row small"><span>Invoice #</span><span class="b">${esc(bill.invoiceNo)}</span></div>
  <div class="row small"><span>Date</span><span>${esc(bill.dateText)}</span></div>
  <div class="row small"><span>Order type</span><span class="b">${esc(orderTypeLabel(bill.orderType, bill.table))}</span></div>
  ${bill.orderIds ? `<div class="row small"><span>Order(s)</span><span>${esc(bill.orderIds)}</span></div>` : ''}
  <div class="row small"><span>Cashier</span><span>${esc(bill.cashier)}</span></div>
  ${bill.customerPhone ? `<div class="row small"><span>Customer</span><span>${esc(bill.customerPhone)}</span></div>` : ''}
  ${bill.customerAddress ? `<div class="small">${esc(bill.customerAddress)}</div>` : ''}
  <div class="hr"></div>
  ${itemsHtml}
  <div class="hr"></div>
  <div class="row"><span>Subtotal</span><span>${m(t.sub)}</span></div>
  ${t.discount ? `<div class="row"><span>Discount</span><span>-${m(t.discount)}</span></div>` : ''}
  ${(rec ? t.service : scPct) ? `<div class="row"><span>${scLabel}</span><span>${m(t.service)}</span></div>` : ''}
  <div class="row"><span>${taxLabel}</span><span>${m(t.tax)}</span></div>
  ${t.perHead ? `<div class="row"><span>Per head</span><span>${m(t.perHead)}</span></div>` : ''}
  ${t.delivery ? `<div class="row"><span>Delivery charges</span><span>${m(t.delivery)}</span></div>` : ''}
  <div class="row total"><span>TOTAL</span><span>${m(t.total)}</span></div>
  ${invoice ? '' : (bill.payments ?? []).map(p => `<div class="row small"><span>Paid by ${esc(p.label)}</span><span class="b">${m(p.amount)}</span></div>`).join('')}
  ${!invoice && t.cash ? `<div class="row small"><span>Cash received</span><span>${m(t.cash)}</span></div>
     <div class="row small b"><span>${t.change >= 0 ? 'Change' : 'Balance due'}</span><span>${m(Math.abs(t.change))}</span></div>` : ''}
  ${bill.refunded ? `<div class="row small b"><span>Refunded</span><span>-${m(bill.refunded)}</span></div>` : ''}
  <div class="hr2"></div>
  ${brand.receiptFooter ? `<div class="c small b">${esc(brand.receiptFooter)}</div>` : ''}
  ${opts.duplicate ? `<div class="c tiny" style="margin-top:3px">Reprinted ${esc(opts.reprintedAt ?? '')}</div>` : ''}
  <div class="c tiny" style="margin-top:3px">Computer generated ${invoice ? 'invoice' : 'receipt'}</div>
</body></html>`;
}

/** Receipt (paid) or customer bill (unpaid) of a recorded bill, with the amounts saved with it. */
export function billHtml(opts: { brand: Brand; detail: BillDetail; duplicate?: boolean; printedAt?: string }): string {
  const { brand, detail: { bill, payments } } = opts;
  const received = payments.filter(p => p.amount > 0);
  const cash = received.find(p => p.method === 'cash');
  return buildReceiptHtml({
    brand, kind: bill.status === 'open' ? 'invoice' : 'receipt', duplicate: opts.duplicate, reprintedAt: opts.printedAt,
    mark: bill.status === 'void' ? 'VOID' : bill.status === 'refunded' ? 'REFUNDED' : undefined,
    logoUrl: brand.logo.startsWith('https://') ? brand.logo : undefined,
    bill: {
      invoiceNo: bill.invoiceNo, dateText: dateTimeText(bill.createdAt ? new Date(bill.createdAt) : new Date(), brand.timezone),
      orderType: bill.orderType, table: bill.tableId, cashier: bill.cashier, customerPhone: bill.customerPhone,
      customerAddress: bill.customerAddress, lines: bill.lines, discount: bill.discount, perHead: bill.perHead,
      deliveryCharge: bill.deliveryCharge, payments: received.map(p => ({ label: PAYMENT_LABEL[p.method], amount: p.amount })),
      cashReceived: cash?.tendered ?? undefined, cashDue: cash?.amount, refunded: bill.refundedTotal,
      recorded: { tax: bill.tax, service: bill.serviceCharge, total: bill.total },
    },
  });
}

export interface KotOrder {
  id: string; orderType: OrderType; tableId: number | null; isAddOn?: boolean; time: string; waiter: string;
  customerPhone?: string; lines: OrderLine[]; note?: string;
}

/** Kitchen order ticket: no prices, big type, modifiers spelled out. */
export function buildKotHtml(opts: { brand: Brand; order: KotOrder; duplicate?: boolean; printedAt?: string }): string {
  const o = opts.order;
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>${esc('KOT ' + o.id)}</title>
<style>${STYLE}</style></head><body>
  ${opts.duplicate ? '<div class="dup">DUPLICATE</div>' : ''}
  <div class="c b small" style="letter-spacing:2px">${esc(opts.brand.name)}</div>
  <div class="c b">*** KITCHEN ORDER TICKET ***</div>
  <div class="hr2"></div>
  <div class="kot-big">${esc(orderTypeLabel(o.orderType, o.tableId))}</div>
  ${o.isAddOn ? '<div class="c b" style="border:2px solid #000;margin:2px 0">ADD-ON ORDER</div>' : ''}
  <div class="row small"><span>Order #</span><span class="b">${esc(o.id)}</span></div>
  <div class="row small"><span>Time</span><span>${esc(o.time)}</span></div>
  <div class="row small"><span>Cashier</span><span>${esc(o.waiter)}</span></div>
  ${o.orderType === 'Delivery' && o.customerPhone ? `<div class="row small"><span>Customer</span><span>${esc(o.customerPhone)}</span></div>` : ''}
  <div class="hr"></div>
  ${o.lines.map(i => `
    <div class="kot-item"><span class="kot-qty">${esc(i.qty)}×</span><span>${esc(i.name)}</span></div>
    ${(i.modifiers ?? []).map(md => `<div class="kot-mod">+ ${esc(md.name)}</div>`).join('')}
    ${i.desc ? `<div class="kot-mod">↳ ${esc(i.desc)}</div>` : ''}`).join('')}
  ${o.note ? `<div class="note"><div class="b small">SPECIAL INSTRUCTIONS</div><div>${esc(o.note)}</div></div>` : ''}
  <div class="hr2"></div>
  <div class="c tiny">${esc(opts.printedAt ?? '')}${opts.duplicate ? ' · REPRINT' : ''}</div>
</body></html>`;
}
