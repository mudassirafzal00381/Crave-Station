import { emptyPayment, methodsText, planPayment, type PaymentForm } from './payments';

const form = (over: Partial<PaymentForm>): PaymentForm => ({ ...emptyPayment(), ...over });

describe('planPayment', () => {
  it('one method pays the whole total; cash gives change', () => {
    expect(planPayment(form({ cash: '2000' }), 150000)).toEqual({ parts: [{ method: 'cash', amount: 150000, tendered: 200000 }], cashDue: 150000, change: 50000, left: 0, balance: 0, problem: null });
    expect(planPayment(form({ method: 'jazzcash', reference: ' TX9 ', cash: '2000' }), 150000)).toMatchObject({ parts: [{ method: 'jazzcash', amount: 150000, reference: 'TX9' }], change: 0, problem: null });
  });
  it('cash less than the total is a problem; no cash typed is fine', () => {
    expect(planPayment(form({ cash: '100' }), 150000).problem).toMatch(/Cash received/);
    expect(planPayment(form({}), 150000).problem).toBeNull();
  });
  it('split parts must add up to the total exactly', () => {
    const split = (a: string, b: string, over: Partial<PaymentForm> = {}) =>
      planPayment(form({ split: true, parts: [{ method: 'cash', amount: a }, { method: 'easypaisa', amount: b }], ...over }), 100000);
    expect(split('600', '400.50').problem).toMatch(/more than/);
    expect(split('600', '')).toMatchObject({ left: 40000, problem: expect.stringMatching(/not covered/) });
    expect(split('600', '400', { cash: '1000' })).toMatchObject({ change: 40000, problem: null, parts: [{ method: 'cash', amount: 60000, tendered: 100000 }, { method: 'easypaisa', amount: 40000 }] });
  });
  it('a part now, the rest later', () => {
    expect(planPayment(form({ part: '500', cash: '1000' }), 150000)).toEqual({ parts: [{ method: 'cash', amount: 50000, tendered: 100000 }], cashDue: 50000, change: 50000, left: 0, balance: 100000, problem: null });
    expect(planPayment(form({ part: '' }), 150000).problem).toMatch(/how much/);
    for (const part of ['1500', '1501']) expect(planPayment(form({ part }), 150000).problem).toMatch(/less than the total/);
  });
  it('a method is used once, and a zero bill needs no payment', () => {
    expect(planPayment(form({ split: true, parts: [{ method: 'card', amount: '5' }, { method: 'card', amount: '5' }] }), 1000).problem).toMatch(/once/);
    expect(planPayment(form({}), 0)).toMatchObject({ parts: [], problem: null });
  });
  it('names the methods', () => expect(methodsText(['cash', 'easypaisa'])).toBe('Cash + Easypaisa'));
});
