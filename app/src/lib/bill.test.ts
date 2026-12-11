import { computeBill, lineKey, mergeLines, unitPrice } from './bill';
import { formatMoney, parseRupeesInput, toPaisa, toRupees } from './money';

describe('money (integer paisa)', () => {
  it('converts rupees and numeric strings to paisa without float drift', () => {
    expect(toPaisa(0.1 + 0.2)).toBe(30);
    expect(toPaisa('1250.50')).toBe(125050);
    expect(toPaisa(null)).toBe(0);
    expect(toPaisa('abc')).toBe(0);
    expect(toRupees(118950)).toBe(1189.5);
  });
  it('formats with the brand symbol', () => {
    expect(formatMoney(118950)).toBe('Rs 1,189.50');
    expect(formatMoney(200000, 'PKR')).toBe('PKR 2,000');
    expect(formatMoney(-500)).toBe('-Rs 5');
  });
  it('parses what a cashier types and refuses junk', () => {
    expect(parseRupeesInput('150')).toBe(15000);
    expect(parseRupeesInput('1,000.5')).toBe(100050);
    expect(parseRupeesInput('-5')).toBe(0);
    expect(parseRupeesInput('1e5')).toBe(0);
    expect(parseRupeesInput('')).toBe(0);
  });
});

describe('bill math (same order as renderer/receipt.js, D17)', () => {
  it('unit price = size price + modifiers', () => {
    expect(unitPrice(180000, [{ price: 25000 }])).toBe(205000);
  });
  it('2,050 + 16% tax = 2,378 and change from 3,000', () => {
    const t = computeBill({ lines: [{ name: 'Pepperoni Pizza (Large 12")', qty: 1, price: 205000 }], taxPercent: 16, cashReceived: 300000 });
    expect([t.sub, t.tax, t.total, t.change]).toEqual([205000, 32800, 237800, 62200]);
  });
  it('discount first, service on base, tax on base + service, delivery and per-head untaxed', () => {
    const t = computeBill({ lines: [{ name: 'X', qty: 2, price: 50000 }], discount: 10000, serviceChargePercent: 10, taxPercent: 5,
      deliveryCharge: 15000, perHead: 2000 });
    expect([t.sub, t.discount, t.service, t.tax, t.delivery, t.perHead, t.total]).toEqual([100000, 10000, 9000, 4950, 15000, 2000, 120950]);
  });
  it('discount can never exceed the subtotal; negative inputs are ignored', () => {
    const t = computeBill({ lines: [{ name: 'X', qty: 1, price: 50000 }], discount: 90000, deliveryCharge: -100 });
    expect([t.discount, t.total, t.delivery]).toEqual([50000, 0, 0]);
  });
  it('percent is clamped to 0–100', () => {
    expect(computeBill({ lines: [{ name: 'X', qty: 1, price: 10000 }], taxPercent: 500 }).tax).toBe(10000);
  });
  it('merges identical lines (same name, modifiers, note) and keeps different ones apart', () => {
    const a = { name: 'Fajita (L)', qty: 1, price: 100, modifiers: [{ group: 'Crust', name: 'Thin', price: 0 }] };
    const b = { ...a, modifiers: [{ group: 'Crust', name: 'Thin', price: 0 }], qty: 2 };
    const c = { ...a, modifiers: [{ group: 'Crust', name: 'Stuffed', price: 0 }] };
    expect(lineKey(a)).toBe(lineKey(b));
    const m = mergeLines([a, b, c]);
    expect(m.map(l => l.qty)).toEqual([3, 1]);
    expect(a.qty).toBe(1); // inputs are not mutated
  });
});
