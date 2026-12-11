// Phase 3 — 80mm receipt and KOT (renderer/receipt.js).
// Done-criterion: a test order with Large Pepperoni + Extra Cheese produces a
// correct receipt and KOT. Example prices are used here because the seeded
// menu is all PRICE_TBD (0) until the owner sets real prices.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../renderer/receipt.js');
const B = require('../renderer/brand.js');

const brand = B.normalize({
  name: 'Crave Station', tagline: 'Pizza & Fast Food', address: 'Sohail Petrol Pump, Opposite Liberty Plaza',
  phone: '0300-0000000', currencySymbol: 'Rs', taxPercent: 16, serviceChargePercent: 0,
  receiptFooter: 'Thank you for choosing Crave Station! Please visit again.',
});

// What the order screen puts in the cart for Large Pepperoni + Extra Cheese.
const extraCheese = { group: 'Extra Toppings', name: 'Extra Cheese', price: 250 };
const pepperoniLarge = {
  itemId: 103, name: 'Pepperoni Pizza (Large 12")', size: 'Large 12"', qty: 1,
  modifiers: [extraCheese], price: R.unitPrice(1800, [extraCheese]),
};

const bill = {
  invoiceNo: 'SL1765500000000123', dateText: '12/12/2026, 8:15:00 pm', orderType: 'Dine-in', table: 4,
  orderIds: 'ORD1765499000000', cashier: 'Ali (Cashier)', items: [pepperoniLarge],
  discount: 0, perHead: 0, deliveryCharge: 0, cashReceived: 3000, payment: 'Cash',
};

test('unit price = size price + modifiers', () => {
  assert.equal(pepperoniLarge.price, 2050);
});

test('totals are computed in paisa: 2,050 + 16% tax = 2,378', () => {
  const t = R.computeBill({ ...bill, taxPercent: 16, serviceChargePercent: 0 });
  assert.equal(t.sub, 205000);
  assert.equal(t.tax, 32800);
  assert.equal(t.total, 237800);
  assert.equal(t.change, 300000 - 237800);
});

test('service charge before tax, discount first, delivery untaxed', () => {
  const t = R.computeBill({ items: [{ name: 'X', qty: 2, price: 500 }], discount: 100, serviceChargePercent: 10,
    taxPercent: 5, deliveryCharge: 150 });
  // sub 1000, base 900, service 90, tax 5% of 990 = 49.50, delivery 150
  assert.deepEqual([t.sub, t.discount, t.service, t.tax, t.delivery, t.total], [100000, 10000, 9000, 4950, 15000, 118950]);
  assert.equal(R.money(t.total, 'Rs'), 'Rs 1,189.50');
});

test('receipt for Large Pepperoni + Extra Cheese has every required part', () => {
  const html = R.buildReceiptHtml({ brand, bill, kind: 'receipt' });
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  for (const part of ['Crave Station', 'Pizza & Fast Food', 'Sohail Petrol Pump, Opposite Liberty Plaza',
    'Tel: 0300-0000000', 'Invoice # SL1765500000000123', 'DINE-IN · TABLE 4', 'Cashier Ali (Cashier)',
    '1 × Pepperoni Pizza (Large 12")', '+ Extra Cheese Rs 250', 'Subtotal Rs 2,050', 'Tax (16%) Rs 328',
    'TOTAL Rs 2,378', 'Payment Cash', 'Cash received Rs 3,000', 'Change Rs 622',
    'Thank you for choosing Crave Station! Please visit again.']) {
    assert.ok(text.includes(part), `receipt shows "${part}"\n${text}`);
  }
  assert.ok(html.includes('@page { size: 80mm'), '80mm page');
  assert.ok(!text.includes('DUPLICATE'), 'first print is not a duplicate');
});

test('reprint shows DUPLICATE', () => {
  const html = R.buildReceiptHtml({ brand, bill, kind: 'receipt', duplicate: true, reprintedAt: 'now' });
  assert.match(html, /class="dup">DUPLICATE</);
  const kot = R.buildKotHtml({ brand, order: { id: 'ORD1', items: [pepperoniLarge] }, duplicate: true });
  assert.match(kot, /class="dup">DUPLICATE</);
});

test('KOT: brand, order type, table, cashier, item and modifier, no prices', () => {
  const order = { id: 'ORD1765499000000', orderType: 'Dine-in', table: 4, time: '08:15 pm', waiter: 'Ali (Cashier)',
    items: [pepperoniLarge], note: 'Well done' };
  const html = R.buildKotHtml({ brand, order, printedAt: '12/12/2026 20:15' });
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  for (const part of ['Crave Station', 'KITCHEN ORDER TICKET', 'DINE-IN · TABLE 4', 'Order # ORD1765499000000',
    'Cashier Ali (Cashier)', '1× Pepperoni Pizza (Large 12")', '+ Extra Cheese', 'SPECIAL INSTRUCTIONS Well done']) {
    assert.ok(text.includes(part), `KOT shows "${part}"\n${text}`);
  }
  assert.ok(!/Rs \d/.test(text), 'no prices on the KOT');
  assert.ok(!text.includes('DUPLICATE'));
});

test('same item with different modifiers stays on separate lines', () => {
  const plain = { name: 'Pepperoni Pizza (Large 12")', qty: 1, price: 1800, modifiers: [] };
  const merged = R.mergeItems([pepperoniLarge, plain, { ...pepperoniLarge }]);
  assert.equal(merged.length, 2);
  assert.equal(merged.find(i => i.modifiers.length).qty, 2);
});

test('user text is escaped on receipt and KOT', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const html = R.buildReceiptHtml({ brand: { ...brand, name: evil }, bill: { ...bill, cashier: evil,
    items: [{ name: evil, qty: 1, price: 1, modifiers: [{ name: evil, price: 0 }] }] } });
  const kot = R.buildKotHtml({ brand, order: { id: evil, note: evil, items: [{ name: evil, qty: 1, modifiers: [{ name: evil }] }] } });
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!kot.includes('<img src=x'));
});
