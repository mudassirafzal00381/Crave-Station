import { csvCell, exportCsv } from './exports';
import type { Report } from './report';

const tz = 'Asia/Karachi';
it('writes numbers, days and times the way spreadsheets read them', () => {
  expect(csvCell('1234.5', 'money', tz)).toBe('1234.50');
  expect(csvCell(-3, 'money', tz)).toBe('-3.00');
  expect(csvCell('0.250', 'qty', tz)).toBe(0.25);
  expect(csvCell('2026-12-13T20:30:00Z', 'time', tz)).toBe('2026-12-14 01:30');
  expect(csvCell('2026-12-01', 'month', tz)).toBe('2026-12');
  expect(csvCell(null, 'money', tz)).toBe('');
});
it('never lets a typed text become a formula', () => {
  for (const t of ['=HYPERLINK("http://x")', '+923001234567', '-1+2', '@SUM(A1)', ' =1', '\t=1']) expect(String(csvCell(t, 'text', tz))[0]).toBe("'");
  expect(csvCell('Ali - home', 'text', tz)).toBe('Ali - home');
});
it('quotes commas, quotes and line breaks', () => {
  const r = { sections: [{ title: 'x', columns: [{ key: 'a', label: 'Name', type: 'text' }, { key: 'b', label: 'Sum', type: 'money' }], rows: [{ a: 'A "b", c\nd', b: 1 }], total: null }] } as unknown as Report;
  expect(exportCsv(r, tz)).toBe('Name,Sum\r\n"A ""b"", c\nd",1.00\r\n');
});
