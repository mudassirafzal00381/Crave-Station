import { emptyTemplate, parseCsv, readImport } from './csv';
import { costPerBase, costPerBig, formatQty, parseQty } from './units';

it('reads quoted cells, a BOM and Excel semicolons', () => {
  expect(parseCsv('﻿a,b\r\n"x, ""y""",2\r\n')).toEqual([['a', 'b'], ['x, "y"', '2']]);
  expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
});
it('keeps line numbers, skips lines not filled in, refuses a wrong or empty file', () => {
  const text = emptyTemplate('recipes') + 'item,Fries,,,,\r\nitem,Fries,,Potato,200,g\r\n';
  expect(readImport('recipes', text)).toEqual([{ row: 3, type: 'item', name: 'Fries', size: '', ingredient: 'Potato', quantity: '200', unit: 'g' }]);
  expect(() => readImport('recipes', emptyTemplate('ingredients'))).toThrow(/no column/);
  expect(() => readImport('ingredients', text)).toThrow(/not the ingredients file/);
  expect(() => readImport('ingredients', emptyTemplate('ingredients'))).toThrow(/no filled lines/);
});
it('converts quantities and costs between g and kg', () => {
  expect([formatQty(12500, 'g'), formatQty(-350, 'g'), formatQty(2, 'pcs')]).toEqual(['12.5 kg', '-350 g', '2 pcs']);
  expect([parseQty('1,250.5'), parseQty('2.5', 1000), parseQty('-1'), parseQty('abc')]).toEqual([1250.5, 2500, null, null]);
  expect(costPerBase(150000, 'g')).toBe(1.5);
  expect(costPerBig(1.5, 'g')).toBe(150000);
});
