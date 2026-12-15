import { normalizeBrand } from './brand';
import { buildKitchenTicketHtml, buildReceiptHtml, type KitchenPaper } from './receipt';
import { printLogo } from './printLogo';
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
  orderIds: 'ORD1765499000000', cashier: 'Ali', lines: [pepperoni], payments: [{ label: 'Cash', amount: 237800, given: 300000 }],
};

describe('receipt', () => {
  it('has every required part for Large Pepperoni + Extra Cheese', () => {
    const t = text(buildReceiptHtml({ brand, bill }));
    for (const part of ['Crave Station', 'Pizza & Fast Food', 'Sohail Petrol Pump', 'Tel: 0300-0000000', 'Invoice # SL1765500000000123',
      'SALES RECEIPT DINE-IN · TABLE 4', '1 ITEM', 'Cashier Ali', '1 × Pepperoni Pizza (Large 12")', '+ Extra Cheese Rs 250', 'Subtotal Rs 2,050',
      'Tax (16%) Rs 328', 'TOTAL Rs 2,378', 'Rs 2,050 each', 'Payment status PAID', 'Payment method Cash', 'Paid amount Rs 3,000', 'Change Rs 622', 'Thank you for choosing', 'Software by Mudassir Afzal: 03255775600']) {
      expect(t).toContain(part);
    }
    expect(t).not.toContain('DUPLICATE');
  });
  it('no tax: no line about tax; the customer sees the order number and the address', () => {
    const t = text(buildReceiptHtml({ brand: { ...brand, taxPercent: 0 }, bill: { ...bill, orderType: 'Delivery', table: null, orderNo: '#14', customerAddress: 'House 1' } }));
    expect(t).not.toContain('Tax');
    for (const part of ['DELIVERY', 'Order no. #14', 'Deliver to: House 1']) expect(t).toContain(part);
  });
  it('shows discount and delivery lines', () => {
    const t = text(buildReceiptHtml({ brand, bill: { ...bill, orderType: 'Takeaway', discount: 5000, deliveryCharge: 10000 } }));
    expect(t).toContain('Discount -Rs 50');
    expect(t).toContain('Delivery charges Rs 100');
    expect(t).toContain('TAKEAWAY');
  });
  it('reprint says DUPLICATE and uses the amounts saved with the sale', () => {
    const html = buildReceiptHtml({ brand: { ...brand, taxPercent: 99 }, bill: { ...bill, recorded: { tax: 32800, service: 0, total: 237800 } }, duplicate: true });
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
    const t = text(buildReceiptHtml({ brand, bill: { ...bill, payments: [{ label: 'Cash', amount: 100000, given: 150000 }, { label: 'JazzCash', amount: 137800 }] } }));
    for (const part of ['Payment method Cash + JazzCash', 'Paid by Cash Rs 1,500', 'Paid by JazzCash Rs 1,378', 'Paid amount Rs 2,878', 'Change Rs 500']) expect(t).toContain(part);
  });
  it('marks a void or refunded bill', () => {
    const t = text(buildReceiptHtml({ brand, mark: 'VOID', bill: { ...bill, refunded: 5000 } }));
    expect(t).toContain('VOID');
    expect(t).toContain('Refunded -Rs 50');
  });
  it('the logo is part of the page; an own logo comes from its address', () => {
    expect(printLogo(brand)).toMatch(/^data:image\/png;base64,/);
    expect(buildReceiptHtml({ brand, bill, logoUrl: printLogo(brand) })).toContain('<img class="logo" src="data:image/png;base64,');
    expect(printLogo({ logo: 'https://x.test/l.png' })).toBe('https://x.test/l.png');
  });
  it('unpaid invoice: UNPAID and the balance, no payment line', () => {
    const t = text(buildReceiptHtml({ brand, bill: { ...bill, payments: [] }, kind: 'invoice' }));
    for (const part of ['CUSTOMER INVOICE', 'Payment status UNPAID', 'Balance to pay Rs 2,378']) expect(t).toContain(part);
    expect(t).not.toMatch(/Paid|Payment method|Change/);
  });
  it('partly paid: PARTIAL, what was paid and what is left', () => {
    const t = text(buildReceiptHtml({ brand, bill: { ...bill, payments: [{ label: 'Cash', amount: 100000 }] }, kind: 'invoice' }));
    for (const part of ['Payment status PARTIAL', 'Payment method Cash', 'Paid amount Rs 1,000', 'Balance to pay Rs 1,378']) expect(t).toContain(part);
    expect(t).not.toContain('Change');
  });
});

describe('kitchen tickets', () => {
  const paper: KitchenPaper = {
    kind: 'kot', duplicate: false, dayNo: 12, orderId: 'ORD1', stationId: 2, stationName: 'Oven', orderType: 'Dine-in', tableId: 4, customerPhone: '', customerAddress: '',
    note: 'Well done', waiter: 'Ali', isAddOn: true, lines: [{ name: 'Pepperoni Pizza (Large 12")', qty: 1, modifiers: ['Extra Cheese'], details: 'half <b>spicy</b>' }], reason: '', createdBy: 'Ali',
  };
  const of = (p: Partial<KitchenPaper>) => buildKitchenTicketHtml({ brand, paper: { ...paper, ...p }, orderedAt: '08:15 pm', printedAt: 'now' });
  it('has number, table, station, item, extras and note, and no prices', () => {
    const t = text(of({}));
    for (const part of ['KITCHEN ORDER TICKET', '#12', 'DINE-IN · TABLE 4', 'OVEN', 'ADD-ON ORDER', 'ORDER NUMBER #12', 'Date and time 08:15 pm', '1× Pepperoni Pizza (Large 12")', '+ Extra Cheese', 'SPECIAL INSTRUCTIONS Well done']) {
      expect(t).toContain(part);
    }
    expect(t).not.toMatch(/Rs|CANCEL|DUPLICATE|REPRINT/);
    expect(of({})).toContain('half &lt;b&gt;spicy&lt;/b&gt;');
  });
  it('a reprint says REPRINT; a delivery has phone and address', () => {
    const t = text(of({ duplicate: true, orderType: 'Delivery', tableId: null, customerPhone: '0300-0000000', customerAddress: 'House 1, Test Street' }));
    for (const part of ['REPRINT', 'DELIVERY', 'Phone 0300-0000000', 'Address: House 1, Test Street']) expect(t).toContain(part);
  });
  it('a CANCEL ticket cannot be taken for an order', () => {
    const t = text(of({ kind: 'cancel', reason: 'customer changed', createdBy: 'Sana' }));
    for (const part of ['*** CANCEL ***', 'DO NOT MAKE THESE ITEMS', 'CANCEL 1× Pepperoni', 'Cancelled by Sana', 'Reason customer changed']) expect(t).toContain(part);
    expect(t).not.toContain('KITCHEN ORDER TICKET');
  });
});
