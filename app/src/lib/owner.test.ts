import { axisTop, busyHours, compact } from './chart';
import { isOwnerPath, rangeDays, swapManifest } from './ownerApp';
import { cellText, dayText, fileName, shownColumns, timeText, type Report } from './report';
import { canUse } from './roles';

it('the date filter: week from Monday, month from the 1st, both up to today', () => {
  expect(rangeDays('today', '2026-12-13', '', '')).toEqual(['2026-12-13', '2026-12-13']);
  expect(rangeDays('week', '2026-12-13', '', '')).toEqual(['2026-12-07', '2026-12-13']);   // a Sunday
  expect(rangeDays('week', '2026-12-07', '', '')).toEqual(['2026-12-07', '2026-12-07']);
  expect(rangeDays('week', '2027-01-02', '', '')).toEqual(['2026-12-28', '2027-01-02']);
  expect(rangeDays('month', '2026-12-13', '', '')).toEqual(['2026-12-01', '2026-12-13']);
  expect(rangeDays('custom', '2026-12-13', '2026-12-05', '2026-12-01')).toEqual(['2026-12-01', '2026-12-05']);   // typed the wrong way round
  expect(rangeDays('custom', '2026-12-13', '', '2026-12-01')).toEqual(['2026-12-13', '2026-12-13']);
});

it('only owner and manager, and only with the reports permission', () => {
  const who = (role: string, permissions: string[]) => ({ role, permissions }) as unknown as Parameters<typeof canUse>[0];
  expect(canUse(who('cashier', ['reports']), 'owner')).toBe(false);
  expect(canUse(null, 'owner')).toBe(false);
});

it('the owner app has its own manifest, and the POS gets its own back', () => {
  document.head.innerHTML = '<link rel="manifest" href="/manifest.webmanifest">';
  const href = () => document.querySelector('link[rel=manifest]')!.getAttribute('href');
  swapManifest(true); expect(href()).toBe('/owner.webmanifest');
  swapManifest(false); expect(href()).toBe('/manifest.webmanifest');
  expect([isOwnerPath('/owner'), isOwnerPath('/owner/reports'), isOwnerPath('/owners')]).toEqual([true, true, false]);
});

it('chart axis and hours', () => {
  expect(axisTop(0)).toEqual({ top: 1, step: 1 });
  expect(axisTop(21054)).toEqual({ top: 30000, step: 10000 });
  for (const n of [1, 7, 99, 1234, 567890]) { const a = axisTop(n); expect(a.top).toBeGreaterThanOrEqual(n); expect(a.top / a.step).toBeLessThanOrEqual(4); }
  expect([compact(900), compact(9500), compact(12500), compact(2_400_000)]).toEqual(['900', '9,500', '12.5K', '2.4M']);
  const day = (busy: number[]) => Array.from({ length: 24 }, (_, i) => ({ i, bills: busy.includes(i) ? 1 : 0 }));
  expect(busyHours(day([0])).map(x => x.i)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect(busyHours(day([23]))).toHaveLength(8);
  expect(busyHours(day([2, 20]))).toHaveLength(19);
  expect(busyHours(day([])).length).toBeGreaterThan(7);
});

it('cells, days and file names', () => {
  expect(dayText('2026-12-13')).toBe('13 Dec 2026');
  expect(timeText('2026-12-12T19:30:00Z', 'Asia/Karachi')).toBe('13 Dec, 12:30 am');
  expect([cellText('1234.5', 'money', 'UTC'), cellText(-20, 'money', 'UTC'), cellText(null, 'money', 'UTC'), cellText(35.36, 'percent', 'UTC'), cellText(0, 'int', 'UTC')]).toEqual(['1,234.50', '-20', '', '35.4%', '0']);
  const r = { title: 'Daily sales', from: '2026-12-01', to: '2026-12-13' } as Report;
  expect(fileName(r, 'Crave/Station: <x>', 'pdf')).toBe('Crave Station x - Daily sales 2026-12-01 to 2026-12-13.pdf');
  const s = { title: '', total: null, columns: [{ key: 'a', label: 'A', type: 'text' as const }, { key: 'tax', label: 'Tax', type: 'money' as const }, { key: 'n', label: 'N', type: 'int' as const }], rows: [{ a: 'x', tax: 0, n: 0 }] };
  expect(shownColumns(s).map(c => c.key)).toEqual(['a', 'n']);
  expect(shownColumns({ ...s, rows: [] })).toHaveLength(3);
});
