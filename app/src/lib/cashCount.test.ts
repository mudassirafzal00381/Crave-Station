import { amountOrNull, readCounts } from './cashCount';

describe('counting the drawer', () => {
  it('adds up notes and coins in paisa and leaves empty fields out', () => {
    expect(readCounts({ 5000: '2', 1000: '3', 500: '', 100: '0', 1: '7' })).toEqual({ counts: { 5000: 2, 1000: 3, 1: 7 }, total: 1_300_700, bad: false });
    expect(readCounts({})).toEqual({ counts: {}, total: 0, bad: false });
  });
  it('refuses anything but whole numbers', () => {
    for (const t of ['1.5', '-2', 'x', '12345678']) expect(readCounts({ 100: t }).bad).toBe(true);
  });
  it('an empty drawer (0) is an amount, an empty field is not', () => {
    expect(amountOrNull('0')).toBe(0);
    expect(amountOrNull('1,250.50')).toBe(125_050);
    for (const t of ['', ' ', 'abc', '-5', '1.234', '.']) expect(amountOrNull(t)).toBeNull();
  });
});
