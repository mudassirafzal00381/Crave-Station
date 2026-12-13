import { computeBill, lineKey, mergeLines, percentOf, unitPrice } from './bill';
import { formatMoney, parseRupeesInput, toPaisa, toRupees } from './money';

describe('money (integer paisa)', () => {
  it('converts rupees and numeric strings to paisa without float drift', () => {
    expect(toPaisa(0.1 + 0.2)).toBe(30);
    expect(toPaisa('1250.50')).toBe(125050);
    expect(toPaisa(null)).toBe(0);
    expect(toPaisa('abc')).toBe(0);
    expect(toRupees(118950)).toBe(1189.5);
    for (let p = 0; p <= 2_000_000; p += 7) if (toPaisa(toRupees(p)) !== p || toPaisa((p / 100).toFixed(2)) !== p) throw new Error(`${p} paisa changed`);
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
  it('a percentage with decimals is exact to the paisa, like numeric in the database', () => {
    // 43,000 × 0.35% = 150.5: plain float math gives 150, the database 151, and the bill would be refused.
    expect([percentOf(43000, 0.35), percentOf(95000, 0.29), percentOf(205000, 16)]).toEqual([151, 276, 32800]);
    for (let percent = 1; percent <= 10000; percent += 7) {
      for (const paisa of [50, 12345, 43000, 99999, 355000, 12345678]) {
        const exact = Number((BigInt(paisa) * BigInt(percent) * 2n + 10000n) / 20000n);
        if (percentOf(paisa, percent / 100) !== exact) throw new Error(`${percent / 100}% of ${paisa}`);
      }
    }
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
