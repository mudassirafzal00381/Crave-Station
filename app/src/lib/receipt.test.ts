import { normalizeBrand } from './brand';
import { buildKotHtml, buildReceiptHtml } from './receipt';
import type { OrderLine } from '../data/types';

const brand = normalizeBrand({
  name: 'Crave Station', tagline: 'Pizza & Fast Food', address: 'Sohail Petrol Pump, Opposite Liberty Plaza', phone: '0300-0000000',
  currencySymbol: 'Rs', taxPercent: 16, serviceChargePercent: 0, receiptFooter: 'Thank you for choosing Crave Station! Please visit again.',
});
const pepperoni: OrderLine = {
  itemId: 103, name: 'Pepperoni Pizza (Large 12")', size: 'Large 12"', qty: 1, price: 205000,
  modifiers: [{ group: 'Extra Toppings', name: 'Extra Cheese', price: 25000 }],
};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const bill = {
  invoiceNo: 'SL1765500000000123', dateText: '12/12/2026, 8:15:00 pm', orderType: 'Dine-in' as const, table: 4,
  orderIds: 'ORD1765499000000', cashier: 'Ali', lines: [pepperoni], cashReceived: 300000, payments: [{ label: 'Cash', amount: 237800 }],
};

describe('receipt', () => {
  it('has every required part for Large Pepperoni + Extra Cheese', () => {
    const t = text(buildReceiptHtml({ brand, bill }));
    for (const part of ['Crave Station', 'Pizza & Fast Food', 'Sohail Petrol Pump', 'Tel: 0300-0000000', 'Invoice # SL1765500000000123',
      'DINE-IN · TABLE 4', 'Cashier Ali', '1 × Pepperoni Pizza (Large 12")', '+ Extra Cheese Rs 250', 'Subtotal Rs 2,050',
      'Tax (16%) Rs 328', 'TOTAL Rs 2,378', 'Paid by Cash Rs 2,378', 'Cash received Rs 3,000', 'Change Rs 622', 'Thank you for choosing']) {
      expect(t).toContain(part);
    }
    expect(t).not.toContain('DUPLICATE');
  });
  it('shows discount and delivery lines', () => {
    const t = text(buildReceiptHtml({ brand, bill: { ...bill, orderType: 'Takeaway', discount: 5000, deliveryCharge: 10000 } }));
    expect(t).toContain('Discount -Rs 50');
    expect(t).toContain('Delivery charges Rs 100');
    expect(t).toContain('TAKEAWAY');
  });
  it('reprint says DUPLICATE and uses the amounts saved with the sale', () => {
    const html = buildReceiptHtml({ brand: { ...brand, taxPercent: 99 }, bill: { ...bill, cashReceived: undefined, recorded: { tax: 32800, service: 0, total: 237800 } }, duplicate: true });
    expect(html).toMatch(/class="dup">DUPLICATE</);
    expect(text(html)).toContain('TOTAL Rs 2,378');
    expect(text(html)).toContain('Tax Rs 328');
  });
  it('escapes customer and item text (no HTML injection)', () => {
    const html = buildReceiptHtml({ brand, bill: { ...bill, customerPhone: '<img src=x onerror=alert(1)>', lines: [{ ...pepperoni, name: '<script>x</script>' }] } });
    expect(html).not.toContain('<script>x');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');
  });
  it('split payment: every part, and change from the cash part only', () => {
    const t = text(buildReceiptHtml({ brand, bill: { ...bill, cashReceived: 150000, cashDue: 100000, payments: [{ label: 'Cash', amount: 100000 }, { label: 'JazzCash', amount: 137800 }] } }));
    for (const part of ['Paid by Cash Rs 1,000', 'Paid by JazzCash Rs 1,378', 'Change Rs 500']) expect(t).toContain(part);
  });
  it('marks a void or refunded bill', () => {
    const t = text(buildReceiptHtml({ brand, mark: 'VOID', bill: { ...bill, refunded: 5000 } }));
    expect(t).toContain('VOID');
    expect(t).toContain('Refunded -Rs 50');
  });
  it('unpaid invoice has no payment line', () => {
    const t = text(buildReceiptHtml({ brand, bill, kind: 'invoice' }));
    expect(t).toContain('CUSTOMER INVOICE (UNPAID)');
    expect(t).not.toContain('Paid by');
  });
});

describe('KOT', () => {
  it('has order type, table, item and modifier, note, and no prices', () => {
    const t = text(buildKotHtml({ brand, printedAt: 'now', order: {
      id: 'ORD1', orderType: 'Dine-in', tableId: 4, time: '08:15 pm', waiter: 'Ali', lines: [pepperoni], note: 'Well done', isAddOn: true,
    } }));
    for (const part of ['KITCHEN ORDER TICKET', 'DINE-IN · TABLE 4', 'ADD-ON ORDER', 'Order # ORD1', '1× Pepperoni Pizza (Large 12")', '+ Extra Cheese', 'SPECIAL INSTRUCTIONS Well done']) {
      expect(t).toContain(part);
    }
    expect(t).not.toMatch(/Rs \d/);
  });
});
