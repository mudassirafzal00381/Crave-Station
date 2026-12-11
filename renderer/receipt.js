// 80mm customer receipt and kitchen order ticket (KOT).
//
// Pure functions: data in, HTML string out, so they can be tested in Node and
// printed by Electron (silent) or a browser print window alike.
//
// Money is handled in integer paisa here (rule 3). The legacy screens still
// pass rupee numbers; toPaisa() converts them once at the edge.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CraveReceipt = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/`/g, '&#96;');
  }

  const toPaisa = (rupees) => Math.round((Number(rupees) || 0) * 100);
  const pct = (v) => Math.min(100, Math.max(0, Number(v) || 0));

  function money(paisa, symbol) {
    const p = Math.round(Number(paisa) || 0);
    const abs = Math.abs(p);
    const r = Math.floor(abs / 100), c = abs % 100;
    return (p < 0 ? '-' : '') + (symbol || 'Rs') + ' ' + r.toLocaleString('en-US') + (c ? '.' + String(c).padStart(2, '0') : '');
  }

  // Unit price of a cart line = base (size) price + selected modifiers.
  function unitPrice(basePrice, modifiers) {
    return (Number(basePrice) || 0) + (modifiers || []).reduce((a, m) => a + (Number(m.price) || 0), 0);
  }

  // Lines with the same item, size and modifiers merge; others stay apart.
  function lineKey(item) {
    const mods = (item.modifiers || []).map(m => `${m.group || ''}:${m.name}`).sort().join(',');
    return `${item.name}|${mods}|${item.desc || ''}`;
  }

  function mergeItems(items) {
    const map = new Map();
    for (const i of items || []) {
      const k = lineKey(i);
      if (map.has(k)) map.get(k).qty += Number(i.qty) || 0;
      else map.set(k, { ...i, qty: Number(i.qty) || 0, price: Number(i.price) || 0, modifiers: i.modifiers || [] });
    }
    return [...map.values()];
  }

  // Totals in paisa. Order: subtotal − discount = base; service charge on the
  // base; tax on base + service charge; per-head and delivery are added
  // after tax (not taxed).
  function computeBill(o) {
    const items = mergeItems(o.items);
    const sub = items.reduce((a, i) => a + Math.round(toPaisa(i.price) * (Number(i.qty) || 0)), 0);
    const discount = Math.min(Math.max(0, toPaisa(o.discount)), sub);
    const base = sub - discount;
    const service = Math.round(base * pct(o.serviceChargePercent) / 100);
    const tax = Math.round((base + service) * pct(o.taxPercent) / 100);
    const perHead = Math.max(0, toPaisa(o.perHead));
    const delivery = Math.max(0, toPaisa(o.deliveryCharge));
    const total = base + service + tax + perHead + delivery;
    const cash = Math.max(0, toPaisa(o.cashReceived));
    return { items, sub, discount, service, tax, perHead, delivery, total, cash, change: cash ? cash - total : 0 };
  }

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
    img.logo { max-height: 70px; max-width: 60mm; display: block; margin: 0 auto 4px; }
    @media print { button { display: none; } }`;

  function orderTypeLabel(type, table) {
    const t = type || 'Dine-in';
    if (t === 'Dine-in') return 'DINE-IN' + (table != null && table !== '' ? ' · TABLE ' + table : '');
    return String(t).toUpperCase();
  }

  // kind: 'receipt' (paid) | 'invoice' (unpaid estimate). duplicate: reprint.
  function buildReceiptHtml(opts) {
    const brand = opts.brand || {};
    const sym = brand.currencySymbol || 'Rs';
    const bill = opts.bill || {};
    const t = computeBill({
      items: bill.items, discount: bill.discount, perHead: bill.perHead, deliveryCharge: bill.deliveryCharge,
      cashReceived: bill.cashReceived,
      taxPercent: bill.taxPercent != null ? bill.taxPercent : brand.taxPercent,
      serviceChargePercent: bill.serviceChargePercent != null ? bill.serviceChargePercent : brand.serviceChargePercent,
    });
    const invoice = opts.kind === 'invoice';
    const taxPct = pct(bill.taxPercent != null ? bill.taxPercent : brand.taxPercent);
    const scPct = pct(bill.serviceChargePercent != null ? bill.serviceChargePercent : brand.serviceChargePercent);
    const m = (p) => esc(money(p, sym));

    const itemsHtml = t.items.map((i, idx) => {
      const line = Math.round(toPaisa(i.price) * i.qty);
      const mods = (i.modifiers || []).map(md =>
        `<div class="mod"><span>+ ${esc(md.name)}</span><span>${Number(md.price) ? m(toPaisa(md.price)) : ''}</span></div>`).join('');
      return `<div class="item">
        <div class="row"><span>${idx + 1}. ${esc(i.qty)} × ${esc(i.name)}</span><span>${m(line)}</span></div>
        ${mods}
        ${i.desc ? `<div class="mod"><span>↳ ${esc(i.desc)}</span><span></span></div>` : ''}
        ${i.qty !== 1 ? `<div class="mod tiny"><span>@ ${m(toPaisa(i.price))} each</span><span></span></div>` : ''}
      </div>`;
    }).join('');

    return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>${esc((invoice ? 'Invoice ' : 'Receipt ') + (bill.invoiceNo || ''))}</title>
<style>${STYLE}</style></head><body>
  ${opts.duplicate ? '<div class="dup">DUPLICATE</div>' : ''}
  <div class="c">
    ${opts.logoUrl ? `<img class="logo" src="${esc(opts.logoUrl)}" alt="">` : ''}
    <div class="brand">${esc(brand.name || '')}</div>
    ${brand.tagline ? `<div class="small">${esc(brand.tagline)}</div>` : ''}
    ${brand.address ? `<div class="small">${esc(brand.address)}</div>` : ''}
    ${brand.phone ? `<div class="small">Tel: ${esc(brand.phone)}</div>` : ''}
  </div>
  <div class="hr2"></div>
  <div class="c b">${invoice ? 'CUSTOMER INVOICE (UNPAID)' : 'SALES RECEIPT'}</div>
  <div class="row small"><span>Invoice #</span><span class="b">${esc(bill.invoiceNo || '')}</span></div>
  <div class="row small"><span>Date</span><span>${esc(bill.dateText || '')}</span></div>
  <div class="row small"><span>Order type</span><span class="b">${esc(orderTypeLabel(bill.orderType, bill.table))}</span></div>
  ${bill.orderIds ? `<div class="row small"><span>Order(s)</span><span>${esc(bill.orderIds)}</span></div>` : ''}
  <div class="row small"><span>Cashier</span><span>${esc(bill.cashier || '')}</span></div>
  ${bill.customerPhone ? `<div class="row small"><span>Customer</span><span>${esc(bill.customerPhone)}</span></div>` : ''}
  ${bill.customerAddress ? `<div class="small">${esc(bill.customerAddress)}</div>` : ''}
  <div class="hr"></div>
  ${itemsHtml}
  <div class="hr"></div>
  <div class="row"><span>Subtotal</span><span>${m(t.sub)}</span></div>
  ${t.discount ? `<div class="row"><span>Discount</span><span>-${m(t.discount)}</span></div>` : ''}
  ${scPct ? `<div class="row"><span>Service charge (${esc(scPct)}%)</span><span>${m(t.service)}</span></div>` : ''}
  <div class="row"><span>Tax (${esc(taxPct)}%)</span><span>${m(t.tax)}</span></div>
  ${t.perHead ? `<div class="row"><span>Per head</span><span>${m(t.perHead)}</span></div>` : ''}
  ${t.delivery ? `<div class="row"><span>Delivery charges</span><span>${m(t.delivery)}</span></div>` : ''}
  <div class="row total"><span>TOTAL</span><span>${m(t.total)}</span></div>
  ${!invoice ? `<div class="row small"><span>Payment</span><span class="b">${esc(bill.payment || 'Cash')}</span></div>` : ''}
  ${!invoice && t.cash ? `<div class="row small"><span>Cash received</span><span>${m(t.cash)}</span></div>
     <div class="row small b"><span>${t.change >= 0 ? 'Change' : 'Balance due'}</span><span>${m(Math.abs(t.change))}</span></div>` : ''}
  <div class="hr2"></div>
  ${brand.receiptFooter ? `<div class="c small b">${esc(brand.receiptFooter)}</div>` : ''}
  ${opts.duplicate ? `<div class="c tiny" style="margin-top:3px">Reprinted ${esc(opts.reprintedAt || '')}</div>` : ''}
  <div class="c tiny" style="margin-top:3px">Computer generated ${invoice ? 'invoice' : 'receipt'}</div>
</body></html>`;
  }

  // Kitchen order ticket: no prices, big type, modifiers spelled out.
  function buildKotHtml(opts) {
    const brand = opts.brand || {};
    const o = opts.order || {};
    return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>${esc('KOT ' + (o.id || ''))}</title>
<style>${STYLE}</style></head><body>
  ${opts.duplicate ? '<div class="dup">DUPLICATE</div>' : ''}
  <div class="c b small" style="letter-spacing:2px">${esc(brand.name || '')}</div>
  <div class="c b">*** KITCHEN ORDER TICKET ***</div>
  <div class="hr2"></div>
  <div class="kot-big">${esc(orderTypeLabel(o.orderType, o.table))}</div>
  ${o.isAddOn ? '<div class="c b" style="border:2px solid #000;margin:2px 0">ADD-ON ORDER</div>' : ''}
  <div class="row small"><span>Order #</span><span class="b">${esc(o.id || '')}</span></div>
  <div class="row small"><span>Time</span><span>${esc(o.time || '')}</span></div>
  <div class="row small"><span>Cashier</span><span>${esc(o.waiter || o.cashier || '')}</span></div>
  ${o.orderType === 'Delivery' && o.customerPhone ? `<div class="row small"><span>Customer</span><span>${esc(o.customerPhone)}</span></div>` : ''}
  <div class="hr"></div>
  ${(o.items || []).map(i => `
    <div class="kot-item"><span class="kot-qty">${esc(i.qty)}×</span><span>${esc(i.name)}</span></div>
    ${(i.modifiers || []).map(md => `<div class="kot-mod">+ ${esc(md.name)}</div>`).join('')}
    ${i.desc ? `<div class="kot-mod">↳ ${esc(i.desc)}</div>` : ''}`).join('')}
  ${o.note ? `<div class="note"><div class="b small">SPECIAL INSTRUCTIONS</div><div>${esc(o.note)}</div></div>` : ''}
  <div class="hr2"></div>
  <div class="c tiny">${esc(opts.printedAt || '')}${opts.duplicate ? ' · REPRINT' : ''}</div>
</body></html>`;
  }

  return { esc, toPaisa, money, unitPrice, lineKey, mergeItems, computeBill, buildReceiptHtml, buildKotHtml, orderTypeLabel };
});
