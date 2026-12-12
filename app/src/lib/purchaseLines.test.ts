import type { Ingredient } from '../data/stock';
import { draftTotal, readLines, type DraftLine } from './purchaseLines';

const byId = new Map([[1, { id: 1, name: 'Flour', unit: 'g' }], [2, { id: 2, name: 'Cups', unit: 'pcs' }]] as [number, Ingredient][]);
const line = (ingredientId: number, qty: string, price: string, over: Partial<DraftLine> = {}): DraftLine => ({ ingredientId, qty, price, expiry: '', ...over });

describe('purchase lines', () => {
  it('reads kilos and pieces with the price per kilo or piece', () => {
    const l = [line(1, '12.5', '110'), line(2, '1,000', '4.5', { expiry: '2027-01-31' })];
    expect(readLines(l, byId)).toEqual({ problem: null, lines: [
      { ingredientId: 1, unit: 'g', qty: 12_500, price: 11_000, expiryDate: undefined },
      { ingredientId: 2, unit: 'pcs', qty: 1000, price: 450, expiryDate: '2027-01-31' },
    ] });
    expect(draftTotal(l, byId)).toBe(137_500 + 450_000);
  });
  it('an ordered line left empty or 0 did not come', () => {
    const l = [line(1, '', '110', { ordered: 5000 }), line(1, '0', '110', { ordered: 5000 }), line(2, '3', '5', { ordered: 10 })];
    expect(readLines(l, byId).lines).toHaveLength(1);
    expect(draftTotal(l, byId)).toBe(1500);
    expect(readLines(l.slice(0, 2), byId).problem).toMatch(/at least one/);
  });
  it('says what is missing', () => {
    expect(readLines([line(0, '1', '1')], byId).problem).toMatch(/Choose/);
    expect(readLines([line(1, '-1', '1')], byId).problem).toBe('Enter the quantity of Flour.');
    expect(readLines([line(1, '1', '')], byId).problem).toMatch(/price of Flour/);
    expect(readLines([line(1, '1', 'abc')], byId).problem).toMatch(/price of Flour/);
    expect(readLines([line(1, '1', '0')], byId).problem).toBeNull();
  });
});
